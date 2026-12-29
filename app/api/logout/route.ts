import type { NextRequest } from "next/server";
import { roleInput } from "@/server/auth";
import { withSession, write } from "@/server/http";

export function POST(req: NextRequest) {
  return write(req, (db, body) => {
    return withSession(db, req, roleInput.parse(body).role, null, { ok: true });
  });
}
