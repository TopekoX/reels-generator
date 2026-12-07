/** `npm run config:check [file]` */
import { loadProjectConfig } from "./load.ts";

try {
  const config = await loadProjectConfig(process.argv[2]);
  console.log(`OK: project "${config.name}" (niche: ${config.niche}, style: ${config.styleId}, voice: ${config.voice.provider})`);
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
