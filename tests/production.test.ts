/** Production: mapping, style engine, assets, subtitles, audio adapter, pipeline and idempotency. Nothing here renders for real. */
import { cp, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createAudioService } from "../adapters/audio/tts";
import type { Renderer } from "../adapters/render/remotion";
import { runCommand } from "../cli/commands";
import { projectSchema } from "../core/config/schema";
import { createLogger } from "../core/log";
import { saveEditedScript } from "../core/planning/run";
import { loadLibrary, matchAssets } from "../core/production/assets";
import { storyboardToContent } from "../core/production/map";
import { prepareRender, runRender, type ProductionDeps } from "../core/production/pipeline";
import { resolveStyle } from "../core/production/style";
import { buildSubtitles, cuesFor, splitPhrases, srtTime, toSrt } from "../core/production/subtitles";
import { buildTimeline as coreTimeline } from "../core/production/timeline";
import { migrate, openDatabase } from "../db/client";
import { createJobs } from "../db/jobs";
import { createPlanningRepo } from "../db/planning";
import { createRenderRepo } from "../db/renders";
import { createReviewRepo } from "../db/review";
import { createResearchRepo } from "../db/research";
import { validateContent, type ReelContent } from "../src/lib/content";
import { buildTimeline as rendererTimeline } from "../src/lib/timeline";
import { processNext } from "../worker/process";
import { fakeEdgeTools, tempDir } from "./helpers";
import { draft } from "./production-fixtures";
import { ready, setup, type Options } from "./studio-fixtures";
import { config as baseConfig, fakeLlm } from "./research-fixtures";

describe("timeline mirror", () => {
  it("equals the renderer's timeline for many shapes, with and without audio", () => {
    const clip = (seconds: number) => ({ src: "a.wav", seconds });
    for (const durationSeconds of [6, 10, 24, 30, 61])
      for (const n of [0, 1, 3, 7])
        for (const audio of [undefined, { intro: clip(5), points: Array.from({ length: n }, (_, i) => (i % 2 ? null : clip(7))), outro: clip(0.5) }]) {
          const content = { style: "whiteboard", title: "t", subtitle: "", outro: "o", durationSeconds, points: Array.from({ length: n }, () => ({ text: "x" })), audio } as ReelContent;
          expect(coreTimeline(content)).toEqual(rendererTimeline(content, 30));
        }
  });
});

describe("style engine", () => {
  it("accepts built-in ids and custom manifests, and names the problem when one is wrong", async () => {
    const dir = await tempDir();
    expect(await resolveStyle("minimalist", dir)).toMatchObject({ base: "minimalist", theme: {} });
    await writeFile(path.join(dir, "gelap.json"), JSON.stringify({ label: "Gelap", base: "whiteboard", theme: { colors: { accent: "tomato" }, speed: 1.2 } }));
    expect(await resolveStyle("custom:gelap", dir)).toMatchObject({ id: "custom:gelap", base: "whiteboard", theme: { colors: { accent: "tomato" }, speed: 1.2 } });
    await writeFile(path.join(dir, "salah.json"), JSON.stringify({ label: "x", base: "nope", theme: { colors: { warna: "#fff" } } }));
    await expect(resolveStyle("custom:salah", dir)).rejects.toThrow(/salah\.json tidak valid.*base/);
    await writeFile(path.join(dir, "rusak.json"), "{");
    await expect(resolveStyle("custom:rusak", dir)).rejects.toThrow("bukan JSON");
    await expect(resolveStyle("custom:hilang", dir)).rejects.toThrow("tidak ditemukan");
    await expect(resolveStyle("nope", dir)).rejects.toThrow("tidak dikenal");
  });

  it("ships a valid example manifest, and the config accepts custom ids only in the right form", async () => {
    expect(await resolveStyle("custom:whiteboard-dark", "config/styles")).toMatchObject({ base: "whiteboard" });
    expect(projectSchema.safeParse({ ...baseConfig, styleId: "custom:whiteboard-dark" }).success).toBe(true);
    expect(projectSchema.safeParse({ ...baseConfig, styleId: "custom:../x" }).success).toBe(false);
  });
});

