/** Style engine: a built-in layout, or a JSON manifest that picks a layout and overrides the theme. */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { STYLE_IDS } from "../config/schema.ts";

const color = z.string().trim().min(1);
const manifestSchema = z.strictObject({
  label: z.string().trim().min(1),
  /** The layout components to use. A manifest changes the look, not the layout. */
  base: z.enum(STYLE_IDS),
  theme: z
    .strictObject({
      fontFamily: z.string().min(1).optional(),
      codeFontFamily: z.string().min(1).optional(),
      speed: z.number().positive().max(4).optional(),
      transition: z.enum(["fade", "slide", "none"]).optional(),
      colors: z
        .strictObject({
          background: color, surface: color, text: color, muted: color, accent: color, secondary: color, highlight: color, captionBg: color, captionText: color,
        })
        .partial()
        .optional(),
      layout: z
        .strictObject({ padding: z.number(), titleSize: z.number(), textSize: z.number(), captionSize: z.number(), captionBottom: z.number() })
        .partial()
        .optional(),
    })
    .default({}),
});

export type ResolvedStyle = { id: string; label: string; base: (typeof STYLE_IDS)[number]; theme: z.infer<typeof manifestSchema>["theme"] };

export const resolveStyle = async (styleId: string, stylesDir: string): Promise<ResolvedStyle> => {
  if ((STYLE_IDS as readonly string[]).includes(styleId)) return { id: styleId, label: styleId, base: styleId as ResolvedStyle["base"], theme: {} };
  const name = /^custom:([a-z0-9][a-z0-9-]*)$/.exec(styleId)?.[1];
  if (!name) throw new Error(`gaya "${styleId}" tidak dikenal; pilih ${STYLE_IDS.join(", ")} atau custom:<nama>`);
  const file = path.join(stylesDir, `${name}.json`);
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch {
    throw new Error(`manifest gaya tidak ditemukan: ${file}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error(`manifest gaya ${name}.json bukan JSON yang valid`);
  }
  const parsed = manifestSchema.safeParse(json);
  if (!parsed.success) throw new Error(`manifest gaya ${name}.json tidak valid: ${parsed.error.issues.map((i) => `${i.path.join(".") || "(akar)"}: ${i.message}`).join("; ")}`);
  return { id: styleId, label: parsed.data.label, base: parsed.data.base, theme: parsed.data.theme };
};
