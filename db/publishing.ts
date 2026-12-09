/** Publications and platform tokens. The state machine is here so every caller obeys it. */
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { transaction } from "./client.ts";

export type PublicationStatus = "pending" | "uploading" | "published" | "failed" | "unknown";
export type Choices = { privacy: "private" | "unlisted" | "public"; madeForKids: boolean; aiGenerated: boolean };

export type Publication = {
  id: number;
  renderId: number;
  accountId: string;
  platform: string;
  approvalId: number;
  choices: Choices;
  status: PublicationStatus;
  jobId: number | null;
  sessionUri: string | null;
  bytesTotal: number | null;
  platformVideoId: string | null;
  platformUrl: string | null;
  privacyActual: string | null;
  notes: string[];
  error: string | null;
  attempts: number;
};

type Row = Record<string, string | number | null>;

export const createPublishingRepo = (db: DatabaseSync, now: () => number = Date.now) => {
  const all = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).all(...args) as Row[];
  const run = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).run(...args);
  const toPub = (r: Row): Publication => ({
    id: r.id as number,
    renderId: r.render_id as number,
    accountId: r.account_id as string,
    platform: r.platform as string,
    approvalId: r.approval_id as number,
    choices: JSON.parse(r.choices as string),
    status: r.status as PublicationStatus,
    jobId: r.job_id as number | null,
    sessionUri: r.session_uri as string | null,
    bytesTotal: r.bytes_total as number | null,
    platformVideoId: r.platform_video_id as string | null,
    platformUrl: r.platform_url as string | null,
    privacyActual: r.privacy_actual as string | null,
    notes: JSON.parse(r.notes as string),
    error: r.error as string | null,
    attempts: r.attempts as number,
  });
  const get = (id: number): Publication | undefined => {
    const [row] = all("SELECT * FROM publications WHERE id = ?", id);
    return row && toPub(row);
  };
  const need = (id: number): Publication => get(id) ?? (() => { throw new Error(`publikasi #${id} tidak ada`); })();
  const touch = (id: number, set: string, ...args: SQLInputValue[]) => void run(`UPDATE publications SET ${set}, updated_at = ? WHERE id = ?`, ...args, now(), id);

  return {
    get,
    list: (): Publication[] => all("SELECT * FROM publications ORDER BY id").map(toPub),
    forRender: (renderId: number, accountId: string): Publication | undefined => {
      const [row] = all("SELECT * FROM publications WHERE render_id = ? AND account_id = ?", renderId, accountId);
      return row && toPub(row);
    },
    /** Has this account ever had a publication confirmed by the platform? Used to require a private test first. */
    hasPublished: (accountId: string): boolean => all("SELECT 1 AS x FROM publications WHERE account_id = ? AND status = 'published' LIMIT 1", accountId).length > 0,

    /** The one publication for this render and account. Created once; a second call returns the first, never a new row. */
    ensure(input: { renderId: number; accountId: string; platform: string; approvalId: number; choices: Choices }): { publication: Publication; created: boolean } {
      return transaction(db, () => {
        const existing = this.forRender(input.renderId, input.accountId);
        if (existing) return { publication: existing, created: false };
        const t = now();
        const id = Number(
          run("INSERT INTO publications (render_id, account_id, platform, approval_id, choices, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)", input.renderId, input.accountId, input.platform, input.approvalId, JSON.stringify(input.choices), t, t).lastInsertRowid,
        );
        return { publication: need(id), created: true };
      });
    },

    setJob: (id: number, jobId: number) => touch(id, "job_id = ?", jobId),

    /** Starts or resumes an attempt. Refused for published and unknown publications. */
    begin(id: number): Publication {
      return transaction(db, () => {
        const p = need(id);
        if (p.status === "published") throw new Error(`publikasi #${id} sudah terbit (${p.platformUrl})`);
        if (p.status === "failed") throw new Error(`publikasi #${id} berstatus failed (${p.error}); ulangi dengan "publish retry ${id}" setelah masalahnya diperbaiki`);
        if (p.status === "unknown") throw new Error(`hasil publikasi #${id} tidak diketahui; putuskan dulu dengan "publish resolve ${id}"`);
        touch(id, "status = 'uploading', attempts = attempts + 1, error = NULL");
        return need(id);
      });
    },

    /** Called as soon as the platform opens an upload session, before sending the file. */
    saveSession: (id: number, sessionUri: string, bytesTotal: number) => touch(id, "session_uri = ?, bytes_total = ?", sessionUri, bytesTotal),

    /** The attempt was cut off. The session stays so the next run checks with the platform before sending anything. */
    interrupted: (id: number, error: string) => touch(id, "status = 'uploading', error = ?", error),

    published(id: number, result: { videoId: string; url: string; privacy: string | null; notes?: string[] }) {
      transaction(db, () => {
        const p = need(id);
        const notes = [...p.notes, ...(result.notes ?? [])];
        run("UPDATE publications SET status = 'published', platform_video_id = ?, platform_url = ?, privacy_actual = ?, notes = ?, error = NULL, published_at = ?, updated_at = ? WHERE id = ?", result.videoId, result.url, result.privacy, JSON.stringify(notes), now(), now(), id);
      });
    },

    /** The platform definitively refused. No video exists, so a later attempt starts a new session. */
    failed: (id: number, error: string) => touch(id, "status = 'failed', session_uri = NULL, bytes_total = NULL, error = ?", error),

    /** We cannot tell whether a video was created. Nothing is sent again until the person decides. */
    unknown: (id: number, error: string) => touch(id, "status = 'unknown', error = ?", error),

    /** The person's decision for an unknown outcome. */
    resolve(id: number, decision: { videoId: string; url: string } | "not-published") {
      transaction(db, () => {
        const p = need(id);
        if (p.status !== "unknown") throw new Error(`publikasi #${id} berstatus ${p.status}; hanya yang unknown yang perlu diputuskan`);
        if (decision === "not-published") touch(id, "status = 'pending', session_uri = NULL, bytes_total = NULL, error = NULL, notes = ?", JSON.stringify([...p.notes, "pengguna menyatakan video tidak terbit; boleh diunggah ulang"]));
        else {
          run("UPDATE publications SET status = 'published', platform_video_id = ?, platform_url = ?, notes = ?, error = NULL, published_at = ?, updated_at = ? WHERE id = ?", decision.videoId, decision.url, JSON.stringify([...p.notes, "ID video diberikan pengguna; tidak diverifikasi aplikasi"]), now(), now(), id);
        }
      });
    },

    /** A failed publication may be retried; it goes back to pending. */
    retry(id: number) {
      transaction(db, () => {
        const p = need(id);
        if (p.status !== "failed") throw new Error(`publikasi #${id} berstatus ${p.status}; hanya yang failed yang bisa diulang`);
        touch(id, "status = 'pending'");
      });
    },

    // Tokens: the refresh token arrives already encrypted.
    saveToken: (accountId: string, platform: string, encryptedRefreshToken: string, scope: string) =>
      void run("INSERT INTO platform_tokens (account_id, platform, refresh_token, scope, obtained_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET platform = excluded.platform, refresh_token = excluded.refresh_token, scope = excluded.scope, obtained_at = excluded.obtained_at", accountId, platform, encryptedRefreshToken, scope, now()),
    token: (accountId: string): { platform: string; refreshToken: string; scope: string; obtainedAt: number } | undefined => {
      const [r] = all("SELECT * FROM platform_tokens WHERE account_id = ?", accountId);
      return r && { platform: r.platform as string, refreshToken: r.refresh_token as string, scope: r.scope as string, obtainedAt: r.obtained_at as number };
    },
    deleteToken: (accountId: string) => run("DELETE FROM platform_tokens WHERE account_id = ?", accountId).changes === 1,
  };
};

export type PublishingRepo = ReturnType<typeof createPublishingRepo>;
