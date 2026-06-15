# Patina

Patina is a Lightroom/Capture One-style RAW photo editor that runs entirely
client-side — including real RAW decoding of Fujifilm `.RAF` files via LibRaw.
It ships as **two targets from one codebase**:

1. **Web** — a static site you can host on a VPS (or any static host). See [deploy/README.md](deploy/README.md).
2. **Native macOS app** — the same app wrapped in a [Tauri](https://tauri.app) shell (`src-tauri/`), with native file dialogs.

![Stack](https://img.shields.io/badge/stack-Vite%20%2B%20React%20%2B%20TypeScript%20%2B%20WebGL%20%2B%20Tauri-2d8ceb)

## Run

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

Still to do: tiled export for images larger than the ~16k-per-side GPU texture
limit, native EXIF (ISO/shutter/aperture) for the metadata panel, and caching
the full decode so re-export is instant. The `decode_raw` Tauri command and the
`src/platform` seam are where these plug in.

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
- Full-resolution JPEG export (`⌘E` or the Export button)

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
| `⌘E` | Export JPEG |

## Architecture notes

- `src/lib/gl/` — single-pass WebGL1 fragment shader implementing the develop
  pipeline; tone curve as a 256×1 LUT texture; LRU texture cache per renderer.
- `src/lib/raw/decode.ts` — extension-routed decoders (native / UTIF / LibRaw);
  LibRaw runs in its own Web Worker and decodes are serialized through a queue.
- `src/state/store.tsx` — single reducer; per-photo history of immutable edit
  snapshots powers undo/redo and the History panel.
- Photos live in memory only (no catalog persistence yet); user presets persist
  in localStorage.

## Known limitations

- 8-bit working space (LibRaw output is tone-mapped to 8-bit sRGB before GPU
  upload) — fine for grading, not for heavy highlight recovery.
- Masks cover radial + linear gradients; brush masking, healing/clone,
  lens corrections, and geometry/straighten are not implemented yet.
- Masks are stored in cropped-display coordinates, so re-cropping a photo
  shifts existing masks.
- Catalog is in-memory: re-import after a page reload (presets do persist).

## License

[MIT](LICENSE) © 2026 João Silva — free to use, modify, and distribute,
including commercially; just keep the copyright notice.

Third-party components keep their own licenses. Notably, the native build
statically links **LibRaw** (LGPL-2.1 / CDDL-1.0), so if you redistribute the
compiled `.app` / `.dmg` you must also honor LibRaw's terms (e.g. make its source
available / allow relinking). The web and JS dependencies (React, Tauri,
libraw-wasm, UTIF, …) are MIT/Apache-permissive.