describe("assets", () => {
  it("requires a license on every entry, and the shipped library is valid with its files present", async () => {
    const dir = await tempDir();
    await mkdir(path.join(dir, "assets"));
    await writeFile(path.join(dir, "assets/library.json"), JSON.stringify([{ file: "assets/a.png", keywords: ["a"], license: "", source: "s" }]));
    await expect(loadLibrary(dir)).rejects.toThrow("license");
    expect(await loadLibrary(await tempDir())).toEqual([]);
    const shipped = await loadLibrary("public");
    expect(shipped.length).toBeGreaterThan(0);
    for (const a of shipped) expect((await stat(path.join("public", a.file))).isFile()).toBe(true);
  });

  it("uses each image once, by keyword overlap, and leaves unmatched scenes without one", () => {
    const lib = [
      { file: "assets/a.svg", keywords: ["container"], license: "L", source: "s" },
      { file: "assets/b.svg", keywords: ["laptop", "komputer"], license: "L", source: "s" },
    ];
    const picked = matchAssets([{ text: "container container" }, { text: "container lagi" }, { text: "laptop komputer" }, { text: "tidak ada" }], lib);
    expect([...picked].map(([i, a]) => [i, a.file])).toEqual([[0, "assets/a.svg"], [2, "assets/b.svg"]]);
  });
});

describe("subtitles", () => {
  it("splits narration into short phrases without losing or reordering words", () => {
    const text = "Docker membungkus aplikasi beserta semua kebutuhannya, lalu menjalankannya sama di mana saja. Mudah, kan? Ya!";
    const phrases = splitPhrases(text);
    expect(phrases.join(" ")).toBe(text);
    for (const p of phrases) {
      expect(p.split(" ").length).toBeLessThanOrEqual(9);
      expect(p.length).toBeLessThanOrEqual(50);
    }
    expect(splitPhrases("")).toEqual([]);
  });

  it("spreads cues over the window in order, with no gaps and the exact end", () => {
    const cues = cuesFor("Satu dua tiga. Empat lima enam tujuh delapan sembilan sepuluh.", 0.3, 6.3);
    expect(cues[0].start).toBe(0.3);
    expect(cues.at(-1)!.end).toBe(6.3);
    cues.slice(1).forEach((c, i) => expect(c.start).toBe(cues[i].end));
    expect(cuesFor("x", 2, 2)).toEqual([]);
    expect(cuesFor("  ", 0, 2)).toEqual([]);
  });

  it("formats SRT times", () => {
    expect(srtTime(0)).toBe("00:00:00,000");
    expect(srtTime(3661.5)).toBe("01:01:01,500");
  });

  it("times cues to the audio of each scene, and the SRT adds the scene start", () => {
    const content = {
      title: "Judul",
      subtitle: "Sub",
      outro: "Dadah",
      introNarration: "Halo semuanya.",
      outroNarration: "Sampai jumpa.",
      points: [{ text: "x", narration: "Satu dua tiga." }, { text: "y", narration: " " }],
      durationSeconds: 20,
      audio: { intro: { src: "a", seconds: 5 }, points: [{ src: "b", seconds: 10 }, null], outro: { src: "c", seconds: 1 } },
    };
    const subs = buildSubtitles(content);
    expect(subs.intro).toEqual([{ start: 0.3, end: 5.3, text: "Halo semuanya." }]);
    expect(subs.points[1]).toEqual([]);
    const tl = coreTimeline(content);
    const srt = toSrt(content, subs);
    expect(srt).toContain(`1\n00:00:00,300 --> 00:00:05,300\nHalo semuanya.`);
    expect(srt).toContain(`${srtTime(tl.points[0].from / 30 + 0.3)} --> ${srtTime(tl.points[0].from / 30 + 10.3)}\nSatu dua tiga.`);
    expect(srt.split("\n\n").filter(Boolean)).toHaveLength(3);
  });

  it("without audio, shows the narration for its reading time inside the scene", () => {
    const subs = buildSubtitles({ title: "T", subtitle: "", outro: "O", points: [{ text: "Satu dua." }], durationSeconds: 12 });
    const cue = subs.points[0][0];
    expect(cue.start).toBe(0.3);
    expect(cue.end).toBeGreaterThan(2);
    expect(cue.end).toBeLessThanOrEqual(coreTimeline({ points: [1], durationSeconds: 12 }).points[0].duration / 30);
  });
});

