import { NextRequest, NextResponse } from "next/server";
import type { DatabaseSync } from "node:sqlite";
import { ZodError } from "zod";
import type { Role } from "../contracts";
import { issue, lifetime, revoke, sessionOwner } from "./auth";
import { RequestError } from "./errors";
import { getDb, transaction } from "./db";

const cookieName = (role: Role) => "ipanema_" + role;
export const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

function failure(error: unknown) {
  if (error instanceof RequestError)
    return json({ error: error.message, field: error.field }, error.status);
  if (error instanceof ZodError) {
    const issue = error.issues[0];
    const field = issue.path[0];
    const fallback =
      field === "capacity"
        ? "Укажите целое число мест от 1 до 2147483647"
        : field === "start"
          ? "Проверьте дату и время"
          : "Проверьте данные";
    return json({ error: /[а-яё]/i.test(issue.message) ? issue.message : fallback, field }, 400);
  }
  if (error instanceof Error && "errcode" in error && (error.errcode === 5 || error.errcode === 6)) {
    return json({ error: "Сервис занят. Повторите запрос через несколько секунд" }, 503);
  }
  console.error("[api] internal error");
  return json({ error: "Не удалось выполнить запрос" }, 500);
}

export function current(req: NextRequest, role: Role) {
  return req.cookies.get(cookieName(role))?.value ?? "";
}

export function owner(db: DatabaseSync, req: NextRequest, role: Role) {
  return sessionOwner(db, role, current(req, role));
}

export function withSession(
  db: DatabaseSync,
  req: NextRequest,
  role: Role,
  id: number | null,
  data: unknown,
) {
  const previous = current(req, role);
  if (id === null) revoke(db, role, previous);
  const token = id === null ? "" : issue(db, role, id, previous);
  const response = json(data);
  response.cookies.set(cookieName(role), token, {
    maxAge: token ? lifetime : 0,
    httpOnly: true,
    path: "/",
    sameSite: "lax",
    secure: req.nextUrl.protocol === "https:",
  });
  return response;
}

export function read(operation: (db: DatabaseSync) => NextResponse) {
  try {
    const db = getDb();
    return transaction(db, "read", () => operation(db));
  } catch (error) {
    return failure(error);
  }
}

export async function write(
  req: NextRequest,
  operation: (db: DatabaseSync, body: unknown) => NextResponse,
) {
  try {
    if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      throw new RequestError(415, "Требуется JSON");
    }
    const body: unknown = await req.json().catch(() => {
      throw new RequestError(400, "Некорректный JSON");
    });
    const db = getDb();
    return transaction(db, "write", () => operation(db, body));
  } catch (error) {
    return failure(error);
  }
}
