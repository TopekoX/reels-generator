import { describe, expect, it } from "vitest";
import type { ReelContent } from "./content";
import { activeCue, musicVolume, narrationVolume, narrationWindows } from "./mix";
import { estimateLines, fitSize, typingSpeed } from "./text";
import { buildTimeline } from "./timeline";
import { withAlpha } from "./theme";

describe("withAlpha", () => {
  it("handles every hex form, rgb(), and falls back to color-mix for anything else", () => {
    expect(withAlpha("#1971C2", 0.5)).toBe("rgba(25,113,194,0.5)");
    expect(withAlpha("#888", 0.13)).toBe("rgba(136,136,136,0.13)");
    expect(withAlpha("#8886", 0.5)).toBe("rgba(136,136,136,0.2)");
    expect(withAlpha("#11223380", 1)).toBe("rgba(17,34,51,0.502)");
    expect(withAlpha("rgb(10, 20, 30)", 0.2)).toBe("rgba(10,20,30,0.2)");
    expect(withAlpha("rgba(10,20,30,0.5)", 0.5)).toBe("rgba(10,20,30,0.25)");
    expect(withAlpha("tomato", 0.4)).toBe("color-mix(in srgb, tomato 40%, transparent)");
    expect(withAlpha("hsl(10 50% 50%)", 2)).toBe("color-mix(in srgb, hsl(10 50% 50%) 100%, transparent)");
  });
});

describe("text fitting", () => {
  it("keeps short text at its size and shrinks long text, never below the floor", () => {
    expect(fitSize("Halo dunia", 100, { width: 900, maxLines: 4 })).toBe(100);
    const long = "kata ".repeat(60).trim();
    const fitted = fitSize(long, 100, { width: 900, maxLines: 4 });
    expect(fitted).toBeLessThan(100);
    expect(fitted).toBeGreaterThanOrEqual(50);
    expect(fitSize(long.repeat(10), 100, { width: 900, maxLines: 2 })).toBe(50);
  });
  it("counts wrapped lines by words and explicit newlines", () => {
    expect(estimateLines("a\nb\nc", 50, 1000)).toBe(3);
    expect(estimateLines("x".repeat(500), 50, 500)).toBe(1);
  });
  it("types fast enough to finish a long text in the given frames", () => {
    expect(typingSpeed(10, 1.2, 60)).toBe(1.2);
    expect(typingSpeed(600, 1.2, 60)).toBe(10);
  });
});

const content: ReelContent = {
  style: "whiteboard",
  title: "t",
  subtitle: "",
  points: [{ text: "a" }, { text: "b" }],
  outro: "o",
  durationSeconds: 20,
  audio: { intro: { src: "i.wav", seconds: 2 }, points: [null, { src: "p.wav", seconds: 9 }], outro: null },
};

describe("sound mix", () => {
  const tl = buildTimeline(content, 30);
  const windows = narrationWindows(tl, content.audio, 30);

  it("finds the frames where narration plays, after the lead", () => {
    expect(windows).toEqual([
      { from: 9, to: 69 },
      { from: tl.points[1].from + 9, to: tl.points[1].from + 9 + 270 },
    ]);
    expect(narrationWindows(tl, undefined, 30)).toEqual([]);
  });

  it("lowers music under narration with short ramps, and restores it after", () => {
    const music = { src: "m.mp3", volume: 0.2, duckTo: 0.5 };
    expect(musicVolume(0, [], music)).toBe(0.2);
    expect(musicVolume(30, windows, music)).toBeCloseTo(0.1, 5);
    expect(musicVolume(200, windows, music)).toBeCloseTo(0.2, 5);
    const entering = musicVolume(5, windows, music);
    expect(entering).toBeLessThan(0.2);
    expect(entering).toBeGreaterThan(0.1);
    expect(musicVolume(1, windows, { src: "m" })).toBeCloseTo(0.12, 1);
    expect(musicVolume(30, windows, { src: "m", volume: 5 })).toBeLessThanOrEqual(1);
  });

  it("clamps volumes and finds the active subtitle", () => {
    expect(narrationVolume()).toBe(1);
    expect(narrationVolume({ narrationVolume: 7 })).toBe(1);
    expect(narrationVolume({ narrationVolume: 0.4 })).toBe(0.4);
    const cues = [{ start: 0.3, end: 1, text: "a" }, { start: 1, end: 2, text: "b" }];
    expect(activeCue(cues, 0.1)).toBeUndefined();
    expect(activeCue(cues, 1)?.text).toBe("b");
    expect(activeCue(cues, 2)).toBeUndefined();
  });
});
