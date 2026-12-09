/** Decisions on a render. Approval is bound to the video file and the caption; see gate.ts for how it is enforced. */
import { sha256File } from "../production/assets.ts";
import { captionHashOf, planProblems, renderFacts } from "./gate.ts";
import type { QcReport, ReviewDeps } from "./types.ts";

export type ApprovalInput = {
  /** Must be chosen explicitly; there is no default. Whether the platform requires a label is Phase 6's concern. */
  aiDisclosure: boolean | undefined;
  /** The person says they did the "manual" checks. */
  manualChecked: boolean;
  /** The person has read the warnings. */
  acceptWarnings: boolean;
  note?: string;
};

export const approveRender = async (renderId: number, input: ApprovalInput, deps: ReviewDeps): Promise<number> => {
  const facts = renderFacts(renderId, deps);
  const { render, script } = facts;
  if (render.reviewStatus !== "pending") throw new Error(`render #${renderId} berstatus review ${render.reviewStatus}; hanya yang pending yang bisa disetujui${render.reviewStatus === "approved" ? "" : " (buat render baru dari naskah yang diperbaiki)"}`);

  const stored = deps.review.latestReport<QcReport>(renderId);
  if (!stored) throw new Error(`render #${renderId} belum diperiksa; jalankan "review run ${renderId}" dulu`);
  const videoHash = await sha256File(facts.videoFile).catch(() => {
    throw new Error("file video tidak ditemukan");
  });
  const captionHash = captionHashOf(script.script);
  if (stored.videoHash !== videoHash || stored.captionHash !== captionHash) throw new Error(`laporan QC sudah usang (video atau caption berubah); jalankan "review run ${renderId}" lagi`);
  const problems = planProblems(facts);
  if (problems.length > 0) throw new Error(`tidak bisa disetujui: ${problems.join("; ")}`);

  const { checks, summary } = stored.report;
  if (summary.fail > 0) throw new Error(`tidak bisa disetujui, ${summary.fail} pemeriksaan gagal:\n- ${checks.filter((c) => c.status === "fail").map((c) => `${c.title}: ${c.detail}`).join("\n- ")}`);
  if (input.aiDisclosure === undefined) throw new Error("pilih --ai-disclosure yes atau no: apakah konten ini diberi label buatan AI/suara sintetis. Aplikasi tidak mengisinya sendiri.");
  if (!input.manualChecked) throw new Error(`periksa butir manual dulu, lalu ulangi dengan --manual-checked:\n- ${checks.filter((c) => c.status === "manual").map((c) => `${c.title}: ${c.detail}`).join("\n- ")}`);
  const warnings = checks.filter((c) => c.status === "warn");
  if (warnings.length > 0 && !input.acceptWarnings) throw new Error(`baca peringatan ini, lalu ulangi dengan --accept-warnings:\n- ${warnings.map((c) => `${c.title}: ${c.detail}`).join("\n- ")}`);

  return deps.review.approve({
    renderId,
    videoHash,
    captionHash,
    scriptHash: script.contentHash,
    qcReportId: stored.id,
    disclosures: { aiGenerated: input.aiDisclosure },
    warningsAcknowledged: warnings.map((w) => w.id),
    note: input.note?.trim() || null,
  });
};

const finished = (renderId: number, deps: ReviewDeps) => {
  const r = deps.renders.get(renderId);
  if (!r) throw new Error(`render #${renderId} tidak ada`);
  if (r.status !== "done") throw new Error(`render #${renderId} belum selesai`);
  return r;
};

/** Sends the render back: it can no longer be approved or published. Make a new render from a revised script. */
export const requestRevision = (renderId: number, note: string, deps: ReviewDeps) => {
  finished(renderId, deps);
  if (!note?.trim()) throw new Error("--note wajib: tulis apa yang harus diperbaiki");
  deps.review.requestRevision(renderId, note.trim());
};

export const rejectRender = (renderId: number, note: string | undefined, deps: ReviewDeps) => {
  finished(renderId, deps);
  deps.review.reject(renderId, note?.trim());
};

export const revokeApproval = (renderId: number, note: string | undefined, deps: ReviewDeps) => {
  finished(renderId, deps);
  deps.review.revoke(renderId, note?.trim() || "dibatalkan pengguna");
};
