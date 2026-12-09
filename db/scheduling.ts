/** The publication calendar. The state machine lives here so every caller obeys it. */
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { redact } from "../core/log.ts";
import { transaction } from "./client.ts";

export type EntryStatus = "scheduled" | "running" | "done" | "failed" | "missed" | "cancelled";
export type EntryChoices = { privacy?: string; madeForKids?: string; confirmPublic?: boolean };

export type Entry = {
  id: number;
  renderId: number;
  accountId: string;
  scheduledFor: number;
  runAt: number;
  timezone: string;
  choices: EntryChoices;
  status: EntryStatus;
  attempts: number;
  lastError: string | null;
  publicationId: number | null;
};

type Row = Record<string, string | number | null>;

export const createSchedulingRepo = (db: DatabaseSync, now: () => number = Date.now) => {
  const all = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).all(...args) as Row[];
  const run = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).run(...args);
  const toEntry = (r: Row): Entry => ({
    id: r.id as number,
    renderId: r.render_id as number,
    accountId: r.account_id as string,
    scheduledFor: r.scheduled_for as number,
    runAt: r.run_at as number,
    timezone: r.timezone as string,
    choices: JSON.parse(r.choices as string),
    status: r.status as EntryStatus,
    attempts: r.attempts as number,
    lastError: r.last_error as string | null,
    publicationId: r.publication_id as number | null,
  });
  const get = (id: number): Entry | undefined => {
    const [row] = all("SELECT * FROM schedule_entries WHERE id = ?", id);
    return row && toEntry(row);
  };
  const need = (id: number): Entry => get(id) ?? (() => { throw new Error(`jadwal #${id} tidak ada`); })();
  const msg = (e: unknown) => String(redact(e instanceof Error ? e.message : String(e)));
  const set = (id: number, sql: string, ...args: SQLInputValue[]) => void run(`UPDATE schedule_entries SET ${sql}, updated_at = ? WHERE id = ?`, ...args, now(), id);

  return {
    get,
    list: (statuses?: EntryStatus[]): Entry[] =>
      all("SELECT * FROM schedule_entries ORDER BY run_at, id").map(toEntry).filter((e) => !statuses || statuses.includes(e.status)),
    /** Instants already taken by live entries of this account. */
    takenBy: (accountId: string): Set<number> => new Set(all("SELECT scheduled_for FROM schedule_entries WHERE account_id = ? AND status <> 'cancelled'", accountId).map((r) => r.scheduled_for as number)),

    add(input: { renderId: number; accountId: string; at: number; timezone: string; choices: EntryChoices }): Entry {
      const t = now();
      try {
        const id = Number(run("INSERT INTO schedule_entries (render_id, account_id, scheduled_for, run_at, timezone, choices, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", input.renderId, input.accountId, input.at, input.at, input.timezone, JSON.stringify(input.choices), t, t).lastInsertRowid);
        return need(id);
      } catch (e) {
        if (String((e as Error).message).includes("UNIQUE")) throw new Error(`render #${input.renderId} sudah punya jadwal aktif untuk akun ${input.accountId}; batalkan atau ubah jadwal itu`);
        throw e;
      }
    },

    /** Due entries (including retries whose backoff has passed). */
    due: (at: number = now()): Entry[] => all("SELECT * FROM schedule_entries WHERE status = 'scheduled' AND run_at <= ? ORDER BY run_at, id", at).map(toEntry),

    /** First attempts whose time passed by more than the grace period are never sent late on their own. */
    markMissed(graceMs: number, at: number = now()): Entry[] {
      return transaction(db, () => {
        const rows = all("SELECT * FROM schedule_entries WHERE status = 'scheduled' AND attempts = 0 AND scheduled_for + ? < ?", graceMs, at).map(toEntry);
        for (const e of rows) set(e.id, "status = 'missed', last_error = ?", `waktu terbit terlewat (komputer mati atau penjadwal tidak berjalan); jadwalkan ulang bila masih ingin terbit`);
        return rows;
      });
    },

    /** scheduled -> running (counts an attempt). An entry already running is resumed without counting again. */
    begin(id: number): Entry | undefined {
      return transaction(db, () => {
        const e = get(id);
        if (!e) return undefined;
        if (e.status === "running") return e;
        if (e.status !== "scheduled") return undefined;
        set(id, "status = 'running', attempts = attempts + 1, last_error = NULL");
        return need(id);
      });
    },
    done: (id: number, publicationId: number) => set(id, "status = 'done', publication_id = ?, last_error = NULL", publicationId),
    /** Temporary failure: try again at `runAt`. */
    retry: (id: number, error: unknown, runAt: number) => set(id, "status = 'scheduled', run_at = ?, last_error = ?", runAt, msg(error)),
    /** Needs a person; nothing is retried. */
    fail: (id: number, error: unknown) => set(id, "status = 'failed', last_error = ?", msg(error)),

    cancel(id: number) {
      const e = need(id);
      if (e.status === "running") throw new Error(`jadwal #${id} sedang berjalan; tunggu selesai`);
      if (e.status === "done") throw new Error(`jadwal #${id} sudah terbit; tidak bisa dibatalkan`);
      if (e.status === "cancelled") return;
      set(id, "status = 'cancelled'");
    },
    reschedule(id: number, at: number) {
      const e = need(id);
      if (!["scheduled", "missed", "failed"].includes(e.status)) throw new Error(`jadwal #${id} berstatus ${e.status}; tidak bisa dijadwal ulang`);
      set(id, "status = 'scheduled', scheduled_for = ?, run_at = ?, attempts = 0, last_error = NULL", at, at);
    },
  };
};

export type SchedulingRepo = ReturnType<typeof createSchedulingRepo>;
