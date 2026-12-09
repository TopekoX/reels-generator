/** QC reports, approvals and the review history of renders. */
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { transaction } from "./client.ts";
import type { ReviewStatus } from "./renders.ts";

export type Approval = {
  id: number;
  renderId: number;
  videoHash: string;
  captionHash: string;
  scriptHash: string;
  qcReportId: number;
  disclosures: { aiGenerated: boolean };
  warningsAcknowledged: string[];
  note: string | null;
  createdAt: number;
  revokedAt: number | null;
};

export type EventKind = "qc_run" | "approved" | "revision_requested" | "rejected" | "revoked" | "invalidated";
export type StoredReport<R> = { id: number; renderId: number; videoHash: string; captionHash: string; report: R; createdAt: number };

type Row = Record<string, string | number | null>;

export const createReviewRepo = (db: DatabaseSync, now: () => number = Date.now) => {
  const all = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).all(...args) as Row[];
  const run = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).run(...args);
  const event = (renderId: number, kind: EventKind, note?: string | null) => void run("INSERT INTO review_events (render_id, kind, note, at) VALUES (?, ?, ?, ?)", renderId, kind, note ?? null, now());
  const toApproval = (r: Row): Approval => ({
    id: r.id as number,
    renderId: r.render_id as number,
    videoHash: r.video_hash as string,
    captionHash: r.caption_hash as string,
    scriptHash: r.script_hash as string,
    qcReportId: r.qc_report_id as number,
    disclosures: JSON.parse(r.disclosures as string),
    warningsAcknowledged: JSON.parse(r.warnings_ack as string),
    note: r.note as string | null,
    createdAt: r.created_at as number,
    revokedAt: r.revoked_at as number | null,
  });
  const revokeActive = (renderId: number, note: string) => run("UPDATE approvals SET revoked_at = ?, revoked_note = ? WHERE render_id = ? AND revoked_at IS NULL", now(), note, renderId).changes;
  const report = <R>(id: number): StoredReport<R> | undefined => {
    const [r] = all("SELECT * FROM qc_reports WHERE id = ?", id);
    return r && { id: r.id as number, renderId: r.render_id as number, videoHash: r.video_hash as string, captionHash: r.caption_hash as string, report: JSON.parse(r.report as string), createdAt: r.created_at as number };
  };
  const setStatus = (renderId: number, status: ReviewStatus) => void run("UPDATE renders SET review_status = ? WHERE id = ?", status, renderId);

  return {
    saveReport<R>(renderId: number, videoHash: string, captionHash: string, report: R): number {
      return transaction(db, () => {
        const id = Number(run("INSERT INTO qc_reports (render_id, video_hash, caption_hash, report, created_at) VALUES (?, ?, ?, ?, ?)", renderId, videoHash, captionHash, JSON.stringify(report), now()).lastInsertRowid);
        event(renderId, "qc_run");
        return id;
      });
    },

    report,

    latestReport<R>(renderId: number): StoredReport<R> | undefined {
      const [r] = all("SELECT id FROM qc_reports WHERE render_id = ? ORDER BY id DESC LIMIT 1", renderId);
      return r && report<R>(r.id as number);
    },

    activeApproval(renderId: number): Approval | undefined {
      const [r] = all("SELECT * FROM approvals WHERE render_id = ? AND revoked_at IS NULL", renderId);
      return r && toApproval(r);
    },

    approvals: (renderId: number): Approval[] => all("SELECT * FROM approvals WHERE render_id = ? ORDER BY id", renderId).map(toApproval),

    events: (renderId: number): { kind: EventKind; note: string | null; at: number }[] =>
      all("SELECT * FROM review_events WHERE render_id = ? ORDER BY id", renderId).map((e) => ({ kind: e.kind as EventKind, note: e.note as string | null, at: e.at as number })),

    /** Records an approval and marks the render approved. Only a pending render can be approved. */
    approve(input: Omit<Approval, "id" | "createdAt" | "revokedAt">): number {
      return transaction(db, () => {
        const [render] = all("SELECT review_status, status FROM renders WHERE id = ?", input.renderId);
        if (!render) throw new Error(`render #${input.renderId} tidak ada`);
        if (render.review_status !== "pending") throw new Error(`render #${input.renderId} berstatus review ${render.review_status}; hanya yang pending yang bisa disetujui`);
        const id = Number(
          run(
            "INSERT INTO approvals (render_id, video_hash, caption_hash, script_hash, qc_report_id, disclosures, warnings_ack, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            input.renderId, input.videoHash, input.captionHash, input.scriptHash, input.qcReportId, JSON.stringify(input.disclosures), JSON.stringify(input.warningsAcknowledged), input.note, now(),
          ).lastInsertRowid,
        );
        setStatus(input.renderId, "approved");
        event(input.renderId, "approved", input.note);
        return id;
      });
    },

    /** Asks for changes. Any active approval is revoked. */
    requestRevision(renderId: number, note: string) {
      transaction(db, () => {
        revokeActive(renderId, `revisi diminta: ${note}`);
        setStatus(renderId, "revision_required");
        event(renderId, "revision_requested", note);
      });
    },

    reject(renderId: number, note?: string) {
      transaction(db, () => {
        revokeActive(renderId, "ditolak");
        setStatus(renderId, "rejected");
        event(renderId, "rejected", note);
      });
    },

    /** Takes an approval back; the render returns to pending review. */
    revoke(renderId: number, note: string) {
      transaction(db, () => {
        if (revokeActive(renderId, note) === 0) throw new Error(`render #${renderId} tidak punya persetujuan aktif`);
        setStatus(renderId, "pending");
        event(renderId, "revoked", note);
      });
    },
  };
};

export type ReviewRepo = ReturnType<typeof createReviewRepo>;
