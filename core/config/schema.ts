import { z } from "zod";
// @ts-expect-error plain ESM script without type declarations
import { resolveVoice } from "../../scripts/voice/lib.mjs";

// Mirrors the renderer (src/lib/content.ts) without importing it; a test keeps them equal.
export const STYLE_IDS = ["whiteboard", "animation-presenter", "code-explainer", "minimalist"] as const;
export const VIDEO = { width: 1080, height: 1920, fps: 30 } as const;

const text = z.string().trim().min(1);
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "use lowercase letters, digits and dashes");

const webUrl = z
  .url({ protocol: /^https?$/, error: "must be a http(s) URL" })
  .refine((value) => {
    const url = URL.parse(value);
    return !url || (!url.username && !url.password);
  }, "must not contain a username or password");

const timezone = z.string().refine((zone) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}, "unknown time zone (example: Asia/Jakarta)");

/** Same shape as `voice` in a content file; the rules are the TTS module's own. */
const voice = z
  .strictObject({
    provider: z.enum(["none", "edge", "elevenlabs", "google"]),
    voice: text.optional(),
    model: text.optional(),
    rate: z.number().optional(),
  })
  .superRefine((value, ctx) => {
    try {
      resolveVoice({ voice: value });
    } catch (e) {
      ctx.addIssue({ code: "custom", message: (e as Error).message });
    }
  });

const duration = z
  .strictObject({ min: z.number().min(6), target: z.number(), max: z.number().max(180) })
  .refine((d) => d.min <= d.target && d.target <= d.max, "need min <= target <= max");

/** Spend limits and size of one research run. */
const research = z
  .strictObject({
    model: z.enum(["claude-opus-5-5", "claude-sonnet-5-5"]).default("claude-opus-5-5"),
    maxUsdPerRun: z.number().positive().default(1),
    maxUsdPerMonth: z.number().positive().default(10),
    maxSearches: z.int().min(0).max(20).default(6),
    maxFetches: z.int().min(0).max(20).default(5),
    windowDays: z.int().min(1).max(365).default(30),
  })
  .prefault({});

/** Idea and script generation. Spend counts against the same monthly cap as research. */
const planning = z
  .strictObject({
    model: z.enum(["claude-opus-5-5", "claude-sonnet-5-5"]).default("claude-sonnet-5-5"),
    ideasPerBatch: z.int().min(1).max(10).default(5),
    maxUsdPerTask: z.number().positive().default(0.5),
  })
  .prefault({});

const soundFile = z
  .string()
  .regex(/^(?!.*\.\.)[\w][\w./-]*\.(mp3|wav|m4a|ogg)$/i, "path inside public/, ending in .mp3, .wav, .m4a or .ogg")
  .describe("relative to public/");
const volume = z.number().min(0).max(1);

/** Video production. Music and sound effects need a stated license: only original or licensed audio. */
const production = z
  .strictObject({
    subtitles: z.boolean().default(true),
    narrationVolume: volume.default(1),
    music: z.strictObject({ file: soundFile, volume: volume.optional(), duckTo: volume.optional(), license: text }).optional(),
    sceneSfx: z.strictObject({ file: soundFile, volume: volume.optional(), license: text }).optional(),
  })
  .prefault({});

/** One clone = one channel. No secrets belong here; unknown keys are rejected. */
export const projectSchema = z.strictObject({
  name: slug,
  niche: text,
  audience: text,
  language: z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/, "use a code such as id-ID or en"),
  tone: text,
  contentPillars: z.array(text).min(1),
  durationSeconds: duration,
  // The renderer only produces this format today.
  format: z.strictObject({ width: z.literal(VIDEO.width), height: z.literal(VIDEO.height), fps: z.literal(VIDEO.fps) }),
  // A built-in style, or "custom:<name>" for config/styles/<name>.json (checked when a video is made).
  styleId: z.union([z.enum(STYLE_IDS), z.string().regex(/^custom:[a-z0-9][a-z0-9-]*$/, 'use a built-in style id or "custom:<name>"')]),
  voice,
  research,
  planning,
  production,
  competitors: z.array(z.strictObject({ name: text, urls: z.array(webUrl).min(1) })).default([]),
  researchSources: z.array(webUrl).default([]),
  accounts: z
    .array(z.strictObject({ id: slug, platform: z.enum(["youtube", "tiktok", "instagram", "facebook"]), handle: text }))
    .default([])
    .refine((list) => new Set(list.map((a) => a.id)).size === list.length, "account ids must be unique"),
  schedule: z.strictObject({
    timezone,
    slots: z
      .array(
        z.strictObject({
          day: z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]),
          time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "use HH:MM"),
        }),
      )
      .default([]),
    /** A scheduled publication whose time passed by more than this (the computer was off) is marked missed, not sent late. */
    graceMinutes: z.number().int().min(1).max(1440).default(120),
    /** Attempts for one scheduled publication when the failure is temporary (network, 5xx). */
    maxAttempts: z.number().int().min(1).max(10).default(4),
  }),
});

export type ProjectConfig = z.infer<typeof projectSchema>;
