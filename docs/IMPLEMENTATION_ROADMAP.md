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

## Fase 3 — Ide dan naskah

Ide (buat, edit, setujui, tolak, input manual, antrekan); brief; naskah berversi; storyboard tervalidasi; caption dan hashtag.

Selesai bila: tidak ada produksi tanpa ide yang disetujui (diuji).

## Fase 4 — Produksi

Pemetaan ke `ReelContent`; adapter audio atas CLI TTS; job render idempoten + metadata; subtitle dari naskah; musik, SFX, volume sebagai modul terpisah; thumbnail; perbaikan temuan render (warna, validasi, font, teks panjang); hilangkan keterikatan niche/bahasa; gaya baru.

Subtitle bertimestamp kata hanya bila provider terbukti menyediakannya.

Selesai bila: storyboard yang disetujui menjadi MP4 bersuara tanpa edit manual; render ulang tidak menduplikasi data.

## Fase 5 — Review dan QC

Preview; pemeriksaan otomatis (kelengkapan, durasi, resolusi, level audio, sumber, klaim tanpa dukungan); approval terikat hash; revisi. Pemeriksaan yang butuh penilaian manusia ditandai manual. Peringatan bila memakai `edge` untuk konten komersial.

## Fase 6 — Publikasi

Satu platform dulu. **Usul: YouTube Shorts** (upload langsung dari file, tidak butuh URL publik), dengan syarat pembatasan proyek belum diaudit diverifikasi lebih dulu. Alternatif: Facebook Page (ada penjadwalan bawaan).

Per platform: verifikasi dokumentasi → daftar aplikasi dan izin → OAuth → upload uji privat → idempotensi dan pengecekan status → dokumentasi prasyarat.

TikTok ditaruh terakhir karena syarat auditnya bisa tidak terpenuhi untuk alat pribadi.

Selesai bila: upload nyata berhasil di akun uji; retry tidak menghasilkan post ganda.

## Fase 7 — Jadwal dan analitik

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
