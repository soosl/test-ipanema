import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { Admin, Booking, CalendarData, Schedule } from "../contracts";
import { identity, RequestError } from "./auth";
import { enqueue } from "./webhook";

const hourMs = 3_600_000;
const dayMs = 24 * hourMs;
const moscow = 3 * hourMs; // UTC+3 year round for this demo
const endExclusive = (now: number) => (Math.floor((now + moscow) / dayMs) + 30) * dayMs - moscow;

function matches(hours: number[][], start: number) {
  const local = new Date(start + moscow);
  return start % hourMs === 0 && hours[(local.getUTCDay() + 6) % 7].includes(local.getUTCHours());
}

export const scheduleInput = z.object({
  hours: z.array(z.array(z.number().int().min(0).max(23)).max(24)).length(7)
    .refine(days => days.some(day => day.length), "Выберите хотя бы один рабочий час")
    .transform(days => days.map(day => [...new Set(day)])),
  mode: z.enum(["individual", "group"]),
  capacity: z.number().int().positive().max(2147483647)
});

export const bookingInput = identity.extend({
  slug: z.string().min(1).max(64),
  start: z.iso.datetime({ precision: 3 })
});

export const cancelInput = z.object({ id: z.number().int().positive() });

function week(db: DatabaseSync, id: number) {
  const hours = Array.from({ length: 7 }, (): number[] => []);
  for (const row of db.prepare("SELECT weekday,hour FROM hours WHERE admin_id=? ORDER BY hour").all(id)) {
    hours[Number(row.weekday)].push(Number(row.hour));
  }
  return hours;
}

export function adminProfile(db: DatabaseSync, id: number): Admin {
  const { mode, capacity, ...profile } = db.prepare(`
    SELECT first_name AS firstName, last_name AS lastName, phone, business, slug, mode, capacity
    FROM admins WHERE id=?`).get(id) as Omit<Admin, "schedule"> & Pick<Schedule, "mode" | "capacity">;
  return { ...profile, schedule: mode ? { mode, capacity, hours: week(db, id) } : null };
}

function counts(db: DatabaseSync, id: number, now: number) {
  const rows = db.prepare(`
    SELECT start,count(*) AS seats FROM bookings
    WHERE admin_id=? AND cancelled_at IS NULL AND start>? GROUP BY start
  `).all(id, new Date(now).toISOString());
  return new Map(rows.map(row => [String(row.start), Number(row.seats)]));
}

export function saveSchedule(db: DatabaseSync, id: number, schedule: Schedule) {
  const { mode, hours } = schedule;
  const capacity = mode === "individual" ? 1 : schedule.capacity;
  for (const [start, seats] of counts(db, id, Date.now())) {
    if (!matches(hours, Date.parse(start)) || seats > capacity) {
      const time = new Date(start).toLocaleString("ru-RU", {
        timeZone: "Europe/Moscow", dateStyle: "short", timeStyle: "short"
      });
      throw new RequestError(409, `На ${time} (МСК) уже есть записи. Сохраните этот час и оставьте минимум мест: ${seats}.`);
    }
  }
  db.prepare("UPDATE admins SET mode=?,capacity=?,slug=coalesce(slug,?) WHERE id=?")
    .run(mode, capacity, randomUUID(), id);
  db.prepare("DELETE FROM hours WHERE admin_id=?").run(id);
  const insert = db.prepare("INSERT INTO hours(admin_id,weekday,hour) VALUES(?,?,?)");
  hours.forEach((day, index) => day.forEach(hour => insert.run(id, index, hour)));
  return adminProfile(db, id);
}

const titleSql = "coalesce(nullif(business,''),first_name || ' ' || last_name) AS title";
function calendarInfo(db: DatabaseSync, slug: string) {
  const row = db.prepare(`SELECT id,mode,capacity,${titleSql} FROM admins WHERE slug=?`).get(slug);
  if (!row) throw new RequestError(404, "Календарь не найден");
  return row as Omit<CalendarData, "slots"> & { id: number };
}

export function calendar(db: DatabaseSync, slug: string, now = Date.now()): CalendarData {
  const { id, ...info } = calendarInfo(db, slug);
  const hours = week(db, id);
  const taken = counts(db, id, now);
  const slots = [];
  const end = endExclusive(now);
  for (let t = (Math.floor(now / hourMs) + 1) * hourMs; t < end; t += hourMs) {
    if (!matches(hours, t)) continue;
    const start = new Date(t).toISOString();
    slots.push({ start, remaining: info.capacity - (taken.get(start) ?? 0) });
  }
  return { ...info, slots };
}

// Called after BEGIN IMMEDIATE. Do not use a caller-provided client ID, title or capacity.
export function book(db: DatabaseSync, data: z.infer<typeof bookingInput>) {
  const { slug, start, phone, firstName, lastName } = data;
  const { id, title, capacity } = calendarInfo(db, slug);
  const t = Date.parse(start);
  const now = Date.now();
  if (!Number.isFinite(t) || t <= now || t >= endExclusive(now) ||
      new Date(t).toISOString() !== start || !matches(week(db, id), t)) {
    throw new RequestError(409, "Время недоступно. Выберите другой сеанс", "start");
  }

  const client = db.prepare(`
    INSERT INTO clients(first_name,last_name,phone) VALUES(?,?,?)
    ON CONFLICT(phone) DO UPDATE SET first_name=excluded.first_name,last_name=excluded.last_name
    RETURNING id`).get(firstName, lastName, phone);
  const clientId = Number(client!.id);
  const usage = db.prepare(`
    SELECT count(*) AS seats, max(client_id=?) AS duplicate FROM bookings
    WHERE admin_id=? AND start=? AND cancelled_at IS NULL`).get(clientId, id, start)!;
  if (usage.duplicate) throw new RequestError(409, "Вы уже записаны на это время", "start");
  if (Number(usage.seats) >= capacity) {
    throw new RequestError(409, "Последнее место уже заняли. Выберите другое время", "start");
  }
  const result = db.prepare("INSERT INTO bookings(admin_id,client_id,start) VALUES(?,?,?)").run(id, clientId, start);
  const bookingId = Number(result.lastInsertRowid);
  const eventId = enqueue(db, { bookingId, calendarId: id, clientId, start });
  const booking: Booking = { id: bookingId, title, slug, start, cancelled: false };
  return { booking, eventId, clientId };
}

export function bookings(db: DatabaseSync, clientId: number): Booking[] {
  return db.prepare(`
    SELECT b.id, ${titleSql}, a.slug, b.start, b.cancelled_at IS NOT NULL AS cancelled
    FROM bookings b JOIN admins a ON b.admin_id=a.id
    WHERE b.client_id=? ORDER BY b.start,b.id DESC`).all(clientId)
    .map(row => ({ ...row, cancelled: Boolean(row.cancelled) }) as Booking);
}

export function cancel(db: DatabaseSync, clientId: number, id: number) {
  const row = db.prepare("SELECT start,cancelled_at FROM bookings WHERE id=? AND client_id=?").get(id, clientId);
  if (!row) throw new RequestError(404, "Запись не найдена");
  if (row.cancelled_at !== null) return;
  const now = Date.now();
  if (Date.parse(String(row.start)) <= now) throw new RequestError(409, "Сеанс уже начался");
  db.prepare("UPDATE bookings SET cancelled_at=? WHERE id=? AND client_id=? AND cancelled_at IS NULL")
    .run(now, id, clientId);
}
