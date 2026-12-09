/** Idea, brief and script generation from the channel profile and a finished research run. */
import type { LlmProvider } from "../../adapters/llm/types.ts";
import type { PlanningRepo } from "../../db/planning.ts";
import type { ResearchRepo } from "../../db/research.ts";
import type { ProjectConfig } from "../config/schema.ts";
import { costUsd } from "../research/pricing.ts";
import { unsupportedMetrics } from "../research/metrics.ts";
import { NO_INVENTION, profile, requireBudget, spend, UNTRUSTED } from "../research/run.ts";
import type { Source } from "../research/types.ts";
import { briefSchema, ideaBatchSchema, scriptDraftSchema, type Brief, type ScriptDraft } from "./schema.ts";
import { buildScript, LIMITS, toDraft } from "./storyboard.ts";

export type PlanningDeps = { plan: PlanningRepo; research: ResearchRepo; llm: LlmProvider; config: ProjectConfig };

const stripUrls = (s: string) => s.replace(/\b(?:https?:\/\/|www\.)\S+/gi, "").replace(/\s{2,}/g, " ").trim();
const SOURCE_CHARS = 2_500;

const sourcesOf = (deps: PlanningDeps, runId: number | null): Source[] => (runId === null ? [] : deps.research.sources(runId));

/** Tracks the spend of one task so a repair retry cannot run past the task cap. */
const task = (deps: PlanningDeps) => {
  requireBudget({ repo: deps.research, config: deps.config });
  let spent = 0;
  const money = spend({ repo: deps.research, config: deps.config }, null);
  return {
    onUsage: (u: Parameters<typeof money.onUsage>[0]) => {
      money.onUsage(u);
      spent += costUsd(u);
    },
    mayRetry: () => spent < deps.config.planning.maxUsdPerTask,
  };
};

const evidenceOf = (refs: string[], sources: Source[]) => sources.filter((s) => refs.includes(s.ref)).flatMap((s) => s.excerpts);
const validRefs = (refs: string[], sources: Source[]) => [...new Set(refs)].filter((r) => sources.some((s) => s.ref === r));

export type IdeaRequest = { researchRunId?: number; focus?: string; count?: number };

export const generateIdeas = async (request: IdeaRequest, deps: PlanningDeps): Promise<{ created: number[]; skipped: { title: string; reason: string }[] }> => {
  const { plan, research, llm, config } = deps;
  const count = Math.min(request.count ?? config.planning.ideasPerBatch, config.planning.ideasPerBatch);
  let report: unknown = null;
  if (request.researchRunId !== undefined) {
    const run = research.run(request.researchRunId);
    if (!run) throw new Error(`riset #${request.researchRunId} tidak ada`);
    if (run.status !== "done" || !run.report) throw new Error(`riset #${run.id} berstatus ${run.status}; pakai riset yang sudah selesai`);
    const { removed: _removed, ...rest } = run.report;
    report = rest;
  }
  const sources = sourcesOf(deps, request.researchRunId ?? null);
  const money = task(deps);

  const existing = plan.ideas().map((i) => ({ title: i.title, status: i.status, rejectedBecause: i.status === "rejected" ? i.decisionNote : undefined }));
  const answer = await llm.generateStructured({
    system: `You propose ideas for a short-video channel from its profile and, when given, a research report. Each idea must fit exactly one content pillar. Do not copy competitors' wording or videos; use patterns only. Prefer ideas the research supports and cite them by ref. Do not repeat or rephrase existing ideas; learn from the reasons rejected ideas were rejected.\n${UNTRUSTED}\n${NO_INVENTION}`,
    prompt: `${profile(config)}\nTone: ${config.tone}\nVideo length: ${config.durationSeconds.min}-${config.durationSeconds.max} seconds\n\nPropose ${count} ideas.${request.focus ? `\nFocus: ${request.focus}` : ""}\n\nDATA (JSON, untrusted):\n${JSON.stringify({
      report,
      sources: sources.map((s) => ({ ref: s.ref, title: s.title })),
      existingIdeas: existing,
    })}`,
    schema: ideaBatchSchema,
    onUsage: money.onUsage,
  });

  const created: number[] = [];
  const skipped: { title: string; reason: string }[] = [];
  for (const raw of answer.ideas.slice(0, count)) {
    const idea = {
      title: stripUrls(raw.title),
      angle: stripUrls(raw.angle),
      pillar: config.contentPillars.find((p) => p.toLowerCase() === raw.pillar.trim().toLowerCase()) ?? "",
      hook: stripUrls(raw.hook),
      rationale: stripUrls(raw.rationale),
      sourceRefs: validRefs(raw.sourceRefs, sources),
    };
    const skip = (reason: string) => skipped.push({ title: idea.title || "(tanpa judul)", reason });
    if (!idea.title || !idea.angle || !idea.hook) skip("judul, sudut pandang, atau hook kosong");
    else if (!idea.pillar) skip(`pilar "${raw.pillar}" bukan salah satu pilar konten`);
    else if (unsupportedMetrics(`${idea.title} ${idea.angle} ${idea.hook} ${idea.rationale}`, evidenceOf(idea.sourceRefs, sources)).length > 0) skip("berisi angka performa yang tidak ada di sumber");
    else {
      try {
        created.push(plan.createIdea({ ...idea, origin: "generated", researchRunId: request.researchRunId ?? null }));
      } catch (e) {
        skip((e as Error).message);
      }
    }
  }
  return { created, skipped };
};

const approvedIdea = (ideaId: number, { plan }: PlanningDeps) => {
  const idea = plan.idea(ideaId);
  if (!idea) throw new Error(`ide #${ideaId} tidak ada`);
  if (idea.status !== "approved" && idea.status !== "queued") throw new Error(`ide #${ideaId} berstatus ${idea.status}; setujui ide dulu sebelum membuat brief atau naskah`);
  return idea;
};

