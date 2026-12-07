import { describe, expect, it } from "vitest";
import type { ReelContent } from "./content";
import { buildTimeline } from "./timeline";

const base: ReelContent = {
  style: "whiteboard",
  title: "t",
  subtitle: "s",
  points: [{ text: "a" }, { text: "b" }, { text: "c" }, { text: "d" }],
  outro: "o",
  durationSeconds: 30,
};

describe("buildTimeline", () => {
  it("defaults to 900 frames at 30fps for 30 seconds", () => {
    expect(buildTimeline(base, 30).total).toBe(900);
  });

  it("tiles scenes contiguously with no gaps or overlaps", () => {
    for (const n of [0, 1, 3, 4, 7]) {
      const tl = buildTimeline({ ...base, points: Array.from({ length: n }, () => ({ text: "x" })) }, 30);
      const scenes = [tl.intro, ...tl.points, tl.outro];
      let cursor = 0;
      for (const s of scenes) {
        expect(s.from).toBe(cursor);
        expect(s.duration).toBeGreaterThan(0);
        cursor += s.duration;
      }
      expect(cursor).toBe(tl.total);
    }
  });

  it("scales with durationSeconds", () => {
    expect(buildTimeline({ ...base, durationSeconds: 15 }, 30).total).toBe(450);
  });

  it("stretches only the scenes whose narration does not fit", () => {
    const clip = (seconds: number) => ({ src: "x.wav", seconds });
    const plain = buildTimeline(base, 30);
    const tl = buildTimeline({ ...base, audio: { intro: clip(1), points: [clip(10), null], outro: null } }, 30);
    expect(tl.intro.duration).toBe(plain.intro.duration);
    expect(tl.points[0].duration).toBe(Math.ceil(10.8 * 30));
    expect(tl.points[1]).toEqual({ from: tl.points[0].from + tl.points[0].duration, duration: plain.points[1].duration });
    expect(tl.total).toBe(tl.outro.from + tl.outro.duration);
  });
});
