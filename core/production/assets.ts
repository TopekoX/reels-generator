/** Image library: every file has keywords and a stated license. Nothing is fetched or generated here. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

const entrySchema = z.strictObject({
  file: z.string().regex(/^(?!.*\.\.)[\w][\w./-]*\.(png|jpe?g|svg|webp)$/i, "path inside public/ to an image"),
  keywords: z.array(z.string().trim().min(1)).min(1),
  license: z.string().trim().min(1, "license is required: only original or licensed images"),
  source: z.string().trim().min(1),
});
export type AssetEntry = z.infer<typeof entrySchema>;

const words = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);

/** Reads `<publicDir>/assets/library.json`. A missing file means an empty library. */
export const loadLibrary = async (publicDir: string): Promise<AssetEntry[]> => {
  let raw: string;
  try {
    raw = await readFile(path.join(publicDir, "assets", "library.json"), "utf8");
  } catch {
    return [];
  }
  const parsed = z.array(entrySchema).safeParse(JSON.parse(raw));
  if (!parsed.success) throw new Error(`assets/library.json tidak valid: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  return parsed.data;
};

export type Pick = { sceneIndex: number; asset: AssetEntry };

/**
 * Chooses at most one image per scene by keyword overlap with the scene's text and visual description.
 * Each image is used once per video. Scenes with no match get none, and are reported by the caller.
 */
export const matchAssets = (scenes: { text: string }[], library: AssetEntry[]): Map<number, AssetEntry> => {
  const used = new Set<string>();
  const result = new Map<number, AssetEntry>();
  scenes.forEach((scene, i) => {
    const tokens = words(scene.text);
    const best = library
      .filter((a) => !used.has(a.file))
      .map((asset) => ({ asset, score: asset.keywords.filter((k) => tokens.has(k.toLowerCase())).length }))
      .filter((c) => c.score > 0)
      .sort((a, b) => b.score - a.score)[0];
    if (best) {
      used.add(best.asset.file);
      result.set(i, best.asset);
    }
  });
  return result;
};

export const sha256File = async (file: string): Promise<string> => createHash("sha256").update(await readFile(file)).digest("hex");
