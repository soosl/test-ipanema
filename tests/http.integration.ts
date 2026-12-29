import { promisify } from "node:util";
import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createServer } from "node:http";
import { once } from "node:events";
import { execFile } from "node:child_process";
import { fixture, freePort } from "./fixture";
import type { Admin, Booking, CalendarData } from "../contracts";

function session(url: string) {
  let cookie = "";
  return async function request<T = unknown>(
    path: string,
    body?: object,
    expected?: number,
  ): Promise<T> {
    const response = await fetch(url + "/api/" + path, {
      headers: { cookie, "Content-Type": "application/json" },
      method: body ? "POST" : "GET",
      body: JSON.stringify(body),
    });
    if (expected) assert.equal(response.status, expected, path);
    else assert.ok(response.ok, path + " HTTP " + response.status);
    const header = response.headers.get("set-cookie");
    if (header) {
      assert.match(header, /HttpOnly/i);
      assert.match(header, /SameSite/i);
      cookie = header.split(";")[0];
    }
    return response.json();
  };
}

const person = (id: number) => ({
  firstName: "Тест",
  lastName: "Демо",
  phone: "+7000000" + String(id).padStart(4, "0"),
  code: "0000",
});
const hours = Array.from({ length: 7 }, () => [0, 9, 14, 23]);

test("two production processes, one SQLite file, real webhook and restart", async (t) => {
  const f = fixture();
  t.after(f.close);
  let fail = false;
  let hold = false;
  const arrived = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const received: string[] = [];
  const port = await freePort();
  const webhook = "http://127.0.0.1:" + port;
  const receiver = createServer(async (req, res) => {
    let payload = "";
    for await (const part of req) payload += part;
    received.push(JSON.parse(payload).eventId);
    if (hold) {
      arrived.resolve();
      await release.promise;
    }
    res.writeHead(fail ? 500 : 204).end();
  }).listen(port, "127.0.0.1");
  await once(receiver, "listening");
  t.after(() => {
    receiver.close();
  });
  const first = await f.start(webhook);
  async function setup(id: number, group: boolean) {
    const admin = session(first.url);
    const profile = await admin<Admin>("register", {
      ...person(id),
      ...(group ? { business: "Студия" } : {}),
    });
    return (
      await admin<Admin>("schedule", {
        expectedAdminId: profile.id,
        scheduleVersion: profile.scheduleVersion,
        hours,
        mode: group ? "group" : "individual",
        capacity: group ? 2 : 1,
      })
    ).slug!;
  }
  const solo = await setup(1, false);
  const group = await setup(2, true);
  assert.ok(solo && group && solo !== group);
  await first.stop();
  const a = await f.start(webhook);
  const b = await f.start(webhook);
  const db = new DatabaseSync(f.dbPath);
  t.after(() => db.close());
  const calendar = (slug: string) => session(b.url)<CalendarData>("calendar/" + slug);
  const start = (await calendar(solo)).slots[4].start;
  const input = { slug: solo, expectedMode: "individual", start, ...person(1) };
  const client = session(a.url);
  await client("book", { ...input, code: "1234" }, 400);
  await client("book", { ...input, start: start.replace(":00:00.", ":17:00.") }, 409);
  assert.equal(db.prepare("SELECT count(*) n FROM outbox").get()?.n, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM bookings").get()?.n, 0);
  const booking = await client<Booking>("book", input);
  await client("admin", undefined, 401);
  await client("book", input, 409);
  await session(b.url)("book", { ...input, ...person(3) }, 409);
  const other = await client<Booking>("book", { ...input, slug: group, expectedMode: "group" });
  await client("logout", { role: "client" });
  await client("bookings", undefined, 401);
  await client("login", { role: "client", phone: "8 (000) 000-00-01", code: "0000" });
  const mine = () => client<Booking[]>("bookings");
  assert.deepEqual((await mine()).map((x) => x.id).sort(), [booking.id, other.id].sort());
  const contenders = Array.from({ length: 10 }, (_, i) => session(i % 2 ? a.url : b.url));
  const results = await Promise.all(
    contenders.map(async (request, i) => {
      const response = await fetch((i % 2 ? a.url : b.url) + "/api/book", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, slug: group, expectedMode: "group", ...person(i + 10) }),
      });
      if (response.ok) await request("login", { role: "client", ...person(i + 10) });
      else assert.equal(response.status, 409);
      return response.ok;
    }),
  );
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(
    db
      .prepare("SELECT count(*) n FROM bookings WHERE admin_id=2 AND start=? AND cancelled_at IS NULL")
      .get(start)?.n,
    2,
  );
  const stranger = contenders[results.indexOf(true)];
  assert.equal((await stranger<Booking[]>("bookings")).length, 1);
  await stranger("cancel", { id: booking.id }, 404);
  assert.equal(received.length, 3);
  for (const id of [other.id, other.id, booking.id]) await client("cancel", { id });
  for (const slug of [solo, group])
    assert.equal((await calendar(slug)).slots.find((s) => s.start === start)?.remaining, 1);
  await stranger("book", { ...input, slug: group, expectedMode: "group", ...person(50) });
  fail = true;
  const again = await client<Booking>("book", input);
  assert.ok((await mine()).some((x) => x.id === again.id && !x.cancelled));
  const event = () => db.prepare("SELECT * FROM outbox WHERE booking_id=?").get(again.id)!;
  assert.equal(event().status, "failed");
  assert.equal(event().last_error, "HTTP 500");
  assert.equal(received.at(-1), event().event_id);
  fail = false;
  await promisify(execFile)(process.execPath, ["--import", "tsx", "scripts/retry.ts"], {
    env: { ...process.env, DB_PATH: f.dbPath, WEBHOOK_URL: webhook },
  });
  assert.equal(event().status, "sent");
  assert.equal(received.at(-1), event().event_id);
  assert.equal(received.length, 6);

  const soloStart = (await calendar(solo)).slots[10].start;
  const race = await Promise.all(
    [a, b].map(({ url }, i) =>
      fetch(url + "/api/book", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, ...person(80 + i), start: soloStart }),
      }),
    ),
  );
  assert.deepEqual(race.map((response) => response.status).sort(), [200, 409]);
  // A delayed response must not restore a session logged out in another tab.
  hold = true;
  const next = (await calendar(solo)).slots[8].start;
  const pending = client("book", { ...input, start: next });
  await Promise.race([arrived.promise, pending.then(() => assert.fail("missing webhook"))]);
  await client("logout", { role: "client" });
  release.resolve();
  await pending;
  await client("bookings", undefined, 401);
});
