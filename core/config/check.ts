/** `npm run config:check [file]` */
import { projectPaths } from "../paths.ts";
import { resolveStyle } from "../production/style.ts";
import { loadProjectConfig } from "./load.ts";

try {
  const config = await loadProjectConfig(process.argv[2]);
  // A custom style must exist and be valid; built-in ids always pass.
  await resolveStyle(config.styleId, projectPaths().styles);
  console.log(`OK: project "${config.name}" (niche: ${config.niche}, style: ${config.styleId}, voice: ${config.voice.provider})`);
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
