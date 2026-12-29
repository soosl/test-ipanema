import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { promisify } from "node:util";
import { POST } from "../app/api/webhook/route";
import { deliver, enqueue } from "../server/webhook";

test("rollback удаляет событие, HTTP 500 сохраняет бронь, CLI повторяет исходный JSON только до успеха", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ipanema-webhook-"));
  const path = join(dir, "test.sqlite");
  const db = new DatabaseSync(path);
  const prev = process.env.WEBHOOK_URL;
  const requests: string[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push(body);
    if (requests.length === 3) return;
    if (requests.length === 1) {
      res.writeHead(500).end();
      return;
    }
    const response = await POST(
      new Request("http://localhost/api/webhook", {
        method: req.method,
        headers: { "Content-Type": req.headers["content-type"] || "" },
        body,
      }),
    );
    res.writeHead(response.status).end();
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
    if (prev === undefined) delete process.env.WEBHOOK_URL;
    else process.env.WEBHOOK_URL = prev;
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  process.env.WEBHOOK_URL = `http://127.0.0.1:${address.port}/api/webhook`;

  db.exec(readFileSync("server/schema.sql", "utf8"));
  db.exec(`
    INSERT INTO admins(id, first_name, last_name, phone) VALUES(1, 'A', 'B', '+79990000001');
    INSERT INTO clients(id, first_name, last_name, phone) VALUES(1, 'C', 'D', '+79990000002');
  `);
  const booking = { bookingId: 1, calendarId: 1, clientId: 1, start: "2031-01-01T10:00:00.000Z" };
  function insert() {
    db.exec("BEGIN IMMEDIATE");
    db.prepare("INSERT INTO bookings(id, admin_id, client_id, start) VALUES(1, 1, 1, ?)").run(
      booking.start,
    );
    return enqueue(db, booking);
  }
  insert();
  db.exec("ROLLBACK");
  assert.equal(db.prepare("SELECT * FROM outbox").get(), undefined);
  const eventId = insert();
  db.exec("COMMIT");
  assert.equal(await deliver(db, eventId), false);
  assert.equal(db.prepare("SELECT id FROM bookings").get()?.id, 1);
  const result = db.prepare("SELECT status, attempts, last_error FROM outbox WHERE event_id = ?");
  assert.deepEqual(
    { ...result.get(eventId) },
    { status: "failed", attempts: 1, last_error: "HTTP 500" },
  );
  const event = JSON.parse(requests[0]);
  assert.deepEqual(event, {
    ...booking,
    eventId,
    type: "booking.created",
    durationMinutes: 60,
    occurredAt: event.occurredAt,
  });
  const retry = () =>
    promisify(execFile)(process.execPath, ["--import", "tsx", "scripts/retry.ts"], {
      env: { ...process.env, DB_PATH: path },
    });
  await retry();
  await retry();
  assert.deepEqual(requests, [requests[0], requests[0]]);
  assert.deepEqual({ ...result.get(eventId) }, { status: "sent", attempts: 2, last_error: null });
  const start = "2031-01-01T11:00:00.000Z";
  db.prepare("INSERT INTO bookings(id,admin_id,client_id,start) VALUES(2,1,1,?)").run(start);
  const timeoutId = enqueue(db, { ...booking, bookingId: 2, start });
  assert.equal(await deliver(db, timeoutId), false);
  assert.deepEqual(
    { ...result.get(timeoutId) },
    { status: "failed", attempts: 1, last_error: "timeout" },
  );
  assert.equal(db.prepare("SELECT count(*) n FROM bookings").get()?.n, 2);
});

test("приёмник отклоняет некорректный JSON", async () => {
  const response = await POST(
    new Request("http://localhost/api/webhook", { method: "POST", body: "{" }),
  );
  assert.equal(response.status, 400);
});
