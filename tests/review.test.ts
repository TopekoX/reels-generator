/** Review and QC: checks, preview, approval bound to hashes, revision, and the publication gate. */
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createRenderer, wavLevels } from "../adapters/render/remotion";
import { runCommand } from "../cli/commands";
import { approveRender, rejectRender, requestRevision, revokeApproval } from "../core/review/approval";
import { evaluate, summarize, type Facts } from "../core/review/checks";
import { requirePublishable } from "../core/review/gate";
import { pngSize, runQc } from "../core/review/qc";
import { renderSheet } from "../core/review/sheet";
import type { Check } from "../core/review/types";
import { prepareRender, runRender } from "../core/production/pipeline";
import { draft } from "./production-fixtures";
import { ready, type Options } from "./studio-fixtures";

const rendered = async (options: Options = {}) => {
  const s = await ready(options);
  const { render } = await prepareRender(1, s.deps);
  await runRender(render.id, {}, s.deps);
  return { ...s, id: render.id, file: (name: string) => path.join(s.root, s.renders.get(render.id)!.dir!, name) };
};

const approval = { aiDisclosure: false, manualChecked: true, acceptWarnings: true };

const good: Facts = {
  format: { width: 1080, height: 1920, fps: 30 },
  duration: { min: 15, max: 60 },
  provider: "none",
  subtitlesEnabled: true,
  hasMusicOrSfx: false,
  files: { video: true, thumbnail: true, metadata: true, subtitles: true },
  videoHashMatches: true,
  thumbnail: { width: 1080, height: 1920 },
  probe: { durationSeconds: 30, width: 1080, height: 1920, fps: 30, hasAudio: true },
  metadataSeconds: 30,
  loudness: { meanDb: -20, maxDb: -3 },
  scenes: [{ role: "point", narration: "Satu dua tiga", onScreenText: "x", caption: "", sourceRefs: ["S1"] }],
  caption: "caption",
  hashtags: ["#a", "#b", "#c"],
  sources: [{ ref: "S1", kind: "web", url: "https://a.example.com", title: "A", publishedAt: null, retrievedAt: "x", excerpts: ["teks"] }],
  researchConfidence: "sedang",
  scenesWithoutImage: [],
  licenses: { images: ["Original"], sounds: [] },
  subtitleCues: { count: 5, lastEnd: 29 },
  planProblems: [],
};
const status = (facts: Facts, id: string): Check["status"] | undefined => evaluate(facts).find((c) => c.id === id)?.status;

