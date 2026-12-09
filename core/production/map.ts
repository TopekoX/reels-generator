/** Approved storyboard → the content the renderer reads (`ReelContent`, src/lib/content.ts). */
import type { ProjectConfig } from "../config/schema.ts";
import type { Script } from "../planning/schema.ts";
import type { AssetEntry } from "./assets.ts";
import { matchAssets } from "./assets.ts";
import type { ResolvedStyle } from "./style.ts";

/** The renderer's input shape, restated here because core cannot import src/. A test checks it against the renderer's validation. */
export type Content = {
  style: string;
  title: string;
  subtitle: string;
  introImage?: string;
  points: { text: string; caption?: string; image?: string; code?: string; narration: string }[];
  outro: string;
  durationSeconds: number;
  theme?: ResolvedStyle["theme"];
  voice: { provider: string; voice?: string; model?: string; rate?: number };
  introNarration: string;
  outroNarration: string;
  /** Hides the grey placeholder when a scene has no image. */
  placeholders: "hide";
  mix?: {
    narrationVolume?: number;
    music?: { src: string; volume?: number; duckTo?: number };
    sceneSfx?: { src: string; volume?: number };
  };
};

export type MappingReport = {
  /** Scene numbers (1-based) with no matching library image. */
  scenesWithoutImage: number[];
  images: { scene: number; file: string; license: string; source: string }[];
  /** Storyboard fields the renderer does not use yet. */
  notRendered: string[];
};

const defined = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

export const storyboardToContent = (
  script: Script,
  config: ProjectConfig,
  style: ResolvedStyle,
  library: AssetEntry[],
): { content: Content; report: MappingReport } => {
  const { scenes } = script;
  const [hook, ...rest] = scenes;
  const outro = rest.at(-1);
  const middle = rest.slice(0, -1);
  if (!hook || hook.role !== "hook" || !outro || outro.role !== "outro" || middle.length === 0 || middle.some((s) => s.role !== "point")) {
    throw new Error("storyboard tidak berbentuk hook, satu poin atau lebih, lalu outro");
  }

  const matches = matchAssets(scenes.map((s) => ({ text: `${s.visual} ${s.onScreenText}` })), library);
  const imageOf = (i: number) => matches.get(i)?.file;

  const { production } = config;
  const content: Content = {
    style: style.base,
    title: hook.onScreenText,
    subtitle: hook.caption,
    ...defined({ introImage: imageOf(0) }),
    points: middle.map((s, i) => defined({ text: s.onScreenText, caption: s.caption || undefined, image: imageOf(i + 1), code: s.code || undefined, narration: s.narration })),
    outro: outro.onScreenText,
    durationSeconds: Math.max(6, Math.ceil(script.estimatedSeconds)),
    ...(Object.keys(style.theme).length > 0 ? { theme: style.theme } : {}),
    voice: defined({ provider: config.voice.provider, voice: config.voice.voice, model: config.voice.model, rate: config.voice.rate }),
    introNarration: hook.narration,
    outroNarration: outro.narration,
    placeholders: "hide",
    mix: {
      narrationVolume: production.narrationVolume,
      ...(production.music ? { music: defined({ src: production.music.file, volume: production.music.volume, duckTo: production.music.duckTo }) } : {}),
      ...(production.sceneSfx ? { sceneSfx: defined({ src: production.sceneSfx.file, volume: production.sceneSfx.volume }) } : {}),
    },
  };

  return {
    content,
    report: {
      scenesWithoutImage: scenes.flatMap((_, i) => (matches.has(i) ? [] : [i + 1])),
      images: [...matches].map(([i, a]) => ({ scene: i + 1, file: a.file, license: a.license, source: a.source })),
      notRendered: ["visual (deskripsi visual tiap scene)", "hook.alternatives", "sourceRefs"],
    },
  };
};
