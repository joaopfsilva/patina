# Architecture

How the app is built and how a photo flows through it — decode, edit, render,
encode, export. The render core is a **WebGL2, 16-bit-float, linear-light**
two-pass pipeline (Phase 1 of the rewrite, landed). Remaining phases (16-bit
native decode + lossless transport, pro export, tiling) are in
[plans/16-bit-pipeline.md](plans/16-bit-pipeline.md).

> **Maintenance:** keep this current. When you change the pipeline, decode/
> encode path, render stages, or export flow, update the relevant section in
> the same task.

---

## 1. Stack

| Layer | Tech |
|---|---|
| UI | React 19 + TypeScript, Vite |
| Image processing | **WebGL2** two-pass pipeline: develop shader → `RGBA16F` float FBO (linear light), then a display shader tone-maps to the 8-bit canvas |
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

`GLRenderer` (`renderer.ts`) owns one **WebGL2** context per canvas (cached by
`rendererFor(canvas)` — a canvas yields only one context, and React StrictMode
remounts). WebGL2 is **required**: the constructor throws a clear error if it or
the `EXT_color_buffer_float` (float render target) extension is missing. The
source is still uploaded as an **8-bit `RGBA`/`UNSIGNED_BYTE` texture** (16-bit
native input arrives in Phase 2) and the shader linearizes it explicitly.

**Two passes, one shader chain (GLSL ES 3.00):**
1. **Develop pass** (`shaders.ts`) runs the full stage chain into an offscreen
   **`RGBA16F` framebuffer** sized to the output, writing a **linear-light**
   color. Values above 1.0 are *not* clamped here, so blown-but-recoverable
   highlights survive as real headroom in the float buffer.
2. **Display pass** (`displayShader.ts`) samples that float FBO and applies the
   output transform (**linear → sRGB OETF**), clamped, to the 8-bit canvas.
   `PhotoCanvas` shows this; histograms/thumbnails read it back; **export**
   (Phase 3) will read the float FBO directly — so preview and export share the
   one develop shader.

**Linear vs perceptual (the ordering, kept consistent everywhere):** the sRGB
transfer functions live in one place — `src/lib/color.ts` (`srgbToLinear` /
`linearToSrgb`, the real IEC piecewise EOTF/OETF, **not** the old `col*col`
approximation), exported both as TS (unit-tested) and as a GLSL string injected
into both shaders. **Light-like** operations (white balance, exposure) run in
**true linear**; **artistic** operations (contrast, tone curve, HSL, color
grade, saturation, masks) run in the **perceptual sRGB-encoded** carrier, matching
Lightroom/C1. Highlights/shadows/whites/blacks act on the perceptual carrier but
are left **unclamped** (headroom-aware). The pipeline only clamps to [0,1] when a
display-referred artistic stage is actually active (it needs bounded input) and
on final display — so a light-only edit keeps its float headroom all the way into
the FBO. Because `linearToSrgb∘srgbToLinear` is identity, an **unedited photo is
pixel-identical** to the old pipeline; only exposure/WB-pushed edits shift (~1%,
toward the more-correct true-sRGB result).

**Key idea (unchanged):** `PhotoCanvas` sizes the canvas to the **display**
(screen) size and samples the full-res texture with normalized UVs. So
interactive cost scales with *screen* pixels, not image pixels — a 100 MP photo
previews as fast as a 2 MP one. (The expensive parts are decode and full-res
export.)

**Develop-pass stage order** (`shaders.ts`):
1. **Noise reduction** — edge-aware luma/chroma smoothing (bilateral-ish taps).
2. **Detail** — clarity (wide-radius local contrast) + sharpening (unsharp);
   also produces the `clarityDetail` term reused by masks.
3. **White balance + exposure** in **true linear light** (`srgbToLinear` →
   tint/temp/`exp2(EV)` → `linearToSrgb`). Output may exceed 1.0.
4. **Highlights/shadows** recovery, **whites/blacks** endpoints (perceptual,
   left unclamped to preserve headroom; clamp happens only if an artistic stage
   below is active).
5. **Contrast** (smooth S-curve).
6. **Dehaze** (local contrast + saturation, veiling removal).
7. **Tone curve** — baked to a 256×1 LUT texture (`curve.ts`), sampled per channel.
8. **HSL** color mixer — 8 hue bands (uniform arrays).
9. **Color grading** — shadows/mids/highlights/global chroma tints +
   luminance, with a balance split (regions → zero-luma chroma vec3 on the CPU).
10. **Vibrance / saturation**.
11. **Masks** — up to `MAX_MASKS = 8`, looped inline; each computes an analytic
    radial/linear weight and mixes in a locally-developed color (its WB/exposure
    sub-step uses the same true-linear conversion). Still inlined (the GLSL ES
    1.0 uniform-array-indexing limit is lifted in 3.00, but inlining is harmless).
12. **Vignette**, **film grain**. The develop shader's final write converts the
    perceptual result back to linear (`srgbToLinear`) for the `RGBA16F` FBO.

Uniforms are set in `renderer.ts` (`render`, `setColorGrade`, `setMasks`).
`RenderOptions` supports `before` (default edits) and `ignoreCrop` (crop tool).
A single fullscreen quad (with `aPos` pinned to attribute 0) drives both
programs; the float FBO is reallocated only when the output size changes.
`renderer.ts` also exposes `glError()` and `fboStats()` (float readback: max/min
+ headroom flag) for headless verification of the headroom test.

### Offscreen renderer (`src/lib/offscreen.ts`)
A second shared `GLRenderer` on a detached canvas serves **histograms** (160 px
readback → `histogram.ts`), **filmstrip/grid thumbnails** (320 px JPEG dataURL),
and **export** — so we don't burn extra GL contexts. It runs the same two-pass
path and reads back the 8-bit canvas after the display pass, so its callers
(`renderForHistogram`/`renderThumbnail`/`exportJpeg`) are unchanged; the histogram
stays an 8-bit display histogram for now.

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
    gl/renderer.ts       # WebGL2 two-pass renderer (develop FBO + display), uniforms, texture cache
    gl/shaders.ts        # the develop fragment shader (linear-light, GLSL ES 3.00)
    gl/displayShader.ts  # display pass: linear RGBA16F FBO → sRGB 8-bit canvas
    color.ts             # sRGB EOTF/OETF (TS + injected GLSL), half-float decode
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
- Pipeline math is now **16-bit float, linear-light** (Phase 1), but the **input
  is still 8-bit sRGB** until Phase 2 (16-bit native decode + lossless f16
  transport) — so the latitude is real in the math yet capped by the 8-bit source.
- Native export **double-JPEGs**; no **TIFF / 16-bit** output.
- No **tiling** → export bounded by the 16384 px GPU texture limit.
- No camera **color profiles / film-sim LUTs** yet (neutral libraw color only).
- Catalog is **in-memory** (re-import after reload; presets persist).
- Native imports carry no **EXIF** (web imports do, via libraw-wasm).
