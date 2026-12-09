/** The review sheet: one page a person reads before approving. Markdown for the terminal, HTML with the preview player. */
import type { Idea, StoredScript } from "../../db/planning.ts";
import type { ReviewStatus } from "../../db/renders.ts";
import type { Check, QcReport } from "./types.ts";

const LABEL: Record<Check["status"], string> = { pass: "LULUS", warn: "PERINGATAN", fail: "GAGAL", manual: "PERIKSA SENDIRI" };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const renderSheet = ({ renderId, idea, script, report, status, hasPreview }: { renderId: number; idea: Idea; script: StoredScript; report: QcReport; status: ReviewStatus; hasPreview: boolean }) => {
  const { scenes, hook, caption, hashtags, estimatedSeconds } = script.script;
  const s = report.summary;
  const verdict = s.fail > 0 ? `TIDAK BISA DISETUJUI: ${s.fail} pemeriksaan gagal.` : `Bisa disetujui setelah Anda memeriksa ${s.manual} butir manual${s.warn ? ` dan membaca ${s.warn} peringatan` : ""}.`;
  const head = [
    `Render #${renderId} · ide #${idea.id} "${idea.title}" · naskah v${script.version} · status review: ${status}`,
    `Hash video ${report.videoHash.slice(0, 12)} · hash caption ${report.captionHash.slice(0, 12)} · diperiksa ${report.createdAt}`,
    verdict,
  ];
  const body = [
    `Hook (${hook.type}): ${hook.text}`,
    ...scenes.map((c, i) => `Scene ${i + 1} [${c.role}] ${c.startSeconds}s: ${c.narration}  |  layar: ${c.onScreenText}`),
    `Caption: ${caption}`,
    `Hashtag: ${hashtags.join(" ")}`,
    `Perkiraan durasi naskah: ${estimatedSeconds} detik`,
  ];
  const next = [
    `Setujui: review approve ${renderId} --ai-disclosure yes|no --manual-checked${s.warn ? " --accept-warnings" : ""}`,
    `Minta revisi: review revise ${renderId} --note "..."`,
  ];

  const markdown = [
    `# Lembar review`,
    "",
    ...head,
    "",
    "## Pemeriksaan",
    ...report.checks.map((c) => `- [${LABEL[c.status]}] ${c.group}: ${c.title}. ${c.detail}`),
    "",
    "## Naskah",
    ...body,
    "",
    hasPreview ? "Preview: preview.mp4 (buka review.html untuk memutar bersama lembar ini)." : "Preview tidak tersedia; tonton video.mp4.",
    "",
    "## Langkah",
    ...next,
    "",
  ].join("\n");

  const row = (c: Check) => `<tr class="${c.status}"><td>${LABEL[c.status]}</td><td>${esc(c.group)}</td><td>${esc(c.title)}</td><td>${esc(c.detail)}</td></tr>`;
  const html = `<!doctype html><html lang="id"><meta charset="utf-8"><title>Review render #${renderId}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:900px;margin:2rem auto;padding:0 1rem}table{border-collapse:collapse;width:100%}td{border:1px solid #ccc;padding:4px 8px;vertical-align:top}
.fail td:first-child{background:#f8c9c9}.warn td:first-child{background:#fbe8b0}.pass td:first-child{background:#cfe9cf}.manual td:first-child{background:#d6dcf0}video{max-width:270px;float:right;margin:0 0 1rem 1rem}</style>
<h1>Lembar review</h1>${hasPreview ? `<video src="preview.mp4" controls></video>` : ""}
${head.map((l) => `<p>${esc(l)}</p>`).join("")}
<h2>Pemeriksaan</h2><table>${report.checks.map(row).join("")}</table>
<h2>Naskah</h2>${body.map((l) => `<p>${esc(l)}</p>`).join("")}
<h2>Langkah</h2>${next.map((l) => `<p><code>${esc(l)}</code></p>`).join("")}</html>
`;
  return { markdown, html };
};
