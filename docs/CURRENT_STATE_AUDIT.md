# Audit Kondisi Saat Ini (Fase 0)

Tanggal audit: 2026-12-07. **Potret sebelum Fase 1**; versi, jumlah test, status commit, dan `npm audit` di bawah sudah berubah (lihat roadmap). Lihat juga [TTS_PRESERVATION.md](TTS_PRESERVATION.md), [ARCHITECTURE.md](ARCHITECTURE.md), [IMPLEMENTATION_ROADMAP.md](IMPLEMENTATION_ROADMAP.md).

## 1. Ringkasan

Repository ini adalah **generator video vertikal lokal**, bukan platform konten. Yang ada: satu file JSON → video 1080×1920 30 FPS dalam tiga gaya, dengan narasi TTS opsional. Belum ada dashboard, database, worker, riset, LLM, publikasi, atau jadwal.

**Peringatan: seluruh fitur TTS belum di-commit.** Git hanya punya satu commit (`f80c01f first init`). Ada 12 file termodifikasi dan `.env.example` serta `scripts/` belum dilacak. Satu `git checkout .` atau `git clean` bisa menghapus TTS. Commit baseline adalah langkah pertama Fase 1.

## 2. Teknologi

| Area | Yang dipakai |
|---|---|
| Bahasa | TypeScript 5.9.3 (`src/`), JavaScript ESM (`scripts/`) |
| Runtime | Node.js (mesin ini v24.21.0; README menyebut 20+, padahal `process.loadEnvFile` butuh 20.12+) |
| Rendering | Remotion 4.0.539 (`remotion`, `@remotion/cli`), ffmpeg bawaan Remotion |
| UI | React 19.2.0, hanya untuk komposisi video |
| Test | Vitest 3.2.4 |
| Package | satu paket npm, `private`, tanpa workspace |
| Eksternal opsional | CLI `edge-tts` (Python), API ElevenLabs, API Google Cloud TTS |

Tidak ada: Zod, FFmpeg sistem, Playwright, database, HTTP server, linter, CI.

## 3. Peta kode

```
content/default.json          satu-satunya konten contoh (topik Docker)
public/assets/                container.svg, laptop.svg (ilustrasi original)
scripts/voiceover.mjs         CLI pembuat narasi
scripts/voice/providers.mjs   provider: edge, elevenlabs, google
scripts/voice/lib.mjs         resolveVoice, narrationTexts, wavSeconds
scripts/voice/lib.test.ts
src/index.ts, Root.tsx        registrasi komposisi, hitung durasi
src/ReelsVideo.tsx            validasi → tema → gaya
src/lib/                      content (skema), theme, timeline, code (+ test)
src/components/               StyledVideo, Caption, AnimatedText, CodeWindow, ImageSlot,
                              SceneTransition, PresenterAvatar, HandUnderline
src/styles/                   whiteboard, animationPresenter, codeExplainer, index
```

Alur: `content.json` → (`npm run voice`) → `content/voiced.json` → `validateContent` → `buildTimeline` → `StyledVideo` → MP4.

## 4. Hasil verifikasi

| Pemeriksaan | Hasil |
|---|---|
| `npm run typecheck` | lolos |
| `npm test` | 19/19 lolos (5 file) |
| `npm run render` (tanpa suara) | berhasil, `out/reel.mp4` (706.203 byte, sama dengan ukuran `docker-whiteboard.mp4` lama) |
| `durationSeconds: 0` | ditolak dengan pesan `Invalid content` |
| Render video dengan file audio hilang | **gagal** dengan 404 (tidak ada fallback, berbeda dengan gambar) |
| `npm audit` | 17 kerentanan: 3 critical, 12 high, 2 moderate |

Dari sesi pengembangan sebelumnya pada hari yang sama (tidak diulang untuk audit ini): `edge` merender video bersuara; `elevenlabs` dan `google` hanya diuji dengan `fetch` tiruan.

## 5. Fitur yang tersedia

- Tiga gaya video: `whiteboard`, `animation-presenter`, `code-explainer`.
- Override tema (font, warna, layout, kecepatan, transisi) per konten.
- Format tetap 1080×1920, 30 FPS; durasi dari konten.
- Intro, N poin, outro; caption statis per poin.
- Placeholder untuk gambar yang hilang.
- TTS dengan pilihan provider/voice/model/rate, cache audio, dan durasi scene mengikuti narasi.
- Preview di Remotion Studio, render lewat CLI.

## 6. Fitur yang belum tersedia

