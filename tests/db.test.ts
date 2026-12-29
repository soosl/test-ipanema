import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, existsSync, mkdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { getDb } from "../server/db";

test("Повторная миграция сохраняет расписание, ссылки и записи на томе", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "slots-db-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  delete process.env.DB_PATH;
  process.env.RAILWAY_VOLUME_MOUNT_PATH = dir;
  const file = join(dir, "booking.sqlite");
  assert.throws(() => getDb({ mustExist: true }), /не найдена/);
  assert.equal(existsSync(file), false);
  const old = new DatabaseSync(file);
  old.exec(readFileSync("server/schema.sql", "utf8"));
  old.exec(`ALTER TABLE admins DROP COLUMN schedule_version;
  INSERT INTO admins(first_name,last_name,phone,slug,mode,capacity) VALUES('A','B','1','old','individual',1);
  INSERT INTO hours VALUES(1,0,9);
  INSERT INTO clients(first_name,last_name,phone) VALUES('C','D','2');
  INSERT INTO bookings(admin_id,client_id,start) VALUES(1,1,'2031-01-06T06:00:00.000Z');`);
  old.close();
  for (const version of [0, 1]) {
    const db = getDb({ mustExist: true });
    assert.equal(
      db.prepare("SELECT schedule_version FROM admins WHERE slug='old'").get()?.schedule_version,
      version,
    );
    assert.equal(db.prepare("SELECT hour FROM hours").get()?.hour, 9);
    assert.equal(db.prepare("SELECT client_id FROM bookings").get()?.client_id, 1);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    db.exec("UPDATE admins SET schedule_version=1");
    db.close();
  }
});

test("Railway отклоняет выход за границы тома до создания БД", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "slots-volume-"));
  const volume = join(dir, "volume");
  mkdirSync(volume);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  process.env.RAILWAY_VOLUME_MOUNT_PATH = volume;
  symlinkSync(dir, join(volume, "link"), "dir");
  for (const file of [
    join(dir, "volume-copy", "db.sqlite"),
    volume + "/../db.sqlite",
    join(volume, "link", "db.sqlite"),
  ]) {
    process.env.DB_PATH = file;
    assert.throws(() => getDb(), /DB_PATH/);
    assert.equal(existsSync(file), false);
  }
  process.env.DB_PATH = join(volume, "nested", "db.sqlite");
  const db = getDb();
  assert.ok(existsSync(process.env.DB_PATH));
  db.close();
});

test("Railway останавливает запуск до старта Next, если база вне тома", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "slots-start-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const volume = join(dir, "volume");
  mkdirSync(volume);
  const file = join(dir, "outside.sqlite");
  const result = spawnSync("sh", ["scripts/railway-start.sh"], {
    encoding: "utf8",
    timeout: 5000,
    env: { ...process.env, RAILWAY_VOLUME_MOUNT_PATH: volume, DB_PATH: file },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DB_PATH должен указывать/);
  assert.equal(existsSync(file), false);
});
