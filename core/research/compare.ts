/** Counts patterns across the videos already analysed. No model involved, nothing estimated. */
import type { VideoAnalysis } from "./schema.ts";

export type AnalysedVideo = { competitor: string | null; url: string; analysis: VideoAnalysis | null };

const tally = (values: string[]) =>
  [...values.reduce((m, v) => m.set(v, (m.get(v) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

export const compareCompetitors = (videos: AnalysedVideo[]) => {
  const names = [...new Set(videos.map((v) => v.competitor ?? "(tanpa kompetitor)"))].sort();
  return names.map((name) => {
    const own = videos.filter((v) => (v.competitor ?? "(tanpa kompetitor)") === name);
    const done = own.flatMap((v) => (v.analysis ? [v.analysis] : []));
    return {
      name,
      videos: own.length,
      analysed: done.length,
      hookTypes: tally(done.map((a) => a.hookType)),
      formats: tally(done.map((a) => a.format)),
      topics: tally(done.flatMap((a) => a.topics.map((t) => t.toLowerCase()))).slice(0, 10),
    };
  });
};
