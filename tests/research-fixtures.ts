/** Test-only data and a fake model. Nothing here calls a real API. */
import type { LlmProvider, WebResearchResult } from "../adapters/llm/types";
import example from "../config/project.example.json";
import { projectSchema } from "../core/config/schema";
import type { Analysis, VideoAnalysis } from "../core/research/schema";

export const config = projectSchema.parse(example);

export const webSources: WebResearchResult["sources"] = [
  { kind: "web", url: "https://a.example.com/x", title: "A", publishedAt: "December 1, 2026", retrievedAt: "2026-12-07T00:00:00Z", excerpts: ["Format tutorial singkat makin sering dipakai. Video itu ditonton 2 juta kali (views)."] },
  { kind: "web", url: "https://b.example.org/y", title: "B", publishedAt: "3 days ago", retrievedAt: "2026-12-07T00:00:00Z", excerpts: ["Tutorial singkat populer di kalangan pemula."] },
];

export const analysis: Analysis = {
  title: "Tren tutorial",
  description: "Ringkasan",
  findings: [{ text: "Tutorial singkat populer", confidence: "tinggi", sourceRefs: ["S1", "S2"] }],
  trends: [{ topic: "Tutorial singkat", description: "naik", sourceRefs: ["S1", "S2"] }],
  competitorAnalysis: [],
  contentPatterns: [{ text: "Hook berupa pertanyaan", sourceRefs: ["S2"] }],
  opportunities: [{ idea: "Seri pemula", reason: "banyak dicari pemula", sourceRefs: ["S2"] }],
  limitations: [],
};

export const videoAnalysis: VideoAnalysis = { hook: "Pernah bingung?", hookType: "pertanyaan", format: "rekaman layar", topics: ["Docker"], visualApproach: "layar penuh", takeaways: ["langsung ke masalah"] };

export const usage = { model: "claude-opus-5-5", inputTokens: 10_000, outputTokens: 1_000, cacheWriteTokens: 0, cacheReadTokens: 0, searches: 2 };

export const fakeLlm = (answers: { web?: Partial<WebResearchResult>; structured?: unknown[] } = {}) => {
  const calls: { kind: "research" | "structured"; system: string; prompt: string }[] = [];
  const queue = [...(answers.structured ?? [analysis])];
  const llm: LlmProvider = {
    async research(input) {
      calls.push({ kind: "research", system: input.system, prompt: input.prompt });
      input.onUsage(usage);
      return { notes: "catatan", sources: webSources, limitations: [], ...answers.web };
    },
    async generateStructured(input) {
      calls.push({ kind: "structured", system: input.system, prompt: input.prompt });
      input.onUsage({ ...usage, searches: 0 });
      return input.schema.parse(queue.shift() ?? analysis);
    },
  };
  return { llm, calls };
};
