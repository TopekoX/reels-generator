/**
 * The only way publishing code may obtain a video: it must be approved, and nothing that the
 * approval covered (video file, caption, hashtags, script, idea) may have changed since.
 */
import path from "node:path";
import { sha256File } from "../production/assets.ts";
import { hashOf } from "../planning/storyboard.ts";
import type { Script } from "../planning/schema.ts";
import type { StoredScript, Idea } from "../../db/planning.ts";
import type { Render } from "../../db/renders.ts";
import type { Approval } from "../../db/review.ts";
import type { ReviewDeps } from "./types.ts";

export const captionHashOf = (script: Pick<Script, "caption" | "hashtags">): string => hashOf({ caption: script.caption, hashtags: script.hashtags });

export type RenderFacts = { render: Render; dirAbs: string; videoFile: string; script: StoredScript; idea: Idea };

/** Loads what a render is made of. Throws if the render is not finished. */
export const renderFacts = (renderId: number, { renders, plan, paths }: Pick<ReviewDeps, "renders" | "plan" | "paths">): RenderFacts => {
  const render = renders.get(renderId);
  if (!render) throw new Error(`render #${renderId} tidak ada`);
  if (render.status !== "done" || !render.dir) throw new Error(`render #${renderId} belum selesai (status ${render.status})`);
  const script = plan.script(render.scriptId);
  const idea = plan.idea(render.ideaId);
  if (!script || !idea) throw new Error(`ide atau naskah dari render #${renderId} tidak ada lagi`);
  const dirAbs = path.join(paths.root, render.dir);
  return { render, dirAbs, videoFile: path.join(dirAbs, "video.mp4"), script, idea };
};

/** Why the script and idea behind a render are no longer the approved ones; empty when they still are. */
export const planProblems = ({ script, idea }: Pick<RenderFacts, "script" | "idea">): string[] => {
  const problems: string[] = [];
  if (idea.status !== "approved" && idea.status !== "queued") problems.push(`ide #${idea.id} berstatus ${idea.status}, bukan disetujui`);
  if (script.status !== "approved") problems.push(`naskah #${script.id} berstatus ${script.status}; render ini bukan dari naskah yang berlaku`);
  if (script.ideaHash !== idea.hash) problems.push(`ide #${idea.id} berubah sejak naskah dibuat`);
  if (script.contentHash !== hashOf(script.script) || script.approvedHash !== script.contentHash) problems.push(`isi naskah #${script.id} berbeda dari yang disetujui`);
  return problems;
};

export type Publishable = {
  approval: Approval;
  renderId: number;
  videoFile: string;
  thumbnailFile: string;
  subtitlesFile: string | null;
  caption: string;
  hashtags: string[];
  disclosures: Approval["disclosures"];
};

/** Returns what may be published, or throws saying why not. Phase 6 must call this and nothing else. */
export const requirePublishable = async (renderId: number, deps: ReviewDeps): Promise<Publishable> => {
  const facts = renderFacts(renderId, deps);
  const { render, script } = facts;
  const no = (why: string): never => {
    throw new Error(`publikasi ditolak: ${why}`);
  };
  if (render.reviewStatus !== "approved") no(`render #${renderId} berstatus review ${render.reviewStatus}, bukan approved`);
  const approval = deps.review.activeApproval(renderId);
  if (!approval) return no(`render #${renderId} tidak punya persetujuan aktif`);
  const problems = planProblems(facts);
  if (problems.length > 0) no(problems.join("; "));
  if (approval.scriptHash !== script.contentHash) no("naskah berbeda dari yang disetujui");
  if (approval.captionHash !== captionHashOf(script.script)) no("caption atau hashtag berbeda dari yang disetujui");
  const current = await sha256File(facts.videoFile).catch(() => null);
  if (current === null) return no("file video tidak ditemukan");
  if (current !== approval.videoHash) no("file video berbeda dari yang disetujui");

  const meta = render.metadata as { subtitles?: { enabled?: boolean; file?: string }; thumbnail?: { file?: string } } | null;
  return {
    approval,
    renderId,
    videoFile: facts.videoFile,
    thumbnailFile: path.join(facts.dirAbs, "thumbnail.png"),
    subtitlesFile: meta?.subtitles?.enabled ? path.join(facts.dirAbs, "subtitles.srt") : null,
    caption: script.script.caption,
    hashtags: script.script.hashtags,
    disclosures: approval.disclosures,
  };
};
