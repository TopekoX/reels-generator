/** Plain-text views for review in the terminal. */
import type { Idea, StoredScript } from "../../db/planning.ts";
import type { Brief } from "./schema.ts";

export const renderIdea = (i: Idea): string =>
  [
    `#${i.id} [${i.status}] ${i.title}  (${i.origin}, pilar: ${i.pillar}${i.researchRunId ? `, riset #${i.researchRunId}` : ""})`,
    `  sudut pandang: ${i.angle}`,
    `  hook: ${i.hook}`,
    `  alasan: ${i.rationale}`,
    i.sourceRefs.length ? `  sumber: ${i.sourceRefs.join(", ")}` : "  sumber: -",
    i.decisionNote ? `  catatan keputusan: ${i.decisionNote}` : "",
  ]
    .filter(Boolean)
    .join("\n");

export const renderBrief = (b: Brief, current: boolean): string =>
  [
    current ? "" : "PERINGATAN: ide berubah sejak brief ini dibuat.",
    `Tujuan: ${b.objective}`,
    `Pesan utama: ${b.keyMessage}`,
    `Yang didapat penonton: ${b.viewerTakeaway}`,
    `Nada: ${b.toneNotes}`,
    `Wajib ada: ${b.mustInclude.join("; ") || "-"}`,
    `Hindari: ${b.avoid.join("; ") || "-"}`,
    `Ajakan: ${b.callToAction}`,
    "Fakta (bersumber):",
    ...(b.facts.length ? b.facts.map((f) => `  - ${f.text} [${f.sourceRefs.join(", ")}]`) : ["  -"]),
  ]
    .filter((l) => l !== "")
    .join("\n");

export const renderScript = (s: StoredScript): string => {
  const { script } = s;
  const approved = s.status === "approved" ? `, hash ${s.approvedHash?.slice(0, 12)}` : "";
  return [
    `Naskah #${s.id} untuk ide #${s.ideaId}, versi ${s.version} [${s.status}${approved}] (${s.origin})`,
    `Hook (${script.hook.type}): ${script.hook.text}`,
    ...script.hook.alternatives.map((a) => `  alternatif: ${a}`),
    `Perkiraan durasi: ${script.estimatedSeconds} detik`,
    "",
    ...script.scenes.flatMap((c, i) => [
      `Scene ${i + 1} [${c.role}] ${c.startSeconds}s-${Math.round((c.startSeconds + c.seconds) * 10) / 10}s`,
      `  narasi: ${c.narration}`,
      `  teks layar: ${c.onScreenText}${c.caption ? `  | caption: ${c.caption}` : ""}`,
      `  visual: ${c.visual}`,
      ...(c.code ? [`  kode: ${c.code.replace(/\n/g, " ⏎ ")}`] : []),
      ...(c.sourceRefs.length ? [`  sumber: ${c.sourceRefs.join(", ")}`] : []),
    ]),
    "",
    `Caption: ${script.caption}`,
    `Hashtag: ${script.hashtags.join(" ")}`,
    ...script.warnings.map((w) => `Catatan: ${w}`),
  ].join("\n");
};
