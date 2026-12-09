/** Shared test setup: an in-memory studio with a fake renderer and fake TTS. Nothing here renders or speaks for real. */
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Renderer } from "../adapters/render/remotion";
import { projectSchema } from "../core/config/schema";
import { createLogger } from "../core/log";
import { saveEditedScript } from "../core/planning/run";
import { buildTimeline as coreTimeline } from "../core/production/timeline";
import type { ProductionDeps } from "../core/production/pipeline";
import { migrate, openDatabase } from "../db/client";
import { createJobs } from "../db/jobs";
import { createPlanningRepo } from "../db/planning";
import { createRenderRepo } from "../db/renders";
import { createResearchRepo } from "../db/research";
import { createReviewRepo } from "../db/review";
import type { ReviewDeps } from "../core/review/types";
import type { ReelContent } from "../src/lib/content";
import { tempDir } from "./helpers";
import { draft } from "./production-fixtures";
import { config as baseConfig, fakeLlm } from "./research-fixtures";

export type Options = { settings?: Partial<typeof baseConfig>; probe?: Partial<Awaited<ReturnType<Renderer["probe"]>>>; failRender?: boolean; loudness?: { meanDb: number; maxDb: number } | null; failPreview?: boolean; sounds?: boolean };

export const setup = async (options: Options = {}) => {
  const root = await tempDir();
  const publicDir = path.join(root, "public");
  await mkdir(path.join(publicDir, "music"), { recursive: true });
  await cp("public/assets", path.join(publicDir, "assets"), { recursive: true });
  await writeFile(path.join(publicDir, "music/bed.mp3"), "not really music");
  await writeFile(path.join(root, "package.json"), JSON.stringify({ dependencies: { remotion: "9.9.9" } }));
  const paths = { root, publicDir, styles: path.join(root, "config/styles"), renders: path.join(root, "workspace/renders") };

  const settings = projectSchema.parse({
    ...baseConfig,
    voice: { provider: "edge", rate: 1 },
    ...(options.sounds ? { production: { music: { file: "music/bed.mp3", volume: 0.1, license: "Original, dibuat sendiri" } } } : {}),
    ...options.settings,
  });
  const db = openDatabase(":memory:");
  migrate(db);
  const plan = createPlanningRepo(db);
  const renders = createRenderRepo(db);
  const research = createResearchRepo(db);
  const jobs = createJobs(db);

  const calls = { synth: [] as unknown[], render: 0, still: 0 };
  const audio = {
    async synthesize(content: Record<string, unknown>, dir: string) {
      calls.synth.push(content);
      await mkdir(dir, { recursive: true });
      const points = content.points as { narration: string }[];
      const clip = (text: unknown) => (typeof text === "string" && text.trim() ? { src: "voiceover/fake.wav", seconds: 2 } : null);
      return { audio: { intro: clip(content.introNarration), points: points.map((p) => clip(p.narration)), outro: clip(content.outroNarration) }, output: "" };
    },
  };
  let lastProps: ReelContent | undefined;
  const renderer: Renderer = {
    async render({ props, out }) {
      calls.render++;
      if (options.failRender) throw new Error("render gagal: boom");
      lastProps = JSON.parse(await readFile(props, "utf8"));
      await writeFile(out, Buffer.alloc(300_000, 7));
    },
    async still({ out }) {
      calls.still++;
      // A PNG signature and header with the real size, enough for the checks that read it.
      const png = Buffer.alloc(33);
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
      png.write("IHDR", 12);
      png.writeUInt32BE(1080, 16);
      png.writeUInt32BE(1920, 20);
      await writeFile(out, png);
    },
    async preview({ out }) {
      if (options.failPreview) throw new Error("ffmpeg gagal");
      await writeFile(out, "preview");
    },
    async loudness() {
      return options.loudness === undefined ? { meanDb: -20, maxDb: -3 } : options.loudness;
    },
    async probe() {
      return { durationSeconds: coreTimeline(lastProps as never).total / 30, width: 1080, height: 1920, fps: 30, hasAudio: !!lastProps?.audio || !!lastProps?.mix?.music, ...options.probe };
    },
  };
  const deps: ProductionDeps = { plan, renders, config: settings, paths, audio, renderer, now: () => new Date("2026-12-09T00:00:00Z") };

  plan.createIdea({ title: "Kontainer", angle: "Satu paket", pillar: "Dasar-dasar", hook: "Pernah bingung?", rationale: "Pemula", sourceRefs: [], origin: "manual" });
  const approve = (d = draft()) => {
    const id = saveEditedScript(1, d, { plan, research, config: settings });
    plan.approveScript(id);
    return id;
  };
  const review = createReviewRepo(db);
  const reviewDeps: ReviewDeps = { plan, renders, review, research, config: settings, paths: { root }, renderer, now: () => new Date("2026-12-09T00:00:00Z") };
  const worker = {
    jobs,
    log: createLogger({ write: () => {} }),
    research: () => ({ repo: research, llm: fakeLlm().llm, config: settings, reportsDir: path.join(root, "r") }),
    planning: () => ({ plan, research, llm: fakeLlm().llm, config: settings }),
    production: () => deps,
  };
  return { ...{ root, paths, db, plan, renders, research, jobs, settings, deps, calls, approve, worker, review, reviewDeps }, props: () => lastProps };
};

export const ready = async (options: Options = {}) => {
  const s = await setup(options);
  s.plan.approveIdea(1);
  s.plan.saveBrief(1, { objective: "o", keyMessage: "k", viewerTakeaway: "t", toneNotes: "n", mustInclude: [], avoid: [], callToAction: "c", facts: [] });
  const scriptId = s.approve();
  return { ...s, scriptId };
};

