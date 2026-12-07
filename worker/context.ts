/** Wires config, database, logger and the Claude provider for the CLI and the worker. */
import { createClaudeProvider } from "../adapters/llm/claude.ts";
import { loadProjectConfig } from "../core/config/load.ts";
import { createLogger } from "../core/log.ts";
import { projectPaths } from "../core/paths.ts";
import { migrate, openDatabase } from "../db/client.ts";
import { createJobs } from "../db/jobs.ts";
import { createResearchRepo } from "../db/research.ts";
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
  const jobs = createJobs(db);
  const log = createLogger({ dir: paths.logs });
  const provider = () => createClaudeProvider({ model: config.research.model });
  const worker: WorkerDeps = {
    jobs,
    log,
    research: () => ({
      repo,
      config,
      reportsDir: paths.reports,
      // Created on first use, so nothing needs a key until a model is actually called.
      llm: {
        research: (input) => provider().research(input),
        generateStructured: (input) => provider().generateStructured(input),
      },
    }),
  };
  return { paths, config, db, repo, jobs, log, worker };
};
