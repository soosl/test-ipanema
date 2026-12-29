import { getDb } from "../server/db";
import { deliver } from "../server/webhook";

const db = getDb({ mustExist: true });
const rows = db
  .prepare("SELECT event_id FROM outbox WHERE status IN ('pending','failed') ORDER BY booking_id")
  .all();
let failed = 0;
for (const row of rows) {
  if (!(await deliver(db, String(row.event_id)))) failed++;
}
console.log(`Событий обработано: ${rows.length}, ошибок: ${failed}`);
if (failed) process.exitCode = 1;
