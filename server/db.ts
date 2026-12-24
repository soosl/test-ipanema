import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

let connection: DatabaseSync | undefined;

export function getDb(): DatabaseSync {
  if (connection?.isOpen) return connection;
  const file = resolve(process.env.DB_PATH || "data/booking.sqlite");
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;");
    db.exec(readFileSync(resolve("server/schema.sql"), "utf8"));
    connection = db;
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
