/** Job queue repository. Workers arrive in later phases; the guarantees are defined here. */
import type { DatabaseSync } from "node:sqlite";
import { redact } from "../core/log.ts";
import { transaction } from "./client.ts";

export type JobStatus = "queued" | "running" | "done" | "failed";

export type Job = {
  id: number;
  type: string;
  payload: unknown;
  idempotencyKey: string;
  status: JobStatus;
  runAt: number;
  attempts: number;
  maxAttempts: number;
  leaseUntil: number | null;
  lastError: string | null;
};

type Row = Record<string, string | number | null>;

const toJob = (r: Row): Job => ({
  id: r.id as number,
  type: r.type as string,
  payload: JSON.parse(r.payload as string),
  idempotencyKey: r.idempotency_key as string,
  status: r.status as JobStatus,
  runAt: r.run_at as number,
  attempts: r.attempts as number,
  maxAttempts: r.max_attempts as number,
  leaseUntil: r.lease_until as number | null,
  lastError: r.last_error as string | null,
});

export const createJobs = (db: DatabaseSync, now: () => number = Date.now) => {
  const get = (id: number): Job | undefined => {
    const row = db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as Row | undefined;
    return row && toJob(row);
  };

  /** Only the attempt that holds the job may change it, so a stale worker is ignored. */
  const finish = (job: Job, set: { status: JobStatus; runAt?: number; leaseUntil?: number | null; error?: string | null }) =>
    db
      .prepare(
        "UPDATE jobs SET status = ?, run_at = ?, lease_until = ?, last_error = ?, updated_at = ? WHERE id = ? AND status = 'running' AND attempts = ?",
      )
      .run(set.status, set.runAt ?? job.runAt, set.leaseUntil ?? null, set.error ?? null, now(), job.id, job.attempts).changes === 1;

  return {
    get,

    getByKey(idempotencyKey: string): Job | undefined {
      const row = db.prepare("SELECT * FROM jobs WHERE idempotency_key = ?").get(idempotencyKey) as Row | undefined;
      return row && toJob(row);
    },

    /** Same key = same job: nothing new is created. A key reused for different work is an error. */
    enqueue(input: { type: string; payload: unknown; idempotencyKey: string; runAt?: number; maxAttempts?: number }) {
      const payload = JSON.stringify(input.payload ?? null);
      const time = now();
      return transaction(db, () => {
        const existing = db.prepare("SELECT * FROM jobs WHERE idempotency_key = ?").get(input.idempotencyKey) as Row | undefined;
        if (existing) {
          if (existing.type !== input.type || existing.payload !== payload) {
            throw new Error(`idempotency key "${input.idempotencyKey}" already used for different work`);
          }
          return { job: toJob(existing), created: false };
        }
        const { lastInsertRowid } = db
          .prepare("INSERT INTO jobs (type, payload, idempotency_key, run_at, max_attempts, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .run(input.type, payload, input.idempotencyKey, input.runAt ?? time, input.maxAttempts ?? 3, time, time);
        return { job: get(Number(lastInsertRowid))!, created: true };
      });
    },

    /**
     * Takes the oldest due job. Jobs whose lease expired (worker died) are picked up again
     * while attempts remain, otherwise marked failed. Use maxAttempts 1 for work that must
     * not be repeated blindly, such as publishing.
     */
    claim(leaseMs: number, onlyId: number | null = null): Job | undefined {
      const time = now();
      return transaction(db, () => {
        db.prepare(
          "UPDATE jobs SET status = 'failed', lease_until = NULL, last_error = 'lease expired; outcome unknown', updated_at = ? WHERE status = 'running' AND lease_until <= ? AND attempts >= max_attempts",
        ).run(time, time);
        const row = db
          .prepare(
            `UPDATE jobs SET status = 'running', attempts = attempts + 1, lease_until = ?, updated_at = ?
             WHERE id = (SELECT id FROM jobs WHERE ((status = 'queued' AND run_at <= ?) OR (status = 'running' AND lease_until <= ?))
                           AND (? IS NULL OR id = ?)
                         ORDER BY run_at, id LIMIT 1)
             RETURNING *`,
          )
          .get(time + leaseMs, time, time, time, onlyId, onlyId) as Row | undefined;
        return row && toJob(row);
      });
    },

    /** Extends the lease of a long-running job. */
    renew: (job: Job, leaseMs: number) => finish(job, { status: "running", leaseUntil: now() + leaseMs }),

    complete: (job: Job) => finish(job, { status: "done" }),

    /** Requeues after `retryDelayMs` while attempts remain. */
    fail(job: Job, error: unknown, retryDelayMs = 60_000) {
      const message = String(redact(error instanceof Error ? error.message : String(error)));
      return job.attempts < job.maxAttempts
        ? finish(job, { status: "queued", runAt: now() + retryDelayMs, error: message })
        : finish(job, { status: "failed", error: message });
    },
  };
};
