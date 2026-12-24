import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import type { Role } from "../../../contracts";
import {
  activeOwner, clientProfile, findAccount, issue, lifetime, loginInput, register, registration,
  RequestError, revoke, roleInput, sessionOwner, transaction
} from "../../../server/auth";
import {
  adminProfile, book, bookingInput, bookings, calendar, cancel, cancelInput, saveSchedule, scheduleInput
} from "../../../server/calendar";
import { getDb } from "../../../server/db";
import { deliver } from "../../../server/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const cookieName = (role: Role) => "ipanema_" + role;
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

function failure(error: unknown) {
  if (error instanceof RequestError) return json({ error: error.message, field: error.field }, error.status);
  if (error instanceof ZodError) {
    const issue = error.issues[0];
    const field = issue.path[0];
    const fallback = field === "capacity" ? "Укажите целое число мест от 1 до 2147483647"
      : field === "start" ? "Проверьте дату и время" : "Проверьте данные";
    return json({ error: /[а-яё]/i.test(issue.message) ? issue.message : fallback, field }, 400);
  }
  if (error instanceof Error && "errcode" in error && (error.errcode === 5 || error.errcode === 6)) {
    return json({ error: "Сервис занят. Повторите запрос через несколько секунд" }, 503);
  }
  console.error("[api] internal error");
  return json({ error: "Не удалось выполнить запрос" }, 500);
}

export function GET(req: NextRequest) {
  try {
    const path = req.nextUrl.pathname;
    const db = getDb();
    const owner = (role: Role) => sessionOwner(db, role, req.cookies.get(cookieName(role))?.value ?? "");
    return transaction(db, "read", () => {
      if (path === "/api/admin") return json(adminProfile(db, owner("admin")));
      if (path === "/api/client") return json(clientProfile(db, owner("client")));
      if (path === "/api/bookings") return json(bookings(db, owner("client")));
      if (path.startsWith("/api/calendar/")) return json(calendar(db, path.slice("/api/calendar/".length)));
      throw new RequestError(404, "Страница не найдена");
    });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      throw new RequestError(415, "Требуется JSON");
    }
    const body: unknown = await req.json().catch(() => { throw new RequestError(400, "Некорректный JSON"); });
    const db = getDb();
    const current = (role: Role) => req.cookies.get(cookieName(role))?.value ?? "";
    function withSession(role: Role, id: number | null, data: unknown) {
      if (id === null) revoke(db, role, current(role));
      const token = id === null ? "" : issue(db, role, id, current(role));
      const response = json(data);
      response.cookies.set(cookieName(role), token, {
        maxAge: token ? lifetime : 0, httpOnly: true, path: "/", sameSite: "lax",
        secure: req.nextUrl.protocol === "https:"
      });
      return response;
    }
    let eventId: string | undefined;
    const response = transaction(db, "write", () => {
      switch (req.nextUrl.pathname) {
        case "/api/register": {
          const id = register(db, registration.parse(body));
          return withSession("admin", id, adminProfile(db, id));
        }
        case "/api/login": {
          const { role, phone } = loginInput.parse(body);
          const id = findAccount(db, role, phone);
          return withSession(role, id, role === "admin" ? adminProfile(db, id) : clientProfile(db, id));
        }
        case "/api/logout":
          return withSession(roleInput.parse(body).role, null, { ok: true });
        case "/api/schedule": {
          const id = sessionOwner(db, "admin", current("admin"));
          return json(saveSchedule(db, id, scheduleInput.parse(body)));
        }
        case "/api/book": {
          const result = book(db, bookingInput.parse(body));
          eventId = result.eventId;
          // A delayed webhook response must not sign this client back in after logout.
          if (activeOwner(db, "client", current("client")) === result.clientId) return json(result.booking);
          return withSession("client", result.clientId, result.booking);
        }
        case "/api/cancel": {
          const id = sessionOwner(db, "client", current("client"));
          cancel(db, id, cancelInput.parse(body).id);
          return json({ ok: true });
        }
        default:
          throw new RequestError(404, "Страница не найдена");
      }
    });
    if (eventId) await deliver(db, eventId);
    return response;
  } catch (error) {
    return failure(error);
  }
}
