/** Automated checks, as a pure function of facts. Anything that needs a person's judgement is listed as "manual". */
import type { Loudness, Probe } from "../../adapters/render/remotion.ts";
import { unsupportedMetrics } from "../research/metrics.ts";
import type { Source } from "../research/types.ts";
import { LIMITS } from "../planning/storyboard.ts";
import type { Check } from "./types.ts";

/** RMS and peak levels (dBFS), not LUFS: only a rough guard against silence, clipping and shouting. */
export const LEVELS = { clipAboveDb: -1, quietBelowDb: -30, loudAboveDb: -10 } as const;

export type Facts = {
  format: { width: number; height: number; fps: number };
  duration: { min: number; max: number };
  provider: string;
  subtitlesEnabled: boolean;
  hasMusicOrSfx: boolean;
  files: { video: boolean; thumbnail: boolean; metadata: boolean; subtitles: boolean };
  videoHashMatches: boolean;
  thumbnail: { width: number; height: number } | null;
  probe: Probe;
  metadataSeconds: number | null;
  loudness: Loudness | null;
  scenes: { role: string; narration: string; onScreenText: string; caption: string; sourceRefs: string[] }[];
  caption: string;
  hashtags: string[];
  /** Sources of the idea's research run; null when the idea has no research. */
  sources: Source[] | null;
  researchConfidence: string | null;
  scenesWithoutImage: number[];
  licenses: { images: string[]; sounds: string[] };
  subtitleCues: { count: number; lastEnd: number } | null;
  planProblems: string[];
};

const c = (id: string, group: string, title: string, status: Check["status"], detail: string): Check => ({ id, group, title, status, detail });

