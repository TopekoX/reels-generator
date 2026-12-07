/** Runs queued jobs one at a time. */
import { createLogger } from "../core/log.ts";
import { analyzeVideo, runResearch, type ResearchDeps } from "../core/research/run.ts";
import type { createJobs, Job } from "../db/jobs.ts";

export type WorkerDeps = {
  jobs: ReturnType<typeof createJobs>;
  /** Built per job so a missing key fails that job with a message. */
  research: () => ResearchDeps;
  log: ReturnType<typeof createLogger>;
  leaseMs?: number;
};

export const researchKey = (runId: number) => `research:${runId}`;

const HANDLERS: Record<string, (payload: never, deps: ResearchDeps) => Promise<unknown>> = {
  "research.run": ({ runId }: { runId: number }, deps) => runResearch(runId, deps),
  "video.analyze": ({ videoId }: { videoId: number }, deps) => analyzeVideo(videoId, deps),
};

/** A run whose job gave up (for example after a crash) must not stay "running". */
const reconcile = ({ jobs }: WorkerDeps, deps: ResearchDeps) => {
  for (const run of deps.repo.runs()) {
    if (run.status !== "queued" && run.status !== "running") continue;
    const job = jobs.getByKey(researchKey(run.id));
    if (job?.status === "failed") deps.repo.failRun(run.id, job.lastError ?? "job gagal");
  }
};

/** Processes one due job (or the given one). Returns it, or undefined when there is nothing to do. */
export const processNext = async (worker: WorkerDeps, onlyId?: number): Promise<{ job: Job; error?: string } | undefined> => {
  const { jobs, log, leaseMs = 5 * 60_000 } = worker;
  const job = jobs.claim(leaseMs, onlyId);
  if (!job) {
    reconcile(worker, worker.research());
    return undefined;
  }
  const heartbeat = setInterval(() => jobs.renew(job, leaseMs), leaseMs / 3);
  let deps: ResearchDeps | undefined;
  try {
    const handler = HANDLERS[job.type];
    if (!handler) throw new Error(`jenis job tidak dikenal: ${job.type}`);
    deps = worker.research();
    log.info("job.started", { id: job.id, type: job.type });
    await handler(job.payload as never, deps);
    jobs.complete(job);
    log.info("job.done", { id: job.id, type: job.type });
    return { job };
  } catch (error) {
    const message = (error as Error).message;
    jobs.fail(job, error);
    if (job.type === "research.run") deps?.repo.failRun((job.payload as { runId: number }).runId, message);
    log.error("job.failed", { id: job.id, type: job.type, error });
    return { job, error: message };
  } finally {
    clearInterval(heartbeat);
  }
};
