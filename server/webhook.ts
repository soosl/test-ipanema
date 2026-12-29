import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

type BookingInfo = {
  bookingId: number;
  calendarId: number;
  clientId: number;
  start: string;
};

// Called inside the booking transaction. Retries reuse these exact bytes.
export function enqueue(db: DatabaseSync, booking: BookingInfo): string {
  const eventId = randomUUID();
  const payload = JSON.stringify({
    type: "booking.created",
    eventId,
    occurredAt: new Date().toISOString(),
    bookingId: booking.bookingId,
    calendarId: booking.calendarId,
    clientId: booking.clientId,
    start: booking.start,
    durationMinutes: 60,
  });
  db.prepare("INSERT INTO outbox(event_id, booking_id, payload) VALUES (?, ?, ?)").run(
    eventId,
    booking.bookingId,
    payload,
  );
  return eventId;
}

async function post(payload: string): Promise<string | null> {
  const url = process.env.WEBHOOK_URL || `http://127.0.0.1:${process.env.PORT || 3000}/api/webhook`;
  const signal = AbortSignal.timeout(2500);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
      redirect: "manual",
      signal,
    });
    await response.body?.cancel();
    return response.ok ? null : `HTTP ${response.status}`;
  } catch {
    return signal.aborted ? "timeout" : "connection failed";
  }
}

// After commit, even failure to persist the delivery result must not fail booking.
export async function deliver(db: DatabaseSync, eventId: string): Promise<boolean> {
  try {
    const row = db.prepare("SELECT payload, status FROM outbox WHERE event_id = ?").get(eventId);
    if (!row) return false;
    if (row.status === "sent") return true;
    const error = await post(String(row.payload));
    // An overlapping failed retry must never demote a successful delivery.
    db.prepare(
      `
      UPDATE outbox SET attempts = attempts + 1,
        status = CASE WHEN status = 'sent' THEN status ELSE ? END,
        last_error = CASE WHEN status = 'sent' THEN NULL ELSE ? END
      WHERE event_id = ?
    `,
    ).run(error ? "failed" : "sent", error, eventId);
    if (error) console.warn(`[webhook:failed] eventId=${eventId} reason=${error}`);
    return !error;
  } catch {
    console.warn(`[webhook:failed] eventId=${eventId} reason=outbox unavailable`);
    return false;
  }
}
