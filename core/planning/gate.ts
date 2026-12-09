/** The only way production code may obtain a script: everything must be approved and unchanged. */
import type { Brief } from "./schema.ts";
import type { Idea, PlanningRepo, StoredScript } from "../../db/planning.ts";
import { hashOf } from "./storyboard.ts";

export type ApprovedPlan = { idea: Idea; brief: Brief | null; script: StoredScript };

export const requireApprovedPlan = (repo: PlanningRepo, ideaId: number): ApprovedPlan => {
  const idea = repo.idea(ideaId);
  if (!idea) throw new Error(`ide #${ideaId} tidak ada`);
  if (idea.status !== "approved" && idea.status !== "queued") throw new Error(`produksi ditolak: ide #${ideaId} berstatus ${idea.status}, bukan disetujui`);
  const script = repo.scripts(ideaId).find((s) => s.status === "approved");
  if (!script) throw new Error(`produksi ditolak: ide #${ideaId} belum punya naskah yang disetujui`);
  if (script.ideaHash !== idea.hash) throw new Error(`produksi ditolak: ide #${ideaId} berubah setelah naskah dibuat`);
  if (script.approvedHash !== script.contentHash || script.contentHash !== hashOf(script.script)) {
    throw new Error(`produksi ditolak: isi naskah #${script.id} berbeda dari yang disetujui`);
  }
  return { idea, brief: repo.brief(ideaId)?.brief ?? null, script };
};
