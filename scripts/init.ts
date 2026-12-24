import { getDb } from "../server/db";

const db = getDb();
console.log("SQLite готова", db.location());
db.close();
