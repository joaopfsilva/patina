# Contributing to Patina

Thanks for your interest in Patina! This is a RAW photo editor that ships from
one codebase as a web app and a native macOS app (Tauri). Contributions —
issues, fixes, features, docs — are welcome.

## Getting set up

**Prerequisites**

- **Node.js 20+** and **pnpm** (`corepack enable` installs pnpm).
- For the native macOS app only: **Rust** ([rustup](https://rustup.rs)) and the
  Xcode command-line tools (`xcode-select --install`).
- A **WebGL2-capable** browser (recent Chrome, Edge, Firefox, or Safari).

```bash
pnpm install
pnpm dev          # web app at http://localhost:5173
pnpm tauri:dev    # native macOS window (same UI)
```

The app launches with six generated sample photos, so you can work on every
feature without supplying any files.

## Before you open a pull request

Run the same checks CI runs — all must pass:

```bash
pnpm lint         # ESLint
pnpm typecheck    # tsc --noEmit
pnpm test         # vitest
pnpm build        # production web build
pnpm format       # apply Prettier (or `pnpm format:check`)
```

For changes to the native Rust code (`src-tauri/`):

```bash
cargo fmt --manifest-path src-tauri/Cargo.toml
cargo check --manifest-path src-tauri/Cargo.toml
```

## Guidelines

- **Read [.claude/ARCHITECTURE.md](.claude/ARCHITECTURE.md) first** — it explains
  how a photo flows decode → edit → render → encode → export, and the file map.
- **Editing is non-destructive.** Change normalized `EditState` parameters, never
  pixels. `setEdits` is live; `commit` pushes a history snapshot.
- **Keep the web bundle clean.** Native-only (Tauri) APIs are lazy-imported
  behind `isTauri()` in `src/platform/` so the web build never loads them.
- **Add tests** for new logic (`*.test.ts`, run by vitest).
- **Match the surrounding style** — Prettier + ESLint enforce it (no semicolons,
  single quotes, 2-space indent).
- **Commit messages** follow a short, imperative, conventional style
  (`feat:`, `fix:`, `docs:`, `chore:`, …) and explain the *why*.

## Reporting bugs & proposing features

Use the issue templates. For bugs, include your OS, browser (and version), and
whether it's the web or native build. For security issues, see
[SECURITY.md](SECURITY.md) — please don't open a public issue.

By contributing, you agree your work is licensed under the project's
[MIT license](LICENSE).
