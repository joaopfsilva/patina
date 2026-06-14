# Architecture

How the app is built and how a photo flows through it — decode, edit, render,
encode, export. Reflects the current code (8-bit WebGL1 pipeline). The planned
16-bit rewrite is in [plans/16-bit-pipeline.md](plans/16-bit-pipeline.md).

> **Maintenance:** keep this current. When you change the pipeline, decode/
> encode path, render stages, or export flow, update the relevant section in
> the same task.

---

## 1. Stack

| Layer | Tech |
|---|---|
| UI | React 19 + TypeScript, Vite |
| Image processing | **WebGL1** fragment-shader pipeline (one full-screen pass) |
| Web RAW/TIFF decode | `libraw-wasm` (RAW, in a Web Worker), `utif2` (TIFF) |
| Native shell | **Tauri 2** (Rust) — `src-tauri/` |
| Native RAW decode | `libraw-rs-sys` (vendors + statically compiles libraw 0.20.1) |
| Native image encode | `image` crate (JPEG; TIFF planned) |
| State | single `useReducer` store (`src/state/store.tsx`) |
| Persistence | user presets in `localStorage`; catalog is in-memory only |

**Two targets, one codebase.** Everything in `src/` is shared. Platform-specific
behavior lives behind `src/platform/index.ts`, gated by `isTauri()`; Tauri APIs
are **lazy-imported** inside those guards so the web bundle never loads them.

---

## 2. Data model (`src/types.ts`)

- **`EditState`** — all develop settings as **normalized parameters** (e.g.
  `exposure` EV, sliders −100..100, `curve` points, `hsl` 8-band arrays,
  `colorGrade`, `masks[]`, `crop`). Editing is **non-destructive**: we never
  mutate pixels, only these numbers.
- **`Photo`** — `{ id, name, width, height, thumb, meta?, source?, edits,
  history[], historyIndex }`.
  - `width`/`height` are the **true full** dimensions.
  - `source?` (native RAW only) = `{ path, fullWidth, fullHeight }`. When set,
    the in-memory bitmap is a **downscaled proxy** and export re-decodes the
    full resolution from `path`.
- **History** — each commit pushes an immutable `cloneEdits()` snapshot;
  undo/redo moves `historyIndex`. `setEdits` updates live (no history); `commit`
  records a snapshot.
- Full-resolution decoded bitmaps live **outside React** in
  `src/lib/imageStore.ts` (a `Map<id, ImageBitmap>`) — large mutable GPU-bound
  resources, not serializable state.

---

## 3. Import — what happens when an image comes in

### Web (`src/lib/importer.ts` → `src/lib/raw/decode.ts`)
1. `importFiles(files)` iterates `File`s, emitting staged progress.
2. `decodeImageFile(file)` routes by extension:
   - **JPEG/PNG/WebP/…** → `createImageBitmap(file)` (browser native).
   - **TIFF** → `utif2` decodes → RGBA → `ImageBitmap` (largest page).
   - **RAW (.raf/.dng/…)** → `libraw-wasm` in its Worker → **8-bit sRGB**,
     camera WB → `ImageBitmap`.
3. The `ImageBitmap` is stored (`putBitmap`) and a `Photo` is built with
   `defaultEdits()` and a 320 px JPEG thumbnail (`makeThumb`).

### Native (`src/App.tsx` `importNativePaths` → Rust `decode_raw`)
1. `pickImportPaths()` opens the OS dialog → file paths.
2. Per path:
   - **RAW** → `decodeRawNative(path, 3840)` invokes the Rust `decode_raw`
     command with `max_edge = 3840`. libraw decodes in **half-size mode** (fast,
     skips the full demosaic), downscales to a ≤3840 px **editing proxy**, JPEG-
     encodes (q92), returns **base64**. The frontend turns it into an
     `ImageBitmap`. `buildProxyPhoto` sets `width/height` = true full size and
     records `source = { path, fullWidth, fullHeight }`; the stored bitmap is
     the proxy.
   - **non-RAW** → `readNativeFileAsFile(path)` → reuse the web pipeline.

Net: native opens a 24 MP Fuji RAF in **~1.3 s** vs ~18 s for WASM, and the
proxy keeps editing memory bounded regardless of sensor size.

---

## 4. The render pipeline (`src/lib/gl/`)

`GLRenderer` (`renderer.ts`) owns one WebGL1 context per canvas (cached by
`rendererFor(canvas)` — a canvas yields only one context, and React StrictMode
remounts). It uploads the source as an **8-bit `RGBA`/`UNSIGNED_BYTE` texture**
and draws a single full-screen triangle pair running the fragment shader
(`shaders.ts`).

**Key idea:** `PhotoCanvas` sizes the canvas to the **display** (screen) size
and samples the full-res texture with normalized UVs. So interactive cost scales
with *screen* pixels, not image pixels — a 100 MP photo previews as fast as a
2 MP one. (The expensive parts are decode and full-res export.)

**Fragment shader stage order** (`shaders.ts`, all in one pass):
1. **Noise reduction** — edge-aware luma/chroma smoothing (bilateral-ish taps).
2. **Detail** — clarity (wide-radius local contrast) + sharpening (unsharp);
   also produces the `clarityDetail` term reused by masks.
