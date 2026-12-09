# Arsitektur Target (usulan, belum diimplementasikan)

## 1. Prinsip

1. Tambah di sekitar yang sudah jalan; `src/` (video) dan `scripts/` (TTS) tetap di tempatnya.
2. Satu clone = satu kanal: konfigurasi, database, workspace, dan akun sendiri.
3. Core tidak tahu niche apa pun.
4. Database adalah sumber status; proses boleh mati kapan saja.
5. Tidak ada produksi atau publikasi tanpa persetujuan.
6. Konten luar adalah data, bukan instruksi.
7. Runtime tidak bergantung pada Claude Code.

## 2. Komponen

```
 Dashboard (React) ──HTTP──► API server (127.0.0.1) ──► SQLite ◄── Worker
                                                                     │
          ┌──────────────┬───────────────┬──────────────┬────────────┤
       Research        Planning &      Audio          Render      Publishing
       (LLM adapter)   Production      (CLI TTS ada)  (Remotion)  (adapter per platform)
```

API hanya membaca/menulis data dan membuat job. Semua kerja lama dikerjakan worker.

## 3. Struktur folder

Satu paket npm dengan folder biasa; monorepo belum diperlukan.

```
src/               (tetap) komposisi Remotion
scripts/           (tetap) TTS
content/ public/   (tetap)
core/              config, schema, domain, status, jobs       (tanpa I/O jaringan)
db/                koneksi, migrations/, repositori
adapters/          llm/, research/, audio/, render/, publish/
server/            API
worker/            pengambil job, scheduler
dashboard/         React (Vite)
config/            project.example.json, styles/
workspace/         (diabaikan Git) db, job, hasil render, log, token terenkripsi
docs/
```

## 4. Teknologi

| Kebutuhan | Usulan | Catatan |
|---|---|---|
| Database | SQLite | satu pengguna per clone; dipakai `node:sqlite` (tanpa dependency, Node 24+) |
| Validasi | Zod | untuk config, storyboard, keluaran LLM |
| API | `node:http` atau server ringan | diputuskan di Fase 1 |
| Dashboard | React + Vite | React sudah ada |
| Antrean | tabel `jobs` | tanpa Redis |
| Render | Remotion (tetap) | perhatikan lisensi |
| FFmpeg | `npx remotion ffmpeg` | sudah dipakai TTS |
| Test | Vitest; Playwright saat dashboard ada | |

## 5. Konfigurasi proyek

`config/project.json` (divalidasi Zod, tanpa rahasia): `niche`, `audience`, `language`, `tone`, `contentPillars[]`, `durationSeconds {min,target,max}`, `format {width,height,fps}`, `styleId`, `voice` (bentuk sama dengan `VoiceSettings` yang ada), `competitors[]`, `researchSources[]`, `accounts[]` (hanya referensi), `schedule {timezone, slots[]}`.

Rahasia hanya di `.env` atau penyimpanan token terenkripsi.

## 6. Model data

`research_runs`, `sources` (url, judul, tanggal terbit bila ada, tanggal ambil, hash), `findings` (tingkat keyakinan, keterbatasan, relasi ke sumber), `competitors`, `competitor_videos`, `ideas`, `contents`, `scripts` (berversi), `scenes`, `renders` (input hash, path, durasi, resolusi), `approvals` (siapa, kapan, hash artefak), `accounts`, `publications`, `jobs`, `metrics` (nilai boleh `NULL`; `NULL` ≠ 0), `activity_log`.

## 7. Status

Satu video bisa terbit ke beberapa platform dengan hasil berbeda, jadi status dipisah:

- **`contents.status`:** Draft → Research completed → Idea approved → Production in progress → Rendered → Pending review → (Revision required ↺) → Approved
- **`publications.status`** (per platform + akun): Scheduled → Publishing → Published | Failed

Persetujuan terikat pada hash video dan caption. Perubahan apa pun membatalkannya.

## 8. Storyboard → video

```
Scene { id, durationSeconds, narration, onScreenText, visualDescription,
        animationDirection, assetRefs[], audioRef?, subtitle[], transition }
```

Renderer sekarang menerima `ReelContent` (intro, poin, outro). Usulan: **pemetaan `Storyboard → ReelContent`** dulu, supaya tiga gaya dan TTS langsung terpakai. Field yang belum punya padanan (`visualDescription`, `animationDirection`, transisi per scene) disimpan tetapi **belum memengaruhi video**, dan UI harus mengatakannya. Renderer berbasis scene bebas menyusul sebagai komposisi baru tanpa mengganti yang lama.

Style = manifest (`config/styles/<id>.json`: tipografi, palet, layout, parameter) + komponen di `src/styles/`. Gaya yang hanya mengubah tema cukup lewat JSON; tata letak baru butuh komponen.

## 9. Antrean, idempotensi, pemulihan

- `jobs(id, type, payload, run_at, status, attempts, max_attempts, lease_until, idempotency_key UNIQUE)`.
- Worker mengambil job secara transaksional; lease kedaluwarsa diambil ulang setelah restart.
- Render: kunci = hash(storyboard + style + audio); hasil sama dipakai ulang.
- Publikasi: `UNIQUE(content_id, account_id)`. Simpan ID sesi/container dari platform **sebelum** langkah publikasi akhir. Bila hasil tidak diketahui (timeout, crash), **cek ke platform dulu**; jangan kirim ulang otomatis. Jika tidak bisa dicek, minta keputusan pengguna.
- Waktu disimpan UTC, ditampilkan dalam zona waktu proyek.

