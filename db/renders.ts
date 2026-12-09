/** Render records: one per production input. */
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { transaction } from "./client.ts";

export type RenderStatus = "queued" | "running" | "done" | "failed";
export type ReviewStatus = "pending" | "revision_required" | "approved" | "rejected";
export type Render = {
  id: number;
  ideaId: number;
  scriptId: number;
  inputHash: string;
  status: RenderStatus;
  reviewStatus: ReviewStatus;
  jobId: number | null;
  /** Relative to the project root. */
  dir: string | null;
  metadata: Record<string, unknown> | null;
  error: string | null;
};

type Row = Record<string, string | number | null>;

/** Waiting for, or in, a worker. Queuing it again would run it twice. */
export const isBusy = (r: Render): boolean => (r.status === "queued" && r.jobId !== null) || r.status === "running";

export const createRenderRepo = (db: DatabaseSync, now: () => number = Date.now) => {
  const all = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).all(...args) as Row[];
  const toRender = (r: Row): Render => ({
    id: r.id as number,
    ideaId: r.idea_id as number,
    scriptId: r.script_id as number,
    inputHash: r.input_hash as string,
    status: r.status as RenderStatus,
    reviewStatus: r.review_status as ReviewStatus,
    jobId: r.job_id as number | null,
    dir: r.dir as string | null,
    metadata: r.metadata ? JSON.parse(r.metadata as string) : null,
    error: r.error as string | null,
  });
  const get = (id: number): Render | undefined => {
    const [row] = all("SELECT * FROM renders WHERE id = ?", id);
    return row && toRender(row);
  };

  return {
    get,
    list: (ideaId?: number): Render[] => all("SELECT * FROM renders WHERE ?1 IS NULL OR idea_id = ?1 ORDER BY id", ideaId ?? null).map(toRender),

    /** The record for this input, created if it does not exist. The same input never gets a second row. */
    ensure(input: { ideaId: number; scriptId: number; inputHash: string }): Render {
      return transaction(db, () => {
        db.prepare("INSERT OR IGNORE INTO renders (idea_id, script_id, input_hash, created_at) VALUES (?, ?, ?, ?)").run(input.ideaId, input.scriptId, input.inputHash, now());
        return toRender(all("SELECT * FROM renders WHERE input_hash = ?", input.inputHash)[0]);
      });
    },

    /** Marks it waiting for a worker. Refused while it is already queued or running. */
    queue(id: number, jobId: number) {
      transaction(db, () => {
        const current = get(id);
        if (!current) throw new Error(`render #${id} tidak ada`);
        if (isBusy(current)) throw new Error(`render #${id} sedang ${current.status}`);
        db.prepare("UPDATE renders SET status = 'queued', job_id = ?, error = NULL WHERE id = ?").run(jobId, id);
      });
    },

    start: (id: number) => void db.prepare("UPDATE renders SET status = 'running', started_at = ?, error = NULL, finished_at = NULL WHERE id = ?").run(now(), id),

    /** A new result is a new thing to review: earlier approvals and decisions no longer apply. */
    finish(id: number, dir: string, metadata: unknown) {
      transaction(db, () => {
        const t = now();
        const revoked = db.prepare("UPDATE approvals SET revoked_at = ?, revoked_note = 'render dibuat ulang' WHERE render_id = ? AND revoked_at IS NULL").run(t, id).changes;
        if (revoked > 0) db.prepare("INSERT INTO review_events (render_id, kind, note, at) VALUES (?, 'invalidated', 'render dibuat ulang; persetujuan dibatalkan', ?)").run(id, t);
        db.prepare("UPDATE renders SET status = 'done', review_status = 'pending', dir = ?, metadata = ?, finished_at = ?, error = NULL WHERE id = ?").run(dir, JSON.stringify(metadata), t, id);
      });
    },

    fail: (id: number, error: string) =>
      void db.prepare("UPDATE renders SET status = 'failed', error = ?, finished_at = ? WHERE id = ? AND status != 'done'").run(error, now(), id),
  };
};

export type RenderRepo = ReturnType<typeof createRenderRepo>;