describe("automated checks", () => {
  it("pass on good facts, and list the five things only a person can judge", () => {
    const checks = evaluate(good);
    expect(checks.filter((c) => c.status === "fail" || c.status === "warn")).toEqual([]);
    expect(checks.filter((c) => c.status === "manual").map((c) => c.id)).toEqual(["m-audio", "m-visual", "m-facts", "m-rights", "m-policy"]);
    expect(summarize(checks)).toEqual({ pass: checks.length - 5, warn: 0, fail: 0, manual: 5 });
  });

  it.each<[string, Partial<Facts>, string, Check["status"]]>([
    ["missing thumbnail", { files: { ...good.files, thumbnail: false } }, "files", "fail"],
    ["missing subtitles file when enabled", { files: { ...good.files, subtitles: false } }, "files", "fail"],
    ["video changed after render", { videoHashMatches: false }, "integrity", "fail"],
    ["plan changed", { planProblems: ["ide berubah"] }, "plan", "fail"],
    ["empty caption", { caption: " " }, "caption", "fail"],
    ["too few hashtags", { hashtags: ["#a"] }, "caption", "fail"],
    ["wrong resolution", { probe: { ...good.probe, width: 720 } }, "format", "fail"],
    ["wrong fps", { probe: { ...good.probe, fps: 24 } }, "format", "fail"],
    ["too short", { probe: { ...good.probe, durationSeconds: 10 } }, "duration", "fail"],
    ["too long", { probe: { ...good.probe, durationSeconds: 61 } }, "duration", "fail"],
    ["differs from metadata", { metadataSeconds: 25 }, "duration-meta", "warn"],
    ["no audio but narration expected", { provider: "edge", probe: { ...good.probe, hasAudio: false } }, "audio", "fail"],
    ["no audio, none expected", { probe: { ...good.probe, hasAudio: false } }, "audio", "warn"],
    ["clipping", { loudness: { meanDb: -12, maxDb: -0.2 } }, "audio", "warn"],
    ["too quiet", { loudness: { meanDb: -45, maxDb: -20 } }, "audio", "warn"],
    ["too loud", { loudness: { meanDb: -6, maxDb: -2 } }, "audio", "warn"],
    ["level unreadable", { loudness: null }, "audio", "warn"],
    ["empty subtitles", { subtitleCues: { count: 0, lastEnd: 0 } }, "subtitles", "fail"],
    ["subtitles past the end", { subtitleCues: { count: 3, lastEnd: 45 } }, "subtitles", "fail"],
    ["thumbnail not a PNG", { thumbnail: null }, "thumbnail", "fail"],
    ["thumbnail wrong size", { thumbnail: { width: 100, height: 100 } }, "thumbnail", "warn"],
    ["dangling source ref", { scenes: [{ ...good.scenes[0], sourceRefs: ["S9"] }] }, "sources", "fail"],
    ["no research", { sources: null, scenes: [{ ...good.scenes[0], sourceRefs: [] }] }, "sources", "warn"],
    ["invented metric", { scenes: [{ ...good.scenes[0], narration: "Ditonton 9 juta kali", sourceRefs: ["S1"] }] }, "claims-metrics", "fail"],
    ["number without a source", { scenes: [{ ...good.scenes[0], narration: "Ada 42 langkah", sourceRefs: [] }] }, "claims-numbers", "warn"],
    ["low research confidence", { researchConfidence: "rendah" }, "research-confidence", "warn"],
    ["missing license", { licenses: { images: [" "], sounds: [] } }, "licenses", "fail"],
    ["scene without image", { scenesWithoutImage: [2, 4] }, "images", "warn"],
    ["edge TTS", { provider: "edge" }, "tts-commercial", "warn"],
  ])("%s", (_name, patch, id, expected) => {
    expect(status({ ...good, ...patch }, id)).toBe(expected);
  });

  it("supports a metric number that the cited source contains", () => {
    const facts = { ...good, scenes: [{ ...good.scenes[0], narration: "Ditonton 2 juta kali" }], sources: [{ ...good.sources![0], excerpts: ["Video itu ditonton 2 juta kali."] }] };
    expect(status(facts, "claims-metrics")).toBe("pass");
  });

  it("reads PNG sizes", () => {
    const png = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47]).copy(png);
    png.writeUInt32BE(1080, 16);
    png.writeUInt32BE(1920, 20);
    expect(pngSize(png)).toEqual({ width: 1080, height: 1920 });
    expect(pngSize(Buffer.from("not a png at all, really not"))).toBeNull();
  });
});

