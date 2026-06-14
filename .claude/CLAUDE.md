# CLAUDE.md — project guide for AI agents

A Lightroom/Capture One-style RAW photo editor. Ships from **one codebase** as
a **web app** (static, VPS-hosted — `deploy/`) and a **native macOS app**
(Tauri — `src-tauri/`). React + TypeScript + WebGL on the front; Rust + libraw
for native RAW decode.

## ⚠️ Required documentation (do this every task)

1. **`.claude/JOURNAL.md`** — append an entry for every substantive task:
   the decision, alternatives considered, and any bottleneck or research
   finding. This is the "why". Record dead ends too.
2. **`.claude/ARCHITECTURE.md`** — keep it in sync. If you touch the
   decode/encode path, the render pipeline/shader stages, the import or export
   flow, or the data model, update the matching section in the same task.

These are not optional. A change that alters behavior without updating these
docs is incomplete.

## Where to read first
- [ARCHITECTURE.md](ARCHITECTURE.md) — how a photo flows: decode → edit →
  render → encode → export, and the file map.
- [JOURNAL.md](JOURNAL.md) — why things are the way they are.
- [plans/16-bit-pipeline.md](plans/16-bit-pipeline.md) — the active roadmap
  (true 16-bit float pipeline, export formats, tiling).
- [v2/color-checker.md](v2/color-checker.md) — deferred custom-profiling idea.

## Commands
```bash
pnpm dev          # web dev server (http://localhost:5173)
pnpm tauri:dev    # native macOS window (same UI)
pnpm test         # vitest
pnpm typecheck    # tsc --noEmit
pnpm build        # web production build -> dist/
pnpm tauri:build  # native .app (+ .dmg; the .dmg step needs a desktop session)
# native RAW decode test (needs public/sample-xt2.raf, gitignored):
cargo test --manifest-path src-tauri/Cargo.toml --release -- --nocapture
```

## Conventions & gotchas
- **Definition of done:** `pnpm typecheck` + `pnpm test` green, and the web
  build unaffected by native-only changes (Tauri APIs lazy-imported behind
  `isTauri()`).
- **Editing is non-destructive** — change normalized `EditState` params, never
  pixels. `setEdits` = live; `commit` = history snapshot (deep-cloned).
- **GLSL ES 1.0**: cannot index a uniform array by a function parameter — only a
  constant-bound loop index. `PhotoCanvas` has no error boundary, so a shader
  compile error blanks the whole app; manually compile the shader to debug.
- **Native RAW** uses a downscaled **proxy** for editing; `Photo.source` holds
  the path so export re-decodes full-res. The crate lib name is `libraw_sys`.
- **Verify before claiming**: prefer the preview tools / `cargo test` for
  evidence. The native GUI window can't be driven headlessly — say so honestly.
- Don't put backticks in `git commit -m "..."` (zsh evaluates them); use a heredoc.
