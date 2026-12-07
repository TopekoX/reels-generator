import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM script without type declarations
import { narrationTexts, resolveVoice, wavSeconds } from "./lib.mjs";

const content = { title: "Judul", subtitle: "Sub!", points: [{ text: "a" }, { text: "b", narration: "B panjang" }], outro: "o" };

describe("resolveVoice", () => {
  it("is off by default", () => {
    expect(resolveVoice(content)).toEqual({ provider: "none" });
  });
  it("fills defaults and does not carry a voice across providers", () => {
    const c = { ...content, voice: { provider: "elevenlabs", voice: "abc" } };
    expect(resolveVoice(c)).toMatchObject({ voice: "abc", model: "eleven_multilingual_v2", rate: 1 });
    expect(resolveVoice(c, { provider: "google" }).voice).toBe("id-ID-Standard-A");
  });
  it("rejects unknown provider, missing voice and bad rate", () => {
    expect(() => resolveVoice(content, { provider: "x" })).toThrow("tidak dikenal");
    expect(() => resolveVoice(content, { provider: "elevenlabs" })).toThrow("butuh");
    expect(() => resolveVoice(content, { provider: "edge", rate: "3" })).toThrow("rate");
  });
});

describe("narrationTexts", () => {
  it("uses narration overrides and punctuates the intro", () => {
    expect(narrationTexts(content)).toEqual({ intro: "Judul. Sub!", points: ["a", "B panjang"], outro: "o" });
  });
});

describe("wavSeconds", () => {
  const wav = (declared: number, actual: number) => {
    const b = Buffer.alloc(44 + actual);
    b.write("RIFF", 0);
    b.write("WAVEfmt ", 8);
    b.writeUInt32LE(16, 16);
    b.writeUInt32LE(1000, 28);
    b.write("data", 36);
    b.writeUInt32LE(declared, 40);
    return b;
  };
  it("reads the duration, tolerating a bogus data size", () => {
    expect(wavSeconds(wav(2000, 2000))).toBe(2);
    expect(wavSeconds(wav(0xffffffff, 500))).toBe(0.5);
  });
  it("rejects non-WAV data", () => {
    expect(() => wavSeconds(Buffer.from("not audio at all"))).toThrow();
  });
});
