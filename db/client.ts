import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const MIGRATIONS = fileURLToPath(new URL("migrations", import.meta.url));

export const openDatabase = (file: string): DatabaseSync => {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  return db;
};

/** Runs `fn` in a write transaction. */
export const transaction = <T>(db: DatabaseSync, fn: () => T): T => {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
};

/** Applies pending `NNN_name.sql` files in order; each one is all or nothing. Returns what ran. */
export const migrate = (db: DatabaseSync, dir: string = MIGRATIONS): string[] => {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)");
  const applied: string[] = [];
  for (const name of readdirSync(dir).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort()) {
    transaction(db, () => {
      if (db.prepare("SELECT 1 FROM schema_migrations WHERE name = ?").get(name)) return;
      db.exec(readFileSync(path.join(dir, name), "utf8"));
      db.prepare("INSERT INTO schema_migrations VALUES (?, ?)").run(name, Date.now());
      applied.push(name);
    });
  }
  return applied;
};
