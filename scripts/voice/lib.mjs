/** Pure helpers for voiceover generation. */
import { PROVIDERS } from "./providers.mjs";

/** Merges CLI options over `content.voice` and fills provider defaults. */
export const resolveVoice = (content, cli = {}) => {
  const fromFile = content.voice ?? {};
  const provider = cli.provider ?? fromFile.provider ?? "none";
  if (provider === "none") return { provider };
  const def = PROVIDERS[provider];
  if (!def) throw new Error(`provider "${provider}" tidak dikenal; pilih: none, ${Object.keys(PROVIDERS).join(", ")}`);

  // voice/model from the file belong to the file's provider; don't carry them to another one.
  const sameProvider = provider === fromFile.provider;
  const voice = cli.voice ?? (sameProvider ? fromFile.voice : undefined) ?? def.defaultVoice;
  const model = cli.model ?? (sameProvider ? fromFile.model : undefined) ?? def.defaultModel;
  const rate = Number(cli.rate ?? fromFile.rate ?? 1);
  if (!voice) throw new Error(`provider "${provider}" butuh voice.voice (ID suara)`);
  if (!(rate >= 0.7 && rate <= 1.2)) throw new Error("voice.rate harus antara 0.7 dan 1.2");
  return { provider, voice, model, rate };
};

const sentence = (s) => (/[.!?…]$/.test(s) ? s : `${s}.`);

/** Text spoken in each scene; `narration` fields override the on-screen text. */
export const narrationTexts = (content) => ({
  intro: content.introNarration ?? [content.title, content.subtitle].filter(Boolean).map((s) => sentence(s.trim())).join(" "),
  points: content.points.map((p) => p.narration ?? p.text),
  outro: content.outroNarration ?? content.outro,
});

/** Length of a PCM WAV file in seconds. */
export const wavSeconds = (buf) => {
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") throw new Error("bukan file WAV");
  let byteRate = 0;
  for (let at = 12; at + 8 <= buf.length; ) {
    const id = buf.toString("ascii", at, at + 4);
    const size = buf.readUInt32LE(at + 4);
    if (id === "fmt ") byteRate = buf.readUInt32LE(at + 16);
    // Streamed WAVs may declare a bogus data size, so never trust it past the end of the file.
    if (id === "data" && byteRate > 0) return Math.min(size, buf.length - at - 8) / byteRate;
    at += 8 + size + (size % 2);
  }
  throw new Error("file WAV tidak punya data audio");
};
