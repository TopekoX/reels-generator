/** `npm run worker` (keeps polling) or `npm run worker -- --once` (drains the queue and exits). */
import { setTimeout as sleep } from "node:timers/promises";
import { openStudio } from "./context.ts";
import { processNext } from "./process.ts";

try {
  const { worker, log, db } = await openStudio();
  const once = process.argv.includes("--once");
  let stopping = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => (stopping = true));
  log.info("worker.started", { once });
  while (!stopping) {
    if (await processNext(worker)) continue;
    if (once) break;
    await sleep(2000);
  }
  log.info("worker.stopped");
  db.close();
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
