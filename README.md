# Patina

Patina is a Lightroom/Capture One-style RAW photo editor that runs entirely
client-side — including real RAW decoding of Fujifilm `.RAF` files via LibRaw.
It ships as **two targets from one codebase**:

1. **Web** — a static site you can host on a VPS (or any static host). See [deploy/README.md](deploy/README.md).
2. **Native macOS app** — the same app wrapped in a [Tauri](https://tauri.app) shell (`src-tauri/`), with native file dialogs.

![Stack](https://img.shields.io/badge/stack-Vite%20%2B%20React%20%2B%20TypeScript%20%2B%20WebGL2%20%2B%20Tauri-2d8ceb)
[![CI](https://github.com/joaopfsilva/patina/actions/workflows/ci.yml/badge.svg)](https://github.com/joaopfsilva/patina/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Contributor Covenant](https://img.shields.io/badge/code%20of%20conduct-Contributor%20Covenant-ff69b4.svg)](CODE_OF_CONDUCT.md)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

**Get running in one command:** `./scripts/setup.sh --run` → [Quick start](#quick-start).
Want to contribute? See [CONTRIBUTING.md](CONTRIBUTING.md).

## Screenshots

| Library | Develop |
|---|---|
| ![Library — thumbnail grid, catalog, histogram, metadata](docs/library.png) | ![Develop — golden-hour edit with sliders, tone curve, histogram](docs/develop.png) |

On-canvas local-adjustment masks (radial / linear), color grading, profiles, and
the 16-bit WebGL2 pipeline:

![Masking — a radial mask overlay on the develop canvas](docs/masking.png)

## Requirements

- **Node.js 20+** and **pnpm** — run `corepack enable` to get pnpm.
- A **WebGL2-capable browser** (recent Chrome, Edge, Firefox, or Safari). The
  16-bit-float render pipeline needs WebGL2 with float render targets; the app
  shows a clear error otherwise.
- **Native macOS build only:** [Rust](https://rustup.rs) and Xcode
  command-line tools (`xcode-select --install`).

No setup beyond install — the app launches with **six generated sample photos**,
so every tool works immediately, no files needed.

## Quick start

The fastest path from a fresh clone — one script that checks your tools,
installs all dependencies, and (optionally) runs or builds the app:

```bash
git clone https://github.com/joaopfsilva/patina.git
cd patina
./scripts/setup.sh --run        # install everything, then open the web app
```

`scripts/setup.sh` verifies Node 20+, enables `pnpm` (via corepack), and runs
`pnpm install`. Flags (combinable):

| Command | What it does |
|---|---|
| `./scripts/setup.sh` | Install dependencies, then print the next steps |
| `./scripts/setup.sh --run` | Install, then start the web dev server (http://localhost:5173) |
| `./scripts/setup.sh --build` | Install, then build the static web bundle into `dist/` |
| `./scripts/setup.sh --native` | Also set up the native macOS toolchain (Rust + Xcode CLI tools) |
| `./scripts/setup.sh --native --build` | Set up native, then build the `.app` / `.dmg` |

> The script doesn't install Node itself (too many setups to do safely) — if
> Node is missing or too old it tells you how to fix it. With [nvm](https://github.com/nvm-sh/nvm)
> installed, `nvm install` picks up the version from `.nvmrc`.

## Run (manual)

If you'd rather run the steps yourself:

```bash
pnpm install
pnpm dev          # web, http://localhost:5173
pnpm tauri:dev    # native macOS window (same UI)
```

```bash
pnpm test         # unit tests (vitest)
pnpm typecheck    # tsc --noEmit
pnpm build        # web production build -> dist/
pnpm tauri:build  # native app bundle -> src-tauri/target/release/bundle/ (.app + .dmg)
```

> The native build needs Rust (`rustup`) and Xcode command-line tools. A `.dmg`
> that opens without a Gatekeeper warning also needs an Apple Developer ID for
> signing + notarization.
>
> `tauri:build` produces `Patina.app` (Apple Silicon, ~26 MB) and a `.dmg`.
> The `.dmg` step uses AppleScript to lay out the disk-image window, so it needs
> a desktop session — if it fails (e.g. over SSH/CI), the `.app` is still at
> `src-tauri/target/release/bundle/macos/Patina.app`, or build just the app
> with `pnpm tauri build --bundles app`.

## Two targets, one codebase

The web and native builds share **all** of `src/`. The only platform-specific
code lives behind a thin seam in [src/platform/](src/platform/) — file open/save
(browser APIs on web, native dialogs under Tauri), detected at runtime via
`isTauri()`. Tauri packages are imported lazily inside those guards, so the web
bundle never loads them.

**Heavy images on native (100 MP / 100 MB+).** The native app decodes RAW with
libraw (vendored + statically compiled in Rust — no system dependency, handles
*compressed* Fujifilm X-Trans and the rest). On import it uses libraw's
half-size mode to produce a screen-sized **editing proxy** so opening a file and
starting to edit is fast and memory stays bounded regardless of sensor size; on
export it re-decodes the **full resolution** through the same WebGL pipeline.

Measured on a 24 MP Fuji X-T2 compressed RAF (Apple Silicon):

| path | native (libraw) | previous (WASM) |
|------|-----------------|-----------------|
| open to edit (proxy) | **~1.3 s** | ~18 s |
| full-resolution export | ~14 s (full X-Trans demosaic) | n/a |

Tiled export (independent 2048-px tiles assembled in Rust) handles 100 MP+
without ever holding the whole result on the GPU. Still to do: native EXIF
(ISO/shutter/aperture) in the metadata panel, caching the full decode so
re-export is instant, and tiled *source* upload for images wider than 16384 px.

## Features

**Library**
- Thumbnail grid with catalog filters (All / Edited / Rated), star ratings (keys `0–5`)
- Metadata panel incl. camera EXIF (model, shutter, aperture, ISO, focal length) read from RAW files
- Import via `Import…` button or drag-and-drop; filmstrip across modules

**Develop**
- Real-time WebGL pipeline: white balance, exposure, contrast,
  highlights/shadows, whites/blacks, clarity, dehaze, vibrance/saturation,
  interactive tone curve, 8-band HSL color mixer, sharpening,
  luminance + color noise reduction, vignette, grain
- **Local adjustments (masking)**: radial and linear gradient masks, each with
  its own exposure/contrast/highlights/shadows/whites/blacks/temp/tint/
  saturation/clarity, feather, and invert — edited with on-canvas handles
- **Color grading**: 3-way color wheels (shadows / midtones / highlights /
  global) with per-region luminance, plus blending and balance
- Live RGB histogram, crop tool with aspect presets (`R`), before/after (`\`)
- Per-photo edit history with undo/redo (`⌘Z` / `⇧⌘Z`)
- Built-in presets + **user presets**: save current settings with
  Lightroom-style group checkboxes, persisted in localStorage
- **Preset sharing**: export any user preset to a `.patina` file (hover a
  preset → ⤓) and import presets from files (`Import…` in the panel header) —
  send the file to anyone using the app
- Copy/paste develop settings between photos (`⇧⌘C` / `⇧⌘V`)
- **Export dialog** (`⌘E`): JPEG (quality), 16-bit lossless **TIFF** (tiled, so
  it handles 100 MP+), and an **Instagram** preset (1080 px, sRGB)

**File formats**
- Anything the browser decodes natively (JPEG, PNG, WebP, AVIF, …)
- TIFF via [UTIF](https://github.com/photopea/UTIF.js)
- RAW via [libraw-wasm](https://www.npmjs.com/package/libraw-wasm):
  Fujifilm `.RAF` (X-Trans demosaic), plus `.DNG .NEF .ARW .CR2 .CR3 .ORF .RW2 .PEF .SRW .X3F`.
  Decoding a 24 MP RAF takes ~15–20 s (WASM, single-threaded); imports show a
  progress bar that tracks per-file read → decode → finish stages.

### Preset file format

`.patina` preset files are JSON (legacy `.lrwpreset` files still import):

```json
{
  "format": "patina-preset",
  "version": 1,
  "presets": [{ "name": "My Fuji Warm", "settings": { "temp": 25, "contrast": 18 } }]
}
```

Imports are sanitized: unknown keys are dropped, values are clamped to slider
ranges, and curve/HSL shapes are validated, so a malformed or malicious file
can't corrupt the app. Duplicate names get a `(2)` suffix.

A CC0 Fujifilm X-T2 sample raw is kept at `public/sample-xt2.raf`
(from [raw.pixls.us](https://raw.pixls.us), excluded from git) if you want to
test RAW import without your own files.

## Keyboard reference

| Key | Action |
|---|---|
| `G` / `D` | Library / Develop module |
| `R` | Crop tool |
| `\` | Before / After |
| `←` `→` | Previous / next photo |
| `0–5` | Star rating |
| `⌘Z` / `⇧⌘Z` | Undo / redo edit |
| `⇧⌘C` / `⇧⌘V` | Copy / paste develop settings |
| `⌘E` | Open the export dialog |

## How it works

Full detail in **[.claude/ARCHITECTURE.md](.claude/ARCHITECTURE.md)**. In short:

- `src/lib/gl/` — a **two-pass WebGL2** pipeline: the develop shader renders into
  a **16-bit-float (`RGBA16F`) linear-light** framebuffer, then a display pass
  tone-maps it to the screen. The *same* shader feeds preview and export, so what
  you see is what you export; light-like ops run in true linear, artistic ops in
  a perceptual carrier (`src/lib/color.ts`).
- RAW decode: web uses `libraw-wasm` in a Worker (8-bit); native compiles libraw
  into the Rust binary and decodes **16-bit linear** — a fast half-size proxy for
  editing, full resolution (re-decoded) for export.
- `src/state/store.tsx` — one reducer; per-photo history of immutable edit
  snapshots drives undo/redo.
- Photos live in memory (no catalog persistence yet); user presets persist in
  localStorage.

## Known limitations

- The **web** build decodes RAW in 8-bit (libraw-wasm); full 16-bit highlight/
  shadow latitude needs the **native** build (libraw 16-bit). The render pipeline
  itself is 16-bit float on both.
- Masks cover radial + linear gradients; brush masking, healing/clone, lens
  corrections, and geometry/straighten are not implemented yet.
- Masks are stored in cropped-display coordinates, so re-cropping a photo shifts
  existing masks.
- Catalog is in-memory: re-import after a page reload (presets do persist).
- Source images wider than **16384 px** (large panoramas) aren't supported yet —
  tiled export covers the output size, but not source upload past the GPU limit.

## License

[MIT](LICENSE) © Code And Waves — free to use, modify, and distribute,
including commercially; just keep the copyright notice.

Third-party components keep their own licenses. Notably, the native build
statically links **LibRaw** (LGPL-2.1 / CDDL-1.0), so if you redistribute the
compiled `.app` / `.dmg` you must also honor LibRaw's terms (e.g. make its source
available / allow relinking). The web and JS dependencies (React, Tauri,
libraw-wasm, UTIF, …) are MIT/Apache-permissive.
