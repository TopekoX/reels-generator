# Pelestarian TTS

Dokumen ini adalah kontrak: perilaku di bawah tidak boleh berubah tanpa persetujuan eksplisit.

## 1. File

| File | Peran |
|---|---|
| `scripts/voiceover.mjs` | CLI: baca konten, buat/ambil audio dari cache, tulis konten + `audio` |
| `scripts/voice/providers.mjs` | `PROVIDERS` |
| `scripts/voice/lib.mjs` | `resolveVoice`, `narrationTexts`, `wavSeconds` |
| `scripts/voice/lib.test.ts` | 6 test |
| `src/lib/content.ts` | tipe `VoiceSettings`, `AudioClip`, field `voice`, `audio`, `*Narration` |
| `src/lib/timeline.ts` | memperpanjang scene sesuai narasi |
| `src/components/StyledVideo.tsx` | komponen `Narration` (`Html5Audio`) |
| `src/Root.tsx` | durasi komposisi dari `buildTimeline` |
| `.env.example`, `package.json` (`voice`, `render:voice`) | konfigurasi dan perintah |

Tidak ada UI pemilihan TTS. Pemilihan dilakukan lewat file konten dan flag CLI.

## 2. Provider

| id | Biaya | Voice bawaan | Model bawaan | Mekanisme | Status uji |
|---|---|---|---|---|---|
| `none` | - | - | - | tanpa narasi (bawaan) | diuji |
| `edge` | gratis | `id-ID-GadisNeural` | - | CLI `edge-tts` → MP3 → WAV via `npx remotion ffmpeg` | diuji dengan layanan asli |
| `elevenlabs` | berbayar | wajib diisi | `eleven_multilingual_v2` | `POST /v1/text-to-speech/{voice}?output_format=wav_24000`, header `xi-api-key` | hanya mock |
| `google` | berbayar | `id-ID-Standard-A` | - | `POST /v1/text:synthesize`, `LINEAR16`, `languageCode` tetap `id-ID` | hanya mock; autentikasi API key belum terkonfirmasi di dokumentasi |

Piper dan eSpeak sudah dihapus atas permintaan pemilik. Meta MMS dicoba dipasang lalu dibatalkan karena berat. OpenAI tidak dimasukkan (endpoint TTS lamanya dijadwalkan mati 6 Januari 2027). Jangan ditambahkan kembali tanpa diminta.

## 3. Pemilihan

- Sumber: `content.voice = { provider, voice?, model?, rate? }`, ditimpa flag `--provider --voice --model --rate`.
- Prioritas: flag → file → bawaan provider.
- `voice` dan `model` dari file **hanya** dipakai bila provider-nya sama; `rate` selalu dibawa.
- `rate` wajib 0,7–1,2. `--provider none` mematikan narasi.

Lain-lain: `--content` (bawaan `content/default.json`), `--out` (bawaan `content/voiced.json`).

## 4. Environment variable

| Nama | Dipakai |
|---|---|
| `ELEVENLABS_API_KEY` | elevenlabs |
| `GOOGLE_TTS_ACCESS_TOKEN` (diutamakan) atau `GOOGLE_TTS_API_KEY` | google |
| `GOOGLE_CLOUD_PROJECT` | google, hanya bersama access token |
| `EDGE_TTS_BIN` | lokasi `edge-tts` (bawaan: dari `PATH`) |

`.env` dibaca dari direktori kerja dan diabaikan Git.

## 5. Kontrak yang dibekukan

1. **Teks narasi:** intro = `introNarration`, atau `title` + `subtitle` yang masing-masing diberi tanda baca akhir; poin = `narration ?? text`; outro = `outroNarration ?? outro`. Teks kosong → `null`.
2. **Nama cache:** `public/voiceover/{provider}-{h}.wav`, `h` = 16 karakter pertama SHA-256 dari `JSON.stringify([settings, text])`, dengan urutan kunci `provider, voice, model, rate` (`model` yang `undefined` tidak ikut).
3. **Penulisan atomik:** ke `*.partial.wav`, divalidasi `wavSeconds`, baru diganti nama.
4. **Keluaran:** `audio = { intro, points[], outro }`, tiap elemen `{ src, seconds }` atau `null`.
5. **Timeline:** jeda 0,3 s sebelum dan 0,5 s sesudah narasi; scene = maksimum(durasi dasar, kebutuhan audio). Tanpa `audio`, timeline sama seperti sebelum fitur TTS ada.
6. **Antarmuka provider:** `{ paid, defaultVoice, defaultModel?, synthesize({ text, voice, model, rate, outPath }) }`, menulis satu WAV.
7. **Perintah:** `npm run voice`, `npm run render:voice`.

