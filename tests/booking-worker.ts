import { workerData, parentPort } from "node:worker_threads";
import { getDb } from "../server/db";
import { book } from "../server/bookings";
import { transaction } from "../server/db";
import { RequestError } from "../server/errors";

if (!parentPort) throw new Error("This module runs inside a worker only");
const channel = parentPort;
const db = getDb();
channel.once("message", () => {
  try {
    transaction(db, "write", () => book(db, workerData));
    channel.postMessage(200);
  } catch (error) {
    if (!(error instanceof RequestError)) throw error;
    channel.postMessage(error.status);
  } finally {
    db.close();
  }
});
channel.postMessage("ready");
