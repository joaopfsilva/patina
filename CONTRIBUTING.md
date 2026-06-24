# Contributing to Patina

Thanks for your interest in improving Patina! This guide covers how to set up
the project, the conventions we follow, and how to get a change merged.

Patina is a Lightroom/Capture One-style RAW photo editor that ships from **one
codebase** as both a static **web app** and a native **macOS app** (Tauri).
Before diving in, skim the [README](README.md) and
[.claude/ARCHITECTURE.md](.claude/ARCHITECTURE.md) — the latter explains how a
photo flows through decode → edit → render → encode → export.

## Ways to contribute

- **Report a bug** — open an issue using the Bug report template. For rendering
  bugs, please include your **browser, OS, and whether WebGL2 is available**
  (visit `chrome://gpu` or `about:support`), since the pipeline depends on
  WebGL2 float render targets.
- **Suggest a feature** — open an issue using the Feature request template.
- **Send a pull request** — see the workflow below. For anything non-trivial,
  please open an issue first so we can agree on the approach before you build.

## Prerequisites

- **Node.js 20+** and **pnpm** — run `corepack enable` to get pnpm (an `.nvmrc`
  pins the Node major version).
- A **WebGL2-capable browser** for the web app.
- **Native macOS build only:** [Rust](https://rustup.rs) and the Xcode
  command-line tools (`xcode-select --install`).

## Getting started

```bash
pnpm install
pnpm dev          # web dev server -> http://localhost:5173
pnpm tauri:dev    # native macOS window (same UI)
```

The app launches with six generated sample photos, so every tool works
immediately — no files needed.

## Definition of done

A change is ready to submit when these are green:

```bash
pnpm lint         # ESLint
pnpm format:check # Prettier (run `pnpm format` to fix)
pnpm typecheck    # tsc --noEmit
pnpm test         # vitest
pnpm build        # web production build
```

Please also make sure the **web build is unaffected by native-only changes** —
Tauri APIs are lazy-imported behind `isTauri()` so the web bundle never loads
them. CI runs all of the above on every pull request, plus `cargo fmt --check`
and `cargo check` for changes under `src-tauri/`.

## Conventions & gotchas

- **Editing is non-destructive.** Change normalized `EditState` params, never
  pixels. `setEdits` = live; `commit` = a history snapshot (deep-cloned).
- **GLSL ES 1.0** cannot index a uniform array by a function parameter — only a
  constant-bound loop index. `PhotoCanvas` has no error boundary, so a shader
  compile error blanks the whole app; compile the shader manually to debug.
- **Native RAW** edits a downscaled proxy; export re-decodes full-res from
  `Photo.source`.
- **Keep the docs in sync.** If you touch the decode/encode path, the render
  pipeline, the import/export flow, or the data model, update the matching
  section of [.claude/ARCHITECTURE.md](.claude/ARCHITECTURE.md), and append a
  short "why" entry to [.claude/JOURNAL.md](.claude/JOURNAL.md).

## Pull request workflow

1. **Fork** the repo and create a feature branch off `main`
   (e.g. `feat/brush-masking` or `fix/crop-mask-coords`).
2. Make your change with focused commits and clear messages.
3. Run `pnpm typecheck` and `pnpm test` locally — both must pass.
4. Open a PR against `main`, fill out the PR template, and link any related
   issue. `main` is protected: every change lands through a reviewed PR, so a
   maintainer will review before merge.
5. Address review feedback by pushing follow-up commits to the same branch.

Keep PRs small and single-purpose where you can — they're far easier to review
and merge.

## A note on AI-agent files (`.claude/`)

This repo ships its docs and AI-agent instructions in `.claude/`
(`CLAUDE.md`, `JOURNAL.md`, `ARCHITECTURE.md`). These files can influence how an
AI coding assistant behaves, so changes to them are treated as security-relevant
and require maintainer review (see [`.github/CODEOWNERS`](.github/CODEOWNERS)).
Please don't add instructions that tell an agent to run external commands, fetch
remote scripts, or exfiltrate data. Documentation edits (clarifying how the code
works) are very welcome.

## Reporting security issues

Please **do not** open a public issue for security vulnerabilities. See
[SECURITY.md](SECURITY.md) for how to report privately.

## License

By contributing, you agree that your contributions are licensed under the
project's [MIT License](LICENSE).