| Modul target | Status |
|---|---|
| A. Project configuration | tidak ada (hanya konten per video) |
| B. Research | tidak ada |
| C. Competitor intelligence | tidak ada |
| D. Content planning | tidak ada |
| E. Production (brief, script, storyboard, caption, hashtag, thumbnail) | tidak ada; konten ditulis tangan |
| F. Style engine | sebagian: 3 gaya. Belum ada motion infographic, minimalist educational, anime presenter (presenter sekarang kartun SVG sederhana), custom style lewat konfigurasi |
| G. Audio | sebagian: voice-over dan sinkron per scene. Belum ada volume, musik, SFX, subtitle bertimestamp |
| H. Rendering pipeline | sebagian: CLI. Belum ada metadata hasil render, antrean, log terstruktur |
| I. QC dan approval | tidak ada |
| J. Publishing | tidak ada |
| K. Scheduling | tidak ada |
| L. Analytics | tidak ada |

## 7. Temuan teknis

Sumber: pembacaan kode, kecuali ditandai *(diuji)*.

**Rendering dan gaya**
1. Override warna selain hex 6 digit merusak tampilan karena alpha ditempel ke string (`${muted}22`). *(diuji dengan `#888`: grid hilang)*
2. `validateContent` tidak memeriksa `subtitle`, `outro`, `transition`, `voice`, `audio`. `outro: null` crash. *(diuji sebelum fitur TTS ditambahkan)*
3. `--props` digabung dangkal di atas `default.json`, sehingga field opsional yang tidak diisi mewarisi contoh Docker.
4. Efek ketik berkecepatan tetap bisa tidak selesai pada teks panjang; efek wipe membuka semua baris sekaligus.
5. Font whiteboard tidak tersedia di mesin ini dan jatuh ke serif. *(diuji)* Hasil render bergantung pada mesin.
6. Mulut avatar bergerak terus, tidak mengikuti narasi.

**Keterikatan pada niche/bahasa (bertentangan dengan syarat template)**

7. `Root.tsx` mendaftarkan komposisi `DockerWhiteboard/Presenter/Code`; skrip npm ikut memakai nama itu.
8. `code.ts` memperlakukan kata `docker` sebagai keyword khusus.
9. `codeExplainer.tsx` menanam teks `Sampai jumpa!` dan membuat perintah semu dari judul (`$ apa-itu-docker --help`).
10. Provider `google` menanam `languageCode: "id-ID"`; voice bawaan `edge`/`google` bahasa Indonesia.
11. `CLAUDE.md` menetapkan bahasa konten Indonesia.

**Audio** — rincian di [TTS_PRESERVATION.md](TTS_PRESERVATION.md#6-keterbatasan-yang-diketahui).

## 8. Konflik aturan repository

`CLAUDE.md` saat ini melarang apa yang diminta target:

| Aturan sekarang | Target |
|---|---|
| "Through Phase 2 only: no database, dashboard, or social publishing APIs" | ketiganya diminta |
| "keep dependencies minimal" | butuh Zod, server, SDK LLM, Playwright |
| "Content language is Indonesian" | bahasa per proyek |

`CLAUDE.md` **tidak diubah** pada Fase 0. Perlu persetujuan sebelum Fase 1. Catatan: "Phase 2" di `CLAUDE.md` dan README adalah penomoran lama, tidak sama dengan Fase 2 di roadmap baru.

## 9. Lisensi dan ketentuan

- **Remotion:** gratis untuk individu dan perusahaan sampai 3 orang; 4 orang atau lebih butuh Company License. Paket "Automators" tercantum $0,01 per render, minimum $100/bulan. Distribusi proyek Remotion untuk diunduh wajib menautkan halaman lisensi dan penerima butuh lisensi sendiri. Perlakuan untuk template repository tidak disebut eksplisit pada bagian yang dibaca. Sumber: <https://www.remotion.dev/docs/license>, <https://www.remotion.dev/docs/terms.md>.
- **edge-tts:** memakai layanan Microsoft secara tidak resmi; hak pakai komersial tidak jelas.
- Repository belum punya file `LICENSE`.

## 10. Risiko perubahan

| Risiko | Dampak | Mitigasi |
|---|---|---|
| TTS belum di-commit | fitur hilang permanen | commit baseline lebih dulu |
| Tidak ada test untuk `providers.mjs` dan `voiceover.mjs` | regresi TTS tidak terdeteksi | test karakterisasi sebelum menyentuh apa pun |
| Mengubah bentuk objek setting atau teks narasi | nama cache berubah, provider berbayar ditagih ulang | bekukan rumus hash |
| Mengganti `validateContent` dengan Zod | perilaku/pesan berubah | jalankan test lama terhadap skema baru |
| Memindahkan `src/` | merusak `--props`, skrip, entry Remotion | jangan dipindah |
| Tidak ada uji render | regresi visual lolos | uji still per gaya |
| Upgrade Remotion | paket harus seragam | upgrade terpisah dari pekerjaan fitur |
