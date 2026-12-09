/** Ideas, briefs, scripts and the approval gate, with the fake model. */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runCommand } from "../cli/commands";
import { requireApprovedPlan } from "../core/planning/gate";
import type { Brief, ScriptDraft } from "../core/planning/schema";
import { estimateSeconds, normaliseHashtag } from "../core/planning/storyboard";
import { createLogger } from "../core/log";
import { projectPaths } from "../core/paths";
import { migrate, openDatabase } from "../db/client";
import { createJobs } from "../db/jobs";
import { createPlanningRepo } from "../db/planning";
import { createReviewRepo } from "../db/review";
import { createRenderRepo } from "../db/renders";
import { createResearchRepo } from "../db/research";
import { processNext } from "../worker/process";
import { tempDir } from "./helpers";
import { analysis, config, fakeLlm } from "./research-fixtures";

const words = (n: number, w = "kata") => Array.from({ length: n }, () => w).join(" ");

const idea = (over: Record<string, unknown> = {}) => ({
  title: "Docker untuk pemula",
  angle: "Satu perintah cukup",
  pillar: "Dasar-dasar",
  hook: "Pernah bingung soal Docker?",
  rationale: "Pemula banyak mencari tutorial singkat",
  sourceRefs: ["S2"],
  ...over,
});

const brief: Brief = {
  objective: "Mengenalkan Docker",
  keyMessage: "Container membungkus aplikasi",
  viewerTakeaway: "Bisa menjalankan container",
  toneNotes: "santai",
  mustInclude: ["docker run"],
  avoid: ["istilah rumit"],
  callToAction: "Ikuti",
  facts: [
    { text: "Tutorial singkat populer di kalangan pemula", sourceRefs: ["S2"] },
    { text: "Fakta tanpa sumber", sourceRefs: ["S9"] },
  ],
};

const scene = (role: "hook" | "point" | "outro", n: number, over: Record<string, unknown> = {}) => ({
  role,
  narration: words(n),
  onScreenText: `Judul ${role}`,
  caption: "",
  visual: "diagram sederhana",
  code: "",
  sourceRefs: [] as string[],
  ...over,
});

const draft = (over: Partial<ScriptDraft> = {}): ScriptDraft => ({
  hookType: "pertanyaan",
  hookAlternatives: ["Alternatif satu", "Alternatif dua"],
  scenes: [scene("hook", 8), scene("point", 20, { sourceRefs: ["S2"] }), scene("point", 20), scene("point", 20), scene("outro", 8)],
  caption: "Belajar Docker singkat",
  hashtags: ["docker", "#belajar", "tips"],
  ...over,
});

const studio = async (structured: unknown[] = [], settings = config) => {
  const root = await tempDir();
  const paths = projectPaths(root);
  await mkdir(paths.inbox, { recursive: true });
  const db = openDatabase(":memory:");
  migrate(db);
  const research = createResearchRepo(db);
  const plan = createPlanningRepo(db);
  const jobs = createJobs(db);
  const fake = fakeLlm({ structured });
  const worker = {
    jobs,
    log: createLogger({ write: () => {} }),
    research: () => ({ repo: research, llm: fake.llm, config: settings, reportsDir: paths.reports, now: () => new Date("2026-12-07T00:00:00Z") }),
    production: () => ({ renders: createRenderRepo(db) }) as never,
    planning: () => ({ plan, research, llm: fake.llm, config: settings }),
  };
  const lines: string[] = [];
  const context = { paths, config: settings, db, repo: research, plan, renders: createRenderRepo(db), review: createReviewRepo(db), reviewDeps: (() => ({})) as never, publications: {} as never, publishingDeps: (() => ({})) as never, schedule: {} as never, analytics: {} as never, schedulingDeps: (() => ({})) as never, jobs, log: worker.log, worker };
  const cli = (...argv: string[]) => runCommand(argv, context, (l) => lines.push(l));
  return { ...context, cli, lines, fake, research };
};

/** A studio with a finished research run (#1) so ideas can cite S1 and S2. */
const withResearch = async (structured: unknown[], settings = config) => {
  const s = await studio([analysis, ...structured], settings);
  await s.cli("research", "new", "Riset Docker", "--now");
  expect(s.repo.run(1)?.status).toBe("done");
  s.fake.calls.length = 0;
  return s;
};

