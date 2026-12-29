import type { NextRequest } from "next/server";
import { activeOwner } from "@/server/auth";
import { book, bookingInput } from "@/server/bookings";
import { current, json, withSession, write } from "@/server/http";
import { deliver } from "@/server/webhook";

export async function POST(req: NextRequest) {
  let send: (() => Promise<boolean>) | undefined;
  const response = await write(req, (db, body) => {
    const { booking, clientId, eventId } = book(db, bookingInput.parse(body));
    send = () => deliver(db, eventId);
    // A delayed webhook must not sign a returning client back in after logout.
    if (activeOwner(db, "client", current(req, "client")) === clientId) return json(booking);
    return withSession(db, req, "client", clientId, booking);
  });
  if (response.ok) await send?.();
  return response;
}
