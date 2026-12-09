/** Preview, automated checks and the review sheet for one finished render. */
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { sha256File } from "../production/assets.ts";
import { evaluate, summarize, type Facts } from "./checks.ts";
import { captionHashOf, planProblems, renderFacts } from "./gate.ts";
import { renderSheet } from "./sheet.ts";
import type { QcReport, ReviewDeps } from "./types.ts";

/** Width and height from a PNG header, or null if it is not a PNG. */
export const pngSize = (bytes: Buffer): { width: number; height: number } | null =>
  bytes.length >= 24 && bytes.toString("latin1", 1, 4) === "PNG" ? { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) } : null;

const srtStats = (text: string): { count: number; lastEnd: number } => {
  const ends = [...text.matchAll(/-->\s*(\d+):(\d+):(\d+)[,.](\d+)/g)].map((m) => Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000);
  return { count: ends.length, lastEnd: ends.length ? Math.max(...ends) : 0 };
};

const exists = (file: string) => stat(file).then((s) => s.isFile(), () => false);

type Metadata = {
  video?: { sha256?: string; durationSeconds?: number };
  voice?: { provider?: string };
  subtitles?: { enabled?: boolean };
  images?: { license: string }[];
  sounds?: { license: string }[];
  scenesWithoutImage?: number[];
};

/**
 * Makes a small preview, runs every automated check against the actual files, stores the report,
 * and writes review.md and review.html next to the video. Safe to repeat; each run adds a report.
 */
export const runQc = async (renderId: number, deps: ReviewDeps): Promise<{ id: number; report: QcReport }> => {
  const { config, renderer, review, research, now = () => new Date() } = deps;
  const facts = renderFacts(renderId, deps);
  const { render, dirAbs, videoFile, script, idea } = facts;
  const meta = (render.metadata ?? {}) as Metadata;
  const file = (name: string) => path.join(dirAbs, name);

  const hasVideo = await exists(videoFile);
  const videoHash = hasVideo ? await sha256File(videoFile) : "";
  const subtitlesEnabled = meta.subtitles?.enabled === true;
  const srt = subtitlesEnabled && (await exists(file("subtitles.srt"))) ? srtStats(await readFile(file("subtitles.srt"), "utf8")) : null;
  const thumbBytes = (await exists(file("thumbnail.png"))) ? await readFile(file("thumbnail.png")) : null;

  const run = idea.researchRunId === null ? undefined : research.run(idea.researchRunId);
  const measured = hasVideo
    ? { probe: await renderer.probe(videoFile), loudness: await renderer.loudness(videoFile), preview: await renderer.preview({ video: videoFile, out: file("preview.mp4") }).then(() => true, () => false) }
    : undefined;

  const checks = evaluate({
    format: config.format,
    duration: { min: config.durationSeconds.min, max: config.durationSeconds.max },
    provider: meta.voice?.provider ?? "none",
    subtitlesEnabled,
    hasMusicOrSfx: (meta.sounds?.length ?? 0) > 0,
    files: { video: hasVideo, thumbnail: !!thumbBytes, metadata: await exists(file("metadata.json")), subtitles: srt !== null },
    videoHashMatches: hasVideo && videoHash === meta.video?.sha256,
    thumbnail: thumbBytes ? pngSize(thumbBytes) : null,
    probe: measured?.probe ?? { durationSeconds: 0, width: 0, height: 0, fps: 0, hasAudio: false },
    metadataSeconds: meta.video?.durationSeconds ?? null,
    loudness: measured?.loudness ?? null,
    scenes: script.script.scenes,
    caption: script.script.caption,
    hashtags: script.script.hashtags,
    sources: idea.researchRunId === null ? null : research.sources(idea.researchRunId),
    researchConfidence: run?.report?.overallConfidence ?? null,
    scenesWithoutImage: meta.scenesWithoutImage ?? [],
    licenses: { images: (meta.images ?? []).map((i) => i.license), sounds: (meta.sounds ?? []).map((i) => i.license) },
    subtitleCues: srt,
    planProblems: planProblems(facts),
  } satisfies Facts);
  if (measured && !measured.preview) checks.push({ id: "preview", group: "Kelengkapan", title: "Preview", status: "warn", detail: "preview.mp4 gagal dibuat; tonton video aslinya" });

  const report: QcReport = {
    checks,
    summary: summarize(checks),
    videoHash,
    captionHash: captionHashOf(script.script),
    scriptHash: script.contentHash,
    createdAt: now().toISOString(),
  };
  const id = review.saveReport(renderId, videoHash, report.captionHash, report);
  await writeFile(file("qc.json"), JSON.stringify(report, null, 2));
  const sheet = renderSheet({ renderId, idea, script, report, status: render.reviewStatus, hasPreview: measured?.preview === true });
  await writeFile(file("review.md"), sheet.markdown);
  await writeFile(file("review.html"), sheet.html);
  return { id, report };
};