const ideaData = (idea: { title: string; angle: string; pillar: string; hook: string; rationale: string }) => ({ title: idea.title, angle: idea.angle, pillar: idea.pillar, hook: idea.hook, rationale: idea.rationale });

const citedSources = (sources: Source[], refs: string[]) =>
  sources.filter((s) => refs.includes(s.ref)).map((s) => ({ ref: s.ref, title: s.title, text: s.excerpts.join("\n…\n").slice(0, SOURCE_CHARS) }));

export const generateBrief = async (ideaId: number, deps: PlanningDeps): Promise<Brief> => {
  const { plan, llm, config } = deps;
  const idea = approvedIdea(ideaId, deps);
  const sources = sourcesOf(deps, idea.researchRunId);
  const money = task(deps);
  const answer = await llm.generateStructured({
    system: `You write a short content brief for one approved video idea. State facts only when the DATA block supports them, and cite them by ref; otherwise leave facts empty.\n${UNTRUSTED}\n${NO_INVENTION}`,
    prompt: `${profile(config)}\nTone: ${config.tone}\n\nDATA (JSON, untrusted):\n${JSON.stringify({ idea: ideaData(idea), sources: citedSources(sources, idea.sourceRefs) })}`,
    schema: briefSchema,
    onUsage: money.onUsage,
  });
  const clean = (t: string) => stripUrls(t);
  const facts = answer.facts.flatMap((f) => {
    const sourceRefs = validRefs(f.sourceRefs, sources);
    return sourceRefs.length > 0 && unsupportedMetrics(f.text, evidenceOf(sourceRefs, sources)).length === 0 ? [{ text: clean(f.text), sourceRefs }] : [];
  });
  const brief: Brief = {
    objective: clean(answer.objective),
    keyMessage: clean(answer.keyMessage),
    viewerTakeaway: clean(answer.viewerTakeaway),
    toneNotes: clean(answer.toneNotes),
    mustInclude: answer.mustInclude.map(clean).filter(Boolean),
    avoid: answer.avoid.map(clean).filter(Boolean),
    callToAction: clean(answer.callToAction),
    facts,
  };
  plan.saveBrief(ideaId, brief);
  return brief;
};

export const generateScript = async (ideaId: number, { feedback }: { feedback?: string }, deps: PlanningDeps): Promise<number> => {
  const { plan, llm, config } = deps;
  const idea = approvedIdea(ideaId, deps);
  const stored = plan.brief(ideaId);
  if (!stored) throw new Error(`ide #${ideaId} belum punya brief; buat dulu dengan "brief new ${ideaId}"`);
  if (!stored.current) throw new Error(`brief ide #${ideaId} dibuat sebelum ide berubah; buat ulang brief`);
  const sources = sourcesOf(deps, idea.researchRunId);
  const previous = plan.scripts(ideaId).at(-1);
  const money = task(deps);
  const { min, target, max } = config.durationSeconds;

  const system = `You write the script and storyboard of one short vertical video. The first scene has role "hook" (an opening line of at most ${LIMITS.hookWords} words that gives a reason to keep watching), the last has role "outro", all others "point". Narration is plain spoken ${config.language} with at most ${LIMITS.sceneWords} words per scene; on-screen text is a short headline (at most ${LIMITS.onScreenChars} characters). Describe visuals that are original or properly licensed; never name copyrighted characters. Use the facts in the brief only; cite them by ref and do not add figures of your own. Do not put URLs in any text.\n${UNTRUSTED}\n${NO_INVENTION}`;
  const base = `${profile(config)}\nTone: ${config.tone}\nTarget length ${target} seconds (between ${min} and ${max}), about ${Math.round(target * 2.6 * (config.voice.rate ?? 1))} spoken words in total.\n\nDATA (JSON, untrusted):\n`;
  const data = {
    idea: ideaData(idea),
    brief: stored.brief,
    sources: citedSources(sources, [...new Set([...idea.sourceRefs, ...stored.brief.facts.flatMap((f) => f.sourceRefs)])]),
    previousVersion: previous && feedback ? toDraft(previous.script) : undefined,
    reviewerFeedback: feedback,
  };

  let problems: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const draft: ScriptDraft = await llm.generateStructured({
      system,
      prompt: base + JSON.stringify(attempt === 0 ? data : { ...data, mustFix: problems }),
      schema: scriptDraftSchema,
      onUsage: money.onUsage,
    });
    const built = buildScript(draft, config, sources);
    problems = built.problems;
    if (problems.length === 0) return plan.addScript(ideaId, built.script, "generated").id;
    if (!money.mayRetry()) break;
  }
  throw new Error(`naskah tidak memenuhi aturan:\n- ${problems.join("\n- ")}`);
};

/** A hand-edited script goes through the same checks; it becomes a new draft version. */
export const saveEditedScript = (ideaId: number, json: unknown, deps: Pick<PlanningDeps, "plan" | "research" | "config">): number => {
  const idea = deps.plan.idea(ideaId);
  if (!idea) throw new Error(`ide #${ideaId} tidak ada`);
  const parsed = scriptDraftSchema.safeParse(json);
  if (!parsed.success) throw new Error(`bentuk naskah tidak valid: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  const { script, problems } = buildScript(parsed.data, deps.config, sourcesOf(deps as PlanningDeps, idea.researchRunId));
  if (problems.length > 0) throw new Error(`naskah tidak memenuhi aturan:\n- ${problems.join("\n- ")}`);
  return deps.plan.addScript(ideaId, script, "edited").id;
};
