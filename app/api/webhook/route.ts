import { z } from "zod";

export const runtime = "nodejs";

const event = z
  .object({
    type: z.literal("booking.created"),
    eventId: z.string().uuid(),
    occurredAt: z.string().datetime(),
    bookingId: z.number().int().positive(),
    calendarId: z.number().int().positive(),
    clientId: z.number().int().positive(),
    start: z.string().datetime(),
    durationMinutes: z.literal(60),
  })
  .strict();

export async function POST(request: Request) {
  const result = event.safeParse(await request.json().catch(() => null));
  if (!result.success) return Response.json({ error: "Неверное событие" }, { status: 400 });
  const { eventId, bookingId, occurredAt } = result.data;
  console.info(`[webhook:received] eventId=${eventId} bookingId=${bookingId} occurredAt=${occurredAt}`);
  return new Response(null, { status: 204 });
}
