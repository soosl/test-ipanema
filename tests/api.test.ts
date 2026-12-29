import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Worker } from "node:worker_threads";
import { NextRequest } from "next/server";
import { GET as admin } from "../app/api/admin/route";
import { GET as bookings } from "../app/api/bookings/route";
import { GET as publicCalendar } from "../app/api/calendar/[slug]/route";
import { POST as register } from "../app/api/register/route";
import { POST as login } from "../app/api/login/route";
import { POST as logout } from "../app/api/logout/route";
import { POST as save } from "../app/api/schedule/route";
import { POST as book } from "../app/api/book/route";
import { POST as cancel } from "../app/api/cancel/route";
import type { CalendarData } from "../contracts";
import { calendar } from "../server/calendar";
import { getDb } from "../server/db";

const dir = mkdtempSync(join(tmpdir(), "ipanema-api-"));
process.env.DB_PATH = join(dir, "test.sqlite");
process.env.WEBHOOK_URL = "http://127.0.0.1:1"; // fetch rejects blocked port
const db = getDb();
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const reads = { admin, bookings };
const writes = { register, login, logout, schedule: save, book, cancel };
async function slots(slug: string): Promise<CalendarData> {
  const response = await publicCalendar(new NextRequest("http://localhost/api/calendar/" + slug), {
    params: Promise.resolve({ slug }),
  });
  return response.json();
}
function get(path: keyof typeof reads, cookie = "") {
  return reads[path](new NextRequest("http://localhost/api/" + path, { headers: { cookie } }));
}
function post(path: keyof typeof writes, body: unknown, cookie = "") {
  return writes[path](
    new NextRequest("http://localhost/api/" + path, {
      method: "POST",
      headers: { cookie, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}
function session(response: Response) {
  assert.equal(response.status, 200);
  const header = response.headers.get("set-cookie")!;
  assert.match(header, /HttpOnly/i);
  assert.match(header, /SameSite=lax/i);
  return header.split(";")[0];
}
const person = { firstName: "Демо", lastName: "Тест", phone: "+70000000001", code: "0000" };
const defaultSchedule = {
  scheduleVersion: 1,
  hours: Array.from({ length: 7 }, () => [0, 10]),
  mode: "individual",
  capacity: 5,
};

async function setup(phone: string, mode = "individual") {
  const registration = await post("register", { ...person, phone });
  const admin = session(registration);
  const schedule = { ...defaultSchedule, expectedAdminId: (await registration.json()).id, mode };
  const response = await post("schedule", { ...schedule, scheduleVersion: 0, mode, capacity: 2 }, admin);
  const { slug } = await response.json();
  const data: CalendarData = await slots(slug);
  return {
    admin,
    schedule,
    slug,
    data,
    input: { ...person, expectedMode: mode, slug, start: data.slots[3].start },
  };
}

test("Invalid attempts leave no clients, bookings or events. Moscow midnight belongs to the next day", async () => {
  const { slug, input, data } = await setup("+70000000010");
  assert.equal(data.title, "Демо Тест");
  assert.equal(data.capacity, 1);
  const now = Date.parse("2026-12-27T20:59:59.999Z");
  const slots = calendar(db, slug, now).slots;
  assert.equal(slots[0].start, "2026-12-27T21:00:00.000Z");
  assert.equal(slots.length, 58);
  assert.equal(calendar(db, slug, now + 1).slots.length, 59);
  assert.equal((await post("book", { ...input, code: "1234" })).status, 400);
  const t = Date.parse(input.start);
  for (const time of [t + 60_000, t + 3_600_000, t + 31 * 86_400_000, Date.now() - 86_400_000]) {
    assert.equal((await post("book", { ...input, start: new Date(time).toISOString() })).status, 409);
  }
  for (const table of ["bookings", "clients", "outbox"]) {
    assert.equal(db.prepare("SELECT count(*) AS n FROM " + table).get()?.n, 0);
  }
});

test("Session roles, normalized phone, ownership, duplicate and idempotent cancellation", async () => {
  const { schedule, admin, slug, input } = await setup(person.phone);
  const response = await post("book", input);
  const client = session(response);
  const { id } = await response.json();
  assert.equal(get("admin", client.replace("ipanema_client", "ipanema_admin")).status, 401);
  assert.equal((await post("schedule", schedule, client)).status, 401);
  assert.equal((await post("book", input)).status, 409);
  const other = session(
    await post("book", {
      ...input,
      phone: "+70000000002",
      start: (await slots(slug)).slots[4].start,
    }),
  );
  assert.equal((await post("cancel", { id }, other)).status, 404);
  assert.equal((await post("book", { ...input, phone: "+70000000002" })).status, 409);
  assert.equal(
    (await post("schedule", { ...schedule, hours: schedule.hours.map(() => [12]) }, admin)).status,
    409,
  );
  assert.equal((await post("logout", { role: "client" }, client)).status, 200);
  assert.equal(get("bookings", client).status, 401);
  const again = session(
    await post("login", { role: "client", phone: "8 (000) 000-00-01", code: "0000" }),
  );
  assert.deepEqual(
    (await get("bookings", again).json()).map((b: { id: number }) => b.id),
    [id],
  );
  assert.equal((await post("cancel", { id }, again)).status, 200);
  assert.equal((await slots(slug)).slots.find((slot) => slot.start === input.start)?.remaining, 1);
  assert.equal((await post("book", input, again)).status, 200);
  assert.equal((await post("cancel", { id }, again)).status, 200);
  assert.equal((await slots(slug)).slots.find((slot) => slot.start === input.start)?.remaining, 0);
  assert.equal((await post("schedule", schedule, admin)).status, 200);
  assert.equal((await get("admin", admin).json()).slug, slug);
});

test("Four independent SQLite connections race for the last group seat", async () => {
  const { schedule, input, admin, slug } = await setup("+70000000011", "group");
  assert.equal((await post("book", input)).status, 200);
  const workers = Array.from(
    { length: 4 },
    (_, i) =>
      new Worker(
        'require("tsx/cjs/api").require("./booking-worker.ts", require("node:worker_threads").workerData.source)',
        { eval: true, workerData: { source: import.meta.url, ...input, phone: "+7000000002" + i } },
      ),
  );
  try {
    await Promise.all(workers.map((worker) => once(worker, "message")));
    const statuses = await Promise.all(
      workers.map(async (worker) => {
        const result = once(worker, "message");
        worker.postMessage("go");
        return (await result)[0];
      }),
    );
    assert.deepEqual(statuses.sort(), [200, 409, 409, 409]);
    const row = db
      .prepare(
        `
      SELECT count(*) AS n, count(o.event_id) AS events FROM bookings b
      JOIN admins a ON a.id=b.admin_id LEFT JOIN outbox o ON o.booking_id=b.id
      WHERE a.slug=? AND b.start=? AND b.cancelled_at IS NULL
    `,
      )
      .get(slug, input.start);
    assert.equal(row?.n, 2);
    assert.equal(row?.events, 2);
    assert.equal(
      (await post("schedule", { ...schedule, mode: "group", capacity: 1 }, admin)).status,
      409,
    );
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()));
  }
});

test("Delayed webhook cannot restore a logged-out returning client", async (t) => {
  const { input, data } = await setup("+70000000012");
  const cookie = session(await post("book", { ...input, start: data.slots[5].start }));
  const started = Promise.withResolvers<void>();
  const delivery = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", () => {
    started.resolve();
    return delivery.promise;
  });
  const booking = post("book", input, cookie);
  await started.promise;
  assert.equal(get("bookings", cookie).status, 200);
  assert.equal((await post("logout", { role: "client" }, cookie)).status, 200);
  delivery.resolve(new Response(null, { status: 204 }));
  const response = await booking;
  assert.equal(response.status, 200);
  assert.equal(response.headers.has("set-cookie"), false);
  assert.equal(get("bookings", cookie).status, 401);
});

