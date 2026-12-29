import type { NextRequest } from "next/server";
import { clientProfile } from "@/server/auth";
import { json, owner, read } from "@/server/http";

export function GET(req: NextRequest) {
  return read((db) => json(clientProfile(db, owner(db, req, "client"))));
}