describe("loudness and preview adapters", () => {
  const wav = (samples: number[]) => {
    const b = Buffer.alloc(44 + samples.length * 2);
    b.write("RIFF", 0);
    b.write("WAVEfmt ", 8);
    b.write("data", 36);
    b.writeUInt32LE(samples.length * 2, 40);
    samples.forEach((v, i) => b.writeInt16LE(v, 44 + i * 2));
    return b;
  };

  it("measures RMS and peak of PCM audio", () => {
    expect(wavLevels(wav([16384, -16384, 16384, -16384]))).toEqual({ meanDb: -6, maxDb: -6 });
    expect(wavLevels(wav([0, 0, 0]))).toEqual({ meanDb: -120, maxDb: -120 });
    expect(wavLevels(wav([32767, 0, 0, 0]))!.maxDb).toBe(0);
    expect(wavLevels(wav([]))).toBeNull();
    expect(wavLevels(Buffer.from("not a wav"))).toBeNull();
  });

  it("decodes through ffmpeg, tolerates a file without audio, and builds the preview command", async () => {
    const calls: string[][] = [];
    const decoding = createRenderer({
      runner: async (_c, args) => {
        calls.push(args);
        await writeFile(args.at(-1)!, wav([16384, -16384]));
        return { stdout: "", stderr: "" };
      },
    });
    expect(await decoding.loudness("v.mp4")).toEqual({ meanDb: -6, maxDb: -6 });
    expect(calls[0]).toEqual(expect.arrayContaining(["ffmpeg", "-i", "v.mp4", "-vn"]));
    expect(await createRenderer({ runner: () => Promise.reject(new Error("no audio stream")) }).loudness("v.mp4")).toBeNull();
    await decoding.preview({ video: "in.mp4", out: "out.mp4" });
    expect(calls.at(-1)).toEqual(expect.arrayContaining(["ffmpeg", "-i", "in.mp4", "scale=540:-2", "out.mp4"]));
  });
});

describe("QC run", () => {
  it("makes the preview, stores a report bound to the file hashes, and writes the review sheet", async () => {
    const s = await rendered();
    const { id, report } = await runQc(s.id, s.reviewDeps);
    expect((await readdir(path.dirname(s.file("x")))).sort()).toEqual(["metadata.json", "preview.mp4", "props.json", "qc.json", "review.html", "review.md", "subtitles.srt", "thumbnail.png", "video.mp4"]);
    expect(report.summary.fail).toBe(0);
    expect(report.summary.manual).toBe(5);
    expect(report.checks.find((c) => c.id === "tts-commercial")?.status).toBe("warn");
    expect(report.videoHash).toMatch(/^[0-9a-f]{64}$/);
    expect(s.review.latestReport(s.id)).toMatchObject({ id, videoHash: report.videoHash, captionHash: report.captionHash });
    expect(JSON.parse(await readFile(s.file("qc.json"), "utf8")).summary).toEqual(report.summary);
    const md = await readFile(s.file("review.md"), "utf8");
    expect(md).toContain("Bisa disetujui setelah Anda memeriksa 5 butir manual dan membaca");
    expect(md).toContain("[PERIKSA SENDIRI]");
    expect(md).toContain(`review approve ${s.id} --ai-disclosure yes|no --manual-checked --accept-warnings`);
    expect(await readFile(s.file("review.html"), "utf8")).toContain('<video src="preview.mp4" controls>');
    expect(s.review.events(s.id).map((e) => e.kind)).toEqual(["qc_run"]);
    // A second run adds a report instead of overwriting history.
    await runQc(s.id, s.reviewDeps);
    expect(s.review.latestReport(s.id)!.id).toBe(id + 1);
  });

  it("escapes text in the HTML sheet", () => {
    const s = renderSheet({
      renderId: 1,
      idea: { id: 1, title: "<script>alert(1)</script>" } as never,
      script: { version: 1, script: { hook: { type: "klaim", text: "<b>x</b>", alternatives: [] }, scenes: [], caption: '"c"', hashtags: [], estimatedSeconds: 1, warnings: [] } } as never,
      report: { checks: [{ id: "a", group: "g", title: "<i>t</i>", status: "warn", detail: "&" }], summary: { pass: 0, warn: 1, fail: 0, manual: 0 }, videoHash: "a".repeat(64), captionHash: "b".repeat(64), scriptHash: "", createdAt: "t" },
      status: "pending",
      hasPreview: false,
    });
    expect(s.html).not.toContain("<script>");
    expect(s.html).not.toContain("<b>x");
    expect(s.html).toContain("&lt;script&gt;");
    expect(s.html).not.toContain("<video");
  });

  it("flags a video changed after rendering, a missing file, and a failed preview", async () => {
    const s = await rendered({ failPreview: true });
    await writeFile(s.file("video.mp4"), "someone edited this");
    await rm(s.file("thumbnail.png"));
    const { report } = await runQc(s.id, s.reviewDeps);
    const failed = report.checks.filter((c) => c.status === "fail").map((c) => c.id);
    expect(failed).toEqual(expect.arrayContaining(["integrity", "files"]));
    expect(report.checks.find((c) => c.id === "preview")?.status).toBe("warn");
    expect(await readFile(s.file("review.md"), "utf8")).toContain("TIDAK BISA DISETUJUI");
    await expect(approveRender(s.id, approval, s.reviewDeps)).rejects.toThrow(/gagal/);
  });

  it("refuses to review a render that is not finished", async () => {
    const s = await ready();
    const { render } = await prepareRender(1, s.deps);
    await expect(runQc(render.id, s.reviewDeps)).rejects.toThrow("belum selesai");
  });
});

