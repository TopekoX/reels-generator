/** Test-only fakes. Nothing here talks to a real TTS service. */
import { chmod, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export const tempDir = () => mkdtemp(path.join(tmpdir(), "studio-test-"));

/** One second of silent PCM, enough for `wavSeconds`. */
export const fakeWav = (): Buffer => {
  const b = Buffer.alloc(44 + 16000);
  b.write("RIFF", 0);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  // A complete PCM header (mono, 8 kHz, 16-bit), so real tools such as ffprobe accept the file too.
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(16000, 40);
  return b;
};

const executable = async (file: string, body: string) => {
  await writeFile(file, `#!/usr/bin/env node\n${body}`);
  await chmod(file, 0o755);
};

/**
 * Puts fake `edge-tts` and `npx` programs in `dir`. Each appends its argv to `calls.log`.
 * The fake ffmpeg (`npx remotion ffmpeg`) writes a silent WAV to its last argument.
 */
export const fakeEdgeTools = async (dir: string) => {
  const log = path.join(dir, "calls.log");
  const record = (name: string) =>
    `const fs=require("fs");const a=process.argv.slice(2);fs.appendFileSync(${JSON.stringify(log)},JSON.stringify([${JSON.stringify(name)},...a])+"\\n");`;
  await writeFile(path.join(dir, "fake.wav"), fakeWav());
  await executable(path.join(dir, "edge-tts"), `${record("edge-tts")}fs.writeFileSync(a[a.indexOf("--write-media")+1],"mp3");`);
  await executable(path.join(dir, "npx"), `${record("npx")}fs.copyFileSync(${JSON.stringify(path.join(dir, "fake.wav"))},a[a.length-1]);`);
  return {
    bin: path.join(dir, "edge-tts"),
    calls: async (): Promise<string[][]> =>
      (await readFile(log, "utf8").catch(() => "")).split("\n").filter(Boolean).map((l) => JSON.parse(l)),
  };
};
