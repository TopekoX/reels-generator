import { describe, expect, it } from "vitest";
import docker from "../../content/default.json";
import { STYLE_IDS, validateContent, type ReelContent } from "./content";

const base = docker as ReelContent;

describe("validateContent", () => {
  it("accepts the Docker example in every style", () => {
    for (const style of STYLE_IDS) expect(validateContent({ ...base, style })).toEqual([]);
  });
  it("reports unknown style, empty points and bad speed", () => {
    const errors = validateContent({
      ...base,
      style: "nope" as ReelContent["style"],
      points: [],
      theme: { speed: 0 },
    });
    expect(errors.length).toBe(3);
  });
  it("reports empty point text with its index", () => {
    expect(validateContent({ ...base, points: [{ text: " " }] })).toEqual(["points[0].text is required"]);
  });
});

describe("validateContent: fields that used to crash or pass silently", () => {
  const bad = (patch: Record<string, unknown>) => validateContent({ ...base, ...patch } as ReelContent);
  it("rejects a missing outro or subtitle instead of crashing later", () => {
    expect(bad({ outro: null })).toEqual(["outro is required"]);
    expect(bad({ subtitle: undefined })).toEqual(["subtitle must be text (use an empty string for none)"]);
    expect(bad({ subtitle: "" })).toEqual([]);
  });
  it("checks transition, voice, audio, subtitles, mix and placeholders", () => {
    expect(bad({ theme: { transition: "spin" } })).toHaveLength(1);
    expect(bad({ voice: { provider: "nope" } })).toHaveLength(1);
    expect(bad({ audio: { intro: null, points: [], outro: null } })).toEqual(["audio.points needs 3 entries"]);
    expect(bad({ audio: { intro: { src: "a.wav", seconds: 0 }, points: [null, null, null], outro: null } })).toHaveLength(1);
    expect(bad({ subtitles: { intro: [{ start: 2, end: 1, text: "x" }], points: [[], [], []], outro: [] } })).toHaveLength(1);
    expect(bad({ mix: { narrationVolume: 2 } })).toHaveLength(1);
    expect(bad({ mix: { music: { src: "", volume: 0.1 } } })).toHaveLength(1);
    expect(bad({ placeholders: "maybe" })).toHaveLength(1);
    expect(bad({ mix: { narrationVolume: 0.8, music: { src: "m.mp3", volume: 0.1, duckTo: 0.3 } }, placeholders: "hide" })).toEqual([]);
  });
});

