import { createHash, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { Person, Role } from "../contracts";

export class RequestError extends Error {
  constructor(readonly status: number, message: string, readonly field?: string) {
    super(message);
  }
}

// Synchronous callback only. All availability reads must follow the write lock.
export function transaction<T>(db: DatabaseSync, mode: "read" | "write", operation: () => T): T {
  db.exec(mode === "write" ? "BEGIN IMMEDIATE" : "BEGIN");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

const phone = z.string().trim().max(60)
  .regex(/^\+?[\d ().-]+$/, "Проверьте формат номера телефона")
  .transform(value => {
    let digits = value.replace(/\D/g, "");
    if (!value.startsWith("+")) {
      if (/^8\d{10}$/.test(digits)) digits = "7" + digits.slice(1);
      else if (digits.length === 10) digits = "7" + digits;
    }
    return "+" + digits;
  })
  .pipe(z.string().regex(/^\+[1-9]\d{9,14}$/, "Укажите номер с кодом страны, от 10 до 15 цифр"));

const name = z.string().trim().min(1, "Заполните поле").max(80, "Максимум 80 символов");
const code = z.literal("0000", { error: "Неверный код. Для демо введите 0000" });
export const roleInput = z.object({ role: z.enum(["admin", "client"]) });
export const loginInput = roleInput.extend({ phone, code });
export const identity = z.object({ phone, code, firstName: name, lastName: name });
export const registration = identity.extend({
  business: z.string().trim().max(120, "Максимум 120 символов").default("")
});

export function register(db: DatabaseSync, data: z.infer<typeof registration>) {
  if (db.prepare("SELECT id FROM admins WHERE phone = ?").get(data.phone)) {
    throw new RequestError(409, "Номер уже зарегистрирован. Войдите по телефону", "phone");
  }
  const insert = db.prepare("INSERT INTO admins(first_name,last_name,phone,business) VALUES(?,?,?,?)");
  return Number(insert.run(data.firstName, data.lastName, data.phone, data.business).lastInsertRowid);
}

export function findAccount(db: DatabaseSync, role: Role, phone: string) {
  const sql = role === "admin" ? "SELECT id FROM admins WHERE phone=?" : "SELECT id FROM clients WHERE phone=?";
  const row = db.prepare(sql).get(phone);
  if (!row) throw new RequestError(404, role === "admin"
    ? "Номер не найден. Сначала зарегистрируйтесь"
    : "Номер не найден. Сначала запишитесь по ссылке специалиста", "phone");
  return Number(row.id);
}

export function clientProfile(db: DatabaseSync, id: number): Person {
  return db.prepare("SELECT first_name AS firstName,last_name AS lastName,phone FROM clients WHERE id=?")
    .get(id) as Person;
}

export const lifetime = 7 * 24 * 60 * 60;
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export function activeOwner(db: DatabaseSync, role: Role, token: string): number | null {
  const session = db.prepare("SELECT admin_id,client_id FROM sessions WHERE token=? AND expires_at>?")
    .get(hash(token), Date.now());
  const id = role === "admin" ? session?.admin_id : session?.client_id;
  return id ? Number(id) : null;
}

export function sessionOwner(db: DatabaseSync, role: Role, token: string): number {
  const id = activeOwner(db, role, token);
  if (!id) throw new RequestError(401, "Войдите по телефону");
  return id;
}

export function revoke(db: DatabaseSync, role: Role, token: string) {
  const column = role === "admin" ? "admin_id" : "client_id";
  db.prepare(`DELETE FROM sessions WHERE token=? AND ${column} IS NOT NULL`).run(hash(token));
}

export function issue(db: DatabaseSync, role: Role, id: number, previous: string) {
  revoke(db, role, previous);
  db.prepare("DELETE FROM sessions WHERE expires_at<=?").run(Date.now());
  const token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO sessions(token,admin_id,client_id,expires_at) VALUES(?,?,?,?)")
    .run(hash(token), role === "admin" ? id : null, role === "client" ? id : null, Date.now() + lifetime * 1000);
  return token;
}
