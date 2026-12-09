/** Shapes the model must return, and the stored script. Durations are never asked of the model. */
import { z } from "zod";

const refs = z.array(z.string()).describe("Source refs such as S1, taken only from the given list; empty when the line states no fact");

export const ideaBatchSchema = z.object({
  ideas: z.array(
    z.object({
      title: z.string(),
      angle: z.string().describe("The specific point of view or promise of the video"),
      pillar: z.string().describe("Exactly one of the channel's content pillars"),
      hook: z.string().describe("A draft opening line"),
      rationale: z.string().describe("Why this idea, from the research; no invented numbers"),
      sourceRefs: refs,
    }),
  ),
});

export const briefSchema = z.object({
  objective: z.string(),
  keyMessage: z.string(),
  viewerTakeaway: z.string().describe("What the viewer can do or understand after watching"),
  toneNotes: z.string(),
  mustInclude: z.array(z.string()),
  avoid: z.array(z.string()),
  callToAction: z.string(),
  facts: z.array(z.object({ text: z.string(), sourceRefs: refs })),
});
export type Brief = z.infer<typeof briefSchema>;

export const SCENE_ROLES = ["hook", "point", "outro"] as const;
export const HOOK_TYPES = ["pertanyaan", "klaim", "cerita", "daftar", "demonstrasi", "masalah", "lainnya"] as const;

export const sceneSchema = z.object({
  role: z.enum(SCENE_ROLES),
  narration: z.string().describe("Spoken text of this scene"),
  onScreenText: z.string().describe("Short headline shown on screen"),
  caption: z.string().describe("Short on-screen caption; empty if not needed"),
  visual: z.string().describe("What the viewer sees; plain description of an original or licensed visual"),
  code: z.string().describe("Code or command shown, empty if none"),
  sourceRefs: refs,
});

export const scriptDraftSchema = z.object({
  hookType: z.enum(HOOK_TYPES),
  hookAlternatives: z.array(z.string()).describe("Two other opening lines, not used in the scenes"),
  scenes: z.array(sceneSchema),
  caption: z.string().describe("Post caption"),
  hashtags: z.array(z.string()),
});
export type ScriptDraft = z.infer<typeof scriptDraftSchema>;

export type Scene = z.infer<typeof sceneSchema> & {
  /** Estimated from the narration, not measured; real audio decides in production. */
  seconds: number;
  startSeconds: number;
};

export type Script = {
  hook: { text: string; type: ScriptDraft["hookType"]; alternatives: string[] };
  scenes: Scene[];
  caption: string;
  hashtags: string[];
  estimatedSeconds: number;
  /** Non-blocking notes the reviewer should read before approving. */
  warnings: string[];
};
