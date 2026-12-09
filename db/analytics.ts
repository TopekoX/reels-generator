/** Metric snapshots exactly as the platform returned them. Nothing is estimated or filled in. */
import type { DatabaseSync } from "node:sqlite";

export type Snapshot = { id: number; publicationId: number; fetchedAt: number; source: string; metrics: Record<string, number> };

export const createAnalyticsRepo = (db: DatabaseSync, now: () => number = Date.now) => {
  const toSnap = (r: Record<string, unknown>): Snapshot => ({ id: r.id as number, publicationId: r.publication_id as number, fetchedAt: r.fetched_at as number, source: r.source as string, metrics: JSON.parse(r.metrics as string) });
  return {
    add: (publicationId: number, source: string, metrics: Record<string, number>, at: number = now()) =>
      void db.prepare("INSERT INTO analytics_snapshots (publication_id, fetched_at, source, metrics) VALUES (?, ?, ?, ?)").run(publicationId, at, source, JSON.stringify(metrics)),
    /** Newest first. */
    latest: (publicationId: number, count = 2): Snapshot[] =>
      (db.prepare("SELECT * FROM analytics_snapshots WHERE publication_id = ? ORDER BY fetched_at DESC, id DESC LIMIT ?").all(publicationId, count) as Record<string, unknown>[]).map(toSnap),
  };
};
export type AnalyticsRepo = ReturnType<typeof createAnalyticsRepo>;