describe("approval", () => {
  it("asks for everything explicitly, in order, and records what the person chose", async () => {
    const s = await rendered();
    await expect(approveRender(s.id, approval, s.reviewDeps)).rejects.toThrow("belum diperiksa");
    await runQc(s.id, s.reviewDeps);
    await expect(approveRender(s.id, { ...approval, aiDisclosure: undefined }, s.reviewDeps)).rejects.toThrow("--ai-disclosure");
    await expect(approveRender(s.id, { ...approval, manualChecked: false }, s.reviewDeps)).rejects.toThrow(/--manual-checked[^]*Dengarkan narasi/);
    await expect(approveRender(s.id, { ...approval, acceptWarnings: false }, s.reviewDeps)).rejects.toThrow(/--accept-warnings[^]*edge-tts/);
    expect(s.renders.get(s.id)!.reviewStatus).toBe("pending");
    expect(s.review.activeApproval(s.id)).toBeUndefined();

    const approvalId = await approveRender(s.id, { aiDisclosure: true, manualChecked: true, acceptWarnings: true, note: "ok" }, s.reviewDeps);
    expect(s.renders.get(s.id)!.reviewStatus).toBe("approved");
    expect(s.review.activeApproval(s.id)).toMatchObject({ id: approvalId, disclosures: { aiGenerated: true }, warningsAcknowledged: ["sources", "images", "tts-commercial"], note: "ok" });
    await expect(approveRender(s.id, approval, s.reviewDeps)).rejects.toThrow("berstatus review approved");
    expect(s.review.events(s.id).map((e) => e.kind)).toEqual(["qc_run", "approved"]);
  });

  it("refuses a QC report that is out of date", async () => {
    const s = await rendered();
    await runQc(s.id, s.reviewDeps);
    await writeFile(s.file("video.mp4"), "a different video");
    await expect(approveRender(s.id, approval, s.reviewDeps)).rejects.toThrow("usang");
  });

  it("cannot approve when the idea or script is no longer the approved one", async () => {
    const s = await rendered();
    await runQc(s.id, s.reviewDeps);
    s.plan.editIdea(1, { hook: "hook lain" });
    await expect(approveRender(s.id, approval, s.reviewDeps)).rejects.toThrow("berstatus proposed");
  });
});

