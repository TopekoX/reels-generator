import type { AudioClip, ReelContent } from "./content";

export type Timeline = {
  total: number;
  intro: { from: number; duration: number };
  points: { from: number; duration: number }[];
  outro: { from: number; duration: number };
};

const INTRO_SECONDS = 4;
const OUTRO_SECONDS = 4;

/** Silence before and after narration, so it clears the scene transitions. */
export const NARRATION_LEAD_SECONDS = 0.3;
const NARRATION_TAIL_SECONDS = 0.5;

/** Splits the total duration into intro, equal-length point scenes, and outro. */
const splitDuration = (content: ReelContent, fps: number): Timeline => {
  const total = Math.round(content.durationSeconds * fps);
  const intro = Math.min(INTRO_SECONDS * fps, Math.floor(total / 3));
  const outro = Math.min(OUTRO_SECONDS * fps, Math.floor(total / 3));
  const middle = total - intro - outro;
  const count = content.points.length;
  const each = count > 0 ? Math.floor(middle / count) : 0;

  const points = content.points.map((_, i) => ({
    from: intro + i * each,
    // last scene absorbs rounding remainder so scenes tile the timeline exactly
    duration: i === count - 1 ? middle - each * (count - 1) : each,
  }));

  return {
    total,
    intro: { from: 0, duration: count > 0 ? intro : intro + middle },
    points,
    outro: { from: total - outro, duration: outro },
  };
};

/** Like `splitDuration`, but stretches any scene too short for its narration. */
export const buildTimeline = (content: ReelContent, fps: number): Timeline => {
  const base = splitDuration(content, fps);
  const { audio } = content;
  if (!audio) return base;

  let cursor = 0;
  const fit = (scene: { duration: number }, clip: AudioClip | null | undefined) => {
    const needed = clip ? Math.ceil((clip.seconds + NARRATION_LEAD_SECONDS + NARRATION_TAIL_SECONDS) * fps) : 0;
    const fitted = { from: cursor, duration: Math.max(scene.duration, needed) };
    cursor += fitted.duration;
    return fitted;
  };
  const intro = fit(base.intro, audio.intro);
  const points = base.points.map((scene, i) => fit(scene, audio.points[i]));
  const outro = fit(base.outro, audio.outro);
  return { total: cursor, intro, points, outro };
};
