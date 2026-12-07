/** Text-to-speech providers. Each `synthesize` writes one WAV file to `outPath`. */
import { execFile, spawn } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";

const run = (cmd, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e) =>
      reject(e.code === "ENOENT" ? new Error(`"${cmd}" tidak ditemukan; pasang dulu (lihat README bagian Suara)`) : e),
    );
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} gagal (${code}): ${stderr.slice(-600)}`))));
  });

const env = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} belum diisi (isi di file .env)`);
  return value;
};

const post = async (url, headers, body) => {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} dari ${new URL(url).host}: ${(await res.text()).slice(0, 400)}`);
  return res;
};

const percent = (rate) => `${rate >= 1 ? "+" : "-"}${Math.round(Math.abs(rate - 1) * 100)}%`;

export const PROVIDERS = {
  edge: {
    paid: false,
    defaultVoice: "id-ID-GadisNeural",
    async synthesize({ text, voice, rate, outPath }) {
      const mp3 = `${outPath}.mp3`;
      await run(process.env.EDGE_TTS_BIN || "edge-tts", ["--voice", voice, `--rate=${percent(rate)}`, `--text=${text}`, "--write-media", mp3]);
      // Convert with the ffmpeg bundled with Remotion.
      await new Promise((resolve, reject) =>
        execFile("npx", ["remotion", "ffmpeg", "-y", "-i", mp3, outPath], (e) => (e ? reject(e) : resolve())),
      );
      await rm(mp3);
    },
  },
  elevenlabs: {
    paid: true,
    defaultVoice: undefined, // voice ID from your ElevenLabs account
    defaultModel: "eleven_multilingual_v2",
    async synthesize({ text, voice, model, rate, outPath }) {
      const res = await post(
        `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=wav_24000`,
        { "xi-api-key": env("ELEVENLABS_API_KEY") },
        { text, model_id: model, ...(rate !== 1 && { voice_settings: { speed: rate } }) },
      );
      await writeFile(outPath, Buffer.from(await res.arrayBuffer()));
    },
  },
  google: {
    paid: true,
    defaultVoice: "id-ID-Standard-A",
    async synthesize({ text, voice, rate, outPath }) {
      const token = process.env.GOOGLE_TTS_ACCESS_TOKEN;
      const auth = token ? { Authorization: `Bearer ${token}` } : { "x-goog-api-key": env("GOOGLE_TTS_API_KEY") };
      if (token && process.env.GOOGLE_CLOUD_PROJECT) auth["x-goog-user-project"] = process.env.GOOGLE_CLOUD_PROJECT;
      const res = await post("https://texttospeech.googleapis.com/v1/text:synthesize", auth, {
        input: { text },
        voice: { languageCode: "id-ID", name: voice },
        audioConfig: { audioEncoding: "LINEAR16", ...(rate !== 1 && { speakingRate: rate }) },
      });
      await writeFile(outPath, Buffer.from((await res.json()).audioContent, "base64"));
    },
  },
};
