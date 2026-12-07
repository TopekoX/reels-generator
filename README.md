# Reels Generator — AI Content Studio (template)

Template repository: satu clone untuk satu kanal konten. Yang **sudah ada**: pembuat video vertikal (1080×1920, 30 FPS) dengan tiga gaya dan narasi TTS, serta fondasi proyek (konfigurasi, database, antrean job, log). Yang **belum ada**: dashboard, worker, riset, penulisan naskah, QC, publikasi, jadwal, analitik. Lihat [roadmap](docs/IMPLEMENTATION_ROADMAP.md).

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
