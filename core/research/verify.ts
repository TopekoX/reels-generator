/** Checks the model's answer against the collected sources and adds what is not known. */
import { unsupportedMetrics } from "./metrics.ts";
import type { Analysis, VideoAnalysis } from "./schema.ts";
import type { Source } from "./types.ts";

export type Confidence = "tinggi" | "sedang" | "rendah";
export type TrendEvidence = { sources: number; domains: number; datedInWindow: number; undated: number };

export type Report = Omit<Analysis, "trends"> & {
  trends: (Analysis["trends"][number] & { evidence: TrendEvidence; strength: "didukung" | "lemah" })[];
  overallConfidence: Confidence;
  windowDays: number;
  /** Claims the checks removed, with the reason. */
  removed: { text: string; reason: string }[];
};

const stripUrls = (s: string) => s.replace(/\b(?:https?:\/\/|www\.)\S+/gi, "[tautan dihapus]");

const domainOf = (s: Source) => (s.url ? URL.parse(s.url)?.hostname.replace(/^www\./, "") : undefined) ?? s.ref;

/** Parses absolute dates and "N days/weeks/months ago"; null when it cannot tell. */
export const parseDate = (value: string | null, now: Date): Date | null => {
  if (!value) return null;
  const ago = /^(\d+)\s+(hour|day|week|month|year)s?\s+ago$/i.exec(value.trim());
  if (ago) {
    const days = { hour: 1 / 24, day: 1, week: 7, month: 30, year: 365 }[ago[2].toLowerCase() as "day"];
    return new Date(now.getTime() - Number(ago[1]) * days * 86_400_000);
  }
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time);
};

export const verifyAnalysis = (
  analysis: Analysis,
  sources: Source[],
  { windowDays, now, extraLimitations = [] }: { windowDays: number; now: Date; extraLimitations?: string[] },
): Report => {
  const byRef = new Map(sources.map((s) => [s.ref, s]));
  const allText = sources.flatMap((s) => s.excerpts);
  const removed: Report["removed"] = [];

  /** Keeps an item only if it cites real sources and its numbers appear in them. */
  const keep = <T extends { sourceRefs: string[] }>(items: T[], textOf: (t: T) => string[]): T[] =>
    items.flatMap((entry) => {
      const sourceRefs = [...new Set(entry.sourceRefs)].filter((r) => byRef.has(r));
      const text = textOf(entry).join(" ");
      if (sourceRefs.length === 0) {
        removed.push({ text: stripUrls(text), reason: "tidak menunjuk sumber yang terkumpul" });
        return [];
      }
      if (unsupportedMetrics(text, sourceRefs.flatMap((r) => byRef.get(r)!.excerpts)).length > 0) {
        removed.push({ text: "(klaim berisi angka performa)", reason: "angka tidak ada di teks sumber yang dirujuk" });
        return [];
      }
      const clean = Object.fromEntries(Object.entries(entry).map(([k, v]) => [k, typeof v === "string" ? stripUrls(v) : v]));
      return [{ ...(clean as T), sourceRefs }];
    });

  const safeText = (text: string, fallback: string) => {
    if (unsupportedMetrics(text, allText).length === 0) return stripUrls(text);
    removed.push({ text: "(teks berisi angka performa)", reason: "angka tidak ada di teks sumber" });
    return fallback;
  };

  const domains = (refs: string[]) => new Set(refs.map((r) => domainOf(byRef.get(r)!))).size;

  const findings = keep(analysis.findings, (f) => [f.text]).map((f) => ({
    ...f,
    // One website is not corroboration.
    confidence: (domains(f.sourceRefs) < 2 ? "rendah" : f.confidence) as Confidence,
  }));

  const since = now.getTime() - windowDays * 86_400_000;
  const trends = keep(analysis.trends, (t) => [t.topic, t.description]).map((t) => {
    const dates = t.sourceRefs.map((r) => parseDate(byRef.get(r)!.publishedAt, now));
    const evidence = {
      sources: t.sourceRefs.length,
      domains: domains(t.sourceRefs),
      datedInWindow: dates.filter((d) => d && d.getTime() >= since).length,
      undated: dates.filter((d) => !d).length,
    };
    return { ...t, evidence, strength: evidence.domains >= 2 && evidence.datedInWindow >= 2 ? ("didukung" as const) : ("lemah" as const) };
  });

  const undated = sources.filter((s) => !parseDate(s.publishedAt, now)).length;
  const limitations = [
    ...extraLimitations,
    "Tidak ada data views, likes, atau performa dari platform; tren disimpulkan dari isi sumber, bukan dari volume pencarian atau tayangan.",
    ...(undated > 0 ? [`${undated} dari ${sources.length} sumber tidak punya tanggal publikasi.`] : []),
    ...analysis.limitations.map((l) => safeText(l, "")).filter(Boolean),
  ];

  const strong = findings.filter((f) => f.confidence !== "rendah").length;
  const webDomains = new Set(sources.filter((s) => s.kind === "web").map(domainOf)).size;

  return {
    title: safeText(analysis.title, "Laporan riset"),
    description: safeText(analysis.description, ""),
    findings,
    trends,
    competitorAnalysis: keep(analysis.competitorAnalysis, (c) => [c.name, c.observation]),
    contentPatterns: keep(analysis.contentPatterns, (p) => [p.text]),
    opportunities: keep(analysis.opportunities, (o) => [o.idea, o.reason]),
    limitations: [...new Set(limitations)],
    overallConfidence: webDomains >= 4 && strong >= 3 ? "tinggi" : webDomains >= 2 && strong >= 1 ? "sedang" : "rendah",
    windowDays,
    removed,
  };
};

export const verifyVideoAnalysis = (analysis: VideoAnalysis, evidence: string[], hasNotes: boolean): VideoAnalysis => {
  const ok = (text: string) => unsupportedMetrics(text, evidence).length === 0;
  return {
    ...analysis,
    hook: ok(analysis.hook) ? stripUrls(analysis.hook) : "",
    topics: analysis.topics.filter(ok).map(stripUrls),
    visualApproach: hasNotes && ok(analysis.visualApproach) ? stripUrls(analysis.visualApproach) : "",
    takeaways: analysis.takeaways.filter(ok).map(stripUrls),
  };
};