describe("publication gate: nothing publishes before approval", () => {
  const approved = async (options: Options = {}) => {
    const s = await rendered(options);
    await runQc(s.id, s.reviewDeps);
    await approveRender(s.id, approval, s.reviewDeps);
    return s;
  };

  it("refuses at every stage before approval", async () => {
    const s = await ready();
    await expect(requirePublishable(99, s.reviewDeps)).rejects.toThrow("tidak ada");
    const { render } = await prepareRender(1, s.deps);
    await expect(requirePublishable(render.id, s.reviewDeps)).rejects.toThrow("belum selesai");
    await runRender(render.id, {}, s.deps);
    await expect(requirePublishable(render.id, s.reviewDeps)).rejects.toThrow("berstatus review pending");
    await runQc(render.id, s.reviewDeps);
    await expect(requirePublishable(render.id, s.reviewDeps)).rejects.toThrow("berstatus review pending");
  });

  it("returns the approved package, with the person's disclosure choice", async () => {
    const s = await approved();
    const p = await requirePublishable(s.id, s.reviewDeps);
    expect(p).toMatchObject({ renderId: s.id, caption: "Belajar singkat", hashtags: ["#belajar", "#tips", "#singkat"], disclosures: { aiGenerated: false } });
    expect(p.videoFile).toBe(s.file("video.mp4"));
    expect(p.thumbnailFile).toBe(s.file("thumbnail.png"));
    expect(p.subtitlesFile).toBe(s.file("subtitles.srt"));
  });

  it("stops when the video file changes", async () => {
    const s = await approved();
    await writeFile(s.file("video.mp4"), "swapped");
    await expect(requirePublishable(s.id, s.reviewDeps)).rejects.toThrow("file video berbeda");
    await rm(s.file("video.mp4"));
    await expect(requirePublishable(s.id, s.reviewDeps)).rejects.toThrow("file video tidak ditemukan");
  });

  it("stops when the caption or hashtags change behind the repository's back", async () => {
    const s = await approved();
    const script = s.plan.script(1)!.script;
    script.caption = "caption yang diam-diam diganti";
    s.db.prepare("UPDATE scripts SET content = ? WHERE id = 1").run(JSON.stringify(script));
    await expect(requirePublishable(s.id, s.reviewDeps)).rejects.toThrow("berbeda dari yang disetujui");
  });

  it("stops when the idea is edited, or a newer script replaces this one", async () => {
    const a = await approved();
    a.plan.editIdea(1, { hook: "hook lain" });
    await expect(requirePublishable(a.id, a.reviewDeps)).rejects.toThrow("berstatus proposed");

    const b = await approved();
    b.approve(draft({ caption: "versi baru" })); // supersedes the script this render was made from
    await expect(requirePublishable(b.id, b.reviewDeps)).rejects.toThrow("bukan dari naskah yang berlaku");
  });

  it("stops after revoke, revision request and rejection", async () => {
    const a = await approved();
    revokeApproval(a.id, "ragu", a.reviewDeps);
    expect(a.renders.get(a.id)!.reviewStatus).toBe("pending");
    await expect(requirePublishable(a.id, a.reviewDeps)).rejects.toThrow("berstatus review pending");
    expect(() => revokeApproval(a.id, "lagi", a.reviewDeps)).toThrow("tidak punya persetujuan aktif");

    const b = await approved();
    requestRevision(b.id, "hook kurang kuat", b.reviewDeps);
    await expect(requirePublishable(b.id, b.reviewDeps)).rejects.toThrow("revision_required");

    const c = await approved();
    rejectRender(c.id, "tidak layak", c.reviewDeps);
    await expect(requirePublishable(c.id, c.reviewDeps)).rejects.toThrow("rejected");
    expect(c.review.activeApproval(c.id)).toBeUndefined();
  });

  it("drops the approval when the same input is rendered again", async () => {
    const s = await approved();
    const again = await prepareRender(1, s.deps, { force: true });
    s.renders.queue(again.render.id, 1);
    await runRender(again.render.id, {}, s.deps);
    expect(s.renders.get(s.id)!.reviewStatus).toBe("pending");
    expect(s.review.activeApproval(s.id)).toBeUndefined();
    expect(s.review.events(s.id).map((e) => e.kind)).toContain("invalidated");
    await expect(requirePublishable(s.id, s.reviewDeps)).rejects.toThrow("berstatus review pending");
    expect(s.review.approvals(s.id)).toHaveLength(1); // history is kept
  });
});

