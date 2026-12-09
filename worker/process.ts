/** Runs queued jobs one at a time. */
import { createLogger } from "../core/log.ts";
import { analyzeVideo, runResearch, type ResearchDeps } from "../core/research/run.ts";
import { generateBrief, generateIdeas, generateScript, type IdeaRequest, type PlanningDeps } from "../core/planning/run.ts";
import { runRender, type ProductionDeps } from "../core/production/pipeline.ts";
import { executeEntry, type SchedulingDeps } from "../core/scheduling/run.ts";
import type { createJobs, Job } from "../db/jobs.ts";

export type WorkerDeps = {
  jobs: ReturnType<typeof createJobs>;
  /** Built per job so a missing key fails that job with a message. */
  research: () => ResearchDeps;
  planning: () => PlanningDeps;
  production: () => ProductionDeps;
  scheduling?: () => SchedulingDeps;
  log: ReturnType<typeof createLogger>;
  leaseMs?: number;
};

export const researchKey = (runId: number) => `research:${runId}`;

const HANDLERS: Record<string, (payload: never, worker: WorkerDeps) => Promise<unknown>> = {
  "research.run": ({ runId }: { runId: number }, w) => runResearch(runId, w.research()),
  "video.analyze": ({ videoId }: { videoId: number }, w) => analyzeVideo(videoId, w.research()),
  "ideas.generate": (request: IdeaRequest, w) => generateIdeas(request, w.planning()),
  "brief.generate": ({ ideaId }: { ideaId: number }, w) => generateBrief(ideaId, w.planning()),
  "render.run": ({ renderId, confirmPaid }: { renderId: number; confirmPaid?: boolean }, w) => runRender(renderId, { confirmPaid }, w.production()),
  "schedule.run": ({ entryId }: { entryId: number }, w) => {
    if (!w.scheduling) throw new Error("penjadwal tidak tersedia di worker ini");
    return executeEntry(entryId, w.scheduling());
  },
  "script.generate": ({ ideaId, feedback }: { ideaId: number; feedback?: string }, w) => generateScript(ideaId, { feedback }, w.planning()),
};

/** A render whose job gave up (for example after a crash) must not stay queued or running. */
const reconcileRenders = ({ jobs, production }: WorkerDeps) => {
  const { renders } = production();
  for (const render of renders.list()) {
    if (render.status !== "queued" && render.status !== "running") continue;
    const job = render.jobId === null ? undefined : jobs.get(render.jobId);
    if (job?.status === "failed") renders.fail(render.id, job.lastError ?? "job gagal");
  }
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
export const processNext = async (worker: WorkerDeps, onlyId?: number): Promise<{ job: Job; result?: unknown; error?: string } | undefined> => {
  const { jobs, log, leaseMs = 5 * 60_000 } = worker;
  const job = jobs.claim(leaseMs, onlyId);
  if (!job) {
    reconcile(worker, worker.research());
    reconcileRenders(worker);
    return undefined;
  }
  const heartbeat = setInterval(() => jobs.renew(job, leaseMs), leaseMs / 3);
  try {
    const handler = HANDLERS[job.type];
    if (!handler) throw new Error(`jenis job tidak dikenal: ${job.type}`);
    log.info("job.started", { id: job.id, type: job.type });
    const result = await handler(job.payload as never, worker);
    jobs.complete(job);
    log.info("job.done", { id: job.id, type: job.type });
    return { job, result };
  } catch (error) {
    const message = (error as Error).message;
    jobs.fail(job, error);
    if (job.type === "research.run") worker.research().repo.failRun((job.payload as { runId: number }).runId, message);
    if (job.type === "render.run") worker.production().renders.fail((job.payload as { renderId: number }).renderId, message);
    log.error("job.failed", { id: job.id, type: job.type, error });
    return { job, error: message };
  } finally {
    clearInterval(heartbeat);
  }
};
