import type { PlanningRepo } from "../../db/planning.ts";
import type { RenderRepo } from "../../db/renders.ts";
import type { ResearchRepo } from "../../db/research.ts";
import type { ReviewRepo } from "../../db/review.ts";
import type { Renderer } from "../../adapters/render/remotion.ts";
import type { ProjectConfig } from "../config/schema.ts";

export type ReviewDeps = {
  plan: PlanningRepo;
  renders: RenderRepo;
  review: ReviewRepo;
  research: ResearchRepo;
  config: ProjectConfig;
  paths: { root: string };
  renderer: Renderer;
  now?: () => Date;
};

/** pass: fine · warn: read before approving · fail: blocks approval · manual: only a person can judge. */
export type CheckStatus = "pass" | "warn" | "fail" | "manual";
export type Check = { id: string; group: string; title: string; status: CheckStatus; detail: string };

export type QcReport = {
  checks: Check[];
  summary: Record<CheckStatus, number>;
  videoHash: string;
  captionHash: string;
  scriptHash: string;
  createdAt: string;
};
