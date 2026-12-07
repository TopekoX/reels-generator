/** Competitors, reference videos, research runs, sources and spend. */
import { createHash } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { Usage } from "../core/research/pricing.ts";
import type { VideoAnalysis } from "../core/research/schema.ts";
import type { Source } from "../core/research/types.ts";
import type { Report } from "../core/research/verify.ts";
import { transaction } from "./client.ts";

export type ResearchRequest = {
  instruction: string;
  keywords: string[];
  urls: string[];
  documents: { name: string; text: string }[];
  competitorIds: number[];
  windowDays: number;
};

export type Run = {
  id: number;
  request: ResearchRequest;
  status: "queued" | "running" | "done" | "failed";
  report: Report | null;
  error: string | null;
  createdAt: number;
};

export type Competitor = { id: number; name: string; niche: string; urls: string[] };

export type Video = {
  id: number;
  competitor: string | null;
  competitorId: number | null;
  url: string;
  title: string | null;
  transcript: string | null;
  notes: string | null;
  analysis: VideoAnalysis | null;
};

type Row = Record<string, string | number | null>;

export const createResearchRepo = (db: DatabaseSync, now: () => number = Date.now) => {
  const all = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).all(...args) as Row[];
  const run = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).run(...args);

  const toRun = (r: Row): Run => ({
    id: r.id as number,
    request: JSON.parse(r.request as string),
    status: r.status as Run["status"],
    report: r.report ? JSON.parse(r.report as string) : null,
    error: r.error as string | null,
    createdAt: r.created_at as number,
  });

  const competitors = (niche?: string): Competitor[] =>
    all("SELECT * FROM competitors WHERE ?1 IS NULL OR niche = ?1 ORDER BY niche, name", niche ?? null).map((c) => ({
      id: c.id as number,
      name: c.name as string,
      niche: c.niche as string,
      urls: all("SELECT url FROM competitor_urls WHERE competitor_id = ? ORDER BY url", c.id as number).map((u) => u.url as string),
    }));

  const videos = (): Video[] =>
    all("SELECT v.*, c.name AS competitor FROM competitor_videos v LEFT JOIN competitors c ON c.id = v.competitor_id ORDER BY v.id").map((v) => ({
      id: v.id as number,
      competitor: v.competitor as string | null,
      competitorId: v.competitor_id as number | null,
      url: v.url as string,
      title: v.title as string | null,
      transcript: v.transcript as string | null,
      notes: v.notes as string | null,
      analysis: v.analysis ? JSON.parse(v.analysis as string) : null,
    }));

  return {
    competitors,
    videos,

    /** Adds a competitor or adds URLs to the one with the same name. */
    saveCompetitor(name: string, niche: string, urls: string[]): number {
      return transaction(db, () => {
        run("INSERT INTO competitors (name, niche, created_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET niche = excluded.niche", name, niche, now());
        const { id } = db.prepare("SELECT id FROM competitors WHERE name = ?").get(name) as { id: number };
        for (const url of urls) run("INSERT OR IGNORE INTO competitor_urls VALUES (?, ?)", id, url);
        return id;
      });
    },

    removeCompetitor: (id: number) => run("DELETE FROM competitors WHERE id = ?", id).changes === 1,

    /** Adds a video or updates the given fields. New text invalidates the old analysis. */
    saveVideo(input: { url: string; competitorId?: number; title?: string; transcript?: string; notes?: string }): number {
      return transaction(db, () => {
        run("INSERT OR IGNORE INTO competitor_videos (url, added_at) VALUES (?, ?)", input.url, now());
        run(
          `UPDATE competitor_videos SET competitor_id = COALESCE(?, competitor_id), title = COALESCE(?, title),
             analysis = CASE WHEN COALESCE(?, transcript) IS transcript AND COALESCE(?, notes) IS notes THEN analysis END,
             transcript = COALESCE(?, transcript), notes = COALESCE(?, notes) WHERE url = ?`,
          input.competitorId ?? null,
          input.title ?? null,
          input.transcript ?? null,
          input.notes ?? null,
          input.transcript ?? null,
          input.notes ?? null,
          input.url,
        );
        return (db.prepare("SELECT id FROM competitor_videos WHERE url = ?").get(input.url) as { id: number }).id;
      });
    },

    removeVideo: (id: number) => run("DELETE FROM competitor_videos WHERE id = ?", id).changes === 1,

    saveVideoAnalysis: (id: number, analysis: VideoAnalysis) =>
      void run("UPDATE competitor_videos SET analysis = ?, analyzed_at = ? WHERE id = ?", JSON.stringify(analysis), now(), id),

    createRun: (request: ResearchRequest): number =>
      Number(run("INSERT INTO research_runs (request, created_at) VALUES (?, ?)", JSON.stringify(request), now()).lastInsertRowid),

    run(id: number): Run | undefined {
      const [row] = all("SELECT * FROM research_runs WHERE id = ?", id);
      return row && toRun(row);
    },
    runs: (): Run[] => all("SELECT * FROM research_runs ORDER BY id DESC").map(toRun),

    startRun(id: number) {
      // A retried run starts clean.
      transaction(db, () => {
        run("DELETE FROM findings WHERE run_id = ?", id);
        run("DELETE FROM sources WHERE run_id = ?", id);
        run("UPDATE research_runs SET status = 'running', report = NULL, error = NULL, finished_at = NULL WHERE id = ?", id);
      });
    },

    saveSources(runId: number, sources: Source[]) {
      transaction(db, () => {
        for (const s of sources) {
          const excerpts = JSON.stringify(s.excerpts);
          run(
            "INSERT INTO sources VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            runId,
            s.ref,
            s.kind,
            s.url,
            s.title,
            s.publishedAt,
            s.retrievedAt,
            excerpts,
            createHash("sha256").update(excerpts).digest("hex"),
          );
        }
      });
    },

    sources: (runId: number): Source[] =>
      all("SELECT * FROM sources WHERE run_id = ? ORDER BY CAST(substr(ref, 2) AS INTEGER)", runId).map((s) => ({
        ref: s.ref as string,
        kind: s.kind as Source["kind"],
        url: s.url as string | null,
        title: s.title as string,
        publishedAt: s.published_at as string | null,
        retrievedAt: s.retrieved_at as string,
        excerpts: JSON.parse(s.excerpts as string),
      })),

    finishRun(id: number, report: Report) {
      transaction(db, () => {
        for (const f of report.findings) {
          const findingId = run("INSERT INTO findings (run_id, text, confidence) VALUES (?, ?, ?)", id, f.text, f.confidence).lastInsertRowid;
          for (const ref of f.sourceRefs) run("INSERT INTO finding_sources VALUES (?, ?, ?)", findingId, id, ref);
        }
        run("UPDATE research_runs SET status = 'done', report = ?, finished_at = ? WHERE id = ?", JSON.stringify(report), now(), id);
      });
    },

    failRun: (id: number, error: string) =>
      void run("UPDATE research_runs SET status = 'failed', error = ?, finished_at = ? WHERE id = ? AND status != 'done'", error, now(), id),

    recordUsage: (runId: number | null, usage: Usage, cost: number) =>
      void run("INSERT INTO llm_usage (run_id, at, model, usage, cost_usd) VALUES (?, ?, ?, ?, ?)", runId, now(), usage.model, JSON.stringify(usage), cost),

    runCost: (runId: number): number => all("SELECT COALESCE(SUM(cost_usd), 0) AS total FROM llm_usage WHERE run_id = ?", runId)[0].total as number,

    /** Spend in the current UTC month. */
    monthCost(): number {
      const d = new Date(now());
      return all("SELECT COALESCE(SUM(cost_usd), 0) AS total FROM llm_usage WHERE at >= ?", Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))[0]
        .total as number;
    },
  };
};

export type ResearchRepo = ReturnType<typeof createResearchRepo>;