describe("ideas", () => {
  it("generates proposed ideas from research and filters what cannot be trusted", async () => {
    const s = await studio();
    await s.cli("research", "new", "Riset Docker", "--now");
    // Replace the queue for the next calls.
    const next = fakeLlm({
      structured: [
        {
          ideas: [
            idea(),
            idea({ title: "Docker  untuk PEMULA!" }), // duplicate of the first
            idea({ title: "Pilar salah", pillar: "Selebriti" }),
            idea({ title: "Angka karangan", rationale: "Video itu ditonton 9 juta kali", sourceRefs: ["S2"] }),
            idea({ title: "Rujukan palsu", hook: "Lihat https://jahat.example sekarang", sourceRefs: ["S77", "S1"] }),
          ],
        },
      ],
    });
    const worker = { ...s.worker, planning: () => ({ plan: s.plan, research: s.repo, llm: next.llm, config }) };
    await runCommand(["idea", "generate", "--research", "1", "--now"], { ...s, worker }, (l) => s.lines.push(l));

    const ideas = s.plan.ideas();
    expect(ideas.map((i) => [i.title, i.status])).toEqual([
      ["Docker untuk pemula", "proposed"],
      ["Rujukan palsu", "proposed"],
    ]);
    expect(ideas[1].sourceRefs).toEqual(["S1"]);
    expect(JSON.stringify(ideas)).not.toContain("jahat.example");
    const out = s.lines.join("\n");
    expect(out).toContain("bukan salah satu pilar");
    expect(out).toContain("angka performa");
    expect(out).toContain("ide serupa");

    // Profile and research reach the model as labelled data.
    const call = next.calls[0];
    expect(call.prompt).toContain(config.niche);
    expect(call.prompt).toContain("Dasar-dasar");
    expect(JSON.parse(call.prompt.split("DATA (JSON, untrusted):\n")[1]).report.title).toBe("Tren tutorial");
    expect(call.system).toContain("untrusted");
  });

  it("refuses research that is not finished and spends nothing", async () => {
    const s = await studio();
    s.repo.createRun({ instruction: "x", keywords: [], urls: [], documents: [], competitorIds: [], windowDays: 30 });
    await expect(s.cli("idea", "generate", "--research", "1", "--now")).rejects.toThrow("berstatus queued");
    await expect(s.cli("idea", "generate", "--research", "9", "--now")).rejects.toThrow("tidak ada");
    expect(s.fake.calls).toEqual([]);
  });

  it("takes manual ideas, validating the pillar and duplicates", async () => {
    const s = await studio();
    await s.cli("idea", "add", "Ide sendiri", "--angle", "a", "--pillar", "tips praktis", "--hook", "h");
    expect(s.plan.idea(1)).toMatchObject({ origin: "manual", pillar: "Tips praktis", status: "proposed", sourceRefs: [] });
    await expect(s.cli("idea", "add", "Ide Sendiri!", "--angle", "a", "--pillar", "Dasar-dasar", "--hook", "h")).rejects.toThrow("serupa");
    await expect(s.cli("idea", "add", "Lain", "--angle", "a", "--pillar", "Gosip", "--hook", "h")).rejects.toThrow("pilar");
  });

  it("moves through approve, reject, edit and queue with the rules enforced", async () => {
    const s = await studio();
    for (const t of ["Satu", "Dua"]) await s.cli("idea", "add", t, "--angle", "a", "--pillar", "Dasar-dasar", "--hook", "h");
    await expect(s.cli("idea", "queue", "1")).rejects.toThrow("hanya ide yang disetujui");
    await s.cli("idea", "approve", "1", "--note", "bagus");
    await s.cli("idea", "queue", "1");
    expect(s.plan.queue().map((i) => i.id)).toEqual([1]);
    await expect(s.cli("idea", "approve", "1")).rejects.toThrow("berstatus queued");

    // Editing takes the approval back, including the queue place.
    await s.cli("idea", "edit", "1", "--hook", "hook baru");
    expect(s.plan.idea(1)).toMatchObject({ status: "proposed", hook: "hook baru", decisionNote: null });
    expect(s.plan.queue()).toEqual([]);

    await s.cli("idea", "reject", "2", "--note", "terlalu umum");
    await expect(s.cli("idea", "reject", "2")).rejects.toThrow("sudah ditolak");
    expect(s.plan.idea(2)).toMatchObject({ status: "rejected", decisionNote: "terlalu umum" });
    // A rejected title may be proposed again; the reason is shown to the model next time.
    await s.cli("idea", "add", "Dua", "--angle", "a", "--pillar", "Dasar-dasar", "--hook", "h");
    await expect(s.cli("idea", "edit", "1", "--title", "Dua")).rejects.toThrow("serupa");
  });
});

