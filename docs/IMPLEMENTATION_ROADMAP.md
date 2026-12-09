# Roadmap Implementasi

Tiap fase dimulai setelah fase sebelumnya diperiksa dan disetujui.

**Definisi selesai (semua fase):** bisa dijalankan; unit test dan integration test yang relevan; dokumentasi; penanganan error dan log tanpa rahasia; validasi konfigurasi; `typecheck` dan `test` lolos; test TTS lama tetap lolos; fitur yang belum nyata tidak disebut selesai.

## Rencana migrasi (tanpa merusak yang ada)

1. Commit baseline dan tandai (tag) sebelum perubahan apa pun.
2. Kunci perilaku TTS dan render dengan test karakterisasi.
3. Tambah folder baru; jangan pindahkan `src/`, `scripts/`, `content/`, `public/`.
4. Hubungkan lewat adapter (proses CLI untuk TTS, pemetaan `Storyboard → ReelContent` untuk render).
5. Perluas skema secara aditif; JSON lama tetap valid.
6. Pertahankan semua perintah npm yang ada.
7. Satu fase satu branch.

## Fase 0 — Audit (selesai, disetujui)

Empat dokumen di `docs/`. Tidak ada kode yang diubah.

## Fase 1 — Fondasi (selesai)

Catatan pelaksanaan:
- Penanganan `npm audit` dikerjakan sebelum skema, agar versi Zod sama dengan yang dipakai Remotion. Hasil: 17 → 0 temuan.
- Database memakai `node:sqlite`; Node 24+ menjadi syarat.
- Migrasi pertama hanya membuat `jobs`. Tabel lain pada model data ditambahkan lewat migrasi di fase yang memakainya.
- `core/` dan `db/` punya `package.json` sendiri (`"type": "module"`) agar `src/` tidak terpengaruh.
- File tambahan di luar daftar: `core/paths.ts`, `core/config/check.ts`, `db/jobs.ts`, `tests/`, `vitest.render.config.ts`.

