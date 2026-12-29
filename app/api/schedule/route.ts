import type { NextRequest } from "next/server";
import { saveSchedule, scheduleInput } from "@/server/calendar";
import { json, owner, write } from "@/server/http";

export function POST(req: NextRequest) {
  return write(req, (db, body) => {
    const id = owner(db, req, "admin");
    return json(saveSchedule(db, id, scheduleInput.parse(body)));
  });
}
