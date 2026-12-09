/** Remotion command line: render, still, and ffprobe. */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ROOT } from "../../core/paths.ts";
import { runProcess, type Runner } from "../exec.ts";

export const COMPOSITION = "Reel";

export type Probe = { durationSeconds: number; width: number; height: number; fps: number; hasAudio: boolean };

/** RMS and peak level in dB relative to full scale. Not LUFS. */
export type Loudness = { meanDb: number; maxDb: number };

const DB_FLOOR = -120;
const toDb = (x: number) => (x > 0 ? Math.max(DB_FLOOR, Math.round(20 * Math.log10(x) * 10) / 10) || 0 : DB_FLOOR);

/** Levels of a 16-bit PCM WAV. Remotion's ffmpeg has no volumedetect filter, so the audio is decoded and measured here. */
export const wavLevels = (wav: Buffer): Loudness | null => {
  const at = wav.indexOf("data");
  if (at < 0 || wav.toString("latin1", 0, 4) !== "RIFF") return null;
  const start = at + 8;
  const count = Math.floor((wav.length - start) / 2);
  if (count <= 0) return null;
  let peak = 0;
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const v = Math.abs(wav.readInt16LE(start + i * 2)) / 32768;
    peak = Math.max(peak, v);
    sum += v * v;
  }
  return { meanDb: toDb(Math.sqrt(sum / count)), maxDb: toDb(peak) };
};

export type Renderer = {
  /** A small copy of `input` for quick viewing. */
  preview(input: { video: string; out: string }): Promise<void>;
  /** Null when the file has no audio or the level could not be read. Measured from the decoded audio. */
  loudness(file: string): Promise<Loudness | null>;
  render(input: { props: string; out: string }): Promise<void>;
  still(input: { props: string; out: string; frame: number }): Promise<void>;
  probe(file: string): Promise<Probe>;
};

export const createRenderer = ({
  cwd = ROOT,
  publicDir = path.join(ROOT, "public"),
  runner = runProcess,
  timeoutMs = 20 * 60_000,
}: { cwd?: string; publicDir?: string; runner?: Runner; timeoutMs?: number } = {}): Renderer => {
  const remotion = (...args: string[]) => runner("npx", ["remotion", ...args], { cwd, timeoutMs });
  const common = (props: string) => [`--props=${props}`, `--public-dir=${publicDir}`, "--log=error"];
  return {
    async render({ props, out }) {
      await remotion("render", "src/index.ts", COMPOSITION, out, ...common(props));
    },
    async still({ props, out, frame }) {
      await remotion("still", "src/index.ts", COMPOSITION, out, `--frame=${frame}`, ...common(props));
    },
    async preview({ video, out }) {
      await remotion("ffmpeg", "-y", "-i", video, "-vf", "scale=540:-2", "-c:v", "libx264", "-crf", "30", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "64k", out);
    },
    async loudness(file) {
      const dir = await mkdtemp(path.join(tmpdir(), "loudness-"));
      try {
        const wav = path.join(dir, "audio.wav");
        await remotion("ffmpeg", "-y", "-i", file, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav);
        return wavLevels(await readFile(wav));
      } catch {
        return null; // no audio stream, or it could not be decoded
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    async probe(file) {
      const { stdout } = await remotion("ffprobe", "-v", "error", "-show_entries", "stream=codec_type,width,height,r_frame_rate:format=duration", "-of", "json", file);
      const json = JSON.parse(stdout) as { streams: { codec_type: string; width?: number; height?: number; r_frame_rate?: string }[]; format: { duration: string } };
      const video = json.streams.find((s) => s.codec_type === "video");
      const [num, den] = (video?.r_frame_rate ?? "0/1").split("/").map(Number);
      return {
        durationSeconds: Number(json.format.duration),
        width: video?.width ?? 0,
        height: video?.height ?? 0,
        fps: den ? num / den : 0,
        hasAudio: json.streams.some((s) => s.codec_type === "audio"),
      };
    },
  };
};