export const evaluate = (f: Facts): Check[] => {
  const out: Check[] = [];
  const { probe } = f;

  // Completeness
  const missing = Object.entries(f.files).filter(([name, ok]) => !ok && (name !== "subtitles" || f.subtitlesEnabled)).map(([name]) => name);
  out.push(missing.length ? c("files", "Kelengkapan", "File hasil render lengkap", "fail", `hilang: ${missing.join(", ")}`) : c("files", "Kelengkapan", "File hasil render lengkap", "pass", "video, thumbnail, metadata" + (f.subtitlesEnabled ? ", subtitle" : "")));
  out.push(
    f.videoHashMatches
      ? c("integrity", "Kelengkapan", "File video utuh", "pass", "hash sama dengan yang dicatat saat render")
      : c("integrity", "Kelengkapan", "File video utuh", "fail", "hash video berbeda dari metadata; file berubah setelah dirender"),
  );
  out.push(f.planProblems.length ? c("plan", "Kelengkapan", "Ide dan naskah masih yang disetujui", "fail", f.planProblems.join("; ")) : c("plan", "Kelengkapan", "Ide dan naskah masih yang disetujui", "pass", "ide dan naskah belum berubah"));
  const captionIssues = [!f.caption.trim() && "caption kosong", (f.hashtags.length < LIMITS.hashtagsMin || f.hashtags.length > LIMITS.hashtagsMax) && `hashtag ${f.hashtags.length} (harus ${LIMITS.hashtagsMin}-${LIMITS.hashtagsMax})`].filter(Boolean);
  out.push(captionIssues.length ? c("caption", "Kelengkapan", "Caption dan hashtag", "fail", captionIssues.join("; ")) : c("caption", "Kelengkapan", "Caption dan hashtag", "pass", `${f.caption.length} karakter, ${f.hashtags.length} hashtag`));

  // Format and duration, measured on the file itself
  const wrongFormat = probe.width !== f.format.width || probe.height !== f.format.height || Math.abs(probe.fps - f.format.fps) > 0.01;
  out.push(
    wrongFormat
      ? c("format", "Format", "Resolusi dan FPS", "fail", `${probe.width}x${probe.height} @ ${probe.fps} fps; seharusnya ${f.format.width}x${f.format.height} @ ${f.format.fps}`)
      : c("format", "Format", "Resolusi dan FPS", "pass", `${probe.width}x${probe.height} @ ${probe.fps} fps`),
  );
  const d = probe.durationSeconds;
  out.push(
    d < f.duration.min || d > f.duration.max
      ? c("duration", "Format", "Durasi dalam batas kanal", "fail", `${d.toFixed(1)} detik; batas ${f.duration.min}-${f.duration.max} detik`)
      : c("duration", "Format", "Durasi dalam batas kanal", "pass", `${d.toFixed(1)} detik (batas ${f.duration.min}-${f.duration.max})`),
  );
  if (f.metadataSeconds !== null && Math.abs(d - f.metadataSeconds) > 0.5) out.push(c("duration-meta", "Format", "Durasi sama dengan metadata", "warn", `diukur ${d.toFixed(1)} detik, metadata ${f.metadataSeconds.toFixed(1)} detik`));

  // Audio
  const expectsAudio = f.provider !== "none" || f.hasMusicOrSfx;
  if (!probe.hasAudio) {
    out.push(expectsAudio ? c("audio", "Audio", "Jalur audio", "fail", "video tidak punya jalur audio padahal narasi atau musik diatur") : c("audio", "Audio", "Jalur audio", "warn", "video tanpa suara (voice.provider none dan tanpa musik)"));
  } else if (!f.loudness) {
    out.push(c("audio", "Audio", "Level audio", "warn", "level audio tidak bisa diukur"));
  } else {
    const { meanDb, maxDb } = f.loudness;
    const issues = [maxDb > LEVELS.clipAboveDb && `puncak ${maxDb} dB, berisiko clipping`, meanDb < LEVELS.quietBelowDb && `rata-rata ${meanDb} dB, terlalu pelan`, meanDb > LEVELS.loudAboveDb && `rata-rata ${meanDb} dB, terlalu keras`].filter(Boolean);
    out.push(issues.length ? c("audio", "Audio", "Level audio", "warn", `${issues.join("; ")} (RMS dan puncak, bukan LUFS)`) : c("audio", "Audio", "Level audio", "pass", `rata-rata ${meanDb} dB, puncak ${maxDb} dB (RMS dan puncak, bukan LUFS)`));
  }

  // Subtitles and thumbnail
  if (f.subtitlesEnabled) {
    const s = f.subtitleCues;
    if (!s || s.count === 0) out.push(c("subtitles", "Subtitle", "Subtitle", "fail", "file subtitle kosong atau tidak terbaca"));
    else if (s.lastEnd > d + 0.5) out.push(c("subtitles", "Subtitle", "Subtitle", "fail", `subtitle berakhir di ${s.lastEnd.toFixed(1)} detik, setelah video selesai (${d.toFixed(1)})`));
    else out.push(c("subtitles", "Subtitle", "Subtitle", "pass", `${s.count} baris; waktunya perkiraan per frasa, bukan per kata`));
  }
  out.push(
    !f.thumbnail
      ? c("thumbnail", "Format", "Thumbnail", "fail", "thumbnail bukan PNG yang valid")
      : f.thumbnail.width !== f.format.width || f.thumbnail.height !== f.format.height
        ? c("thumbnail", "Format", "Thumbnail", "warn", `ukuran ${f.thumbnail.width}x${f.thumbnail.height}`)
        : c("thumbnail", "Format", "Thumbnail", "pass", `${f.thumbnail.width}x${f.thumbnail.height}`),
  );

  // Sources and claims
  const known = new Map((f.sources ?? []).map((s) => [s.ref, s]));
  const refs = f.scenes.flatMap((s, i) => s.sourceRefs.map((ref) => ({ ref, scene: i + 1 })));
  const dangling = refs.filter((r) => !known.has(r.ref));
  out.push(
    dangling.length
      ? c("sources", "Sumber", "Rujukan sumber ada", "fail", `rujukan tidak ditemukan: ${dangling.map((r) => `${r.ref} (scene ${r.scene})`).join(", ")}`)
      : refs.length
        ? c("sources", "Sumber", "Rujukan sumber ada", "pass", `${new Set(refs.map((r) => r.ref)).size} sumber dirujuk`)
        : c("sources", "Sumber", "Rujukan sumber ada", f.sources === null ? "warn" : "pass", f.sources === null ? "naskah tidak berdasar riset; tidak ada sumber yang bisa diperiksa" : "tidak ada scene yang merujuk sumber"),
  );
  const unsupported = f.scenes.flatMap((s, i) => {
    const evidence = s.sourceRefs.flatMap((r) => known.get(r)?.excerpts ?? []);
    const bad = unsupportedMetrics(`${s.narration} ${s.onScreenText} ${s.caption}`, evidence);
    return bad.length ? [`scene ${i + 1}: ${bad.join(", ")}`] : [];
  });
  out.push(unsupported.length ? c("claims-metrics", "Sumber", "Angka performa punya dukungan", "fail", `angka tanpa dukungan sumber: ${unsupported.join("; ")}`) : c("claims-metrics", "Sumber", "Angka performa punya dukungan", "pass", "tidak ada angka performa yang tidak didukung (pemeriksaan pola; tidak menangkap klaim samar)"));
  const unsourced = f.scenes.flatMap((s, i) => (/\d/.test(s.narration) && s.sourceRefs.length === 0 && s.role === "point" ? [i + 1] : []));
  out.push(unsourced.length ? c("claims-numbers", "Sumber", "Angka dalam narasi", "warn", `scene ${unsourced.join(", ")} berisi angka tanpa sumber; pastikan benar`) : c("claims-numbers", "Sumber", "Angka dalam narasi", "pass", "tidak ada angka tanpa sumber"));
  if (f.researchConfidence === "rendah") out.push(c("research-confidence", "Sumber", "Keyakinan riset", "warn", 'laporan riset yang mendasari ide berkeyakinan "rendah"'));

  // Licensing and tools
  const noLicense = f.licenses.images.filter((l) => !l.trim()).length + f.licenses.sounds.filter((l) => !l.trim()).length;
  out.push(noLicense ? c("licenses", "Lisensi", "Lisensi aset dan musik", "fail", `${noLicense} aset tanpa lisensi tercatat`) : c("licenses", "Lisensi", "Lisensi aset dan musik", "pass", `${f.licenses.images.length} gambar, ${f.licenses.sounds.length} suara; lisensi tercatat (isinya tidak diverifikasi)`));
  if (f.scenesWithoutImage.length) out.push(c("images", "Visual", "Scene tanpa gambar", "warn", `scene ${f.scenesWithoutImage.join(", ")} tampil tanpa gambar`));
  if (f.provider === "edge") out.push(c("tts-commercial", "Lisensi", "Suara edge-tts", "warn", "edge-tts memakai layanan Microsoft secara tidak resmi; hak pakai komersial tidak jelas. Jangan dipakai untuk konten komersial tanpa memastikannya."));

  // Needs a person
  for (const [id, title, detail] of [
    ["m-audio", "Dengarkan narasi", "pelafalan, jeda, dan kejelasan suara"],
    ["m-visual", "Tonton preview", "teks terbaca penuh, tidak terpotong atau bertumpuk, gambar sesuai isi"],
    ["m-facts", "Periksa fakta", "bandingkan klaim dengan sumbernya; pemeriksaan otomatis hanya mencari angka performa"],
    ["m-rights", "Hak pakai", "gambar, musik, dan suara boleh dipakai untuk tujuan Anda"],
    ["m-policy", "Caption dan kebijakan", "caption sesuai nada kanal dan aturan platform"],
  ] as const) out.push(c(id, "Manual", title, "manual", detail));
  return out;
};

export const summarize = (checks: Check[]): Record<Check["status"], number> => ({
  pass: checks.filter((x) => x.status === "pass").length,
  warn: checks.filter((x) => x.status === "warn").length,
  fail: checks.filter((x) => x.status === "fail").length,
  manual: checks.filter((x) => x.status === "manual").length,
});
