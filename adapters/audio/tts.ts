/**
 * Narration through the existing TTS command (scripts/voiceover.mjs), run as a separate process.
 * The TTS module is not imported, changed or copied: this only prepares its input and reads its output.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "../../core/paths.ts";
import { runProcess, type Runner } from "../exec.ts";

export type Clip = { src: string; seconds: number } | null;
export type Audio = { intro: Clip; points: Clip[]; outro: Clip };

export type AudioService = {
  /** Writes `content` to `dir/content.json`, runs the TTS command, returns the `audio` it wrote and its output. */
  synthesize(content: object, dir: string): Promise<{ audio: Audio; output: string }>;
};

export const createAudioService = ({
  script = path.join(ROOT, "scripts", "voiceover.mjs"),
  cwd = ROOT,
  runner = runProcess,
  env = process.env,
  timeoutMs = 10 * 60_000,
}: { script?: string; cwd?: string; runner?: Runner; env?: NodeJS.ProcessEnv; timeoutMs?: number } = {}): AudioService => ({
  async synthesize(content, dir) {
    await mkdir(dir, { recursive: true });
    const input = path.join(dir, "content.json");
    const output = path.join(dir, "voiced.json");
    await writeFile(input, JSON.stringify(content, null, 2));
    // The command's own working directory decides where narration is cached (public/voiceover) and where .env is read.
    const { stdout } = await runner(process.execPath, [script, "--content", input, "--out", output], { cwd, env, timeoutMs });
    const voiced = JSON.parse(await readFile(output, "utf8")) as { audio?: Audio };
    if (!voiced.audio) throw new Error("perintah TTS tidak menghasilkan audio");
    return { audio: voiced.audio, output: stdout };
  },
});