test("Обе смены формата запрещены до отмены последней будущей записи", async () => {
  for (const [phone, mode, next] of [
    ["+70000000021", "individual", "group"],
    ["+70000000022", "group", "individual"],
  ]) {
    const { schedule, admin, input, slug } = await setup(phone, mode);
    const booking = await post("book", input);
    const cookie = session(booking);
    const update = { ...schedule, mode: next };
    const conflict = await post("schedule", update, admin);
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).field, "mode");
    assert.equal((await slots(slug)).mode, mode);
    assert.equal((await post("cancel", { id: (await booking.json()).id }, cookie)).status, 200);
    assert.equal((await post("schedule", update, admin)).status, 200);
    assert.equal((await slots(slug)).mode, next);
  }
});

test("Устаревшие правки не перезаписывают сохранённую неделю", async () => {
  const { schedule, admin, slug } = await setup("+70000000023");
  const hours = schedule.hours.map(() => [15]);
  const first = await post("schedule", { ...schedule, hours }, admin);
  assert.equal((await first.json()).scheduleVersion, 2);
  const stale = await post("schedule", schedule, admin);
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).field, "scheduleVersion");
  const profile = await get("admin", admin).json();
  assert.deepEqual(profile.schedule.hours, hours);
  assert.equal(profile.slug, slug);
  assert.equal(profile.scheduleVersion, 2);
  assert.equal((await post("schedule", { ...schedule, scheduleVersion: undefined }, admin)).status, 400);
});