describe("revision", () => {
  it("needs a note, ends the approval, and leads to a new render that is reviewed from scratch", async () => {
    const s = await rendered();
    await runQc(s.id, s.reviewDeps);
    expect(() => requestRevision(s.id, "  ", s.reviewDeps)).toThrow("--note wajib");
    await approveRender(s.id, approval, s.reviewDeps);
    requestRevision(s.id, "Hook kurang kuat", s.reviewDeps);
    expect(s.renders.get(s.id)!.reviewStatus).toBe("revision_required");
    expect(s.review.activeApproval(s.id)).toBeUndefined();
    await expect(approveRender(s.id, approval, s.reviewDeps)).rejects.toThrow(/revision_required.*render baru/);
    expect(s.review.events(s.id).map((e) => [e.kind, e.note])).toContainEqual(["revision_requested", "Hook kurang kuat"]);

    // The revised script gets its own render, which starts pending.
    s.approve(draft({ caption: "hook lebih kuat" }));
    const next = await prepareRender(1, s.deps);
    expect(next.render.id).not.toBe(s.id);
    await runRender(next.render.id, {}, s.deps);
    expect(s.renders.get(next.render.id)!.reviewStatus).toBe("pending");
    await expect(requirePublishable(next.render.id, s.reviewDeps)).rejects.toThrow("pending");
    await runQc(next.render.id, s.reviewDeps);
    await approveRender(next.render.id, approval, s.reviewDeps);
    await expect(requirePublishable(next.render.id, s.reviewDeps)).resolves.toBeDefined();
    // The old one stays closed.
    await expect(requirePublishable(s.id, s.reviewDeps)).rejects.toThrow();
  });
});

describe("review commands", () => {
  const cli = async (options: Options = {}) => {
    const s = await rendered(options);
    const lines: string[] = [];
    const context = { paths: { ...s.paths, inbox: "" }, config: s.settings, db: s.db, repo: s.research, plan: s.plan, renders: s.renders, review: s.review, reviewDeps: () => s.reviewDeps, jobs: s.jobs, log: s.worker.log, worker: s.worker } as never;
    return { ...s, lines, run: (...argv: string[]) => runCommand(argv, context, (l) => lines.push(l)) };
  };

  it("walks review → approve → publishable, and says no before approval", async () => {
    const s = await cli();
    process.exitCode = 0;
    await s.run("review", "publishable", String(s.id));
    expect(s.lines.at(-1)).toContain("publikasi ditolak");
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;

    await expect(s.run("review", "show", String(s.id))).rejects.toThrow("review run");
    await s.run("review", "run", String(s.id));
    expect(s.lines.join("\n")).toMatch(/\d+ lulus, 3 peringatan, 0 gagal, 5 butir manual/);
    await expect(s.run("review", "approve", String(s.id), "--ai-disclosure", "maybe")).rejects.toThrow("yes atau no");
    await expect(s.run("review", "approve", String(s.id), "--manual-checked", "--accept-warnings")).rejects.toThrow("--ai-disclosure");
    await s.run("review", "approve", String(s.id), "--ai-disclosure", "yes", "--manual-checked", "--accept-warnings", "--note", "siap");

    s.lines.length = 0;
    await s.run("review", "publishable", String(s.id));
    expect(s.lines.join("\n")).toContain("Boleh dipublikasikan");
    expect(s.lines.join("\n")).toContain("label AI: ya");
    expect(process.exitCode).toBe(0);

    s.lines.length = 0;
    await s.run("review", "show", String(s.id));
    expect(s.lines.join("\n")).toMatch(/Persetujuan aktif #1 \(AI disclosure: ya\)[^]*approved: siap/);

    await s.run("review", "revise", String(s.id), "--note", "ganti hook");
    await s.run("render", "list");
    expect(s.lines.join("\n")).toContain("review revision_required");
    await s.run("review", "publishable", String(s.id));
    expect(s.lines.at(-1)).toContain("publikasi ditolak");
    process.exitCode = 0;
  });
});

