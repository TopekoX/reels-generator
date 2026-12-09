/**
 * Scene timing, mirroring src/lib/timeline.ts (a test keeps them equal). The renderer cannot be imported
 * here because it uses extensionless imports. Used for subtitle files and the thumbnail frame.
 */
export type Clip = { seconds: number } | null | undefined;
export type TimelineInput = { durationSeconds: number; points: unknown[]; audio?: { intro: Clip; points: Clip[]; outro: Clip } };
export type Timeline = {
  total: number;
  intro: { from: number; duration: number };
  points: { from: number; duration: number }[];
  outro: { from: number; duration: number };
};

export const FPS = 30;
export const NARRATION_LEAD_SECONDS = 0.3;
export const NARRATION_TAIL_SECONDS = 0.5;
const INTRO_SECONDS = 4;
const OUTRO_SECONDS = 4;

export const buildTimeline = (content: TimelineInput, fps = FPS): Timeline => {
  const total = Math.round(content.durationSeconds * fps);
  const intro = Math.min(INTRO_SECONDS * fps, Math.floor(total / 3));
  const outro = Math.min(OUTRO_SECONDS * fps, Math.floor(total / 3));
  const middle = total - intro - outro;
  const count = content.points.length;
  const each = count > 0 ? Math.floor(middle / count) : 0;
  const base = {
    intro: count > 0 ? intro : intro + middle,
    points: content.points.map((_, i) => (i === count - 1 ? middle - each * (count - 1) : each)),
    outro,
  };

  const { audio } = content;
  let cursor = 0;
  const fit = (duration: number, clip: Clip) => {
    const needed = audio && clip ? Math.ceil((clip.seconds + NARRATION_LEAD_SECONDS + NARRATION_TAIL_SECONDS) * fps) : 0;
    const fitted = { from: cursor, duration: Math.max(duration, needed) };
    cursor += fitted.duration;
    return fitted;
  };
  const intro_ = fit(base.intro, audio?.intro);
  const points = base.points.map((d, i) => fit(d, audio?.points[i]));
  const outro_ = fit(base.outro, audio?.outro);
  return { total: cursor, intro: intro_, points, outro: outro_ };
};
