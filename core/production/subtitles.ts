/**
 * Subtitles from the script's own narration. No TTS provider here returns word timestamps, so cue times are
 * ESTIMATES: each scene's narration is split into short phrases that share the scene's audio length in
 * proportion to their characters. Good enough to read along; not frame-accurate.
 */
// @ts-expect-error plain ESM script without type declarations
import { narrationTexts } from "../../scripts/voice/lib.mjs";
import { buildTimeline, FPS, NARRATION_LEAD_SECONDS, NARRATION_TAIL_SECONDS, type Clip, type TimelineInput } from "./timeline.ts";

export type Cue = { start: number; end: number; text: string };
export type SceneSubtitles = { intro: Cue[]; points: Cue[][]; outro: Cue[] };

const MAX_WORDS = 7;
const MAX_CHARS = 42;

/** Sentences first, then clauses, then word groups, so no phrase is longer than the limits. */
export const splitPhrases = (text: string, maxWords = MAX_WORDS, maxChars = MAX_CHARS): string[] => {
  const fits = (s: string) => s.split(/\s+/).length <= maxWords && s.length <= maxChars;
  const pieces = text
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?…;:])\s+/)
    .flatMap((sentence) => (fits(sentence) ? [sentence] : sentence.split(/(?<=,)\s+/)))
    .flatMap((clause) => {
      if (fits(clause)) return [clause];
      const out: string[] = [];
      let line = "";
      for (const word of clause.split(" ")) {
        const next = line ? `${line} ${word}` : word;
        if (line && (next.split(" ").length > maxWords || next.length > maxChars)) {
          out.push(line);
          line = word;
        } else line = next;
      }
      return line ? [...out, line] : out;
    })
    .filter(Boolean);
  // A lone leftover word reads better attached to the phrase before it.
  return pieces.reduce<string[]>((acc, piece) => {
    const last = acc.at(-1);
    if (last && !piece.includes(" ") && piece.length < 5 && `${last} ${piece}`.length <= maxChars + 8 && !/[.!?…]$/.test(last)) acc[acc.length - 1] = `${last} ${piece}`;
    else acc.push(piece);
    return acc;
  }, []);
};

/** Spreads the phrases of `text` over [start, end] seconds in proportion to their length. */
export const cuesFor = (text: string | null | undefined, start: number, end: number): Cue[] => {
  if (!text?.trim() || !(end > start)) return [];
  const phrases = splitPhrases(text);
  const weights = phrases.map((p) => p.length + 4);
  const sum = weights.reduce((a, b) => a + b, 0);
  let at = start;
  return phrases.map((phrase, i) => {
    const to = i === phrases.length - 1 ? end : at + ((end - start) * weights[i]) / sum;
    const cue = { start: Math.round(at * 1000) / 1000, end: Math.round(to * 1000) / 1000, text: phrase };
    at = to;
    return cue;
  });
};

type Content = TimelineInput & Parameters<typeof narrationTexts>[0];

/** Cue times are seconds from the start of their own scene. */
export const buildSubtitles = (content: Content): SceneSubtitles => {
  const tl = buildTimeline(content);
  const texts = narrationTexts(content) as { intro: string; points: string[]; outro: string };
  const scene = (text: string, clip: Clip, duration: number) => {
    const sceneSeconds = duration / FPS;
    const start = NARRATION_LEAD_SECONDS;
    // With audio the window is the clip. Without, the narration is not spoken: show it for its estimated reading time.
    const end = clip ? start + clip.seconds : Math.min(sceneSeconds - NARRATION_TAIL_SECONDS, start + Math.max(2, text.split(/\s+/).length / 2.6));
    return cuesFor(text, start, end);
  };
  return {
    intro: scene(texts.intro, content.audio?.intro, tl.intro.duration),
    points: texts.points.map((t, i) => scene(t, content.audio?.points[i], tl.points[i].duration)),
    outro: scene(texts.outro, content.audio?.outro, tl.outro.duration),
  };
};

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
export const srtTime = (seconds: number): string => {
  const ms = Math.round(seconds * 1000);
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
};

/** SubRip file with times counted from the start of the video. */
export const toSrt = (content: Content, subtitles: SceneSubtitles): string => {
  const tl = buildTimeline(content);
  const scenes = [
    { from: tl.intro.from, cues: subtitles.intro },
    ...tl.points.map((p, i) => ({ from: p.from, cues: subtitles.points[i] })),
    { from: tl.outro.from, cues: subtitles.outro },
  ];
  return `${scenes
    .flatMap(({ from, cues }) => cues.map((c) => ({ start: from / FPS + c.start, end: from / FPS + c.end, text: c.text })))
    .map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`)
    .join("\n")}`;
};
