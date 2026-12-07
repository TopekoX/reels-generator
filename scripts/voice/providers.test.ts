/** Characterization tests: they lock the behaviour described in docs/TTS_PRESERVATION.md. */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeEdgeTools, fakeWav, tempDir } from "../../tests/helpers";
// @ts-expect-error plain ESM script without type declarations
import { PROVIDERS } from "./providers.mjs";

const mockFetch = (response: () => Response) => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => response());
  vi.stubGlobal("fetch", fetch);
  return () => {
    const [url, init] = fetch.mock.calls[0];
    return { url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) };
  };
};

const out = async () => path.join(await tempDir(), "a.wav");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("provider list", () => {
  it("offers exactly edge, elevenlabs and google with the same defaults", () => {
    expect(Object.keys(PROVIDERS)).toEqual(["edge", "elevenlabs", "google"]);
    expect(PROVIDERS.edge).toMatchObject({ paid: false, defaultVoice: "id-ID-GadisNeural" });
    expect(PROVIDERS.elevenlabs).toMatchObject({ paid: true, defaultVoice: undefined, defaultModel: "eleven_multilingual_v2" });
    expect(PROVIDERS.google).toMatchObject({ paid: true, defaultVoice: "id-ID-Standard-A" });
  });
});

describe("elevenlabs", () => {
  const args = { text: "Halo.", voice: "v 1", model: "m", rate: 1 };

  it("sends the documented request and writes the response", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "test-key");
    const request = mockFetch(() => new Response(new Uint8Array(fakeWav())));
    const outPath = await out();
    await PROVIDERS.elevenlabs.synthesize({ ...args, outPath });
    expect(request()).toEqual({
      url: "https://api.elevenlabs.io/v1/text-to-speech/v%201?output_format=wav_24000",
      headers: { "Content-Type": "application/json", "xi-api-key": "test-key" },
      body: { text: "Halo.", model_id: "m" },
    });
    expect((await readFile(outPath)).equals(fakeWav())).toBe(true);
  });

  it("adds speed only when rate is not 1", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "test-key");
    const request = mockFetch(() => new Response(new Uint8Array(fakeWav())));
    await PROVIDERS.elevenlabs.synthesize({ ...args, rate: 1.1, outPath: await out() });
    expect(request().body.voice_settings).toEqual({ speed: 1.1 });
  });

  it("explains a missing key and reports HTTP errors", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "");
    await expect(PROVIDERS.elevenlabs.synthesize({ ...args, outPath: await out() })).rejects.toThrow("ELEVENLABS_API_KEY belum diisi");
    vi.stubEnv("ELEVENLABS_API_KEY", "test-key");
    mockFetch(() => new Response("quota", { status: 429 }));
    await expect(PROVIDERS.elevenlabs.synthesize({ ...args, outPath: await out() })).rejects.toThrow("HTTP 429 dari api.elevenlabs.io: quota");
  });
});

describe("google", () => {
  const args = { text: "Halo.", voice: "id-ID-Standard-B", rate: 1 };
  const reply = () => new Response(JSON.stringify({ audioContent: fakeWav().toString("base64") }));

  it("uses the API key header and decodes the audio", async () => {
    vi.stubEnv("GOOGLE_TTS_ACCESS_TOKEN", "");
    vi.stubEnv("GOOGLE_TTS_API_KEY", "test-key");
    const request = mockFetch(reply);
    const outPath = await out();
    await PROVIDERS.google.synthesize({ ...args, outPath });
    expect(request()).toEqual({
      url: "https://texttospeech.googleapis.com/v1/text:synthesize",
      headers: { "Content-Type": "application/json", "x-goog-api-key": "test-key" },
      body: { input: { text: "Halo." }, voice: { languageCode: "id-ID", name: "id-ID-Standard-B" }, audioConfig: { audioEncoding: "LINEAR16" } },
    });
    expect((await readFile(outPath)).equals(fakeWav())).toBe(true);
  });

  it("prefers the access token, with the project header", async () => {
    vi.stubEnv("GOOGLE_TTS_ACCESS_TOKEN", "tok");
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "proj");
    const request = mockFetch(reply);
    await PROVIDERS.google.synthesize({ ...args, rate: 0.9, outPath: await out() });
    expect(request().headers).toEqual({ "Content-Type": "application/json", Authorization: "Bearer tok", "x-goog-user-project": "proj" });
    expect(request().body.audioConfig.speakingRate).toBe(0.9);
  });
});

describe("edge", () => {
  it("calls the CLI, converts with Remotion's ffmpeg and removes the MP3", async () => {
    const dir = await tempDir();
    const tools = await fakeEdgeTools(dir);
    vi.stubEnv("EDGE_TTS_BIN", tools.bin);
    vi.stubEnv("PATH", `${dir}${path.delimiter}${process.env.PATH}`);
    const outPath = path.join(dir, "a.wav");
    await PROVIDERS.edge.synthesize({ text: "-5 derajat", voice: "id-ID-ArdiNeural", rate: 0.9, outPath });
    expect(await tools.calls()).toEqual([
      ["edge-tts", "--voice", "id-ID-ArdiNeural", "--rate=-10%", "--text=-5 derajat", "--write-media", `${outPath}.mp3`],
      ["npx", "remotion", "ffmpeg", "-y", "-i", `${outPath}.mp3`, outPath],
    ]);
    await expect(readFile(`${outPath}.mp3`)).rejects.toThrow();
  });

  it("explains when the CLI is not installed", async () => {
    vi.stubEnv("EDGE_TTS_BIN", "/tidak/ada/edge-tts");
    await expect(PROVIDERS.edge.synthesize({ text: "a", voice: "v", rate: 1, outPath: await out() })).rejects.toThrow("tidak ditemukan");
  });
});
