import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { Admin, CalendarData, Schedule, ScheduleUpdate } from "../contracts";
import { RequestError } from "./errors";

const hourMs = 3_600_000;
const dayMs = 24 * hourMs;
const moscow = 3 * hourMs; // UTC+3 year round for this demo
export const endExclusive = (now: number) => (Math.floor((now + moscow) / dayMs) + 30) * dayMs - moscow;

export function matches(hours: number[][], start: number) {
  const local = new Date(start + moscow);
  return start % hourMs === 0 && hours[(local.getUTCDay() + 6) % 7].includes(local.getUTCHours());
}

export const scheduleInput = z.object({
  expectedAdminId: z.number({ error: "Обновите страницу перед сохранением" }).int().positive(),
  scheduleVersion: z.number({ error: "Обновите расписание перед сохранением" }).int().nonnegative(),
  hours: z
    .array(z.array(z.number().int().min(0).max(23)).max(24))
    .length(7)
    .refine((days) => days.some((day) => day.length), "Выберите хотя бы один рабочий час")
    .transform((days) => days.map((day) => [...new Set(day)])),
  mode: z.enum(["individual", "group"]),
  capacity: z.number().int().positive().max(2147483647),
});

export function week(db: DatabaseSync, id: number) {
  const hours = Array.from({ length: 7 }, (): number[] => []);
  for (const row of db
    .prepare("SELECT weekday,hour FROM hours WHERE admin_id=? ORDER BY hour")
    .all(id)) {
    hours[Number(row.weekday)].push(Number(row.hour));
  }
  return hours;
}

export function adminProfile(db: DatabaseSync, id: number): Admin {
  const { mode, capacity, ...profile } = db
    .prepare(
      `
    SELECT id, first_name AS firstName, last_name AS lastName, phone, business, slug, schedule_version AS scheduleVersion, mode, capacity
    FROM admins WHERE id=?`,
    )
    .get(id) as Omit<Admin, "schedule"> & Pick<Schedule, "mode" | "capacity">;
  return { ...profile, schedule: mode ? { mode, capacity, hours: week(db, id) } : null };
}

function counts(db: DatabaseSync, id: number, now: number) {
  const rows = db
    .prepare(
      `
    SELECT start,count(*) AS seats FROM bookings
    WHERE admin_id=? AND cancelled_at IS NULL AND start>? GROUP BY start
  `,
    )
    .all(id, new Date(now).toISOString());
  return new Map(rows.map((row) => [String(row.start), Number(row.seats)]));
}

export function saveSchedule(db: DatabaseSync, id: number, schedule: ScheduleUpdate) {
  const { mode, hours, scheduleVersion } = schedule;
  // Only the session supplies the owner. The editor ID is a precondition, never a lookup key.
  if (schedule.expectedAdminId !== id) {
    throw new RequestError(
      409,
      "Аккаунт изменился в другой вкладке. Обновите страницу перед сохранением.",
      "expectedAdminId",
    );
  }
  const previous = db.prepare("SELECT mode, schedule_version FROM admins WHERE id=?").get(id)!;
  // BEGIN IMMEDIATE serializes the version check and the replacement of all seven days.
  if (previous.schedule_version !== scheduleVersion) {
    throw new RequestError(
      409,
      "Расписание уже изменено. Загрузите актуальную версию.",
      "scheduleVersion",
    );
  }
  const future = counts(db, id, Date.now());
  if (previous.mode !== mode && future.size) {
    throw new RequestError(
      409,
      "Нельзя менять формат, пока есть предстоящие записи. Измените формат после начала или отмены всех предстоящих визитов.",
      "mode",
    );
  }
  const capacity = mode === "individual" ? 1 : schedule.capacity;
  for (const [start, seats] of future) {
    if (!matches(hours, Date.parse(start)) || seats > capacity) {
      const time = new Date(start).toLocaleString("ru-RU", {
        timeZone: "Europe/Moscow",
        dateStyle: "short",
        timeStyle: "short",
      });
      throw new RequestError(
        409,
        `На ${time} (МСК) уже есть записи. Сохраните этот час и оставьте минимум мест: ${seats}.`,
      );
    }
  }
  db.prepare(
    "UPDATE admins SET schedule_version=schedule_version+1, mode=?,capacity=?,slug=coalesce(slug,?) WHERE id=?",
  ).run(mode, capacity, randomUUID(), id);
  db.prepare("DELETE FROM hours WHERE admin_id=?").run(id);
  const insert = db.prepare("INSERT INTO hours(admin_id,weekday,hour) VALUES(?,?,?)");
  hours.forEach((day, index) => day.forEach((hour) => insert.run(id, index, hour)));
  return adminProfile(db, id);
}

export const titleSql = "coalesce(nullif(business,''),first_name || ' ' || last_name) AS title";
export function calendarInfo(db: DatabaseSync, slug: string) {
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
