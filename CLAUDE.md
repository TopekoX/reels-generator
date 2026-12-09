# Reels Generator

AI Content Studio, a template repository (one clone = one channel). Today: a vertical (1080×1920, 30 FPS) video generator with TTS, plus the project foundation. React + TypeScript + Remotion.

Plan and decisions: `docs/ARCHITECTURE.md`, `docs/IMPLEMENTATION_ROADMAP.md`, `docs/TTS_PRESERVATION.md`.

## Commands
- `npm run dev` — Remotion Studio preview
- `npm run render:whiteboard|presenter|code|all` — render the Docker examples to `out/`
- `npm run render` — render `content/default.json` with its own `style`
- `npm run voice` / `npm run render:voice` — TTS narration (`scripts/voiceover.mjs`, providers in `scripts/voice/`)
- `npm run setup` / `npm run config:check` / `npm run db:migrate` — local files, config validation, database
- `npm run studio -- <group> <action>` (research, competitor, video, idea, brief, script, render, review, publish, schedule, analytics) / `npm run worker` / `npm run scheduler` (standalone daemon)
- `npm run typecheck` / `npm test` — must pass before claiming work is done
- `npm run test:render` — real renders; run after touching `src/`, TTS or dependencies

## Layout
- `core/` — config schema, paths, redacting logger, `research/` (engine, verification, report), `planning/` (ideas, brief, script/storyboard, approval gate), `production/` (storyboard→content, style manifests, assets, subtitles, render pipeline), `review/` (QC checks, review sheet, approval, publication gate), `publishing/` (metadata, one-publication-per-render-and-account, resume), `scheduling/` (timezone math, calendar, tick/retry/recovery), `analytics/` (platform-returned metrics only)
- `db/` — SQLite migrations and repositories; `adapters/` — `publish/<platform>/` (separate per platform), LLM provider (Claude), document reader, `audio/` (runs the TTS CLI), `render/` (Remotion CLI)
- `worker/` — job processing; `cli/` — `studio` commands
- `config/project.example.json` — channel profile (`config/project.json` is local)
- `content/default.json` — shared content schema (`style`, title, points, outro, `theme` overrides)
- `src/lib/` — schema + validation, theme presets/`resolveTheme`, `buildTimeline`, code tokenizer (pure, unit-tested)
- `src/components/` — reusable pieces; `StyledVideo` runs scenes, transitions, captions
- `src/styles/` — one `StyleDefinition` per style (whiteboard, animation-presenter, code-explainer, minimalist); `config/styles/*.json` — theme-only custom styles
- `public/assets/library.json` — licensed images with keywords; `public/fonts/` — bundled OFL fonts
- `public/assets/` — local images; missing images fall back to a placeholder

## Rules
- Implement one roadmap phase at a time and stop for approval. Keep dependencies minimal.
- Follow `docs/TTS_PRESERVATION.md`; do not rewrite or duplicate the TTS module. The pipeline runs `scripts/voiceover.mjs` as a process; never import or edit it for production needs.
- The pipeline renders the neutral `Reel` composition, not `ReelsVideo` (see roadmap, phase 4). `core/production/timeline.ts` mirrors `src/lib/timeline.ts`; change both together.
- Music and sound effects need a stated license in config; images need one in `library.json`.
- Research: sources come only from tool results; never add fields or text that estimate competitor metrics. Tests never call a paid API.
- No niche, account, or credential in code; `core/` must not know any niche.
- Publishing never runs without user approval. Production reads a script only through `requireApprovedPlan` (`core/planning/gate.ts`); publishing code gets a video only through `requirePublishable` (`core/review/gate.ts`), which re-checks the approval hashes. Never claim a platform integration works until an authorized-account upload has confirmed it (`verifiedWithRealAccount`). A publication is never re-sent when its outcome is `unknown`; upload sessions are saved before bytes are sent. Scheduled entries are never sent late after the grace period; only temporary failures retry. Analytics store only fields the platform returned; never estimate or derive.
- `core/` and `db/` run directly in Node: import with `.ts` extensions, no enums or namespaces.
- Remotion packages are pinned to one exact version; keep them in sync.
- Only original or properly licensed assets; no copyrighted characters.
- Content language comes from project config; the current example content and renderer text are Indonesian.
- `out/` is generated and git-ignored.
- Drive animations from `useAnimFrame(theme)` so `theme.speed` applies; keep text clear of the caption (`safeBottom`).