Urutan:
1. Commit baseline.
2. Test karakterisasi TTS ([daftar](TTS_PRESERVATION.md#9-jaring-pengaman-sebelum-fase-1)) dan uji still per gaya.
3. Perbarui `CLAUDE.md` sesuai keputusan.
4. Skema `project.json` (Zod) + contoh.
5. SQLite, migrasi, repositori, tabel `jobs`.
6. `workspace/`, logger dengan redaksi, `npm run setup`.
7. Tangani `npm audit` (commit terpisah).
8. README clone untuk niche baru.

Selesai bila: clone bersih bisa `install → setup → migrate`; config salah ditolak dengan pesan jelas; semua perintah lama berfungsi.

## Fase 2 — Riset (kode selesai; riset dengan API asli BELUM diuji)

Catatan pelaksanaan:
- Kriteria "satu riset nyata menghasilkan laporan" **belum terpenuhi**: belum ada API key. Yang teruji: SDK asli terhadap server tiruan dan model tiruan.
- Ditunda: dashboard dan API server (antarmuka hanya CLI). Perlu keputusan kapan dikerjakan.
- Belum ada: penemuan kompetitor otomatis, dokumen PDF, API resmi platform untuk data video.
- Penjagaan URL tanpa resolusi DNS, karena aplikasi tidak mengunduh URL sendiri (yang mengunduh tool server penyedia LLM).
- Folder tambahan di luar arsitektur: `cli/`.

Adapter LLM; input (instruksi, kata kunci, URL, dokumen); penjagaan URL; penyimpanan sumber; manajemen kompetitor; analisis video hanya dari data yang diizinkan; laporan dengan keyakinan dan keterbatasan; batas biaya. Worker pertama. Antarmuka awal lewat CLI/API; dashboard minimal dimulai di sini.

Selesai bila: satu riset nyata menghasilkan laporan yang setiap temuannya menunjuk sumber; uji injection lolos.
Butuh: API key LLM.

## Fase 3 — Ide dan naskah (kode selesai; generasi dengan API asli BELUM diuji)

Catatan pelaksanaan:
- Teruji hanya dengan model tiruan; kualitas ide dan naskah dari model asli belum dinilai.
- Migrasi `003_planning.sql`: `ideas`, `briefs`, `scripts`. Tabel `approvals` terpisah dari arsitektur tidak dibuat: persetujuan disimpan di baris ide dan naskah (status, catatan, hash). Persetujuan terikat hash baru untuk naskah; hash video dan caption menyusul di Fase 5.
- Storyboard disimpan di dalam naskah (`scenes`), bukan tabel `scenes` terpisah. Durasi tiap scene dihitung aplikasi dari jumlah kata; bukan permintaan ke model dan bukan hasil ukur audio.
- "Antrekan" berarti status `queued` pada ide yang disetujui (antrean produksi). Belum ada pemakai sampai Fase 4, yang wajib mengambil naskah lewat `requireApprovedPlan`.
- Brief dan naskah hanya untuk ide yang disetujui, supaya biaya tidak terbuang pada ide yang akan ditolak.
- Antarmuka hanya CLI; dashboard masih ditunda. Perubahan kecil di luar daftar: `readInboxFile` menerima daftar ekstensi (`.json` untuk `script edit`).


Ide (buat, edit, setujui, tolak, input manual, antrekan); brief; naskah berversi; storyboard tervalidasi; caption dan hashtag.

Selesai bila: tidak ada produksi tanpa ide yang disetujui (diuji).

## Fase 4 — Produksi (kode selesai; render bersuara dengan TTS asli BELUM diuji di mesin ini)

Catatan pelaksanaan:
- `edge-tts` tidak terpasang di mesin ini. Alur TTS diuji dengan `edge-tts` tiruan (perintah `scripts/voiceover.mjs` asli, penyintesis palsu); Remotion, ffprobe, dan render MP4 berjalan sungguhan. Narasi asli dari `edge`, `elevenlabs`, dan `google` belum didengar.
- Modul TTS (`scripts/`) tidak diubah. Perubahan di `src/` pada jalur audio: `Narration` menerima `volume` (bawaan 1); linimasa dan kontrak §5 tidak berubah.
- Komposisi baru `Reel` (default netral) dipakai pipeline karena `--props` pada `ReelsVideo` digabung dangkal di atas `content/default.json` (temuan 3). `ReelsVideo` dan komposisi Docker tetap, supaya perintah npm lama jalan.
- Perbaikan temuan audit: warna non-hex (`withAlpha`), validasi (`outro`, `subtitle`, `transition`, `voice`, `audio`, `subtitles`, `mix`), font (Comic Neue disertakan), teks panjang (ukuran menyesuaikan, ketikan selalu selesai), keterikatan niche (kata kunci `docker` di tokenizer, `echo "Sampai jumpa!"`, perintah semu dari judul). Nama komposisi `Docker*` dan teks contoh tetap karena itu contoh. Mulut avatar yang bergerak terus (temuan 6) **belum** diperbaiki.
- Gaya baru: `minimalist` (komponen) dan manifest gaya kustom `config/styles/*.json`. `styleId` di config menerima `custom:<nama>`.
- Tabel `renders` (migrasi 004). Metadata render disimpan juga sebagai `metadata.json`.
- Timeline pada `core/production/timeline.ts` adalah salinan `src/lib/timeline.ts` (core tidak boleh mengimpor renderer); sebuah tes menjaga keduanya sama.
- Tidak ada: musik/SFX bawaan (lisensi), pembuatan gambar otomatis, subtitle per kata, thumbnail desain khusus (memakai frame intro), pembersihan cache `public/voiceover`, `render` untuk lebih dari satu gaya sekaligus.
- Konsekuensi yang perlu diketahui: `public/` seluruhnya dibundel Remotion, termasuk cache narasi.


Pemetaan ke `ReelContent`; adapter audio atas CLI TTS; job render idempoten + metadata; subtitle dari naskah; musik, SFX, volume sebagai modul terpisah; thumbnail; perbaikan temuan render (warna, validasi, font, teks panjang); hilangkan keterikatan niche/bahasa; gaya baru.

Subtitle bertimestamp kata hanya bila provider terbukti menyediakannya.

Selesai bila: storyboard yang disetujui menjadi MP4 bersuara tanpa edit manual; render ulang tidak menduplikasi data.

## Fase 5 — Review dan QC (kode selesai; belum ada review manusia atas video nyata)

Catatan pelaksanaan:
- Tidak ada perintah publikasi di fase ini; yang ada hanya gerbang `requirePublishable` dan `review publishable`. Pembatasan "tidak bisa dipublikasikan sebelum disetujui" diuji pada tiap tahap, tetapi belum ada pemanggil nyata sampai Fase 6.
- Migrasi 005: `qc_reports`, `approvals` (indeks unik satu persetujuan aktif per render), `review_events`, dan kolom `renders.review_status`. Membuat ulang render (`--force`) mereset status review dan mencabut persetujuan.
- Remotion's ffmpeg tidak punya filter `volumedetect`; level audio diukur dengan men-decode audio ke WAV lalu dihitung di Node (RMS dan puncak).
- Preview adalah salinan 540×960 (libx264 CRF 30), bukan pemutar interaktif; lembar `review.html` memutarnya bersama hasil pemeriksaan.
- Tidak ada: pemeriksaan LUFS, deteksi klaim samar, pemeriksaan visual otomatis (teks terpotong, kontras), identitas pengguna pada persetujuan (aplikasi lokal satu pengguna), persetujuan per platform (Fase 6).
- Pengungkapan konten AI disimpan sebagai pilihan eksplisit pengguna; apakah dan bagaimana platform memintanya belum diverifikasi.


Preview; pemeriksaan otomatis (kelengkapan, durasi, resolusi, level audio, sumber, klaim tanpa dukungan); approval terikat hash; revisi. Pemeriksaan yang butuh penilaian manusia ditandai manual. Peringatan bila memakai `edge` untuk konten komersial.

## Fase 6 — Publikasi (kode selesai; TIDAK diuji dengan akun nyata)

Catatan pelaksanaan (dokumentasi resmi dibaca 2026-12-09):
- Platform pertama: YouTube, `adapters/publish/youtube/` (OAuth loopback + PKCE, `videos.insert` resumable). Adapter lain belum ada; `PlatformAdapter` di `adapters/publish/types.ts`.
- Koreksi temuan sebelumnya: dokumentasi saat ini menyatakan proyek API belum diaudit **tidak** dipaksa privat. Perlu dipastikan lewat unggahan uji nyata.
- Belum terbukti: autentikasi, izin, dan unggahan terhadap YouTube sungguhan. Selesai (menurut kriteria fase ini) hanya bila unggahan uji nyata berhasil di akun berwenang dan retry terbukti tidak membuat post ganda di sana.
- Pencegahan duplikasi teruji pada server tiruan: gagal saat putus di tengah, respons akhir hilang, sesi kedaluwarsa. Kolom `publications.job_id` belum dipakai; unggahan berjalan dari CLI, bukan antrean worker (Fase 7).
- Tidak ada penjadwalan, thumbnail upload, subtitle upload, atau analitik.


Satu platform dulu. **Usul: YouTube Shorts** (upload langsung dari file, tidak butuh URL publik), dengan syarat pembatasan proyek belum diaudit diverifikasi lebih dulu. Alternatif: Facebook Page (ada penjadwalan bawaan).

Per platform: verifikasi dokumentasi → daftar aplikasi dan izin → OAuth → upload uji privat → idempotensi dan pengecekan status → dokumentasi prasyarat.

TikTok ditaruh terakhir karena syarat auditnya bisa tidak terpenuhi untuk alat pribadi.

Selesai bila: upload nyata berhasil di akun uji; retry tidak menghasilkan post ganda.

## Fase 7 — Jadwal dan analitik (kode selesai; belum dijalankan terhadap YouTube nyata)

Catatan pelaksanaan:
- Penjadwal lokal: `worker/scheduler.ts` (`npm run scheduler`), proses Node mandiri; unit systemd contoh di `deploy/`. Diuji sebagai proses terpisah dengan lingkungan kosong dan berhenti dengan SIGTERM. Belum diuji sebagai layanan systemd sungguhan.
- Retry, pemulihan, jendela keterlambatan, dan zona waktu/DST teruji pada server YouTube tiruan dan jam palsu. Perilaku nyata YouTube (kuota, kode galat) belum terbukti; bergantung pada Fase 6.
- Analytics: hanya `videos.list statistics`; butuh scope `youtube.readonly` yang diminta opsional (`publish login --analytics`) demi hak akses minimum. Kesegaran data dan statistik video privat tidak didokumentasikan.
- Tidak ada: UI kalender (hanya CLI), notifikasi kegagalan, jadwal berulang otomatis dari slot (slot hanya dipakai untuk `--next-slot`), analitik lanjutan, TikTok/Instagram/Facebook.


Kalender, zona waktu, antrean, retry berbatas, pemulihan setelah restart, log; cara menjalankan worker sebagai layanan (systemd). Analitik hanya metrik yang disediakan API; kosong bila tidak ada. Komputer harus menyala saat jadwal, kecuali platform menjadwalkan sendiri.

## Daftar file

**Dibuat di Fase 0:** `docs/ARCHITECTURE.md`, `docs/CURRENT_STATE_AUDIT.md`, `docs/IMPLEMENTATION_ROADMAP.md`, `docs/TTS_PRESERVATION.md`.

**Akan dibuat (Fase 1):** `core/config/{schema,load}.ts`, `core/log.ts`, `db/{client.ts,migrate.ts,migrations/001_init.sql}`, `config/project.example.json`, `scripts/setup.mjs`, `scripts/voice/providers.test.ts`, `scripts/voiceover.test.ts`, beserta test untuk tiap modul baru.

**Akan dibuat (fase berikutnya):** `adapters/{llm,research,audio,render,publish}/`, `server/`, `worker/`, `dashboard/`, `config/styles/`.

**Akan diubah:**

| File | Perubahan | Fase |
|---|---|---|
| `package.json`, `tsconfig.json`, `vitest.config.ts` | dependency, skrip, folder baru (aditif) | 1+ |
| `.gitignore`, `.env.example` | `config/project.json`, `workspace/`, variabel baru | 1+ |
| `CLAUDE.md`, `README.md` | aturan dan dokumentasi | 1 |
| `src/lib/content.ts`, `theme.ts`, `timeline.ts` | field aditif, validasi | 4 |
| `src/styles/*`, `src/components/*`, `src/Root.tsx` | perbaikan temuan, lepas keterikatan niche | 4 |
| `scripts/voice/providers.mjs` | hanya `languageCode` Google, bila disetujui | 4 |

**Dipertahankan tanpa perubahan:** `scripts/voiceover.mjs`, `scripts/voice/lib.mjs`, `scripts/voice/lib.test.ts`, `src/index.ts`, `public/assets/*`, `content/default.json` (tetap sebagai contoh), semua test lama.

## Keputusan yang dibutuhkan sebelum Fase 1

1. Boleh commit baseline sekarang?
2. Boleh mengganti aturan "tanpa database/dashboard/publishing" di `CLAUDE.md`?
3. Penyedia LLM dan anggaran bulanan?
4. Dipakai sendiri atau tim? (memengaruhi lisensi Remotion, autentikasi, audit TikTok)
5. Konten dimonetisasi? (memengaruhi pilihan TTS)
6. Platform pertama?
