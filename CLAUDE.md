# Reels Generator

AI Content Studio, a template repository (one clone = one channel). Today: a vertical (1080×1920, 30 FPS) video generator with TTS, plus the project foundation. React + TypeScript + Remotion.

Plan and decisions: `docs/ARCHITECTURE.md`, `docs/IMPLEMENTATION_ROADMAP.md`, `docs/TTS_PRESERVATION.md`.

## Commands
- `npm run dev` — Remotion Studio preview
- `npm run render:whiteboard|presenter|code|all` — render the Docker examples to `out/`
- `npm run render` — render `content/default.json` with its own `style`
- `npm run voice` / `npm run render:voice` — TTS narration (`scripts/voiceover.mjs`, providers in `scripts/voice/`)
- `npm run setup` / `npm run config:check` / `npm run db:migrate` — local files, config validation, database
- `npm run studio -- <group> <action>` (research, competitor, video) / `npm run worker`
- `npm run typecheck` / `npm test` — must pass before claiming work is done
- `npm run test:render` — real renders; run after touching `src/`, TTS or dependencies

## Layout
- `core/` — config schema, paths, redacting logger, `research/` (engine, verification, report)
- `db/` — SQLite migrations and repositories; `adapters/` — LLM provider (Claude), document reader
- `worker/` — job processing; `cli/` — `studio` commands
- `config/project.example.json` — channel profile (`config/project.json` is local)
- `content/default.json` — shared content schema (`style`, title, points, outro, `theme` overrides)
- `src/lib/` — schema + validation, theme presets/`resolveTheme`, `buildTimeline`, code tokenizer (pure, unit-tested)
- `src/components/` — reusable pieces; `StyledVideo` runs scenes, transitions, captions
- `src/styles/` — one `StyleDefinition` per style (whiteboard, animation-presenter, code-explainer)
- `public/assets/` — local images; missing images fall back to a placeholder

## Rules
- Implement one roadmap phase at a time and stop for approval. Keep dependencies minimal.
- Follow `docs/TTS_PRESERVATION.md`; do not rewrite or duplicate the TTS module.
- Research: sources come only from tool results; never add fields or text that estimate competitor metrics. Tests never call a paid API.
- No niche, account, or credential in code; `core/` must not know any niche.
- Publishing never runs without user approval.
- `core/` and `db/` run directly in Node: import with `.ts` extensions, no enums or namespaces.
- Remotion packages are pinned to one exact version; keep them in sync.
- Only original or properly licensed assets; no copyrighted characters.
- Content language comes from project config; the current example content and renderer text are Indonesian.
- `out/` is generated and git-ignored.
- Drive animations from `useAnimFrame(theme)` so `theme.speed` applies; keep text clear of the caption (`safeBottom`).