## 6. Keterbatasan yang diketahui

Dicatat, **tidak diperbaiki** pada Fase 0.

- `npm run render:voice -- --provider x` meneruskan flag ke `remotion render`, bukan ke `voice`.
- `render:voice` selalu memakai `content/default.json`.
- `content/voiced.json` basi bila konten diubah tanpa menjalankan `voice` lagi.
- File audio yang hilang menggagalkan render.
- Nama file `partial` deterministik: dua proses bersamaan dengan teks sama bisa bertabrakan.
- Proses `edge-tts` dan ffmpeg tidak punya timeout; tidak ada retry di provider mana pun.
- Pemanggilan `npx` lewat `execFile` kemungkinan tidak jalan di Windows (belum diuji).
- Tidak ada batas panjang teks per permintaan.
- `google` terkunci ke `id-ID`.
- Tidak ada timestamp kata dari provider mana pun, volume, musik, atau SFX.
- Folder cache tidak pernah dibersihkan, dan seluruh `public/` ikut dibundel Remotion saat render.

## 7. Kemampuan per provider (menurut implementasi sekarang)

| Kemampuan | edge | elevenlabs | google |
|---|---|---|---|
| Pilih voice | ya | ya | ya |
| Pilih model | tidak | ya | tidak |
| Rate | ya | ya | ya |
| Bahasa selain Indonesia | ya, lewat voice | tergantung model | **tidak** |
| Timestamp / subtitle | tidak diimplementasikan | tidak diimplementasikan | tidak diimplementasikan |

Layanan aslinya mungkin menawarkan lebih; itu harus diverifikasi sebelum dipakai.

## 8. Integrasi ke pipeline baru

**Fase 1–4 memanggil TTS lewat CLI yang ada**, tanpa mengubah modulnya:

```
node scripts/voiceover.mjs --content <job>/content.json --out <job>/voiced.json [--provider ...]
```

Adapter `AudioService` hanya: menyusun file konten dari storyboard, menjalankan proses (dengan timeout dari luar), membaca hasil. Subtitle, musik, SFX, dan volume dibuat sebagai modul terpisah.

Satu perubahan yang kelak diperlukan untuk multi-bahasa, **menunggu persetujuan**: `google` menurunkan `languageCode` dari nama voice (`id-ID-…` → `id-ID`), sehingga perilaku bawaan tidak berubah.

Status Fase 4: adapter ada di `adapters/audio/tts.ts` dan memanggil perintah di atas lewat proses terpisah (batas waktu 10 menit), tanpa mengimpor atau mengubah modul TTS. Perubahan di `src/components/StyledVideo.tsx`: `Narration` menerima `volume` (bawaan 1), dan scene bisa menampilkan subtitle serta bunyi tambahan; teks narasi, nama cache, penulisan atomik, bentuk `audio`, dan timeline (kontrak §5) tidak berubah. Pemeriksaan `git diff` pada `scripts/` kosong untuk Fase 4.

## 9. Jaring pengaman (terpasang di Fase 1)

Test: `scripts/voice/providers.test.ts`, `scripts/voiceover.test.ts`, `tests/render.integration.ts`. Tag Git `baseline-fase-0` menandai kondisi sebelum Fase 1. Selama Fase 1 modul TTS tidak diubah.

Rencana semula:

1. Commit baseline.
2. Test karakterisasi, dengan `fetch` tiruan yang jelas hanya untuk test:
   - bentuk request `elevenlabs` dan `google`, termasuk pesan saat kunci kosong;
   - argumen CLI `edge`;
   - nama cache untuk input tetap (nilai emas);
   - jalan kedua tidak memanggil provider;
   - `--provider none` tidak menulis `audio`.
3. Setiap fase: `typecheck`, `test`, satu render bersuara manual.
