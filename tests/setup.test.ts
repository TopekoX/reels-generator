import { cp, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadProjectConfig } from "../core/config/load";
import { projectPaths } from "../core/paths";
// @ts-expect-error plain ESM script without type declarations
import { setup } from "../scripts/setup.mjs";
import { tempDir } from "./helpers";

describe("setup", () => {
  it("creates config, .env, workspace and database, and never overwrites", async () => {
    const root = await tempDir();
    await mkdir(path.join(root, "config"));
    await cp("config/project.example.json", path.join(root, "config/project.example.json"));
    await cp(".env.example", path.join(root, ".env.example"));
    const paths = projectPaths(root);

    expect(await setup(root)).toEqual({ created: ["config/project.json", ".env"], migrations: ["001_init.sql", "002_research.sql", "003_planning.sql", "004_renders.sql", "005_review.sql", "006_publishing.sql", "007_scheduling.sql"] });
    for (const dir of paths.dirs) expect((await stat(dir)).isDirectory()).toBe(true);
    expect((await loadProjectConfig(paths.config)).name).toBe("kanal-contoh");

    await writeFile(paths.env, "ELEVENLABS_API_KEY=mine\n");
    expect(await setup(root)).toEqual({ created: [], migrations: [] });
    expect(await readFile(paths.env, "utf8")).toBe("ELEVENLABS_API_KEY=mine\n");
  });
});