## 10. LLM

Dibutuhkan untuk riset, ide, dan naskah. Karena runtime harus mandiri, aplikasi memanggil API sendiri (berbayar, kunci sendiri).

Interface `LlmProvider { research(), generateStructured(schema) }`. Usulan implementasi pertama: Claude API via `@anthropic-ai/sdk`, model bisa dikonfigurasi, bawaan `claude-opus-5-5` ($4 / $20 per 1 juta token input/output menurut referensi per 2026-11-03).

- Riset: tool server `web_search_20260318` dan `web_fetch_20260318`. Error tool datang sebagai HTTP 200 berisi blok error, jadi harus diperiksa.
- Keluaran terstruktur: `output_config.format` dengan skema dari Zod.
- Sitasi tidak bisa digabung dengan `output_config.format`, jadi riset dua langkah: (1) kumpulkan temuan beserta sitasi, (2) susun menjadi struktur dari data tersimpan.
- Selalu periksa `stop_reason` (termasuk `refusal`, `max_tokens`, `pause_turn`).
- Catat pemakaian token per job dan beri batas biaya.

Diimplementasikan di Fase 2 (`adapters/llm/claude.ts`): tool web memakai `allowed_callers: ["direct"]` agar hasil dan sitasi kembali langsung, `effort: "medium"`, dan `fallbacks: "default"`.

## 11. Riset dan kompetitor

Sumber yang direncanakan: pencarian web, halaman publik yang mengizinkan akses, API resmi platform, serta transkrip/catatan/dokumen yang diunggah pengguna. **Tidak ada scraping yang melanggar ketentuan atau pengunduhan video kompetitor.** URL video tanpa data yang diizinkan hanya disimpan sebagai referensi dan ditandai "tidak dianalisis". Metrik yang tidak tersedia dibiarkan kosong.

Tujuannya memahami pola. QC memberi peringatan bila naskah terlalu mirip teks sumber.

## 12. Keamanan

| Ancaman | Kontrol |
|---|---|
| Prompt injection dari web | konten luar dikirim sebagai data berlabel; langkah yang membacanya tidak punya tool publikasi, file, atau akses rahasia; keluaran divalidasi skema; tindakan hanya lewat persetujuan manusia |
| SSRF lewat URL | hanya http/https; tolak alamat privat/loopback setelah resolusi DNS; batasi redirect, ukuran, waktu |
| Akses file | path harus di dalam `workspace/` atau `public/`; tolak `..` dan symlink keluar |
| Kebocoran token | enkripsi saat disimpan (kunci di `.env`); redaksi log |
| Dashboard | bind ke `127.0.0.1`; periksa Origin/CSRF; autentikasi wajib sebelum diakses dari jaringan |
| Dependency | 17 temuan `npm audit` ditangani di Fase 1 |

## 13. Template dan clone

- `npm run setup`: salin contoh config dan `.env`, jalankan migrasi, buat `workspace/`.
- `config/project.json`, `.env`, `workspace/` diabaikan Git; hanya `*.example` yang dilacak.
- Pembaruan dari repo induk lewat `git pull upstream`; karena itu clone tidak boleh perlu mengubah kode core.
- Bila repo induk dibagikan ke orang lain, tiap penerima perlu memenuhi lisensi Remotion sendiri.

## 14. Platform publikasi

Hasil pembacaan dokumentasi resmi pada 2026-12-07. Pembaruan 2026-12-09: dokumentasi YouTube kini menyatakan proyek belum diaudit tidak dipaksa privat. Bukan spesifikasi endpoint; verifikasi ulang sebelum implementasi.

| Platform | Prasyarat dan batas | Jadwal bawaan | Belum terverifikasi |
|---|---|---|---|
| YouTube Shorts | `videos.insert`; bawaan 100 upload/hari/proyek; `privacyStatus` bawaan `public` | - | `status.publishAt`; pembatasan privat untuk proyek yang belum diaudit |
| TikTok | scope `video.publish`; **klien belum diaudit hanya bisa posting privat**, maksimal 5 pengguna per 24 jam; panduan menyatakan aplikasi tidak boleh sebatas pemakaian pribadi/internal; wajib UI persetujuan (privasi tanpa nilai bawaan, preview, pernyataan musik) | tidak ditemukan | kelayakan lolos audit untuk alat pribadi |
| Instagram Reels | akun profesional; izin `instagram_content_publish` atau `instagram_business_content_publish`; video harus di URL publik, atau resumable upload (hanya Facebook Login for Business); batas harian (halaman menyebut 100 dan 50) | tidak ditemukan | app review; angka batas yang benar |
| Facebook Reels | **hanya Page**; `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`; 3–90 detik; 30 post/24 jam | ya, 10 menit–29 hari | app review |

Akibat desain: pilihan khusus platform (privasi, pengungkapan) disimpan saat persetujuan, bukan diisi otomatis; `publish/*` mendeklarasikan kemampuannya sendiri; Instagram via URL publik membutuhkan hosting yang tidak dimiliki aplikasi lokal.

Sumber: <https://developers.google.com/youtube/v3/docs/videos/insert>, <https://developers.tiktok.com/doc/content-posting-api-get-started>, <https://developers.tiktok.com/doc/content-sharing-guidelines>, <https://developers.facebook.com/docs/instagram-platform/content-publishing>, <https://developers.facebook.com/docs/video-api/guides/reels-publishing>.
