/** Shapes the model must return. They hold references to sources, never URLs or metrics. */
import { z } from "zod";

const refs = z.array(z.string()).describe("Source refs such as S1, taken only from the given list");
const item = z.object({ text: z.string(), sourceRefs: refs });

export const analysisSchema = z.object({
  title: z.string(),
  description: z.string(),
  findings: z.array(z.object({ text: z.string(), confidence: z.enum(["tinggi", "sedang", "rendah"]), sourceRefs: refs })),
  trends: z.array(z.object({ topic: z.string(), description: z.string(), sourceRefs: refs })),
  competitorAnalysis: z.array(z.object({ name: z.string(), observation: z.string(), sourceRefs: refs })),
  contentPatterns: z.array(item).describe("Hooks, visual approaches and delivery formats that were actually observed"),
  opportunities: z.array(z.object({ idea: z.string(), reason: z.string(), sourceRefs: refs })),
  limitations: z.array(z.string()),
});
export type Analysis = z.infer<typeof analysisSchema>;

export const videoAnalysisSchema = z.object({
  hook: z.string().describe("The opening line or idea, paraphrased; empty if unknown"),
  hookType: z.enum(["pertanyaan", "klaim", "cerita", "daftar", "demonstrasi", "masalah", "lainnya", "tidak diketahui"]),
  format: z.enum(["bicara ke kamera", "rekaman layar", "animasi", "slide teks", "lainnya", "tidak diketahui"]),
  topics: z.array(z.string()),
  visualApproach: z.string().describe("Only what the user's notes describe; empty otherwise"),
  takeaways: z.array(z.string()),
});
export type VideoAnalysis = z.infer<typeof videoAnalysisSchema>;
