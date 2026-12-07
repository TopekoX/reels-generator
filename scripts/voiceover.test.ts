/** Integration tests: run the real CLI in a throwaway directory, with a fake edge-tts. */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { beforeEach, describe, expect, it } from "vitest";
import { fakeEdgeTools, tempDir } from "../tests/helpers";

const script = fileURLToPath(new URL("./voiceover.mjs", import.meta.url));
const content = { title: "Judul", subtitle: "Sub", points: [{ text: "Satu." }, { text: "Dua.", narration: " " }], outro: "Dadah." };

let dir: string;
let tools: Awaited<ReturnType<typeof fakeEdgeTools>>;

beforeEach(async () => {
  dir = await tempDir();
  tools = await fakeEdgeTools(dir);
  await writeFile(path.join(dir, "c.json"), JSON.stringify(content));
});

const voice = (...args: string[]) =>
  promisify(execFile)(process.execPath, [script, "--content", "c.json", "--out", "v.json", ...args], {
    cwd: dir,
    // A clean environment: no real credentials can reach the script.
    env: { PATH: `${dir}${path.delimiter}${process.env.PATH}`, EDGE_TTS_BIN: tools.bin },
  });
const result = async () => JSON.parse(await readFile(path.join(dir, "v.json"), "utf8"));

describe("voiceover CLI", () => {
  it("writes audio references with frozen cache file names", async () => {
    await voice("--provider", "edge");
    const { audio } = await result();
    const name = (text: string) => {
      const key = JSON.stringify([{ provider: "edge", voice: "id-ID-GadisNeural", rate: 1 }, text]);
      return `voiceover/edge-${createHash("sha256").update(key).digest("hex").slice(0, 16)}.wav`;
    };
    // Golden value: if this changes, existing (possibly paid) audio is regenerated.
    expect(name("Judul. Sub.")).toBe("voiceover/edge-61bd60851c28f018.wav");
    expect(audio).toEqual({
      intro: { src: name("Judul. Sub."), seconds: 1 },
      points: [{ src: name("Satu."), seconds: 1 }, null],
      outro: { src: name("Dadah."), seconds: 1 },
    });
    expect((await readdir(path.join(dir, "public/voiceover"))).filter((f) => f.includes("partial"))).toEqual([]);
  });

  it("does not synthesize again on a second run", async () => {
    await voice("--provider", "edge");
    const first = (await tools.calls()).length;
    const { stdout } = await voice("--provider", "edge");
    expect((await tools.calls()).length).toBe(first);
    expect(stdout).toContain("cache");
  });

  it("writes no audio when the provider is none, even over a stale one", async () => {
    await writeFile(path.join(dir, "c.json"), JSON.stringify({ ...content, audio: { stale: true } }));
    await voice();
    expect(await result()).toEqual(content);
    expect(await tools.calls()).toEqual([]);
  });

  it("reads .env from the working directory and treats empty keys as missing", async () => {
    await writeFile(path.join(dir, ".env"), "GOOGLE_TTS_API_KEY=\nGOOGLE_TTS_ACCESS_TOKEN=\n");
    await expect(voice("--provider", "google")).rejects.toMatchObject({ stderr: expect.stringContaining("GOOGLE_TTS_API_KEY belum diisi") });
  });
});
