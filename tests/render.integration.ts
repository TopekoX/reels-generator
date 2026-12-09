/** Real Remotion renders (slow, needs headless Chrome). Run with `npm run test:render`. */
import { execFile } from "node:child_process";
import { cp, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { fakeWav, tempDir } from "./helpers";

const remotion = async (...args: string[]) => (await promisify(execFile)("npx", ["remotion", ...args], { maxBuffer: 16 * 1024 * 1024 })).stdout;

describe("render", () => {
  it.each(["DockerWhiteboard", "DockerPresenter", "DockerCode"])("renders a still of %s", async (id) => {
    const file = path.join(await tempDir(), "still.png");
    await remotion("still", "src/index.ts", id, file, "--frame=240", "--log=error");
    expect((await stat(file)).size).toBeGreaterThan(10_000);
  });

  it("renders narration into the video, longer than durationSeconds when needed", async () => {
    const dir = await tempDir();
    const publicDir = path.join(dir, "public");
    await cp("public/assets", path.join(publicDir, "assets"), { recursive: true });
    await mkdir(path.join(publicDir, "voiceover"));
    // 5 s clip in a 2 s intro scene (durationSeconds 6), so the scene has to stretch.
    const wav = Buffer.alloc(44 + 5 * 16000);
    fakeWav().copy(wav, 0, 0, 44);
    wav.writeUInt32LE(5 * 16000, 40);
    for (let i = 0; i < 5 * 8000; i++) wav.writeInt16LE(Math.round(8000 * Math.sin(i / 3)), 44 + i * 2);
    wav.writeUInt16LE(1, 20); // PCM
    wav.writeUInt16LE(1, 22); // mono
    wav.writeUInt32LE(8000, 24);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    await writeFile(path.join(publicDir, "voiceover/tone.wav"), wav);

    const content = JSON.parse(await readFile("content/default.json", "utf8"));
    const props = path.join(dir, "props.json");
    await writeFile(
      props,
      JSON.stringify({ ...content, durationSeconds: 6, audio: { intro: { src: "voiceover/tone.wav", seconds: 5 }, points: [null, null, null], outro: null } }),
    );
    const video = path.join(dir, "v.mp4");
    await remotion("render", "src/index.ts", "ReelsVideo", video, `--props=${props}`, `--public-dir=${publicDir}`, "--scale=0.25", "--log=error");

    const probe = JSON.parse(await remotion("ffprobe", "-v", "error", "-show_entries", "stream=codec_type:format=duration", "-of", "json", video));
    expect(probe.streams.map((s: { codec_type: string }) => s.codec_type).sort()).toEqual(["audio", "video"]);
    // intro 5.8 s + three points of 0.67 s + outro 2 s
    expect(Number(probe.format.duration)).toBeCloseTo(9.8, 0);
  });
});

describe("styles", () => {
  it.each(["whiteboard", "animation-presenter", "code-explainer", "minimalist"])("renders a still of the neutral Reel composition in style %s", async (style) => {
    const dir = await tempDir();
    const content = JSON.parse(await readFile("content/default.json", "utf8"));
    const props = path.join(dir, "props.json");
    await writeFile(props, JSON.stringify({ ...content, style, placeholders: "hide", introImage: undefined }));
    const file = path.join(dir, "still.png");
    await remotion("still", "src/index.ts", "Reel", file, `--props=${props}`, "--frame=100", "--scale=0.25", "--log=error");
    expect((await stat(file)).size).toBeGreaterThan(2_000);
  });

  it("renders long text, odd colours and a custom manifest theme without failing", async () => {
    const dir = await tempDir();
    const long = "Kalimat yang sangat panjang sekali ".repeat(12).trim();
    const props = path.join(dir, "props.json");
    await writeFile(
      props,
      JSON.stringify({
        style: "whiteboard",
        title: long,
        subtitle: long,
        points: [{ text: long, caption: "ok", code: long }],
        outro: long,
        durationSeconds: 12,
        theme: { colors: { muted: "#888", accent: "tomato", highlight: "hsl(40 90% 50%)" } },
      }),
    );
    for (const frame of [100, 200]) {
      const file = path.join(dir, `long-${frame}.png`);
      await remotion("still", "src/index.ts", "Reel", file, `--props=${props}`, `--frame=${frame}`, "--scale=0.25", "--log=error");
      expect((await stat(file)).size).toBeGreaterThan(2_000);
    }
  });
});

describe("production pipeline, end to end", () => {
  it("renders an approved storyboard into a narrated MP4 with subtitles, thumbnail and metadata, and reuses it", async () => {
    const [{ createAudioService }, { createRenderer }, { prepareRender, runRender }, { saveEditedScript }, { projectSchema }, { migrate, openDatabase }, { createPlanningRepo }, { createRenderRepo }, { createResearchRepo }, { draft }, { fakeEdgeTools }, { default: example }] =
      await Promise.all([
        import("../adapters/audio/tts"),
        import("../adapters/render/remotion"),
        import("../core/production/pipeline"),
        import("../core/planning/run"),
        import("../core/config/schema"),
        import("../db/client"),
        import("../db/planning"),
        import("../db/renders"),
        import("../db/research"),
        import("./production-fixtures"),
        import("./helpers"),
        import("../config/project.example.json"),
      ]);

    const root = await tempDir();
    const publicDir = path.join(root, "public");
    await cp("public/assets", path.join(publicDir, "assets"), { recursive: true });
    await cp("public/fonts", path.join(publicDir, "fonts"), { recursive: true });
    await writeFile(path.join(root, "package.json"), await readFile("package.json"));
    const tools = await fakeEdgeTools(await tempDir());
    const toolDir = path.dirname(tools.bin);

    const config = projectSchema.parse({ ...example, voice: { provider: "edge", rate: 1 }, styleId: "custom:whiteboard-dark" });
    await mkdir(path.join(root, "config"), { recursive: true });
    await cp("config/styles", path.join(root, "config/styles"), { recursive: true });
    const db = openDatabase(":memory:");
    migrate(db);
    const plan = createPlanningRepo(db);
    const renders = createRenderRepo(db);
    plan.createIdea({ title: "Kontainer", angle: "a", pillar: "Dasar-dasar", hook: "h", rationale: "r", sourceRefs: [], origin: "manual" });
    plan.approveIdea(1);
    plan.approveScript(saveEditedScript(1, draft(), { plan, research: createResearchRepo(db), config }));

    const deps = {
      plan,
      renders,
      config,
      paths: { root, publicDir, styles: path.join(root, "config/styles"), renders: path.join(root, "workspace/renders") },
      // Fake edge-tts only for narration; Remotion itself runs for real.
      audio: createAudioService({ cwd: root, env: { PATH: `${toolDir}${path.delimiter}${process.env.PATH}`, EDGE_TTS_BIN: tools.bin } }),
      renderer: createRenderer({ publicDir }),
    };

    const { render } = await prepareRender(1, deps);
    const done = await runRender(render.id, {}, deps);
    const dir = path.join(root, done.dir!);
    const meta = JSON.parse(await readFile(path.join(dir, "metadata.json"), "utf8"));
    expect(meta.video).toMatchObject({ width: 1080, height: 1920, fps: 30, hasAudio: true });
    expect(meta.style.id).toBe("custom:whiteboard-dark");
    expect((await stat(path.join(dir, "video.mp4"))).size).toBeGreaterThan(50_000);
    expect((await stat(path.join(dir, "thumbnail.png"))).size).toBeGreaterThan(10_000);
    expect(await readFile(path.join(dir, "subtitles.srt"), "utf8")).toContain("-->");
    // 1 s clips: every scene keeps its base length (intro 4 s + 3 x ~6 s + outro 4 s, from the estimated duration).
    expect(meta.video.durationSeconds).toBeGreaterThan(10);

    expect(await prepareRender(1, deps)).toMatchObject({ reused: true });
    expect(renders.list()).toHaveLength(1);

    // Review with the real ffmpeg: preview, level measurement, checks, approval, gate.
    const [{ createReviewRepo }, { runQc }, { approveRender }, { requirePublishable }] = await Promise.all([
      import("../db/review"),
      import("../core/review/qc"),
      import("../core/review/approval"),
      import("../core/review/gate"),
    ]);
    const review = createReviewDeps(deps, createReviewRepo(db), createResearchRepo(db), root);
    await expect(requirePublishable(render.id, review)).rejects.toThrow("pending");
    const { report } = await runQc(render.id, review);
    expect(report.summary.fail).toBe(0);
    const audio = report.checks.find((c) => c.id === "audio");
    expect(audio?.detail).toMatch(/dB/); // measured from the real file; the fake voice is silence, so it is flagged quiet
    expect(audio?.status).toBe("warn");
    expect(report.checks.find((c) => c.id === "format")?.status).toBe("pass");
    expect((await stat(path.join(dir, "preview.mp4"))).size).toBeGreaterThan(5_000);
    const preview = JSON.parse(await remotion("ffprobe", "-v", "error", "-show_entries", "stream=width,height", "-of", "json", path.join(dir, "preview.mp4")));
    expect(preview.streams[0]).toMatchObject({ width: 540, height: 960 });
    await approveRender(render.id, { aiDisclosure: true, manualChecked: true, acceptWarnings: true }, review);
    await expect(requirePublishable(render.id, review)).resolves.toMatchObject({ disclosures: { aiGenerated: true } });
  });
});

const createReviewDeps = (
  deps: { plan: unknown; renders: unknown; config: unknown; renderer: unknown },
  review: unknown,
  research: unknown,
  root: string,
) => ({ plan: deps.plan, renders: deps.renders, review, research, config: deps.config, paths: { root }, renderer: deps.renderer }) as never;
