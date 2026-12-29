import type { NextRequest } from "next/server";
import { cancel, cancelInput } from "@/server/bookings";
import { json, owner, write } from "@/server/http";

export function POST(req: NextRequest) {
  return write(req, (db, body) => {
    const id = owner(db, req, "client");
    cancel(db, id, cancelInput.parse(body).id);
    return json({ ok: true });
  });
}
