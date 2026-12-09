import { cancelRender, continueRender, delayRender, staticFile } from "remotion";

/** Fonts shipped in public/fonts (SIL OFL). If a file is missing the CSS fallbacks are used; rendering goes on. */
const FONTS = [
  { family: "Comic Neue", file: "fonts/ComicNeue-Regular.ttf", weight: "400" },
  { family: "Comic Neue", file: "fonts/ComicNeue-Bold.ttf", weight: "700 900" },
];

let loading: Promise<void> | undefined;

/** Loads the bundled fonts once and holds the render until they are ready. */
export const loadFonts = (): void => {
  if (loading || typeof document === "undefined" || typeof FontFace === "undefined") return;
  const handle = delayRender("fonts");
  loading = Promise.all(
    FONTS.map(async ({ family, file, weight }) => {
      try {
        const face = new FontFace(family, `url(${staticFile(file)})`, { weight });
        (document.fonts as unknown as { add(face: FontFace): void }).add(await face.load());
      } catch {
        // Missing or unreadable font: fall back to the next family in the stack.
      }
    }),
  )
    .then(() => continueRender(handle))
    .catch((e) => cancelRender(e));
};
