/** Real Remotion renders (slow, needs headless Chrome). Run with `npm run test:render`. */
import { execFile } from "node:child_process";
import { cp, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { fakeWav, tempDir } from "./helpers";

const remotion = async (...args: string[]) => (await promisify(execFile)("npx", ["remotion", ...args], { maxBuffer: 16 * 1024 * 1024 })).stdout;

describe("render", () => {
  it.each(["DockerWhiteboard", "DockerPresenter", "DockerCode"])("renders a still of %s", async (id) => {
    const file = path.join(await tempDir(), "still.png");
    await remotion("still", "src/index.ts", id, file, "--frame=240", "--log=error");
    expect((await stat(file)).size).toBeGreaterThan(10_000);
  });

  it("renders narration into the video, longer than durationSeconds when needed", async () => {
    const dir = await tempDir();
    const publicDir = path.join(dir, "public");
    await cp("public/assets", path.join(publicDir, "assets"), { recursive: true });
    await mkdir(path.join(publicDir, "voiceover"));
    // 5 s clip in a 2 s intro scene (durationSeconds 6), so the scene has to stretch.
    const wav = Buffer.alloc(44 + 5 * 16000);
    fakeWav().copy(wav, 0, 0, 44);
    wav.writeUInt32LE(5 * 16000, 40);
    for (let i = 0; i < 5 * 8000; i++) wav.writeInt16LE(Math.round(8000 * Math.sin(i / 3)), 44 + i * 2);
    wav.writeUInt16LE(1, 20); // PCM
    wav.writeUInt16LE(1, 22); // mono
    wav.writeUInt32LE(8000, 24);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    await writeFile(path.join(publicDir, "voiceover/tone.wav"), wav);

    const content = JSON.parse(await readFile("content/default.json", "utf8"));
    const props = path.join(dir, "props.json");
    await writeFile(
      props,
      JSON.stringify({ ...content, durationSeconds: 6, audio: { intro: { src: "voiceover/tone.wav", seconds: 5 }, points: [null, null, null], outro: null } }),
    );
    const video = path.join(dir, "v.mp4");
    await remotion("render", "src/index.ts", "ReelsVideo", video, `--props=${props}`, `--public-dir=${publicDir}`, "--scale=0.25", "--log=error");

    const probe = JSON.parse(await remotion("ffprobe", "-v", "error", "-show_entries", "stream=codec_type:format=duration", "-of", "json", video));
    expect(probe.streams.map((s: { codec_type: string }) => s.codec_type).sort()).toEqual(["audio", "video"]);
    // intro 5.8 s + three points of 0.67 s + outro 2 s
    expect(Number(probe.format.duration)).toBeCloseTo(9.8, 0);
  });
});
