import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { Booking } from "../contracts";
import { identity } from "./auth";
import { RequestError } from "./errors";
import { calendarInfo, endExclusive, matches, titleSql, week } from "./calendar";
import { enqueue } from "./webhook";

export const bookingInput = identity.extend({
  expectedMode: z.enum(["individual", "group"], { error: "Обновите календарь и выберите время заново" }),
  slug: z.string().min(1).max(64),
  start: z.iso.datetime({ precision: 3 }),
});

export const cancelInput = z.object({ id: z.number().int().positive() });

// Called after BEGIN IMMEDIATE. Do not use a caller-provided client ID, title or capacity.
export function book(db: DatabaseSync, data: z.infer<typeof bookingInput>) {
  const { slug, start, phone, firstName, lastName } = data;
  const { id, title, capacity, mode } = calendarInfo(db, slug);
  if (mode !== data.expectedMode) {
    throw new RequestError(
      409,
      "Формат занятия изменился. Проверьте новые условия и выберите время заново.",
      "expectedMode",
    );
  }
  const t = Date.parse(start);
  const now = Date.now();
  if (
    !Number.isFinite(t) ||
    t <= now ||
    t >= endExclusive(now) ||
    new Date(t).toISOString() !== start ||
    !matches(week(db, id), t)
  ) {
    throw new RequestError(409, "Время недоступно. Выберите другой сеанс", "start");
  }

  const client = db
    .prepare(
      `
    INSERT INTO clients(first_name,last_name,phone) VALUES(?,?,?)
    ON CONFLICT(phone) DO UPDATE SET first_name=excluded.first_name,last_name=excluded.last_name
    RETURNING id`,
    )
    .get(firstName, lastName, phone);
  const clientId = Number(client!.id);
  const usage = db
    .prepare(
      `
    SELECT count(*) AS seats, max(client_id=?) AS duplicate FROM bookings
    WHERE admin_id=? AND start=? AND cancelled_at IS NULL`,
    )
    .get(clientId, id, start)!;
  if (usage.duplicate) throw new RequestError(409, "Вы уже записаны на это время", "start");
  if (Number(usage.seats) >= capacity) {
    throw new RequestError(409, "Последнее место уже заняли. Выберите другое время", "start");
  }
  const result = db
    .prepare("INSERT INTO bookings(admin_id,client_id,start) VALUES(?,?,?)")
    .run(id, clientId, start);
  const bookingId = Number(result.lastInsertRowid);
  const eventId = enqueue(db, { bookingId, calendarId: id, clientId, start });
  const booking: Booking = { id: bookingId, title, slug, start, cancelled: false };
  return { booking, eventId, clientId };
}

export function bookings(db: DatabaseSync, clientId: number): Booking[] {
  return db
    .prepare(
      `
    SELECT b.id, ${titleSql}, a.slug, b.start, b.cancelled_at IS NOT NULL AS cancelled
    FROM bookings b JOIN admins a ON b.admin_id=a.id
    WHERE b.client_id=? ORDER BY b.start,b.id DESC`,
    )
    .all(clientId)
    .map((row) => ({ ...row, cancelled: Boolean(row.cancelled) }) as Booking);
}

export function cancel(db: DatabaseSync, clientId: number, id: number) {
  const row = db
    .prepare("SELECT start,cancelled_at FROM bookings WHERE id=? AND client_id=?")
    .get(id, clientId);
  if (!row) throw new RequestError(404, "Запись не найдена");
  if (row.cancelled_at !== null) return;
  const now = Date.now();
  if (Date.parse(String(row.start)) <= now) throw new RequestError(409, "Сеанс уже начался");
  db.prepare(
    "UPDATE bookings SET cancelled_at=? WHERE id=? AND client_id=? AND cancelled_at IS NULL",
  ).run(now, id, clientId);
}
