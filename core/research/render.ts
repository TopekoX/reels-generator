/** Markdown report. Text from outside is escaped so it cannot add links or HTML. */
import type { Source } from "./types.ts";
import type { Report } from "./verify.ts";

export const escapeMarkdown = (s: string) => s.replace(/\s+/g, " ").replace(/[\\`*_[\]<>#|!]/g, "\\$&").trim();

export const renderReport = (report: Report, sources: Source[], meta: { instruction: string; createdAt: string; costUsd: number }) => {
  const e = escapeMarkdown;
  const refs = (r: string[]) => `[${r.join(", ")}]`;
  const section = (title: string, lines: string[]) => [`## ${title}`, "", ...(lines.length ? lines : ["_Tidak ada yang bisa didukung oleh sumber._"]), ""];

  return [
    `# ${e(report.title)}`,
    "",
    e(report.description),
    "",
    `- Instruksi: ${e(meta.instruction)}`,
    `- Dibuat: ${meta.createdAt}`,
    `- Rentang tren: ${report.windowDays} hari`,
    `- Keyakinan keseluruhan: **${report.overallConfidence}**`,
    `- Perkiraan biaya API: $${meta.costUsd.toFixed(3)}`,
    "",
    ...section("Temuan utama", report.findings.map((f) => `- ${e(f.text)} _(keyakinan ${f.confidence})_ ${refs(f.sourceRefs)}`)),
    ...section(
      "Tren",
      report.trends.map(
        (t) =>
          `- **${e(t.topic)}** (${t.strength}): ${e(t.description)} ${refs(t.sourceRefs)} — ${t.evidence.domains} situs, ${t.evidence.datedInWindow} bertanggal dalam rentang, ${t.evidence.undated} tanpa tanggal`,
      ),
    ),
    ...section("Analisis kompetitor", report.competitorAnalysis.map((c) => `- **${e(c.name)}**: ${e(c.observation)} ${refs(c.sourceRefs)}`)),
    ...section("Pola konten", report.contentPatterns.map((p) => `- ${e(p.text)} ${refs(p.sourceRefs)}`)),
    ...section("Peluang konten", report.opportunities.map((o) => `- **${e(o.idea)}** — ${e(o.reason)} ${refs(o.sourceRefs)}`)),
    ...section("Keterbatasan", report.limitations.map((l) => `- ${e(l)}`)),
    ...(report.removed.length ? section("Dibuang oleh pemeriksaan", report.removed.map((r) => `- ${e(r.text)} — ${r.reason}`)) : []),
    ...section(
      "Sumber",
      sources.map(
        (s) =>
          `- **${s.ref}** (${s.kind}) ${e(s.title)}${s.url ? ` <${s.url.replace(/[<>\s]/g, encodeURIComponent)}>` : ""} — terbit: ${s.publishedAt ? e(s.publishedAt) : "tidak tersedia"}; diambil: ${s.retrievedAt.slice(0, 10)}`,
      ),
    ),
  ].join("\n");
};