describe("storyboard → content", () => {
  it("maps hook, points and outro, picks licensed images, hides placeholders, and says what is not rendered", async () => {
    const s = await ready({ sounds: true });
    const style = await resolveStyle("whiteboard", s.paths.styles);
    const library = await loadLibrary(s.paths.publicDir);
    const { script } = s.plan.script(s.scriptId)!;
    const { content, report } = storyboardToContent(script, s.settings, style, library);

    expect(content).toMatchObject({
      style: "whiteboard",
      title: "Apa itu wadah?",
      subtitle: "Satu paket",
      introNarration: "Pernah bingung soal kontainer? Ini jawabannya.",
      outro: "Sampai jumpa",
      outroNarration: "Ikuti untuk tips berikutnya.",
      placeholders: "hide",
      voice: { provider: "edge", rate: 1 },
      mix: { narrationVolume: 1, music: { src: "music/bed.mp3", volume: 0.1 } },
    });
    expect(content.points).toHaveLength(3);
    expect(content.points[0]).toMatchObject({ text: "Paket aplikasi", caption: "Aplikasi dan kebutuhannya", image: "assets/container.svg" });
    expect(content.points[1]).toMatchObject({ image: "assets/laptop.svg", code: "run app\nrun again" });
    expect(content.points[2]).not.toHaveProperty("image");
    expect(content.points[2]).not.toHaveProperty("caption");
    expect(content.durationSeconds).toBe(Math.ceil(script.estimatedSeconds));
    expect(report.scenesWithoutImage).toEqual([1, 4, 5]);
    expect(report.images.map((i) => [i.scene, i.license])).toEqual([[2, "Original untuk repositori ini"], [3, "Original untuk repositori ini"]]);
    expect(report.notRendered.join(" ")).toContain("visual");
    // The renderer accepts it, with and without the audio and subtitles added later.
    expect(validateContent(content as unknown as ReelContent)).toEqual([]);
  });

  it("applies a manifest's theme and keeps a built-in style's theme empty", async () => {
    const s = await ready();
    const lib = await loadLibrary(s.paths.publicDir);
    const { script } = s.plan.script(s.scriptId)!;
    const custom = storyboardToContent(script, s.settings, { id: "custom:x", label: "x", base: "minimalist", theme: { speed: 1.5 } }, lib).content;
    expect(custom).toMatchObject({ style: "minimalist", theme: { speed: 1.5 } });
    expect(storyboardToContent(script, s.settings, { id: "whiteboard", label: "w", base: "whiteboard", theme: {} }, lib).content).not.toHaveProperty("theme");
  });
});

describe("audio adapter (the real TTS command, fake edge-tts)", () => {
  it("runs scripts/voiceover.mjs in its own working directory and returns what it wrote", async () => {
    const dir = await tempDir();
    const tools = await fakeEdgeTools(dir);
    const cwd = await tempDir();
    const service = createAudioService({ cwd, env: { PATH: `${dir}${path.delimiter}${process.env.PATH}`, EDGE_TTS_BIN: tools.bin } });
    const content = { title: "Judul", subtitle: "Sub", points: [{ text: "Satu.", narration: "Satu." }, { text: "Dua.", narration: " " }], outro: "Dadah.", introNarration: "Halo.", outroNarration: "Dadah.", voice: { provider: "edge", rate: 1 } };
    const job = path.join(cwd, "job");
    const { audio } = await service.synthesize(content, job);
    expect(audio.intro).toMatchObject({ seconds: 1 });
    expect(audio.points[1]).toBeNull();
    expect(audio.outro?.src).toMatch(/^voiceover\/edge-[0-9a-f]{16}\.wav$/);
    expect(await readdir(path.join(cwd, "public/voiceover"))).toHaveLength(3);
    const first = (await tools.calls()).filter((c) => c[0] === "edge-tts").length;
    await service.synthesize(content, job);
    expect((await tools.calls()).filter((c) => c[0] === "edge-tts").length).toBe(first);
  });

  it("surfaces a failing command and enforces the time limit", async () => {
    const cwd = await tempDir();
    await expect(createAudioService({ cwd, env: { PATH: "/nonexistent", EDGE_TTS_BIN: "/nonexistent/edge-tts" } }).synthesize({ title: "T", subtitle: "", points: [{ text: "x" }], outro: "o", voice: { provider: "edge", rate: 1 } }, path.join(cwd, "j"))).rejects.toThrow(/Gagal|edge-tts|ENOENT/);
    const slow = createAudioService({ cwd, timeoutMs: 50, runner: (_c, _a, o) => new Promise((_, reject) => setTimeout(() => reject(new Error(`proses dihentikan setelah ${o.timeoutMs / 1000} detik`)), 60)) });
    await expect(slow.synthesize({}, path.join(cwd, "k"))).rejects.toThrow("dihentikan");
  });
});

