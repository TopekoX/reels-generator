/**
 * Generates narration audio and writes a copy of the content that references it.
 * Usage: npm run voice -- [--content file.json] [--provider id] [--voice name] [--model id] [--rate 1]
 */
import { createHash } from "node:crypto";
import { access, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { narrationTexts, resolveVoice, wavSeconds } from "./voice/lib.mjs";
import { PROVIDERS } from "./voice/providers.mjs";

try {
  process.loadEnvFile(".env");
} catch (e) {
  if (e.code !== "ENOENT") throw e;
}

const main = async () => {
  const { values } = parseArgs({
    options: {
      content: { type: "string", default: "content/default.json" },
      out: { type: "string", default: "content/voiced.json" },
      provider: { type: "string" },
      voice: { type: "string" },
      model: { type: "string" },
      rate: { type: "string" },
    },
  });
  const content = JSON.parse(await readFile(values.content, "utf8"));
  delete content.audio;
  const settings = resolveVoice(content, values);

  if (settings.provider !== "none") {
    const provider = PROVIDERS[settings.provider];
    const texts = narrationTexts(content);
    const all = [texts.intro, ...texts.points, texts.outro];
    if (provider.paid) {
      const chars = all.reduce((n, t) => n + (t?.length ?? 0), 0);
      console.log(`Provider berbayar "${settings.provider}": maksimal ${chars} karakter (file yang sudah ada tidak dibuat ulang).`);
    }
    await mkdir("public/voiceover", { recursive: true });

    const make = async (text) => {
      if (!text?.trim()) return null;
      // Same text + settings = same file, so re-runs don't pay twice.
      const hash = createHash("sha256").update(JSON.stringify([settings, text])).digest("hex").slice(0, 16);
      const src = `voiceover/${settings.provider}-${hash}.wav`;
      const file = path.join("public", src);
      const cached = await access(file).then(() => true, () => false);
      if (!cached) {
        const partial = file.replace(/\.wav$/, ".partial.wav");
        await provider.synthesize({ ...settings, text, outPath: partial });
        wavSeconds(await readFile(partial));
        await rename(partial, file);
      }
      const seconds = Number(wavSeconds(await readFile(file)).toFixed(3));
      console.log(`${cached ? "cache" : "baru "} ${seconds}s  ${text}`);
      return { src, seconds };
    };

    const intro = await make(texts.intro);
    const points = [];
    for (const text of texts.points) points.push(await make(text));
    content.audio = { intro, points, outro: await make(texts.outro) };
  } else {
    console.log("voice.provider = none: video tanpa narasi.");
  }

  await writeFile(values.out, `${JSON.stringify(content, null, 2)}\n`);
  console.log(`Ditulis: ${values.out}`);
};

main().catch((e) => {
  console.error(`Gagal: ${e.message}`);
  process.exit(1);
});
