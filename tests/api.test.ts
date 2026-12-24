import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Worker } from "node:worker_threads";
import { NextRequest } from "next/server";
import { GET, POST } from "../app/api/[...path]/route";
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

function get(path: string, cookie = "") {
  return GET(new NextRequest("http://localhost/api/" + path, { headers: { cookie } }));
}
function post(path: string, body: unknown, cookie = "") {
  return POST(new NextRequest("http://localhost/api/" + path, {
    method: "POST", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify(body)
  }));
}
function session(response: Response) {
  assert.equal(response.status, 200);
  const header = response.headers.get("set-cookie")!;
  assert.match(header, /HttpOnly/i);
  assert.match(header, /SameSite=lax/i);
  return header.split(";")[0];
}
const person = { firstName: "Демо", lastName: "Тест", phone: "+70000000001", code: "0000" };
const schedule = { hours: Array.from({length: 7}, () => [0, 10]), mode: "individual", capacity: 5 };

async function setup(phone: string, mode = "individual") {
  const admin = session(await post("register", { ...person, phone }));
  const response = await post("schedule", { ...schedule, mode, capacity: 2 }, admin);
  const { slug } = await response.json();
  const data: CalendarData = await get("calendar/" + slug).json();
  return { admin, slug, data, input: { ...person, slug, start: data.slots[3].start } };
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
  const { admin, slug, input } = await setup(person.phone);
  const response = await post("book", input);
  const client = session(response);
  const { id } = await response.json();
  assert.equal(get("admin", client.replace("ipanema_client", "ipanema_admin")).status, 401);
  assert.equal((await post("schedule", schedule, client)).status, 401);
  assert.equal((await post("book", input)).status, 409);
  const other = session(await post("book", {
    ...input, phone: "+70000000002", start: (await get("calendar/" + slug).json()).slots[4].start
  }));
  assert.equal((await post("cancel", { id }, other)).status, 404);
  assert.equal((await post("book", { ...input, phone: "+70000000002" })).status, 409);
  assert.equal((await post("schedule", { ...schedule, hours: schedule.hours.map(() => [12]) }, admin)).status, 409);
  assert.equal((await post("logout", { role: "client" }, client)).status, 200);
  assert.equal(get("bookings", client).status, 401);
  const again = session(await post("login", { role: "client", phone: "8 (000) 000-00-01", code: "0000" }));
  assert.deepEqual((await get("bookings", again).json()).map((b: {id:number}) => b.id), [id]);
  assert.equal((await post("cancel", { id }, again)).status, 200);
  assert.equal((await get("calendar/" + slug).json()).slots[3].remaining, 1);
  assert.equal((await post("book", input, again)).status, 200);
  assert.equal((await post("cancel", { id }, again)).status, 200);
  assert.equal((await get("calendar/" + slug).json()).slots[3].remaining, 0);
  assert.equal((await post("schedule", schedule, admin)).status, 200);
  assert.equal((await get("admin", admin).json()).slug, slug);
});

test("Four independent SQLite connections race for the last group seat", async () => {
  const { input, admin, slug } = await setup("+70000000011", "group");
  assert.equal((await post("book", input)).status, 200);
  const workers = Array.from({ length: 4 }, (_, i) => new Worker(
    'require("tsx/cjs/api").require("./booking-worker.ts", require("node:worker_threads").workerData.source)',
    { eval: true, workerData: { source: import.meta.url, ...input, phone: "+7000000002" + i } }
  ));
  try {
    await Promise.all(workers.map(worker => once(worker, "message")));
    const statuses = await Promise.all(workers.map(async worker => {
      const result = once(worker, "message");
      worker.postMessage("go");
      return (await result)[0];
    }));
    assert.deepEqual(statuses.sort(), [200, 409, 409, 409]);
    const row = db.prepare(`
      SELECT count(*) AS n, count(o.event_id) AS events FROM bookings b
      JOIN admins a ON a.id=b.admin_id LEFT JOIN outbox o ON o.booking_id=b.id
      WHERE a.slug=? AND b.start=? AND b.cancelled_at IS NULL
    `).get(slug, input.start);
    assert.equal(row?.n, 2);
    assert.equal(row?.events, 2);
    assert.equal((await post("schedule", schedule, admin)).status, 409);
  } finally {
    await Promise.all(workers.map(worker => worker.terminate()));
  }
});

test("Delayed webhook cannot restore a logged-out returning client", async t => {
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
  delivery.resolve(new Response(null, {status: 204}));
  const response = await booking;
  assert.equal(response.status, 200);
  assert.equal(response.headers.has("set-cookie"), false);
  assert.equal(get("bookings", cookie).status, 401);
});
