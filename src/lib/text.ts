/** Rough text fitting; no layout engine is available while rendering is planned. */
const AVERAGE_GLYPH = 0.52; // average glyph width in em for proportional fonts

export const estimateLines = (text: string, size: number, width: number): number => {
  const perLine = Math.max(1, Math.floor(width / (size * AVERAGE_GLYPH)));
  let lines = 0;
  for (const part of text.split("\n")) {
    // Count by words so a long word does not hide a wrap.
    let used = 0;
    let n = 1;
    for (const word of part.split(/\s+/).filter(Boolean)) {
      const len = Math.min(word.length, perLine);
      if (used > 0 && used + 1 + len > perLine) {
        n++;
        used = len;
      } else used += (used > 0 ? 1 : 0) + len;
    }
    lines += n;
  }
  return lines;
};

/** Shrinks `size` (down to `minScale` of it) until the text fits in `maxLines`. Short text keeps its size. */
export const fitSize = (text: string, size: number, { width, maxLines, minScale = 0.5 }: { width: number; maxLines: number; minScale?: number }): number => {
  let fitted = size;
  while (fitted > size * minScale && estimateLines(text, fitted, width) > maxLines) fitted *= 0.94;
  return Math.round(Math.max(fitted, size * minScale));
};

/** Characters revealed per frame so typing always finishes within `frames`. */
export const typingSpeed = (length: number, base: number, frames: number): number => Math.max(base, length / Math.max(1, frames));
