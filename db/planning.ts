/** Ideas, briefs and scripts, with the approval rules. */
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { Brief, Script } from "../core/planning/schema.ts";
import { hashOf, ideaHash, type IdeaFields } from "../core/planning/storyboard.ts";
import { transaction } from "./client.ts";

export type IdeaStatus = "proposed" | "approved" | "rejected" | "queued";
export type Idea = IdeaFields & {
  id: number;
  researchRunId: number | null;
  origin: "generated" | "manual";
  status: IdeaStatus;
  decisionNote: string | null;
  hash: string;
};

export type ScriptStatus = "draft" | "approved" | "rejected" | "superseded";
export type StoredScript = {
  id: number;
  ideaId: number;
  version: number;
  script: Script;
  contentHash: string;
  ideaHash: string;
  origin: "generated" | "edited";
  status: ScriptStatus;
  approvedHash: string | null;
  decisionNote: string | null;
};

type Row = Record<string, string | number | null>;

const key = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export const createPlanningRepo = (db: DatabaseSync, now: () => number = Date.now) => {
  const all = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).all(...args) as Row[];
  const run = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).run(...args);

  const toIdea = (r: Row): Idea => {
    const fields: IdeaFields = {
      title: r.title as string,
      angle: r.angle as string,
      pillar: r.pillar as string,
      hook: r.hook as string,
      rationale: r.rationale as string,
      sourceRefs: JSON.parse(r.source_refs as string),
    };
    return {
      ...fields,
      id: r.id as number,
      researchRunId: r.research_run_id as number | null,
      origin: r.origin as Idea["origin"],
      status: r.status as IdeaStatus,
      decisionNote: r.decision_note as string | null,
      hash: ideaHash(fields),
    };
  };
  const toScript = (r: Row): StoredScript => ({
    id: r.id as number,
    ideaId: r.idea_id as number,
    version: r.version as number,
    script: JSON.parse(r.content as string),
    contentHash: r.content_hash as string,
    ideaHash: r.idea_hash as string,
    origin: r.origin as StoredScript["origin"],
    status: r.status as ScriptStatus,
    approvedHash: r.approved_hash as string | null,
    decisionNote: r.decision_note as string | null,
  });

  const idea = (id: number): Idea | undefined => {
    const [row] = all("SELECT * FROM ideas WHERE id = ?", id);
    return row && toIdea(row);
  };
  const need = (id: number): Idea => {
    const found = idea(id);
    if (!found) throw new Error(`ide #${id} tidak ada`);
    return found;
  };
  /** An idea that is not rejected and has the same title. */
  const duplicateOf = (title: string, exceptId = 0): Idea | undefined =>
    all("SELECT * FROM ideas WHERE status != 'rejected' AND id != ?", exceptId).map(toIdea).find((i) => key(i.title) === key(title));

  const script = (id: number): StoredScript | undefined => {
    const [row] = all("SELECT * FROM scripts WHERE id = ?", id);
    return row && toScript(row);
  };

  return {
    idea,
    script,
    ideas: (status?: IdeaStatus): Idea[] => all("SELECT * FROM ideas WHERE ?1 IS NULL OR status = ?1 ORDER BY id", status ?? null).map(toIdea),
    /** Queued ideas in the order they were queued. */
    queue: (): Idea[] => all("SELECT * FROM ideas WHERE status = 'queued' ORDER BY queued_at, id").map(toIdea),

    /** New ideas start as "proposed"; a same-title idea that is not rejected is refused. */
    createIdea(input: IdeaFields & { origin: Idea["origin"]; researchRunId?: number | null }): number {
      const dup = duplicateOf(input.title);
      if (dup) throw new Error(`ide serupa sudah ada (#${dup.id}: ${dup.title})`);
      const time = now();
      return Number(
        run(
          "INSERT INTO ideas (research_run_id, origin, title, angle, pillar, hook, rationale, source_refs, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          input.researchRunId ?? null,
          input.origin,
          input.title,
          input.angle,
          input.pillar,
          input.hook,
          input.rationale,
          JSON.stringify(input.sourceRefs),
          time,
          time,
        ).lastInsertRowid,
      );
    },

    /** Editing takes back any decision: the edited idea must be approved again. */
    editIdea(id: number, patch: Partial<Pick<IdeaFields, "title" | "angle" | "pillar" | "hook" | "rationale">>): Idea {
      return transaction(db, () => {
        const current = need(id);
        const next = { ...current, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
        const dup = duplicateOf(next.title, id);
        if (dup) throw new Error(`ide serupa sudah ada (#${dup.id}: ${dup.title})`);
        run(
          "UPDATE ideas SET title = ?, angle = ?, pillar = ?, hook = ?, rationale = ?, status = 'proposed', decision_note = NULL, decided_at = NULL, queued_at = NULL, updated_at = ? WHERE id = ?",
          next.title,
          next.angle,
          next.pillar,
          next.hook,
          next.rationale,
          now(),
          id,
        );
        return need(id);
      });
    },

    approveIdea(id: number, note?: string) {
      transaction(db, () => {
        const current = need(id);
        if (current.status !== "proposed" && current.status !== "rejected") throw new Error(`ide #${id} berstatus ${current.status}; hanya ide proposed atau rejected yang bisa disetujui`);
        run("UPDATE ideas SET status = 'approved', decision_note = ?, decided_at = ?, updated_at = ? WHERE id = ?", note ?? null, now(), now(), id);
      });
    },

    rejectIdea(id: number, reason?: string) {
      transaction(db, () => {
        const current = need(id);
        if (current.status === "rejected") throw new Error(`ide #${id} sudah ditolak`);
        run("UPDATE ideas SET status = 'rejected', decision_note = ?, decided_at = ?, queued_at = NULL, updated_at = ? WHERE id = ?", reason ?? null, now(), now(), id);
      });
    },

    /** Puts an approved idea in the production queue. Nothing is produced in this phase. */
    queueIdea(id: number) {
      transaction(db, () => {
        const current = need(id);
        if (current.status !== "approved") throw new Error(`ide #${id} berstatus ${current.status}; hanya ide yang disetujui yang bisa diantrekan`);
        run("UPDATE ideas SET status = 'queued', queued_at = ?, updated_at = ? WHERE id = ?", now(), now(), id);
      });
    },

    saveBrief: (ideaId: number, brief: Brief) =>
      void run(
        "INSERT INTO briefs (idea_id, brief, idea_hash, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(idea_id) DO UPDATE SET brief = excluded.brief, idea_hash = excluded.idea_hash, created_at = excluded.created_at",
        ideaId,
        JSON.stringify(brief),
        need(ideaId).hash,
        now(),
      ),

    brief(ideaId: number): { brief: Brief; current: boolean } | undefined {
      const [row] = all("SELECT * FROM briefs WHERE idea_id = ?", ideaId);
      const found = idea(ideaId);
      return row && found ? { brief: JSON.parse(row.brief as string), current: row.idea_hash === found.hash } : undefined;
    },

    /** Adds the next version as a draft. Older versions stay. */
    addScript(ideaId: number, content: Script, origin: StoredScript["origin"]): StoredScript {
      return transaction(db, () => {
        const current = need(ideaId);
        const version = ((all("SELECT MAX(version) AS v FROM scripts WHERE idea_id = ?", ideaId)[0].v as number | null) ?? 0) + 1;
        const id = Number(
          run(
            "INSERT INTO scripts (idea_id, version, content, content_hash, idea_hash, origin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            ideaId,
            version,
            JSON.stringify(content),
            hashOf(content),
            current.hash,
            origin,
            now(),
          ).lastInsertRowid,
        );
        return script(id)!;
      });
    },

    scripts: (ideaId: number): StoredScript[] => all("SELECT * FROM scripts WHERE idea_id = ? ORDER BY version", ideaId).map(toScript),

    /** Approves one version, bound to its content hash. The previous approved version is superseded. */
    approveScript(id: number, note?: string) {
      transaction(db, () => {
        const s = script(id);
        if (!s) throw new Error(`naskah #${id} tidak ada`);
        const owner = need(s.ideaId);
        if (s.status !== "draft") throw new Error(`naskah #${id} berstatus ${s.status}; hanya draft yang bisa disetujui`);
        if (owner.status !== "approved" && owner.status !== "queued") throw new Error(`ide #${owner.id} belum disetujui; setujui ide dulu`);
        if (s.ideaHash !== owner.hash) throw new Error(`ide #${owner.id} berubah sejak naskah ini dibuat; buat naskah baru`);
        if (s.contentHash !== hashOf(s.script)) throw new Error(`isi naskah #${id} tidak cocok dengan hash-nya`);
        run("UPDATE scripts SET status = 'superseded' WHERE idea_id = ? AND status = 'approved'", s.ideaId);
        run("UPDATE scripts SET status = 'approved', approved_hash = content_hash, approved_at = ?, decision_note = ? WHERE id = ?", now(), note ?? null, id);
      });
    },

    rejectScript(id: number, reason?: string) {
      const s = script(id);
      if (!s) throw new Error(`naskah #${id} tidak ada`);
      if (s.status !== "draft") throw new Error(`naskah #${id} berstatus ${s.status}; hanya draft yang bisa ditolak`);
      run("UPDATE scripts SET status = 'rejected', decision_note = ? WHERE id = ?", reason ?? null, id);
    },
  };
};

export type PlanningRepo = ReturnType<typeof createPlanningRepo>;
