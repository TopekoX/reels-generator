import type { AudioClip, AudioMix, ReelContent, SubtitleCue } from "./content";
import { NARRATION_LEAD_SECONDS, type Timeline } from "./timeline";

export type Window = { from: number; to: number };

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** Frames during which narration is audible, over the whole video. */
export const narrationWindows = (tl: Timeline, audio: ReelContent["audio"], fps: number): Window[] => {
  if (!audio) return [];
  const scenes: [{ from: number }, AudioClip | null | undefined][] = [
    [tl.intro, audio.intro],
    ...tl.points.map((p, i) => [p, audio.points[i]] as [{ from: number }, AudioClip | null | undefined]),
    [tl.outro, audio.outro],
  ];
  return scenes.flatMap(([scene, clip]) =>
    clip ? [{ from: scene.from + Math.round(NARRATION_LEAD_SECONDS * fps), to: scene.from + Math.round((NARRATION_LEAD_SECONDS + clip.seconds) * fps) }] : [],
  );
};

export const DEFAULT_MUSIC_VOLUME = 0.12;
export const DEFAULT_DUCK = 0.35;

/** Music volume at `frame`: `volume`, lowered to `volume * duckTo` while narration plays, with short ramps. */
export const musicVolume = (frame: number, windows: Window[], music: NonNullable<AudioMix["music"]>, ramp = 9): number => {
  const volume = clamp01(music.volume ?? DEFAULT_MUSIC_VOLUME);
  const duck = clamp01(music.duckTo ?? DEFAULT_DUCK);
  let depth = 0;
  for (const w of windows) {
    const rise = clamp01((frame - (w.from - ramp)) / ramp);
    const fall = clamp01((w.to + ramp - frame) / ramp);
    depth = Math.max(depth, Math.min(rise, fall));
  }
  return volume * (1 - (1 - duck) * depth);
};

export const narrationVolume = (mix?: AudioMix): number => clamp01(mix?.narrationVolume ?? 1);

/** The cue showing at `seconds` into its scene, if any. */
export const activeCue = (cues: SubtitleCue[], seconds: number): SubtitleCue | undefined => cues.find((c) => seconds >= c.start && seconds < c.end);