describe("render pipeline", () => {
  it("turns the approved plan into video, thumbnail, subtitles and metadata, and records it once", async () => {
    const s = await ready({ sounds: true });
    const { render, reused } = await prepareRender(1, s.deps);
    expect(reused).toBe(false);
    expect(render.status).toBe("queued");
    const done = await runRender(render.id, {}, s.deps);
    expect(done.status).toBe("done");

    const dir = path.join(s.root, done.dir!);
    expect((await readdir(dir)).sort()).toEqual(["metadata.json", "props.json", "subtitles.srt", "thumbnail.png", "video.mp4"]);
    const meta = JSON.parse(await readFile(path.join(dir, "metadata.json"), "utf8"));
    expect(meta).toMatchObject({
      ideaId: 1,
      scriptId: s.scriptId,
      scriptVersion: 1,
      inputHash: render.inputHash,
      style: { id: "whiteboard", layout: "whiteboard" },
      voice: { provider: "edge", voice: "id-ID-GadisNeural", clips: 5, narrationSeconds: 10 },
      subtitles: { enabled: true },
      scenesWithoutImage: [1, 4, 5],
      sounds: [{ kind: "musik", license: "Original, dibuat sendiri" }],
      video: { width: 1080, height: 1920, fps: 30, hasAudio: true },
      remotion: "9.9.9",
    });
    expect(meta.subtitles.timing).toContain("perkiraan");
    expect(meta.video.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(s.renders.get(render.id)!.metadata).toEqual(meta);
    expect(meta.images.map((i: { license: string }) => i.license)).toEqual(["Original untuk repositori ini", "Original untuk repositori ini"]);

    // What the renderer received: narration, subtitles and mix, in a form its own validation accepts.
    const props = s.props()!;
    expect(validateContent(props)).toEqual([]);
    expect(props.audio?.points).toHaveLength(3);
    expect(props.subtitles?.intro[0].text).toContain("Pernah bingung");
    expect(props.mix?.music?.src).toBe("music/bed.mp3");
    expect(await readFile(path.join(dir, "subtitles.srt"), "utf8")).toContain("Pernah bingung soal kontainer?");
    expect(s.calls).toMatchObject({ render: 1, still: 1 });
    expect(s.calls.synth).toHaveLength(1);
  });

  it("does nothing the second time for the same input, and a forced re-render updates the same record", async () => {
    const s = await ready();
    const first = await prepareRender(1, s.deps);
    await runRender(first.render.id, {}, s.deps);

    const again = await prepareRender(1, s.deps);
    expect(again).toMatchObject({ reused: true, hash: first.hash });
    expect(again.render.id).toBe(first.render.id);
    expect(s.calls.render).toBe(1);

    const forced = await prepareRender(1, s.deps, { force: true });
    expect(forced.reused).toBe(false);
    s.renders.queue(forced.render.id, 1);
    await runRender(forced.render.id, {}, s.deps);
    expect(s.renders.list()).toHaveLength(1);
    expect(s.calls.render).toBe(2);
  });

  it("makes a new record only when the input changes: new script version, other style or voice, other asset", async () => {
    const s = await ready();
    const a = await prepareRender(1, s.deps);
    // New approved version with different text.
    s.approve(draft({ caption: "lain", scenes: draft().scenes.map((x, i) => (i === 4 ? { ...x, narration: "Sampai nanti ya." } : x)) }));
    const b = await prepareRender(1, s.deps);
    expect(b.hash).not.toBe(a.hash);
    expect(b.render.id).not.toBe(a.render.id);

    const other = await prepareRender(1, { ...s.deps, config: { ...s.settings, styleId: "minimalist" } });
    expect(other.hash).not.toBe(b.hash);
    const silent = await prepareRender(1, { ...s.deps, config: { ...s.settings, voice: { provider: "none" as const } } });
    expect(silent.hash).not.toBe(b.hash);
    expect(s.renders.list()).toHaveLength(4);

    // Replacing an image file changes the hash (so does an edit to the library).
    await writeFile(path.join(s.paths.publicDir, "assets/container.svg"), "<svg/>");
    expect((await prepareRender(1, s.deps)).hash).not.toBe(b.hash);
  });

  it("never produces from an idea or script that is not approved", async () => {
    const s = await setup();
    await expect(prepareRender(1, s.deps)).rejects.toThrow("berstatus proposed");
    s.plan.approveIdea(1);
    await expect(prepareRender(1, s.deps)).rejects.toThrow("belum punya naskah yang disetujui");
    s.plan.saveBrief(1, { objective: "o", keyMessage: "k", viewerTakeaway: "t", toneNotes: "n", mustInclude: [], avoid: [], callToAction: "c", facts: [] });
    const id = saveEditedScript(1, draft(), { plan: s.plan, research: s.research, config: s.settings });
    await expect(prepareRender(1, s.deps)).rejects.toThrow("belum punya naskah yang disetujui"); // a draft is not enough
    expect(s.renders.list()).toEqual([]);
    expect(s.calls).toEqual({ synth: [], render: 0, still: 0 });
    s.plan.approveScript(id);
    await expect(prepareRender(1, s.deps)).resolves.toBeDefined();
  });

  it("checks the gate again when the job runs, so a change after queuing stops it", async () => {
    const s = await ready();
    const { render } = await prepareRender(1, s.deps);
    s.plan.editIdea(1, { hook: "hook lain" }); // approval taken back after the render was queued
    await expect(runRender(render.id, {}, s.deps)).rejects.toThrow("berstatus proposed");
    expect(s.renders.get(render.id)).toMatchObject({ status: "failed" });
    expect(s.calls).toEqual({ synth: [], render: 0, still: 0 });

    const t = await ready();
    const prepared = await prepareRender(1, t.deps);
    t.approve(draft({ caption: "versi baru" }));
    await expect(runRender(prepared.render.id, {}, t.deps)).rejects.toThrow("input berubah");
  });

  it("asks before a paid TTS provider is used, and says how many characters", async () => {
    const s = await ready({ settings: { voice: { provider: "elevenlabs", voice: "abc", rate: 1 } } });
    const { render } = await prepareRender(1, s.deps);
    await expect(runRender(render.id, {}, s.deps)).rejects.toThrow(/berbayar: hingga \d+ karakter.*--confirm-paid/);
    expect(s.calls.synth).toEqual([]);
    s.renders.queue(render.id, 1);
    await expect(runRender(render.id, { confirmPaid: true }, s.deps)).resolves.toMatchObject({ status: "done" });
  });

  it("renders silent video without calling TTS, with subtitles timed to reading time", async () => {
    const s = await ready({ settings: { voice: { provider: "none" } } });
    const { render } = await prepareRender(1, s.deps);
    await runRender(render.id, {}, s.deps);
    expect(s.calls.synth).toEqual([]);
    expect(s.props()?.audio).toBeUndefined();
    expect(s.renders.get(render.id)!.metadata).toMatchObject({ voice: { provider: "none" } });
    expect(s.props()?.subtitles?.points[0].length).toBeGreaterThan(0);
  });

  it("can leave subtitles out", async () => {
    const s = await ready({ settings: { production: { subtitles: false, narrationVolume: 0.8 } } });
    const { render } = await prepareRender(1, s.deps);
    await runRender(render.id, {}, s.deps);
    expect(s.props()?.subtitles).toBeUndefined();
    expect(s.props()?.mix?.narrationVolume).toBe(0.8);
    expect(await readdir(path.join(s.root, s.renders.get(render.id)!.dir!))).not.toContain("subtitles.srt");
  });

  it("fails visibly, leaves no half-written video, and does not hide a missing sound file", async () => {
    const s = await ready({ failRender: true });
    const { render } = await prepareRender(1, s.deps);
    await expect(runRender(render.id, {}, s.deps)).rejects.toThrow("boom");
    expect(s.renders.get(render.id)).toMatchObject({ status: "failed", error: "render gagal: boom" });
    expect(await readdir(path.join(s.paths.renders, `1-${render.inputHash.slice(0, 12)}`))).not.toContain("video.mp4");

    const m = await ready({ sounds: true });
    await (await import("node:fs/promises")).rm(path.join(m.paths.publicDir, "music/bed.mp3"));
    await expect(prepareRender(1, m.deps)).rejects.toThrow("file musik tidak ditemukan");
  });

  it.each([
    [{ width: 720 }, "resolusi 720x1920"],
    [{ fps: 24 }, "24 fps"],
    [{ durationSeconds: 99 }, "durasi 99.00 detik"],
    [{ hasAudio: false }, "tanpa jalur audio"],
  ])("rejects a result that does not match the request: %j", async (probe, message) => {
    const s = await ready({ probe });
    const { render } = await prepareRender(1, s.deps);
    await expect(runRender(render.id, {}, s.deps)).rejects.toThrow(message.includes("audio") ? "tidak punya jalur audio" : message);
    expect(s.renders.get(render.id)!.status).toBe("failed");
  });
});

describe("render commands and worker", () => {
  const cli = async (options: Options = {}) => {
    const s = await ready(options);
    const lines: string[] = [];
    const paths = { ...s.paths, inbox: path.join(s.root, "inbox") };
    const context = { paths, config: s.settings, db: s.db, repo: s.research, plan: s.plan, renders: s.renders, review: createReviewRepo(s.db), reviewDeps: (() => ({})) as never, publications: {} as never, publishingDeps: (() => ({})) as never, schedule: {} as never, analytics: {} as never, schedulingDeps: (() => ({})) as never, jobs: s.jobs, log: s.worker.log, worker: s.worker } as never;
    return { ...s, lines, run: (...argv: string[]) => runCommand(argv, context, (l) => lines.push(l)) };
  };

  it("queues, runs through the worker, reports reuse, and lists", async () => {
    const s = await cli();
    await s.run("render", "new", "1");
    expect(s.renders.get(1)).toMatchObject({ status: "queued", jobId: 1 });
    expect(s.jobs.get(1)).toMatchObject({ type: "render.run", maxAttempts: 1, status: "queued" });
    await expect(s.run("render", "new", "1")).rejects.toThrow("sedang queued");

    await processNext(s.worker);
    expect(s.renders.get(1)!.status).toBe("done");
    s.lines.length = 0;
    await s.run("render", "new", "1");
    expect(s.lines.join("\n")).toContain("sudah ada");
    expect(s.jobs.get(2)).toBeUndefined();

    await s.run("render", "new", "1", "--force", "--now");
    expect(s.renders.list()).toHaveLength(1);
    expect(s.lines.join("\n")).toContain("thumbnail.png");
    s.lines.length = 0;
    await s.run("render", "list");
    expect(s.lines[0]).toMatch(/^#1 ide #1 naskah #1 \[done, review pending\] workspace\/renders\/1-/);
    await s.run("render", "show", "1");
    expect(JSON.parse(s.lines.slice(1).join("\n")).metadata.video.width).toBe(1080);
  });

  it("refuses unapproved ideas before queuing anything", async () => {
    const s = await cli();
    s.plan.rejectIdea(1);
    await expect(s.run("render", "new", "1")).rejects.toThrow("berstatus rejected");
    expect(s.jobs.get(1)).toBeUndefined();
  });

  it("marks a render failed when its job fails or its worker died", async () => {
    const s = await cli({ failRender: true });
    await expect(s.run("render", "new", "1", "--now")).rejects.toThrow("boom");
    expect(s.renders.get(1)).toMatchObject({ status: "failed", error: "render gagal: boom" });

    const t = await cli();
    await t.run("render", "new", "1");
    t.jobs.claim(-1); // claimed, then the process vanished
    t.renders.start(1);
    await processNext(t.worker);
    expect(t.renders.get(1)).toMatchObject({ status: "failed", error: "lease expired; outcome unknown" });
    // A failed render can be queued again.
    await t.run("render", "new", "1");
    expect(t.renders.get(1)!.status).toBe("queued");
  });
});