test("Пустая неделя отклоняется, сессия истекает, календарь не раскрывает данные клиентов", async () => {
  const { schedule, admin, slug, input, data } = await setup("+70000000024");
  assert.equal(
    (await post("schedule", { ...schedule, hours: schedule.hours.map(() => []) }, admin)).status,
    400,
  );
  const cookie = session(await post("book", input));
  db.prepare("UPDATE sessions SET expires_at=0 WHERE client_id IS NOT NULL").run();
  assert.equal(get("bookings", cookie).status, 401);
  const result = await slots(slug);
  assert.deepEqual(result, {
    ...data,
    slots: data.slots.map((slot) => (slot.start === input.start ? { ...slot, remaining: 0 } : slot)),
  });
});

test("Занятая база возвращает 503 и принимает повтор после освобождения", async () => {
  const writer = new DatabaseSync(process.env.DB_PATH!);
  db.exec("PRAGMA busy_timeout=10");
  writer.exec("BEGIN IMMEDIATE");
  const input = { ...person, phone: "+70000000025" };
  try {
    assert.equal((await post("register", input)).status, 503);
  } finally {
    writer.exec("ROLLBACK");
    writer.close();
    db.exec("PRAGMA busy_timeout=5000");
  }
  assert.equal((await post("register", input)).status, 200);
});

test("Смена аккаунта при совпадении версий не переносит черновик в чужой календарь", async () => {
  const a = await setup("+70000000031");
  const b = await setup("+70000000032");
  const before = await get("admin", b.admin).json();
  assert.equal(a.schedule.scheduleVersion, before.scheduleVersion);
  const draft = { ...a.schedule, hours: a.schedule.hours.map(() => [16]) };
  const response = await post("schedule", draft, b.admin);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).field, "expectedAdminId");
  assert.deepEqual(await get("admin", b.admin).json(), before);
  assert.equal((await post("schedule", { ...draft, expectedAdminId: undefined }, b.admin)).status, 400);
  assert.equal((await post("schedule", draft, a.admin)).status, 200);
});

test("Смена формата до подтверждения требует повторного выбора без создания брони или события", async () => {
  for (const [phone, from, to] of [
    ["+70000000033", "individual", "group"],
    ["+70000000034", "group", "individual"],
  ]) {
    const { admin, schedule, input } = await setup(phone, from);
    const count = () =>
      db
        .prepare(
          "SELECT (SELECT COUNT(*) FROM bookings) AS bookings, (SELECT COUNT(*) FROM outbox) AS events",
        )
        .get();
    const before = count();
    assert.equal((await post("schedule", { ...schedule, mode: to }, admin)).status, 200);
    const conflict = await post("book", input);
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).field, "expectedMode");
    assert.equal(conflict.headers.has("set-cookie"), false);
    assert.equal((await post("book", { ...input, expectedMode: undefined })).status, 400);
    assert.deepEqual(count(), before);
    assert.equal((await post("book", { ...input, expectedMode: to })).status, 200);
  }
});
