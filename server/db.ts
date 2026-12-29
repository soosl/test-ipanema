import { existsSync, lstatSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";

let connection: DatabaseSync | undefined;

// Synchronous callback only. All availability reads must follow the write lock.
export function transaction<T>(
  db: DatabaseSync,
  mode: "read" | "write",
  operation: () => T extends PromiseLike<unknown> ? never : T,
): T {
  db.exec(mode === "write" ? "BEGIN IMMEDIATE" : "BEGIN");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

function databasePath() {
  const volume = process.env.RAILWAY_VOLUME_MOUNT_PATH;
  const file = resolve(process.env.DB_PATH || resolve(volume || "data", "booking.sqlite"));
  if (!volume) {
    if (process.env.RAILWAY_ENVIRONMENT_ID) throw new Error("Не подключён том Railway");
    return file;
  }
  if (!lstatSync(volume, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error("Каталог тома Railway недоступен");
  }

  // Reject escapes before creating any directories or opening a database.
  const parts = relative(volume, file).split(sep);
  if (!parts[0] || parts[0] === "..") {
    throw new Error("DB_PATH должен указывать на файл внутри тома Railway");
  }
  let path = volume;
  for (const part of parts) {
    path = resolve(path, part);
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error("DB_PATH внутри тома Railway не должен содержать символические ссылки");
    }
  }
  return file;
}

export function getDb({ mustExist = false } = {}): DatabaseSync {
  if (connection?.isOpen) return connection;
  const file = databasePath();
  if (mustExist && !existsSync(file))
    throw new Error("База данных не найдена. Проверьте DB_PATH и подключение тома.");
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;");
    const schema = readFileSync(resolve("server/schema.sql"), "utf8");
    transaction(db, "write", () => {
      db.exec(schema);
      // Upgrade databases created before optimistic locking. Check under the same write lock.
      const columns = db.prepare("PRAGMA table_info(admins)").all();
      if (!columns.some((column) => column.name === "schedule_version")) {
        db.exec(
          "ALTER TABLE admins ADD COLUMN schedule_version INTEGER NOT NULL DEFAULT 0 CHECK(schedule_version >= 0)",
        );
      }
    });
    connection = db;
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
