import type { NextRequest } from "next/server";
import { bookings } from "@/server/bookings";
import { json, owner, read } from "@/server/http";

export function GET(req: NextRequest) {
  return read((db) => json(bookings(db, owner(db, req, "client"))));
}