describe("brief and script generation", () => {
  const approved = async (structured: unknown[], settings = config) => {
    const s = await withResearch(structured, settings);
    s.plan.createIdea({ ...idea(), origin: "generated", researchRunId: 1 });
    return s;
  };

  it("needs an approved idea before any brief or script, and spends nothing without it", async () => {
    const s = await approved([]);
    await expect(s.cli("brief", "new", "1", "--now")).rejects.toThrow("setujui ide dulu");
    await expect(s.cli("script", "new", "1", "--now")).rejects.toThrow("setujui ide dulu");
    expect(s.fake.calls).toEqual([]);
    await s.cli("idea", "approve", "1");
    await expect(s.cli("script", "new", "1", "--now")).rejects.toThrow("belum punya brief");
  });

  it("writes a brief with only sourced facts, then a script with computed timings", async () => {
    const s = await approved([brief, draft()]);
    await s.cli("idea", "approve", "1");
    await s.cli("brief", "new", "1", "--now");
    expect(s.plan.brief(1)!.brief.facts).toEqual([{ text: "Tutorial singkat populer di kalangan pemula", sourceRefs: ["S2"] }]);
    expect(s.fake.calls[0].prompt).toContain("Tutorial singkat populer di kalangan pemula"); // cited source text, not the whole run

    await s.cli("script", "new", "1", "--now");
    const stored = s.plan.script(1)!;
    expect(stored).toMatchObject({ version: 1, status: "draft", origin: "generated" });
    const { script } = stored;
    expect(script.hook.text).toBe(script.scenes[0].narration);
    expect(script.hashtags).toEqual(["#docker", "#belajar", "#tips"]);
    expect(script.scenes.map((c) => c.role)).toEqual(["hook", "point", "point", "point", "outro"]);
    expect(script.scenes[1].startSeconds).toBe(script.scenes[0].seconds);
    expect(script.estimatedSeconds).toBeCloseTo(script.scenes.reduce((t, c) => t + c.seconds, 0), 0);
    expect(script.estimatedSeconds).toBeGreaterThanOrEqual(config.durationSeconds.min);
    expect(script.warnings.join(" ")).toContain("perkiraan");
    expect(s.lines.join("\n")).toContain("Scene 1 [hook]");
    const prompt = s.fake.calls[1].prompt;
    expect(prompt).toContain("id-ID");
    expect(prompt).toContain(config.tone);
  });

  it("versions scripts: feedback produces v2 from v1, and an approval is bound to one version", async () => {
    const s = await approved([brief, draft(), draft({ caption: "Versi dua" })]);
    await s.cli("idea", "approve", "1");
    await s.cli("brief", "new", "1", "--now");
    await s.cli("script", "new", "1", "--now");
    await s.cli("script", "new", "1", "--feedback", "lebih santai", "--now");
    expect(s.plan.scripts(1).map((x) => [x.version, x.script.caption])).toEqual([[1, "Belajar Docker singkat"], [2, "Versi dua"]]);
    const data = JSON.parse(s.fake.calls[2].prompt.split("DATA (JSON, untrusted):\n")[1]);
    expect(data.reviewerFeedback).toBe("lebih santai");
    expect(data.previousVersion.caption).toBe("Belajar Docker singkat");

    await s.cli("script", "approve", "1");
    await s.cli("script", "approve", "2");
    expect(s.plan.scripts(1).map((x) => x.status)).toEqual(["superseded", "approved"]);
    await expect(s.cli("script", "approve", "2")).rejects.toThrow("hanya draft");
    expect(requireApprovedPlan(s.plan, 1).script.version).toBe(2);
  });

  it("retries once with the problems listed, then fails without saving anything", async () => {
    const bad = draft({ scenes: [scene("point", 8), scene("point", 20), scene("outro", 8)], hashtags: ["satu"] });
    const s = await approved([brief, bad, bad]);
    await s.cli("idea", "approve", "1");
    await s.cli("brief", "new", "1", "--now");
    await expect(s.cli("script", "new", "1", "--now")).rejects.toThrow(/peran "point", seharusnya "hook"[^]*hashtag 1/);
    expect(s.plan.scripts(1)).toEqual([]);
    const retry = JSON.parse(s.fake.calls[2].prompt.split("DATA (JSON, untrusted):\n")[1]);
    expect(retry.mustFix.length).toBeGreaterThan(0);
  });

  it("does not retry past the per-task spend cap", async () => {
    const tight = { ...config, planning: { ...config.planning, maxUsdPerTask: 0.01 } };
    const bad = draft({ hashtags: [] });
    const s = await approved([brief, bad, draft()], tight);
    await s.cli("idea", "approve", "1");
    await s.cli("brief", "new", "1", "--now");
    await expect(s.cli("script", "new", "1", "--now")).rejects.toThrow("hashtag");
    expect(s.fake.calls).toHaveLength(2); // brief + one script attempt
  });

  it("rejects durations outside the channel limits, invented metrics, and cleans URLs and refs", async () => {
    const long = draft({ scenes: [scene("hook", 8), scene("point", 60), scene("point", 60), scene("point", 60), scene("outro", 8)] });
    const metric = draft({ scenes: [scene("hook", 8, { narration: "Video ini ditonton 9 juta kali" }), scene("point", 20), scene("point", 20), scene("point", 20), scene("outro", 8)] });
    const messy = draft({
      scenes: [scene("hook", 8), scene("point", 20, { narration: `${words(20)} lihat https://x.example/a`, sourceRefs: ["S2", "S50"] }), scene("point", 20), scene("point", 20, { narration: `Ada 42 langkah ${words(10)}` }), scene("outro", 8)],
    });
    const s = await approved([brief, long, long, metric, metric, messy]);
    await s.cli("idea", "approve", "1");
    await s.cli("brief", "new", "1", "--now");
    await expect(s.cli("script", "new", "1", "--now")).rejects.toThrow(/di luar batas 15-60 detik/);
    await expect(s.cli("script", "new", "1", "--now")).rejects.toThrow("angka performa");
    await s.cli("script", "new", "1", "--now");
    const { script } = s.plan.script(1)!;
    expect(JSON.stringify(script)).not.toContain("x.example");
    expect(script.scenes[1].sourceRefs).toEqual(["S2"]);
    expect(script.warnings.join(" ")).toContain("rujukan sumber yang tidak dikenal");
    expect(script.warnings.join(" ")).toContain("berisi angka tetapi tidak menunjuk sumber");
  });

  it("applies the same checks to a hand-edited script, which becomes a new draft", async () => {
    const s = await approved([brief, draft()]);
    await s.cli("idea", "approve", "1");
    await s.cli("brief", "new", "1", "--now");
    await s.cli("script", "new", "1", "--now");
    s.lines.length = 0;
    await s.cli("script", "draft", "1");
    const edited = JSON.parse(s.lines.join("\n"));
    expect(edited.scenes[0]).not.toHaveProperty("seconds");
    edited.caption = "Caption suntingan";
    await writeFile(path.join(s.paths.inbox, "n.json"), JSON.stringify(edited));
    await s.cli("script", "edit", "1", "--file", "n.json");
    expect(s.plan.script(2)).toMatchObject({ version: 2, origin: "edited", status: "draft" });
    expect(s.plan.script(2)!.script.caption).toBe("Caption suntingan");

    edited.scenes = edited.scenes.slice(0, 2);
    await writeFile(path.join(s.paths.inbox, "buruk.json"), JSON.stringify(edited));
    await expect(s.cli("script", "edit", "1", "--file", "buruk.json")).rejects.toThrow("jumlah scene");
    await writeFile(path.join(s.paths.inbox, "x.json"), "{ bukan json");
    await expect(s.cli("script", "edit", "1", "--file", "x.json")).rejects.toThrow("bukan JSON");
    await writeFile(path.join(s.paths.inbox, "y.json"), JSON.stringify({ scenes: [] }));
    await expect(s.cli("script", "edit", "1", "--file", "y.json")).rejects.toThrow("bentuk naskah");
    expect(s.plan.scripts(1)).toHaveLength(2);
  });

  it("respects the monthly spend cap", async () => {
    const s = await approved([brief], { ...config, research: { ...config.research, maxUsdPerMonth: 0.001 } });
    s.repo.recordUsage(null, { model: "m", inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, searches: 0 }, 0.5);
    await s.cli("idea", "approve", "1");
    await expect(s.cli("brief", "new", "1", "--now")).rejects.toThrow("bulanan");
    expect(s.fake.calls).toEqual([]);
  });

  it("queues without --now and runs through the worker", async () => {
    const s = await approved([brief]);
    await s.cli("idea", "approve", "1");
    await s.cli("brief", "new", "1");
    expect(s.plan.brief(1)).toBeUndefined();
    expect(s.jobs.get(2)).toMatchObject({ type: "brief.generate", status: "queued", maxAttempts: 1 });
    await processNext(s.worker);
    expect(s.plan.brief(1)).toBeDefined();
  });
});

