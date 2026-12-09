export const VIDEO = { width: 1080, height: 1920, fps: 30 } as const;

export const STYLE_IDS = ["whiteboard", "animation-presenter", "code-explainer", "minimalist"] as const;
export type StyleId = (typeof STYLE_IDS)[number];

export type Point = {
  /** Headline shown in the scene. */
  text: string;
  /** Short readable caption shown at the bottom (optional). */
  caption?: string;
  /** Path relative to public/, e.g. "assets/container.svg". Placeholder is shown when missing. */
  image?: string;
  /** Code or command shown by the code-explainer style. */
  code?: string;
  /** Window title for the code block, e.g. "Dockerfile". */
  codeTitle?: string;
  /** Spoken text; defaults to `text`. */
  narration?: string;
};

export type VoiceSettings = {
  provider: "none" | "edge" | "elevenlabs" | "google";
  voice?: string;
  model?: string;
  /** 0.7 - 1.2 */
  rate?: number;
};

export type AudioClip = { src: string; seconds: number };

/** One subtitle line; seconds counted from the start of its scene. */
export type SubtitleCue = { start: number; end: number; text: string };
export type Subtitles = { intro: SubtitleCue[]; points: SubtitleCue[][]; outro: SubtitleCue[] };

/** Levels and optional extra sounds. Files are paths relative to public/. */
export type AudioMix = {
  /** 0-1, default 1. */
  narrationVolume?: number;
  /** Background music, looped under the whole video and lowered while narration plays. */
  music?: { src: string; /** 0-1, default 0.12 */ volume?: number; /** Fraction of volume kept during narration, default 0.35 */ duckTo?: number };
  /** Short sound at the start of every scene. */
  sceneSfx?: { src: string; volume?: number };
};

export type ThemeOverrides = {
  fontFamily?: string;
  codeFontFamily?: string;
  /** Animation speed multiplier; 1 = default, 2 = twice as fast. */
  speed?: number;
  transition?: "fade" | "slide" | "none";
  colors?: Partial<{
    background: string;
    surface: string;
    text: string;
    muted: string;
    accent: string;
    secondary: string;
    highlight: string;
    captionBg: string;
    captionText: string;
  }>;
  layout?: Partial<{
    padding: number;
    titleSize: number;
    textSize: number;
    captionSize: number;
    /** Distance of the caption from the bottom edge (keeps clear of Reels UI). */
    captionBottom: number;
  }>;
};

export type ReelContent = {
  style: StyleId;
  title: string;
  subtitle: string;
  /** Optional image for the intro scene (path relative to public/). */
  introImage?: string;
  points: Point[];
  outro: string;
  durationSeconds: number;
  theme?: ThemeOverrides;
  /** Read by `npm run voice`, not by the renderer. */
  voice?: VoiceSettings;
  introNarration?: string;
  outroNarration?: string;
  /** "hide" leaves out the grey box shown where a scene has no image. Default "show". */
  placeholders?: "show" | "hide";
  /** Burned-in subtitles. When present they replace the per-point caption bar. */
  subtitles?: Subtitles;
  mix?: AudioMix;
  /** Written by `npm run voice`; do not edit by hand. */
  audio?: { intro: AudioClip | null; points: (AudioClip | null)[]; outro: AudioClip | null };
};

const TRANSITIONS = ["fade", "slide", "none"];
const PROVIDERS = ["none", "edge", "elevenlabs", "google"];
const isNum = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const unit = (n: unknown) => n === undefined || (isNum(n) && n >= 0 && n <= 1);

/** Returns a list of human-readable problems; empty when the content is valid. */
export const validateContent = (c: ReelContent): string[] => {
  const errors: string[] = [];
  if (!STYLE_IDS.includes(c.style)) {
    errors.push(`style "${c.style}" is unknown; use one of: ${STYLE_IDS.join(", ")}`);
  }
  if (!c.title?.trim()) errors.push("title is required");
  if (typeof c.subtitle !== "string") errors.push("subtitle must be text (use an empty string for none)");
  if (typeof c.outro !== "string" || !c.outro.trim()) errors.push("outro is required");
  if (!(c.durationSeconds >= 6)) errors.push("durationSeconds must be at least 6");
  if (!Array.isArray(c.points) || c.points.length === 0) errors.push("points needs at least one entry");
  c.points?.forEach((p, i) => {
    if (!p?.text?.trim()) errors.push(`points[${i}].text is required`);
  });
  if (c.theme?.speed !== undefined && !(c.theme.speed > 0)) errors.push("theme.speed must be > 0");
  if (c.theme?.transition !== undefined && !TRANSITIONS.includes(c.theme.transition)) errors.push(`theme.transition must be one of: ${TRANSITIONS.join(", ")}`);
  if (c.voice !== undefined && !PROVIDERS.includes(c.voice?.provider)) errors.push(`voice.provider must be one of: ${PROVIDERS.join(", ")}`);

  const count = Array.isArray(c.points) ? c.points.length : 0;
  if (c.audio) {
    const clips = [["intro", c.audio.intro], ["outro", c.audio.outro], ...(c.audio.points ?? []).map((x, i) => [`points[${i}]`, x] as const)] as const;
    if (!Array.isArray(c.audio.points) || c.audio.points.length !== count) errors.push(`audio.points needs ${count} entries`);
    for (const [name, clip] of clips) {
      if (clip && (typeof clip.src !== "string" || !clip.src || !(isNum(clip.seconds) && clip.seconds > 0))) errors.push(`audio.${name} needs a src and seconds > 0`);
    }
  }
  if (c.subtitles) {
    const lists = [["intro", c.subtitles.intro], ["outro", c.subtitles.outro], ...(c.subtitles.points ?? []).map((x, i) => [`points[${i}]`, x] as const)] as const;
    if (!Array.isArray(c.subtitles.points) || c.subtitles.points.length !== count) errors.push(`subtitles.points needs ${count} entries`);
    for (const [name, cues] of lists) {
      (cues ?? []).forEach((cue, i) => {
        if (!(isNum(cue?.start) && isNum(cue?.end) && cue.start >= 0 && cue.end > cue.start) || !cue.text?.trim()) errors.push(`subtitles.${name}[${i}] needs text and 0 <= start < end`);
      });
    }
  }
  if (c.placeholders !== undefined && c.placeholders !== "show" && c.placeholders !== "hide") errors.push('placeholders must be "show" or "hide"');
  if (c.mix) {
    const { narrationVolume, music, sceneSfx } = c.mix;
    if (!unit(narrationVolume)) errors.push("mix.narrationVolume must be between 0 and 1");
    if (music && (!music.src || !unit(music.volume) || !unit(music.duckTo))) errors.push("mix.music needs a src, and volume/duckTo between 0 and 1");
    if (sceneSfx && (!sceneSfx.src || !unit(sceneSfx.volume))) errors.push("mix.sceneSfx needs a src and a volume between 0 and 1");
  }
  return errors;
};
