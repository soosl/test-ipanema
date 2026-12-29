import type { NextRequest } from "next/server";
import { adminProfile } from "@/server/calendar";
import { json, owner, read } from "@/server/http";

export function GET(req: NextRequest) {
  return read((db) => json(adminProfile(db, owner(db, req, "admin"))));
}
