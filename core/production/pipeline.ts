/** Approved storyboard → narrated MP4, subtitles, thumbnail and metadata. */
import { access, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AudioService } from "../../adapters/audio/tts.ts";
import type { Renderer } from "../../adapters/render/remotion.ts";
import type { PlanningRepo } from "../../db/planning.ts";
import type { Render, RenderRepo } from "../../db/renders.ts";
// @ts-expect-error plain ESM scripts without type declarations
import { narrationTexts, resolveVoice } from "../../scripts/voice/lib.mjs";
// @ts-expect-error plain ESM scripts without type declarations
import { PROVIDERS } from "../../scripts/voice/providers.mjs";
import type { ProjectConfig } from "../config/schema.ts";
import { requireApprovedPlan } from "../planning/gate.ts";
import { hashOf } from "../planning/storyboard.ts";
import { loadLibrary, sha256File } from "./assets.ts";
import { storyboardToContent, type Content, type MappingReport } from "./map.ts";
import { resolveStyle } from "./style.ts";
import { buildSubtitles, toSrt } from "./subtitles.ts";
import { buildTimeline, FPS } from "./timeline.ts";

/** Bump when the pipeline changes what a given input produces, so old renders are not reused. */
export const PIPELINE_VERSION = 1;

export type ProductionDeps = {
  plan: PlanningRepo;
  renders: RenderRepo;
  config: ProjectConfig;
  paths: { root: string; publicDir: string; styles: string; renders: string };
  audio: AudioService;
  renderer: Renderer;
  now?: () => Date;
};

const exists = (file: string) => access(file).then(() => true, () => false);

/** Everything decided before any money or time is spent. Needs the idea and its script to be approved. */
const prepare = async (ideaId: number, deps: ProductionDeps) => {
  const { plan, config, paths } = deps;
  const approved = requireApprovedPlan(plan, ideaId);
  const style = await resolveStyle(config.styleId, paths.styles);
  const library = await loadLibrary(paths.publicDir);
  const { content, report } = storyboardToContent(approved.script.script, config, style, library);
  const voice = resolveVoice(content) as { provider: string };

  // Sound files must exist: a configured track that is missing is an error, not a silent omission.
  const sounds = [config.production.music && { kind: "musik", file: config.production.music.file, license: config.production.music.license }, config.production.sceneSfx && { kind: "sfx", file: config.production.sceneSfx.file, license: config.production.sceneSfx.license }].filter(
    (x): x is { kind: string; file: string; license: string } => !!x,
  );
  for (const s of sounds) if (!(await exists(path.join(paths.publicDir, s.file)))) throw new Error(`file ${s.kind} tidak ditemukan: public/${s.file}`);
  const files = [...report.images.map((i) => i.file), ...sounds.map((s) => s.file)];
  const fileHashes: Record<string, string> = {};
  for (const f of files) fileHashes[f] = await sha256File(path.join(paths.publicDir, f));

  const hash = hashOf({ v: PIPELINE_VERSION, script: approved.script.contentHash, content, voice, subtitles: config.production.subtitles, fileHashes });
  return { approved, style, content, report, voice, sounds, hash };
};

export type Prepared = { render: Render; reused: boolean; hash: string };

/**
 * Finds or creates the render record for the current approved input. `reused` is true when that exact
 * input was already rendered and its files are still there; nothing needs to run then (unless `force`).
 */
export const prepareRender = async (ideaId: number, deps: ProductionDeps, { force = false }: { force?: boolean } = {}): Promise<Prepared> => {
  const p = await prepare(ideaId, deps);
  const render = deps.renders.ensure({ ideaId, scriptId: p.approved.script.id, inputHash: p.hash });
  const video = render.dir ? path.join(deps.paths.root, render.dir, "video.mp4") : null;
  const reused = render.status === "done" && !force && !!video && (await exists(video));
  return { render, reused, hash: p.hash };
};

