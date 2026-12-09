/** Pure checks and arithmetic for scripts and storyboards. */
import { createHash } from "node:crypto";
import type { ProjectConfig } from "../config/schema.ts";
import { unsupportedMetrics } from "../research/metrics.ts";
import type { Source } from "../research/types.ts";
import type { Scene, Script, ScriptDraft } from "./schema.ts";

export const LIMITS = { scenesMin: 3, scenesMax: 12, hookWords: 25, sceneWords: 60, onScreenChars: 80, captionChars: 60, postCaptionChars: 600, hashtagsMin: 3, hashtagsMax: 8 } as const;

const SPEECH_WORDS_PER_SECOND = 2.6;
const PAUSE_SECONDS = 0.4;

export const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/** Speaking-time estimate; a faster voice rate shortens it. */
export const estimateSeconds = (narration: string, rate = 1): number =>
  Math.round(((wordCount(narration) / (SPEECH_WORDS_PER_SECOND * rate)) + PAUSE_SECONDS) * 10) / 10;

export const hashOf = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export const normaliseHashtag = (tag: string): string => {
  const body = tag.trim().replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "");
  return body ? `#${body}` : "";
};

const stripUrls = (s: string) => s.replace(/\b(?:https?:\/\/|www\.)\S+/gi, "").replace(/\s{2,}/g, " ").trim();

/**
 * Turns the model's draft into a script: cleans text, drops refs that are not real sources,
 * computes timings. Returns the problems that block approval separately from warnings.
 */
export const buildScript = (draft: ScriptDraft, config: ProjectConfig, sources: Source[]): { script: Script; problems: string[] } => {
  const known = new Map(sources.map((s) => [s.ref, s]));
  const warnings: string[] = [];
  const problems: string[] = [];
  const rate = config.voice.rate ?? 1;

  let t = 0;
  const scenes: Scene[] = draft.scenes.map((s, i) => {
    const sourceRefs = [...new Set(s.sourceRefs)].filter((r) => known.has(r));
    if (sourceRefs.length < new Set(s.sourceRefs).size) warnings.push(`Scene ${i + 1}: rujukan sumber yang tidak dikenal dihapus.`);
    const narration = stripUrls(s.narration);
    const seconds = estimateSeconds(narration, rate);
    const scene: Scene = {
      ...s,
      narration,
      onScreenText: stripUrls(s.onScreenText),
      caption: stripUrls(s.caption),
      visual: stripUrls(s.visual),
      code: s.code.trim(),
      sourceRefs,
      seconds,
      startSeconds: Math.round(t * 10) / 10,
    };
    t += seconds;
    return scene;
  });

  const estimatedSeconds = Math.round(t * 10) / 10;
  const { min, max } = config.durationSeconds;

  if (scenes.length < LIMITS.scenesMin || scenes.length > LIMITS.scenesMax) problems.push(`jumlah scene ${scenes.length}; harus ${LIMITS.scenesMin}-${LIMITS.scenesMax}`);
  scenes.forEach((s, i) => {
    const n = `scene ${i + 1}`;
    const expected = i === 0 ? "hook" : i === scenes.length - 1 ? "outro" : "point";
    if (s.role !== expected) problems.push(`${n}: peran "${s.role}", seharusnya "${expected}" (hook pertama, outro terakhir)`);
    if (!s.narration) problems.push(`${n}: narasi kosong`);
    if (!s.onScreenText) problems.push(`${n}: teks layar kosong`);
    if (wordCount(s.narration) > LIMITS.sceneWords) problems.push(`${n}: narasi ${wordCount(s.narration)} kata, maksimal ${LIMITS.sceneWords}`);
    if (s.onScreenText.length > LIMITS.onScreenChars) problems.push(`${n}: teks layar ${s.onScreenText.length} karakter, maksimal ${LIMITS.onScreenChars}`);
    if (s.caption.length > LIMITS.captionChars) problems.push(`${n}: caption layar ${s.caption.length} karakter, maksimal ${LIMITS.captionChars}`);
    if (!s.visual) problems.push(`${n}: deskripsi visual kosong`);
    // A number next to a metric word must come from the cited sources, as in research.
    const evidence = s.sourceRefs.flatMap((r) => known.get(r)!.excerpts);
    if (unsupportedMetrics(`${s.narration} ${s.onScreenText} ${s.caption}`, evidence).length > 0) {
      problems.push(`${n}: angka performa (views, likes, dan sejenisnya) tidak ada di sumber yang dirujuk`);
    }
    if (/\d/.test(s.narration) && s.sourceRefs.length === 0 && s.role === "point") warnings.push(`${n}: berisi angka tetapi tidak menunjuk sumber; periksa sebelum menyetujui.`);
  });

  const hookText = scenes[0]?.narration ?? "";
  if (wordCount(hookText) > LIMITS.hookWords) problems.push(`hook ${wordCount(hookText)} kata, maksimal ${LIMITS.hookWords}`);
  if (estimatedSeconds < min || estimatedSeconds > max) {
    problems.push(`perkiraan durasi ${estimatedSeconds} detik di luar batas ${min}-${max} detik`);
  }

  const hashtags = [...new Set(draft.hashtags.map(normaliseHashtag).filter(Boolean))];
  if (hashtags.length < LIMITS.hashtagsMin || hashtags.length > LIMITS.hashtagsMax) problems.push(`hashtag ${hashtags.length}; harus ${LIMITS.hashtagsMin}-${LIMITS.hashtagsMax}`);
  const caption = stripUrls(draft.caption);
  if (!caption) problems.push("caption posting kosong");
  if (caption.length > LIMITS.postCaptionChars) problems.push(`caption posting ${caption.length} karakter, maksimal ${LIMITS.postCaptionChars}`);

  warnings.push(`Durasi adalah perkiraan dari jumlah kata (${SPEECH_WORDS_PER_SECOND} kata/detik); durasi nyata baru diketahui setelah audio dibuat.`);

  return {
    script: {
      hook: { text: hookText, type: draft.hookType, alternatives: draft.hookAlternatives.map(stripUrls).filter(Boolean) },
      scenes,
      caption,
      hashtags,
      estimatedSeconds,
      warnings: [...new Set(warnings)],
    },
    problems,
  };
};

/** Back to the editable shape, for revisions that start from a stored script. */
export const toDraft = (script: Script): ScriptDraft => ({
  hookType: script.hook.type,
  hookAlternatives: script.hook.alternatives,
  scenes: script.scenes.map(({ seconds: _s, startSeconds: _t, ...scene }) => scene),
  caption: script.caption,
  hashtags: script.hashtags,
});

export type IdeaFields = { title: string; angle: string; pillar: string; hook: string; rationale: string; sourceRefs: string[] };

/** What an approval of an idea covers. Changing any of it needs a new approval. */
export const ideaHash = (i: IdeaFields): string => hashOf([i.title, i.angle, i.pillar, i.hook, i.rationale, i.sourceRefs]);
