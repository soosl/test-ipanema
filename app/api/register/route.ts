import type { NextRequest } from "next/server";
import { register, registration } from "@/server/auth";
import { adminProfile } from "@/server/calendar";
import { withSession, write } from "@/server/http";

export function POST(req: NextRequest) {
  return write(req, (db, body) => {
    const id = register(db, registration.parse(body));
    return withSession(db, req, "admin", id, adminProfile(db, id));
  });
}
