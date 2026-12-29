import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

export async function freePort() {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  probe.close();
  if (!address || typeof address === "string") throw Error("No port");
  return address.port;
}

export function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "slots-"));
  const dbPath = join(dir, "test.sqlite");
  const stops = new Set<() => Promise<void>>();
  async function start(webhook?: string) {
    const port = await freePort();
    const url = "http://127.0.0.1:" + port;
    const child = spawn(
      process.execPath,
      ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1"],
      {
        env: {
          ...process.env,
          PORT: String(port),
          DB_PATH: dbPath,
          WEBHOOK_URL: webhook || url + "/api/webhook",
        },
        stdio: "inherit",
      },
    );
    async function stop() {
      stops.delete(stop);
      if (child.exitCode !== null || child.signalCode) return;
      const done = once(child, "exit");
      child.kill();
      await done;
    }
    stops.add(stop);
    for (let i = 0; i < 100 && child.exitCode === null; i++) {
      if ((await fetch(url).catch(() => null))?.ok) return { url, stop };
      await delay(100);
    }
    throw Error("Production server unavailable. Run npm run build first.");
  }
  async function close() {
    await Promise.all([...stops].map((stop) => stop()));
    rmSync(dir, { recursive: true, force: true });
  }
  return { start, close, dbPath };
}