/** Runs one render. Safe to repeat: the same input updates the same record and overwrites the same files. */
export const runRender = async (renderId: number, { confirmPaid = false }: { confirmPaid?: boolean }, deps: ProductionDeps): Promise<Render> => {
  const { renders, audio, renderer, config, paths, now = () => new Date() } = deps;
  const record = renders.get(renderId);
  if (!record) throw new Error(`render #${renderId} tidak ada`);
  const startedAt = now();
  const dirAbs = path.join(paths.renders, `${record.ideaId}-${record.inputHash.slice(0, 12)}`);
  const rel = (file: string) => path.relative(paths.root, file);

  try {
    // The approval gate is checked again here: the job may run long after it was queued.
    const p = await prepare(record.ideaId, deps);
    if (p.hash !== record.inputHash) throw new Error("input berubah sejak render ini diantrekan (ide, naskah, gaya, atau aset); jalankan render new lagi");

    const provider = p.voice.provider;
    if (provider !== "none" && PROVIDERS[provider].paid && !confirmPaid) {
      const t = narrationTexts(p.content) as { intro: string; points: string[]; outro: string };
      const chars = [t.intro, ...t.points, t.outro].reduce((n, s) => n + (s?.length ?? 0), 0);
      throw new Error(`provider TTS "${provider}" berbayar: hingga ${chars} karakter akan dikirim. Ulangi dengan --confirm-paid bila setuju (audio yang sudah ada di cache tidak ditagih lagi).`);
    }

    renders.start(renderId);
    await mkdir(dirAbs, { recursive: true });

    // 1. Narration, by the existing TTS command.
    let props: Content & { audio?: unknown; subtitles?: unknown } = p.content;
    let narration: { seconds: number; clips: number } | null = null;
    if (provider !== "none") {
      const { audio: clips } = await audio.synthesize(p.content, dirAbs);
      props = { ...props, audio: clips };
      const all = [clips.intro, ...clips.points, clips.outro].filter((c): c is NonNullable<typeof c> => !!c);
      narration = { seconds: Math.round(all.reduce((n, c) => n + c.seconds, 0) * 1000) / 1000, clips: all.length };
    }

    // 2. Subtitles from the same narration text, timed against the audio just made.
    const srtFile = path.join(dirAbs, "subtitles.srt");
    if (config.production.subtitles) {
      const subtitles = buildSubtitles(props as Parameters<typeof buildSubtitles>[0]);
      props = { ...props, subtitles };
      await writeFile(srtFile, toSrt(props as Parameters<typeof toSrt>[0], subtitles));
    } else await rm(srtFile, { force: true });
    const propsFile = path.join(dirAbs, "props.json");
    await writeFile(propsFile, JSON.stringify(props, null, 2));

    // 3. Video, written under a temporary name so a crash never leaves a half file as the result.
    const tl = buildTimeline(props as Parameters<typeof buildTimeline>[0]);
    const videoFile = path.join(dirAbs, "video.mp4");
    const partial = path.join(dirAbs, "video.partial.mp4");
    await renderer.render({ props: propsFile, out: partial });
    await rename(partial, videoFile);
    const thumbFile = path.join(dirAbs, "thumbnail.png");
    await renderer.still({ props: propsFile, out: thumbFile, frame: Math.max(0, Math.min(100, tl.intro.duration - 2)) });

    // 4. Check what came out against what was asked for.
    const probe = await renderer.probe(videoFile);
    const expectedSeconds = tl.total / FPS;
    const problems: string[] = [];
    if (probe.width !== config.format.width || probe.height !== config.format.height) problems.push(`resolusi ${probe.width}x${probe.height}, seharusnya ${config.format.width}x${config.format.height}`);
    if (Math.abs(probe.fps - config.format.fps) > 0.01) problems.push(`${probe.fps} fps, seharusnya ${config.format.fps}`);
    if (Math.abs(probe.durationSeconds - expectedSeconds) > 0.5) problems.push(`durasi ${probe.durationSeconds.toFixed(2)} detik, seharusnya sekitar ${expectedSeconds.toFixed(2)}`);
    if ((narration || p.sounds.length > 0) && !probe.hasAudio) problems.push("video tidak punya jalur audio");
    if (problems.length > 0) throw new Error(`hasil render tidak sesuai: ${problems.join("; ")}`);

    const metadata = {
      schemaVersion: 1,
      pipelineVersion: PIPELINE_VERSION,
      renderId,
      ideaId: record.ideaId,
      scriptId: record.scriptId,
      scriptVersion: p.approved.script.version,
      scriptHash: p.approved.script.contentHash,
      inputHash: record.inputHash,
      style: { id: p.style.id, layout: p.style.base },
      voice: narration ? { ...(p.voice as object), clips: narration.clips, narrationSeconds: narration.seconds } : { provider: "none" },
      subtitles: config.production.subtitles
        ? { enabled: true, file: rel(srtFile), timing: "perkiraan per frasa dari panjang audio per scene; bukan timestamp kata" }
        : { enabled: false },
      images: p.report.images,
      scenesWithoutImage: p.report.scenesWithoutImage,
      sounds: p.sounds,
      notRendered: p.report.notRendered,
      video: {
        file: rel(videoFile),
        bytes: (await stat(videoFile)).size,
        sha256: await sha256File(videoFile),
        ...probe,
      },
      thumbnail: { file: rel(thumbFile), frame: Math.max(0, Math.min(100, tl.intro.duration - 2)) },
      node: process.version,
      remotion: (JSON.parse(await readFile(path.join(paths.root, "package.json"), "utf8")) as { dependencies?: Record<string, string> }).dependencies?.remotion ?? null,
      startedAt: startedAt.toISOString(),
      finishedAt: now().toISOString(),
    };
    await writeFile(path.join(dirAbs, "metadata.json"), JSON.stringify(metadata, null, 2));
    renders.finish(renderId, rel(dirAbs), metadata);
    return renders.get(renderId)!;
  } catch (error) {
    await rm(path.join(dirAbs, "video.partial.mp4"), { force: true });
    renders.fail(renderId, (error as Error).message);
    throw error;
  }
};
