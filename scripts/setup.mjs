/** `npm run setup`: creates local files and the database. Safe to re-run; never overwrites. */
import { constants } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { projectPaths, ROOT } from "../core/paths.ts";
import { migrate, openDatabase } from "../db/client.ts";

export const setup = async (root = ROOT) => {
  const paths = projectPaths(root);
  const created = [];
  for (const [from, to] of [
    [paths.configExample, paths.config],
    [paths.envExample, paths.env],
  ]) {
    try {
      await copyFile(from, to, constants.COPYFILE_EXCL);
      created.push(path.relative(root, to));
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
  }
  for (const dir of paths.dirs) await mkdir(dir, { recursive: true });
  const db = openDatabase(paths.database);
  const migrations = migrate(db);
  db.close();
  return { created, migrations };
};

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { created, migrations } = await setup();
    console.log(`File dibuat: ${created.join(", ") || "tidak ada (sudah ada, tidak ditimpa)"}`);
    console.log(`Migrasi dijalankan: ${migrations.join(", ") || "tidak ada (sudah terbaru)"}`);
    console.log('Berikutnya: edit config/project.json lalu jalankan "npm run config:check".');
  } catch (e) {
    console.error(`Setup gagal: ${e.message}`);
    process.exitCode = 1;
  }
}
