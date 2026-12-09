/**
 * The scheduler daemon: `npm run scheduler` (keeps running) or `npm run scheduler -- --once`.
 * Plain Node with no dependency on Claude Code. It queues due publications, runs jobs, recovers after a restart,
 * and collects analytics. The computer must be on at publication time; entries that were missed are never sent late on their own.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { collectAnalytics } from "../core/analytics/collect.ts";
import { tick } from "../core/scheduling/run.ts";
import { openStudio } from "./context.ts";
import { processNext } from "./process.ts";

const POLL_MS = Number(process.env.SCHEDULER_POLL_SECONDS ?? 15) * 1000;
const ANALYTICS_EVERY_MS = 30 * 60_000;

try {
  const studio = await openStudio();
  const { worker, log, db } = studio;
  const once = process.argv.includes("--once");
  let stopping = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => (stopping = true));
  log.info("scheduler.started", { once, timezone: studio.config.schedule.timezone, pid: process.pid });

  let lastAnalytics = 0;
  const analytics = async () => {
    lastAnalytics = Date.now();
    const r = await collectAnalytics({ analytics: studio.analytics, publishing: studio.publishingDeps() });
    if (r.collected.length || r.errors.length) log.info("analytics.collected", { collected: r.collected, errors: r.errors });
  };

  while (!stopping) {
    try {
      const t = tick(studio.schedulingDeps());
      if (t.missed.length || t.queued.length || t.recovered.length) log.info("scheduler.tick", t);
      while (!stopping && (await processNext(worker))) continue;
      if (Date.now() - lastAnalytics >= ANALYTICS_EVERY_MS) await analytics();
    } catch (error) {
      // A failing pass must not stop the daemon; the next pass tries again.
      log.error("scheduler.error", { error });
    }
    if (once) break;
    await sleep(POLL_MS);
  }
  log.info("scheduler.stopped");
  db.close();
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
