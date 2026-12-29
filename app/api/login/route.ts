import type { NextRequest } from "next/server";
import { clientProfile, findAccount, loginInput } from "@/server/auth";
import { adminProfile } from "@/server/calendar";
import { withSession, write } from "@/server/http";

export function POST(req: NextRequest) {
  return write(req, (db, body) => {
    const { role, phone } = loginInput.parse(body);
    const id = findAccount(db, role, phone);
    const profile = role === "admin" ? adminProfile(db, id) : clientProfile(db, id);
    return withSession(db, req, role, id, profile);
  });
}
