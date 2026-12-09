# Reels Generator — AI Content Studio (template)

Template repository: satu clone untuk satu kanal konten. Yang **sudah ada** (lewat CLI): pembuat video vertikal (1080×1920, 30 FPS) dengan tiga gaya dan narasi TTS, riset, ide dan naskah, produksi, review dan persetujuan, publikasi YouTube, jadwal, dan analytics. Yang **belum ada**: dashboard, dan platform selain YouTube. Integrasi YouTube **belum diuji dengan akun nyata**. Lihat [roadmap](docs/IMPLEMENTATION_ROADMAP.md).

Baru mulai? Baca [Cara menggunakan](#cara-menggunakan).

## Cara menggunakan

Alur dari nol sampai terbit. Semua perintah dijalankan dari folder project; `npm run studio -- help` menampilkan daftar lengkapnya. Detail tiap langkah ada di bab-bab setelah ini.

### 1. Setup sekali
```bash
npm install
npm run setup          # membuat config/project.json, .env, workspace/, database
```
- **`config/project.json`:** isi profil kanal: niche, bahasa, `accounts`, `schedule.timezone` dan `schedule.slots`.
- **`.env`:** isi `ANTHROPIC_API_KEY` (riset, ide, naskah) dan kunci TTS bila perlu. Edge-TTS gratis tetapi hak komersialnya tidak jelas (lihat bab Suara).
- Lalu `npm run config:check`.

### 2. Riset, ide, dan naskah
```bash
npm run studio -- research new "tren konten Docker untuk pemula" --keyword docker --now
npm run studio -- idea generate --research 1 --now     # atau: idea add "judul" --angle ... --pillar ... --hook ... --rationale ...
npm run studio -- idea approve 1
npm run studio -- brief new 1 --now
npm run studio -- script new 1 --now
npm run studio -- script show 1                         # baca; bisa disunting dengan script draft / script edit
npm run studio -- script approve 1
```
Langkah dengan `--now` memanggil model dan **berbayar**. Tanpa `--now`, pekerjaan masuk antrean dan dijalankan oleh `npm run worker`.

### 3. Produksi dan review
```bash
npm run studio -- render new 1 --now        # suara, subtitle, render 1080x1920
npm run studio -- review run 1              # preview dan pemeriksaan kualitas
# buka workspace/renders/<...>/review.html, tonton dan dengarkan
npm run studio -- review approve 1 --ai-disclosure yes --manual-checked --accept-warnings
```
Keputusan ada di Anda: `--ai-disclosure` wajib dipilih sendiri, dan `review revise 1 --note "..."` mengembalikan untuk perbaikan.

### 4. Publikasi (YouTube)
Siapkan klien OAuth dulu (lihat bab Publikasi), lalu:
```bash
npm run studio -- publish keygen                              # tempel TOKEN_ENCRYPTION_KEY ke .env
npm run studio -- publish login <idAkun> --analytics
npm run studio -- publish run 1 --account <idAkun> --privacy private --made-for-kids no
```
Mulai dengan `--privacy private` untuk unggahan uji.

### 5. Jadwal dan analytics
```bash
npm run studio -- schedule add 1 --account <idAkun> --next-slot --privacy private --made-for-kids no
npm run studio -- schedule calendar
npm run scheduler                           # menerbitkan sesuai jadwal; komputer harus menyala
npm run studio -- analytics report
```

### Lainnya
- `npm run dev` membuka Remotion Studio untuk melihat tampilan.
- `npm run typecheck`, `npm test`, dan `npm run test:render` (render sungguhan).
- Rancangan dan keputusan: `docs/ARCHITECTURE.md` dan `docs/IMPLEMENTATION_ROADMAP.md`.

## Setup
Butuh Node.js 24+.

```bash
npm install
npm run setup          # config/project.json, .env, workspace/, database
npm run config:check   # setelah mengedit config/project.json
```
Remotion mengunduh Chrome headless saat preview/render pertama.

## Membuat clone untuk niche baru
```bash
git clone <url-repo-induk> kanal-olahraga
cd kanal-olahraga
git remote rename origin upstream   # ambil pembaruan: git pull upstream main
npm install && npm run setup
```
Lalu isi `config/project.json` dan kunci di `.env`. Keduanya, beserta `workspace/`, diabaikan Git sehingga tiap clone terpisah.

| Field `config/project.json` | Isi |
|---|---|
| `name` | huruf kecil, angka, tanda hubung |
| `niche`, `audience`, `tone`, `contentPillars` | profil kanal |
| `language` | misalnya `id-ID` |
| `durationSeconds` | `min` ≤ `target` ≤ `max` (6–180) |
| `format` | saat ini hanya 1080×1920 30 FPS |
| `styleId` | `whiteboard`, `animation-presenter`, `code-explainer` |
| `voice` | sama dengan `voice` pada konten (lihat Suara) |
| `competitors`, `researchSources` | URL http(s) |
| `accounts` | `id`, `platform`, `handle` saja; **tanpa** token atau password |
| `schedule` | `timezone` dan `slots` (`day`, `time`) |

**Penting:** saat ini `project.json` baru divalidasi, **belum dipakai** oleh render atau TTS. Video masih diatur oleh file konten (`content/*.json`). Penghubungannya ada di fase berikutnya.

Data lokal: `workspace/db/studio.sqlite` (migrasi di `db/migrations/`, jalankan `npm run db:migrate`), log di `workspace/logs/`.

Lisensi: Remotion gratis untuk individu dan perusahaan sampai 3 orang; baca <https://www.remotion.dev/docs/license> sebelum memakai.

## Riset
Butuh `ANTHROPIC_API_KEY` di `.env` (berbayar). Perintah kompetitor dan video bisa dipakai tanpa kunci, kecuali `analyze`.

```bash
npm run studio -- competitor add "Nama Kanal" --url https://www.youtube.com/@contoh
npm run studio -- video add https://youtu.be/xxxx --competitor "Nama Kanal" --transcript transkrip.txt --notes catatan.md
npm run studio -- video analyze 1 --now
npm run studio -- competitor compare

npm run studio -- research new "Riset AI coding 30 hari terakhir untuk audiens Indonesia" \
  --keyword "AI coding" --url https://contoh.com/artikel --doc referensi.md --competitor "Nama Kanal" --days 30 --now
npm run studio -- research list
npm run studio -- --help
```
Tanpa `--now`, pekerjaan masuk antrean dan dikerjakan `npm run worker` (atau `npm run worker -- --once`).

- File untuk `--doc`, `--transcript`, `--notes`: `.txt`/`.md`, maksimal 200 KB, di dalam `workspace/inbox/`.
- Laporan: `workspace/research/riset-<id>.md`. Data lengkap: `npm run studio -- research show <id>`.
- Video **tidak** ditonton atau diunduh. Tanpa transkrip/catatan, video hanya tersimpan sebagai referensi.
- Video ikut dalam riset hanya bila terhubung ke kompetitor yang dipilih dengan `--competitor`.

**Cara membaca laporan**
- Setiap temuan menunjuk sumber `[S1]`. Daftar sumber disusun aplikasi dari hasil pencarian, bukan ditulis model.
- Angka performa (views, likes, pengikut, dll.) dibuang bila tidak ada di teks sumbernya. Ini pemeriksaan berbasis pola: ia tidak menangkap klaim samar atau angka yang ditulis dengan huruf, dan tidak menilai apakah sumbernya benar. **Periksa sumbernya sebelum dipakai.**
- Keyakinan "rendah" bila hanya satu situs. Tren "didukung" bila minimal dua situs bertanggal dalam rentang.

**Biaya dan privasi**
- Batas di `research` pada `config/project.json`: `maxUsdPerRun` (1), `maxUsdPerMonth` (10), `maxSearches`, `maxFetches`, `model`.
- Batas diperiksa **di antara** panggilan API, jadi satu panggilan masih bisa melewatinya. Angka biaya adalah perkiraan; pasang juga batas belanja di Console.
- Instruksi, kata kunci, URL, dokumen, transkrip, dan catatan dikirim ke Claude API. Dokumen dan transkrip hanya masuk ke langkah analisis yang tidak punya akses web.
- Riset yang gagal tidak diulang otomatis (agar tidak membayar dua kali); buat riset baru.
- Bila model menolak, permintaan diulang di server pada model cadangan (`fallbacks`).

## Ide dan naskah
Butuh `ANTHROPIC_API_KEY` untuk `generate`, `brief new`, dan `script new` (berbayar; biaya masuk batas bulanan yang sama dengan riset). Perintah lain tanpa kunci. Profil niche, audiens, nada, pilar, dan durasi diambil dari `config/project.json`.

```bash
npm run studio -- idea generate --research 1 --count 5 --now   # riset harus berstatus done; --research boleh dihilangkan
npm run studio -- idea add "Judul" --angle "..." --pillar "Dasar-dasar" --hook "..."
npm run studio -- idea list --status proposed
npm run studio -- idea edit 3 --hook "hook baru"                # membatalkan persetujuan
npm run studio -- idea approve 3        # atau: idea reject 3 --note "alasan"
npm run studio -- brief new 3 --now
npm run studio -- script new 3 --now    # ulang dengan --feedback "lebih santai" untuk versi baru
npm run studio -- script show 5         # hook, scene beserta waktunya, caption, hashtag
npm run studio -- script draft 5        # JSON yang bisa disunting; simpan di workspace/inbox/naskah.json
npm run studio -- script edit 3 --file naskah.json
npm run studio -- script approve 5
npm run studio -- idea queue 3          # antrean produksi
```

- Urutan wajib: ide **disetujui** → brief → naskah → naskah **disetujui**. Brief dan naskah tidak bisa dibuat untuk ide yang belum disetujui.
- Mengubah ide (`idea edit`) membatalkan persetujuannya. Naskah terikat ke versi ide dan ke hash isinya: bila ide berubah atau isi naskah diubah di luar aplikasi, persetujuan tidak berlaku lagi. Hanya satu versi naskah yang berstatus disetujui per ide.
- `requireApprovedPlan` (`core/planning/gate.ts`) adalah satu-satunya jalan bagi kode produksi (Fase 4) untuk mengambil naskah; ia menolak ide atau naskah yang belum disetujui atau sudah berubah. `idea queue` hanya menandai ide; **belum ada produksi** di fase ini.
- Aturan yang dicek aplikasi, bukan model: peran scene (hook pertama, outro terakhir), jumlah scene, panjang hook/narasi/teks layar, 3-8 hashtag, durasi dalam batas kanal, angka performa harus ada di sumber yang dirujuk, URL dihapus, rujukan sumber yang tidak dikenal dibuang. Naskah yang gagal diulang sekali oleh model dengan daftar masalahnya, lalu ditolak tanpa disimpan.
- **Durasi adalah perkiraan** dari jumlah kata (2,6 kata/detik, disesuaikan `voice.rate`), bukan ukuran audio. Angka tanpa sumber di scene `point` hanya diberi catatan peringatan; verifikasi klaim penuh baru di Fase 5.
- Batas di `planning` pada config: `model` (bawaan `claude-sonnet-5-5`), `ideasPerBatch`, `maxUsdPerTask` (percobaan ulang naskah berhenti bila sudah lewat batas ini).
- Brief dan naskah hanya memakai kutipan dari sumber yang dirujuk ide, bukan seluruh riset.

## Produksi video
Dari ide dan naskah yang **sudah disetujui** menjadi MP4 bersuara. Perintah: `render new`, `render list`, `render show`.

```bash
npm run studio -- render new 3 --now          # ide #3: narasi (TTS), subtitle, video, thumbnail, metadata
npm run studio -- render new 3                # tanpa --now: masuk antrean, dikerjakan `npm run worker -- --once`
npm run studio -- render new 3 --force        # buat ulang file untuk input yang sama
npm run studio -- render new 3 --confirm-paid # wajib bila voice.provider berbayar (elevenlabs, google)
npm run studio -- render list
```
Hasil di `workspace/renders/<idIde>-<hash>/`: `video.mp4` (1080×1920, 30 FPS), `thumbnail.png`, `subtitles.srt`, `props.json` (masukan renderer), `metadata.json`.

- **Idempoten.** Hash masukan = naskah yang disetujui + gaya + suara + isi file aset/musik + versi pipeline. Masukan sama dan file masih ada → tidak ada yang dijalankan dan tidak ada baris baru (`renders.input_hash UNIQUE`). `--force` memperbarui baris yang sama. Naskah, gaya, suara, atau aset yang berubah → render baru (baris baru). Narasi memakai cache TTS yang sudah ada, jadi audio berbayar tidak ditagih dua kali.
- **Gerbang persetujuan** diperiksa lewat `requireApprovedPlan` saat perintah dijalankan **dan lagi saat job berjalan**. Bila ide/naskah berubah setelah diantrekan, job gagal dengan pesan jelas.
- **TTS** dipanggil sebagai proses terpisah ke `scripts/voiceover.mjs` (modul TTS tidak diubah). Batas waktu 10 menit untuk TTS dan 20 menit untuk render. Provider diatur lewat `voice` di `config/project.json`.
- **Subtitle** dari teks narasi naskah, dipotong menjadi frasa pendek dan dibagi menurut panjang audio tiap scene. **Waktunya perkiraan**, bukan timestamp per kata: tidak ada provider TTS di sini yang memberi timestamp. Subtitle dibakar ke video dan menggantikan bar caption per poin; `production.subtitles: false` mematikannya.
- **Gaya.** Bawaan: `whiteboard`, `animation-presenter`, `code-explainer`, `minimalist`. Gaya kustom: `"styleId": "custom:<nama>"` dengan `config/styles/<nama>.json` (`base` = tata letak bawaan, `theme` = font, warna, ukuran; contoh `whiteboard-dark.json`). Tata letak baru tetap butuh komponen di `src/styles/`. `npm run config:check` memeriksa manifest.
- **Aset gambar** dari `public/assets/library.json`: tiap entri wajib punya `keywords`, `license`, `source`. Gambar dipilih dengan kecocokan kata kunci pada teks layar dan deskripsi visual, satu gambar sekali per video. Scene tanpa kecocokan tampil **tanpa gambar** (bukan kotak abu-abu) dan dicatat di `metadata.json` (`scenesWithoutImage`). Hasil video sebagus perpustakaan asetnya; aplikasi tidak mengunduh atau membuat gambar. Hanya aset orisinal atau berlisensi.
- **Musik, efek, volume** (`production` di config): `narrationVolume` (0-1), `music` (`file`, `volume`, `duckTo`, **`license` wajib**) yang diulang dan diturunkan saat narasi berbunyi, `sceneSfx` (bunyi di awal tiap scene). File di bawah `public/`. Tidak ada musik yang disertakan; file yang diatur tetapi hilang membuat render gagal.
- **Belum memengaruhi video:** `visual` (deskripsi visual) dan `hook.alternatives` dari naskah disimpan, tidak dirender (tercatat di `metadata.json` → `notRendered`).
- Pemeriksaan hasil: resolusi, FPS, durasi (±0,5 detik dari linimasa), dan adanya jalur audio. Hasil yang tidak cocok ditandai gagal. Level audio, kejelasan, dan klaim baru diperiksa di Fase 5.
- Font whiteboard (Comic Neue, SIL OFL) disertakan di `public/fonts/`, jadi tampilannya tidak lagi bergantung pada font mesin.

## Review dan persetujuan
Setiap render berstatus review `pending` sampai Anda memutuskan. **Tidak ada yang bisa dipublikasikan sebelum disetujui**, dan persetujuan batal bila apa pun yang dicakupnya berubah.

```bash
npm run studio -- review run 4          # preview, pemeriksaan otomatis, lembar review
# buka workspace/renders/<...>/review.html (preview.mp4 + hasil pemeriksaan), dengarkan dan tonton
npm run studio -- review approve 4 --ai-disclosure yes --manual-checked --accept-warnings --note "siap"
npm run studio -- review revise 4 --note "hook kurang kuat"     # atau: review reject 4 / review revoke 4
npm run studio -- review show 4
npm run studio -- review publishable 4  # boleh dipublikasikan? (keluar dengan kode 1 bila tidak)
```
- **Pemeriksaan otomatis** (terhadap file sebenarnya): kelengkapan file, keutuhan video (hash), ide dan naskah masih yang disetujui, caption dan hashtag, resolusi/FPS, durasi dalam batas kanal, jalur dan level audio, subtitle, thumbnail, rujukan sumber ada, angka performa tanpa dukungan sumber, angka tanpa sumber, lisensi aset, scene tanpa gambar. Hasil: `lulus`, `peringatan` (baca dulu), `gagal` (memblokir persetujuan), `manual`.
- **Butir manual** (hanya manusia yang bisa menilai): pelafalan dan kejelasan suara, teks terbaca dan tidak terpotong, kebenaran fakta terhadap sumber, hak pakai aset, caption dan kebijakan platform. Persetujuan butuh `--manual-checked`.
- **Peringatan `edge-tts`:** layanan Microsoft tidak resmi, hak komersial tidak jelas. Selalu muncul bila `edge` dipakai.
- **Persetujuan eksplisit:** `--ai-disclosure yes|no` wajib dipilih (tidak ada nilai bawaan); `--accept-warnings` wajib bila ada peringatan. Pilihan disimpan bersama persetujuan. Aplikasi belum memakainya; penerapan per platform di Fase 6.
- **Terikat hash:** persetujuan mencatat hash file video, hash caption+hashtag, dan hash naskah. Gerbang (`requirePublishable`, `core/review/gate.ts`) memeriksa ulang semuanya pada saat publikasi: video diganti, caption diubah, ide disunting, naskah digantikan versi baru, persetujuan dicabut, atau render dibuat ulang (`--force`) → ditolak. Fase 6 hanya boleh mengambil video lewat gerbang ini.
- **Revisi:** `review revise` mencabut persetujuan dan menutup render itu. Perbaiki naskah (`script new <ide> --feedback "..."` lalu setujui), buat render baru; render baru direview dari awal. Riwayat (`review show`) dan persetujuan lama tidak dihapus.
- **Batas pemeriksaan:** level audio adalah RMS dan puncak (bukan LUFS) yang diukur dari audio hasil decode; pemeriksaan angka performa berbasis pola dan tidak menangkap klaim samar; lisensi hanya diperiksa **tercatat**, bukan benar; kualitas suara dan visual tidak dinilai otomatis.

## Publikasi (YouTube)

**Status: kode selesai, BELUM diuji dengan akun YouTube nyata.** Pengujian otomatis memakai server YouTube tiruan lokal; itu membuktikan penanganan protokol kita, bukan bahwa YouTube menerimanya. `verifiedWithRealAccount` di `publish capabilities` tetap `false` sampai unggahan uji nyata berhasil.

Prasyarat (sekali): di Google Cloud Console buat proyek, aktifkan **YouTube Data API v3**, buat layar persetujuan OAuth (tambahkan akun Anda sebagai pengguna uji), lalu buat klien OAuth jenis **Desktop app**. Isi `YOUTUBE_CLIENT_ID` (dan `YOUTUBE_CLIENT_SECRET` bila ada) di `.env`, tambahkan akun di `config/project.json` (`accounts`: `id`, `platform: "youtube"`, `handle`), lalu:

```bash
npm run studio -- publish keygen        # tempel TOKEN_ENCRYPTION_KEY ke .env
npm run studio -- publish login <idAkun>   # buka alamat yang tercetak; token disimpan terenkripsi
npm run studio -- publish run <idRender> --account <idAkun> --privacy private --made-for-kids no
npm run studio -- publish list | show <id> | resume <id> | retry <id> | resolve <id> ... | logout <idAkun>
```
- Render harus sudah disetujui (`requirePublishable`, diperiksa ulang tepat sebelum mengirim). `--privacy` dan `--made-for-kids` wajib dan tanpa nilai bawaan; `public` butuh `--confirm-public`; akun yang belum pernah berhasil menerbitkan harus mulai dengan `private`. Label AI diambil dari pilihan saat persetujuan (`containsSyntheticMedia`).
- **Pencegahan duplikasi:** satu publikasi per (render, akun), dijamin database (`UNIQUE`). Alamat sesi unggah disimpan **sebelum** byte pertama dikirim. Setelah terputus, sesi yang sama ditanya dulu (`Content-Range: bytes */TOTAL`): unggahan yang sudah selesai dijawab dengan hasil aslinya, jadi video dipulihkan, bukan diunggah ulang. Bila sesi kedaluwarsa (404), hasilnya `unknown`: tidak ada yang dikirim lagi sampai Anda memeriksa channel dan memutuskan lewat `publish resolve` (`--video-id` dan `--video-url`, atau `--not-published`). Penolakan platform menjadi `failed` dan hanya diulang lewat `publish retry`.
- ID dan URL video disimpan di tabel `publications`, beserta privasi yang dikembalikan YouTube (selisih dari yang diminta dicatat).
- Hal yang tidak diverifikasi: apakah proyek baru yang belum diaudit boleh mengunggah publik (dokumentasi saat ini mengatakan boleh, tetapi tidak diuji); masa berlaku refresh token untuk aplikasi berstatus Testing; kapan YouTube menampilkan video sebagai Short. Penjadwalan (`publishAt`) belum dipakai.
- Mencabut token (`publish logout`) menurut dokumentasi Google mencabut izin untuk seluruh proyek OAuth, bukan hanya klien ini.

## Jadwal dan analytics

Penjadwal adalah **proses Node biasa**, tidak bergantung pada Claude Code atau sesi terminal apa pun:

```bash
npm run scheduler            # jalan terus: antrekan yang jatuh tempo, jalankan, pulihkan, ambil metrik
npm run scheduler -- --once  # satu putaran lalu keluar
```
Sebagai layanan: salin `deploy/reels-scheduler.service` (petunjuk di dalamnya; `systemctl --user enable --now reels-scheduler` dan `loginctl enable-linger`). **Komputer harus menyala pada waktu terbit**; aplikasi tidak menjadwalkan di sisi YouTube.

```bash
npm run studio -- schedule add <idRender> --account <id> --at "2026-12-10 19:00" --privacy private --made-for-kids no
npm run studio -- schedule add <idRender> --account <id> --next-slot --privacy private --made-for-kids no
npm run studio -- schedule calendar [--days 14] | list | tick | cancel <id> | reschedule <id> --at "..."
```
- **Zona waktu:** `config.schedule.timezone` (nama IANA). Waktu dimasukkan dan ditampilkan dalam zona itu, disimpan sebagai UTC. Slot mingguan (`schedule.slots`) mengikuti jam lokal melewati perubahan DST. Jam yang tidak ada karena DST ditolak; jam yang terjadi dua kali memakai kemunculan pertama dan diberi catatan.
- **Antrean:** entri jadwal yang jatuh tempo menjadi job `schedule.run` (kunci unik per entri dan percobaan, jadi tidak ganda). Persetujuan dan pilihan publikasi diperiksa saat dijadwalkan **dan** lagi tepat sebelum terbit; persetujuan yang dicabut atau video yang berubah menghentikan terbit.
- **Retry berbatas:** hanya kegagalan sementara (jaringan, 5xx) yang diulang, dengan jeda 5 menit yang menggandakan diri sampai 2 jam, maksimal `schedule.maxAttempts` (bawaan 4). Penolakan platform, persetujuan yang hilang, dan hasil `unknown` **tidak** diulang: entri menjadi `failed` dan menunggu keputusan Anda. Percobaan ulang melanjutkan sesi unggah yang sama, jadi tidak membuat video ganda.
- **Pemulihan setelah restart:** semuanya ada di SQLite. Job yang terputus diambil lagi setelah lease habis; entri yang tersangkut `running` dikembalikan ke aturan retry. Entri yang waktunya terlewat lebih dari `schedule.graceMinutes` (bawaan 120) karena komputer mati ditandai `missed` dan **tidak dikirim terlambat sendiri**; jadwalkan ulang dengan `schedule reschedule`.
- **Analytics:** hanya angka yang benar-benar dikembalikan YouTube lewat `videos.list part=statistics` (`viewCount`, `likeCount`, `commentCount`), lengkap dengan waktu pengambilan dan snapshot sebelumnya. Field yang tidak dikembalikan tidak ditampilkan; tidak ada estimasi, rasio, atau perkiraan. `videos.list` butuh scope `youtube.readonly` (bukan `youtube.upload`), jadi login ulang sekali dengan `publish login <idAkun> --analytics`; tanpa itu laporan menyatakan data tidak tersedia. Pengambilan paling sering tiap 6 jam per video (1 unit kuota). Tidak didokumentasikan: seberapa segar angka itu, dan apakah statistik video privat dikembalikan; keduanya belum diuji di akun nyata. YouTube Analytics API (retensi, demografi, dll.) tidak dipakai.

## Preview
```bash
npm run dev
```
Remotion Studio lists these compositions:

| Composition | Style | Source |
|---|---|---|
| `ReelsVideo` | whatever `style` says | `content/default.json` |
| `DockerWhiteboard` | `whiteboard` | Docker example |
| `DockerPresenter` | `animation-presenter` | Docker example |
| `DockerCode` | `code-explainer` | Docker example |

## Render
```bash
npm run render:whiteboard   # out/docker-whiteboard.mp4
npm run render:presenter    # out/docker-presenter.mp4
npm run render:code         # out/docker-code.mp4
npm run render:all          # all three
npm run render              # out/reel.mp4 using content/default.json as-is
npm run still               # one PNG per example style in out/
```

## Selecting a style
Set `style` in your content file to `whiteboard`, `animation-presenter`, or `code-explainer`:

```bash
# edit "style" in content/default.json, then:
npm run render

# or override on the command line (merged over default.json)
npx remotion render src/index.ts ReelsVideo out/x.mp4 --props='{"style":"code-explainer"}'

# or use your own content file
npx remotion render src/index.ts ReelsVideo out/x.mp4 --props=path/to/content.json
```
An unknown style or invalid content fails fast with a readable error.

## Content schema
All styles read the same file (`content/default.json`):

| field | meaning |
|---|---|
| `style` | one of the three style ids |
| `title`, `subtitle` | intro scene |
| `introImage` | optional image for the intro |
| `points[]` | one scene each: `text` (required), `caption`, `image`, `code`, `codeTitle` |
| `outro` | closing text |
| `durationSeconds` | total length; intro and outro get 4 s each, points share the rest |
| `theme` | optional overrides, see below |

Each style uses what it needs: `image` for whiteboard and presenter, `code` for code-explainer (which falls back to `image`). `caption` appears as a bar near the bottom, above the Reels UI zone, in every style.

## Suara (text-to-speech)
Pilih penyedia di `voice` pada file konten. Bawaannya `none` (tanpa narasi).

```json
"voice": { "provider": "edge", "voice": "id-ID-ArdiNeural", "rate": 1 }
```

```bash
npm run render:voice                      # pakai pengaturan di content/default.json -> out/reel-voice.mp4
npm run voice -- --provider edge          # coba penyedia lain tanpa mengedit file
npm run voice -- --content konten.json    # file konten sendiri
npx remotion render src/index.ts ReelsVideo out/x.mp4 --props=content/voiced.json
```

| provider | biaya | `voice` bawaan | catatan |
|---|---|---|---|
| `edge` | gratis | `id-ID-GadisNeural` (pria: `id-ID-ArdiNeural`) | Online. Memakai layanan Microsoft Edge secara tidak resmi: bisa berhenti kapan saja dan hak pakai komersialnya tidak jelas. |
| `elevenlabs` | berbayar | wajib diisi (voice ID) | `model` bawaan `eleven_multilingual_v2`. Perlu `ELEVENLABS_API_KEY`. |
| `google` | berbayar | `id-ID-Standard-A` | Perlu `GOOGLE_TTS_ACCESS_TOKEN` atau `GOOGLE_TTS_API_KEY`. |

Cek ketentuan lisensi penyedia sebelum memublikasikan. Provider online mengirim teks narasi ke layanan mereka.

**Pemasangan penyedia gratis**
```bash
python3 -m venv .venv && .venv/bin/pip install edge-tts
```
Lalu salin `.env.example` ke `.env` dan aktifkan baris `EDGE_TTS_BIN`. Kunci API juga diisi di `.env`.

**Perilaku**
- Teks yang dibacakan: judul + subjudul, `text` tiap poin, dan `outro`. Ganti dengan `introNarration`, `points[].narration`, `outroNarration`.
- Scene diperpanjang bila narasinya lebih lama, jadi total video bisa melebihi `durationSeconds`.
- Audio disimpan di `public/voiceover/` dan dipakai ulang bila teks serta pengaturan sama.
- `content/voiced.json` adalah hasil generate: jalankan `npm run voice` lagi setelah mengubah konten.
- `rate`: 0.7 - 1.2.

## Customising look and feel
Each style has defaults in `src/lib/theme.ts`; override any part per video with `theme`:

```json
"theme": {
  "fontFamily": "Georgia, serif",
  "speed": 1.5,
  "transition": "slide",
  "colors": { "accent": "#7048E8", "background": "#FFF9DB" },
  "layout": { "titleSize": 96, "captionSize": 52, "captionBottom": 360 }
}
```
- `speed` — animation speed multiplier (2 = twice as fast)
- `transition` — `fade`, `slide`, or `none`
- `colors` — `background surface text muted accent secondary highlight captionBg captionText`
- `layout` — `padding titleSize textSize captionSize captionBottom`
- `fontFamily`, `codeFontFamily` — use fonts installed on the machine

## Replacing assets
1. Put image files (PNG, JPG, SVG, WebP) in `public/assets/`.
2. Reference them relative to `public/`: `"image": "assets/my-diagram.png"`.
3. A point with no `image`, or one whose file can't be loaded, shows a neutral placeholder instead of failing.

The bundled `container.svg` and `laptop.svg` are original illustrations; the presenter character is an original SVG. Use only assets you have the right to use.

## Adding a style
Create a `StyleDefinition` (`Background`, `Intro`, `Point`, `Outro`) in `src/styles/`, register it in `src/styles/index.ts`, add its id to `STYLE_IDS` in `src/lib/content.ts` and a preset in `src/lib/theme.ts`. Transitions, captions, and timing come from `StyledVideo`.

## Checks
```bash
npm run typecheck
npm test              # unit dan integrasi cepat
npm run test:render   # render sungguhan (lambat)
```

## Structure
`core/` (konfigurasi, log) · `db/` (SQLite, migrasi, antrean) · `config/` · `scripts/` (setup, TTS) · `tests/`

`src/lib` (schema, theme, timeline, code tokenizer) · `src/components` (AnimatedText, ImageSlot, Caption, SceneTransition, CodeWindow, PresenterAvatar, HandUnderline, StyledVideo) · `src/styles` (one file per style) · `src/ReelsVideo.tsx` · `src/Root.tsx`