3. **White balance + exposure** (pseudo-linear: `col*col` … `exp2(EV)`).
4. **Highlights/shadows** recovery, **whites/blacks** endpoints.
5. **Contrast** (smooth S-curve).
6. **Dehaze** (local contrast + saturation, veiling removal).
7. **Tone curve** — baked to a 256×1 LUT texture (`curve.ts`), sampled per channel.
8. **HSL** color mixer — 8 hue bands (uniform arrays).
9. **Color grading** — shadows/mids/highlights/global chroma tints +
   luminance, with a balance split (regions → zero-luma chroma vec3 on the CPU).
10. **Vibrance / saturation**.
11. **Masks** — up to `MAX_MASKS = 8`, looped inline; each computes an analytic
    radial/linear weight and mixes in a locally-developed color. (Inlined
    because GLSL ES 1.0 can't index uniform arrays by a function parameter.)
12. **Vignette**, **film grain**.

Uniforms are set in `renderer.ts` (`render`, `setColorGrade`, `setMasks`).
`RenderOptions` supports `before` (default edits) and `ignoreCrop` (crop tool).

### Offscreen renderer (`src/lib/offscreen.ts`)
A second shared `GLRenderer` on a detached canvas serves **histograms** (160 px
readback → `histogram.ts`), **filmstrip/grid thumbnails** (320 px JPEG dataURL),
and **export** — so we don't burn extra GL contexts.

---

## 5. Export — what happens when an image goes out

### Web (`exportJpeg` in `offscreen.ts`)
1. Ensure the full-res `ImageBitmap` is uploaded (from `imageStore`).
2. Size the offscreen canvas to the **cropped full** dimensions.
3. Render the edits, `canvas.toBlob('image/jpeg', 0.92)`.
4. `downloadBlob` triggers a browser download.

### Native RAW (`handleExport` in `App.tsx` → `exportJpegFromBitmap`)
1. `decodeRawNative(path, 0)` re-decodes the **full resolution** (full demosaic)
   → `ImageBitmap`.
2. `exportJpegFromBitmap(bitmap, edits)` uploads it under a temp key, renders at
   cropped full size, `toBlob('image/jpeg', 0.92)`.
3. `saveExport(blob, name)` writes via the native **Save** dialog (else
   `downloadBlob`).

### Encoding notes (current)
- Output is **JPEG quality 0.92**, **8-bit**, sRGB. No TIFF / 16-bit yet.
- ⚠️ **Native export double-encodes JPEG**: libraw output → JPEG (q92, for IPC
  transport) → decoded to a bitmap → WebGL render → JPEG (q92) again. Transport
  must become lossless in the 16-bit rewrite.

---

## 6. Presets

- **Built-in** presets and **user presets** (`src/lib/userPresets.ts`).
- User presets persist in `localStorage` (`lightroom-web.user-presets.v1`).
- **`.lrwpreset`** share format = versioned JSON `{ format, version, presets[] }`.
  Import is **sanitized**: unknown keys dropped, numbers clamped to slider
  ranges, curve/HSL/colorGrade shapes validated, `crop` never imported.
- Copy/paste settings between photos via the store clipboard.

---

## 7. Directory map

```
src/
  App.tsx                # shell, keyboard, import/export orchestration
  state/store.tsx        # single reducer (photos, selection, history, presets)
  types.ts               # EditState, Photo, Mask, ColorGrade, PhotoSource
  platform/index.ts      # isTauri() seam: native dialogs + decode_raw
  lib/
    gl/renderer.ts       # WebGL1 renderer, uniforms, texture cache
    gl/shaders.ts        # the fragment-shader develop pipeline
    curve.ts             # monotone-cubic tone curve → 256-entry LUT
    histogram.ts         # RGB histogram from readback pixels
    imageStore.ts        # id → full-res ImageBitmap (outside React)
    offscreen.ts         # shared offscreen renderer: histogram/thumb/export
    importer.ts          # File/proxy → Photo
    raw/decode.ts        # web decode routing (native/utif2/libraw-wasm)
    userPresets.ts       # presets, .lrwpreset format, sanitizer
  components/            # Develop, Library, PhotoCanvas, overlays, panels
src-tauri/
  src/lib.rs             # Tauri builder + decode_raw command
  src/raw.rs             # libraw FFI: proxy (half-size) + full decode
deploy/                  # web (VPS) Dockerfile / nginx / Caddy
.claude/                 # JOURNAL, ARCHITECTURE, plans, v2
```

---

## 8. Current limitations (the rewrite targets these)
- **8-bit sRGB** working space — no true raw highlight/shadow latitude.
- Native export **double-JPEGs**; no **TIFF / 16-bit** output.
- No **tiling** → export bounded by the 16384 px GPU texture limit.
- No camera **color profiles / film-sim LUTs** yet (neutral libraw color only).
- Catalog is **in-memory** (re-import after reload; presets persist).
- Native imports carry no **EXIF** (web imports do, via libraw-wasm).
