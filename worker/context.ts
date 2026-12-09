/** Wires config, database, logger and the Claude provider for the CLI and the worker. */
import { createClaudeProvider } from "../adapters/llm/claude.ts";
import { loadProjectConfig } from "../core/config/load.ts";
import { createLogger } from "../core/log.ts";
import { projectPaths } from "../core/paths.ts";
import { migrate, openDatabase } from "../db/client.ts";
import { createJobs } from "../db/jobs.ts";
import { createAudioService } from "../adapters/audio/tts.ts";
import { createRenderer } from "../adapters/render/remotion.ts";
import { createReviewRepo } from "../db/review.ts";
import { createRenderRepo } from "../db/renders.ts";
import { createPlanningRepo } from "../db/planning.ts";
import { createResearchRepo } from "../db/research.ts";
import { createPublishingRepo } from "../db/publishing.ts";
import { createYoutubeAdapter } from "../adapters/publish/youtube/index.ts";
import { createSchedulingRepo } from "../db/scheduling.ts";
import { createAnalyticsRepo } from "../db/analytics.ts";
import type { SchedulingDeps } from "../core/scheduling/run.ts";
import type { PublishingDeps } from "../core/publishing/run.ts";
import type { ReviewDeps } from "../core/review/types.ts";
import type { LlmProvider } from "../adapters/llm/types.ts";
import type { WorkerDeps } from "./process.ts";

export const openStudio = async () => {
  const paths = projectPaths();
  try {
    process.loadEnvFile(paths.env);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  // An empty line in .env must not count as a credential.
  if (process.env.ANTHROPIC_API_KEY === "") delete process.env.ANTHROPIC_API_KEY;

  const config = await loadProjectConfig(paths.config);
  const db = openDatabase(paths.database);
  migrate(db);
  const repo = createResearchRepo(db);
  const plan = createPlanningRepo(db);
  const renders = createRenderRepo(db);
  const review = createReviewRepo(db);
  const publications = createPublishingRepo(db);
  const jobs = createJobs(db);
  const log = createLogger({ dir: paths.logs });
  // Created on first use, so nothing needs a key until a model is actually called.
  const lazy = (model: string): LlmProvider => {
    const provider = () => createClaudeProvider({ model });
    return {
      research: (input) => provider().research(input),
      generateStructured: (input) => provider().generateStructured(input),
    };
  };
  const reviewDeps = (): ReviewDeps => ({ plan, renders, review, research: repo, config, paths: { root: paths.root }, renderer: createRenderer({ cwd: paths.root, publicDir: paths.publicDir }) });
  const publishingDeps = (): PublishingDeps => ({
    review: reviewDeps(),
    publications,
    config,
    env: process.env,
    adapters: { youtube: createYoutubeAdapter({ clientId: process.env.YOUTUBE_CLIENT_ID || undefined, clientSecret: process.env.YOUTUBE_CLIENT_SECRET || undefined }) },
  });
  const schedule = createSchedulingRepo(db);
  const analytics = createAnalyticsRepo(db);
  const schedulingDeps = (): SchedulingDeps => ({ schedule, jobs, publishing: publishingDeps() });
  const worker: WorkerDeps = {
    jobs,
    log,
    research: () => ({
      repo,
      config,
      reportsDir: paths.reports,
      llm: lazy(config.research.model),
    }),
    production: () => ({
      plan,
      renders,
      config,
      paths: { root: paths.root, publicDir: paths.publicDir, styles: paths.styles, renders: paths.renders },
      audio: createAudioService({ cwd: paths.root }),
      renderer: createRenderer({ cwd: paths.root, publicDir: paths.publicDir }),
    }),
    planning: () => ({ plan, research: repo, config, llm: lazy(config.planning.model) }),
    scheduling: schedulingDeps,
  };
  return { paths, config, db, repo, plan, renders, review, reviewDeps, publications, publishingDeps, schedule, analytics, schedulingDeps, jobs, log, worker };
};