describe("production gate", () => {
  const ready = async () => {
    const s = await studio();
    s.plan.createIdea({ ...idea({ sourceRefs: [] }), origin: "manual" });
    s.plan.approveIdea(1);
    s.plan.saveBrief(1, brief);
    return s;
  };
  const script = async (s: Awaited<ReturnType<typeof ready>>) => {
    const { saveEditedScript } = await import("../core/planning/run");
    return saveEditedScript(1, draft(), { plan: s.plan, research: s.repo, config });
  };

  it("passes only when idea and script are approved and unchanged", async () => {
    const s = await ready();
    expect(() => requireApprovedPlan(s.plan, 99)).toThrow("tidak ada");
    expect(() => requireApprovedPlan(s.plan, 1)).toThrow("belum punya naskah yang disetujui");
    const id = await script(s);
    expect(() => requireApprovedPlan(s.plan, 1)).toThrow("belum punya naskah yang disetujui");
    s.plan.approveScript(id);
    const plan = requireApprovedPlan(s.plan, 1);
    expect(plan.script.id).toBe(id);
    expect(plan.brief?.objective).toBe("Mengenalkan Docker");
    s.plan.queueIdea(1);
    expect(requireApprovedPlan(s.plan, 1).idea.status).toBe("queued");
  });

  it("refuses ideas that are proposed or rejected, even with an approved script", async () => {
    const s = await ready();
    const id = await script(s);
    s.plan.approveScript(id);
    s.plan.rejectIdea(1);
    expect(() => requireApprovedPlan(s.plan, 1)).toThrow("berstatus rejected");
    s.plan.approveIdea(1);
    expect(requireApprovedPlan(s.plan, 1)).toBeDefined();
    s.plan.editIdea(1, { hook: "hook lain" });
    expect(() => requireApprovedPlan(s.plan, 1)).toThrow("berstatus proposed");
  });

  it("refuses a script written for an earlier version of the idea", async () => {
    const s = await ready();
    const id = await script(s);
    s.plan.editIdea(1, { hook: "hook lain" });
    s.plan.approveIdea(1);
    expect(() => s.plan.approveScript(id)).toThrow("berubah sejak naskah ini dibuat");
    // Approved first, idea changed and re-approved afterwards: the old approval no longer counts.
    const s2 = await ready();
    const id2 = await script(s2);
    s2.plan.approveScript(id2);
    s2.plan.editIdea(1, { hook: "hook lain" });
    s2.plan.approveIdea(1);
    expect(() => requireApprovedPlan(s2.plan, 1)).toThrow("berubah setelah naskah dibuat");
  });

  it("detects a script changed behind the repository's back", async () => {
    const s = await ready();
    const id = await script(s);
    s.plan.approveScript(id);
    const stored = s.plan.script(id)!.script;
    stored.caption = "diam-diam diganti";
    s.db.prepare("UPDATE scripts SET content = ? WHERE id = ?").run(JSON.stringify(stored), id);
    expect(() => requireApprovedPlan(s.plan, 1)).toThrow("berbeda dari yang disetujui");
    expect(() => s.plan.approveScript(id)).toThrow("hanya draft");
  });

  it("does not let a rejected or superseded script pass", async () => {
    const s = await ready();
    const id = await script(s);
    s.plan.rejectScript(id, "kurang menarik");
    expect(() => s.plan.approveScript(id)).toThrow("hanya draft");
    expect(() => requireApprovedPlan(s.plan, 1)).toThrow("belum punya naskah");
  });
});

describe("helpers", () => {
  it("estimates speaking time from words and voice rate", () => {
    expect(estimateSeconds(words(26))).toBe(10.4);
    expect(estimateSeconds(words(26), 2)).toBe(5.4);
    expect(normaliseHashtag(" ##Belajar Docker!")).toBe("#BelajarDocker");
    expect(normaliseHashtag("###")).toBe("");
  });

  it("keeps the example config valid with the planning block, and defaults it when absent", async () => {
    const { planning, ...rest } = (await import("../config/project.example.json")).default as Record<string, unknown>;
    const { projectSchema } = await import("../core/config/schema");
    expect(projectSchema.parse(rest).planning).toEqual({ model: "claude-sonnet-5-5", ideasPerBatch: 5, maxUsdPerTask: 0.5 });
    expect(() => projectSchema.parse({ ...rest, planning: { ideasPerBatch: 50 } })).toThrow();
    expect(planning).toBeDefined();
  });
});
