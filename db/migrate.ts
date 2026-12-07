/** `npm run db:migrate` */
import { createLogger } from "../core/log.ts";
import { projectPaths } from "../core/paths.ts";
import { migrate, openDatabase } from "./client.ts";

const paths = projectPaths();
const log = createLogger({ dir: paths.logs });
try {
  const db = openDatabase(paths.database);
  log.info("db.migrated", { database: paths.database, applied: migrate(db) });
  db.close();
} catch (error) {
  log.error("db.migrate_failed", { error });
  process.exitCode = 1;
}
