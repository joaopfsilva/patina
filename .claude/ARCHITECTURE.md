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
| Native RAW decode | `libraw-rs-sys` (vendors + statically compiles libraw 0.20.1); **16-bit linear** output → `half` crate f16 transport |
| Native image encode | `image` crate (JPEG + **16-bit TIFF**); web TIFF via in-JS `lib/tiff.ts` |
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
- Full-resolution decoded sources live **outside React** in
  `src/lib/imageStore.ts` (a `Map<id, SourceImage>`) — large mutable GPU-bound
  resources, not serializable state. A `SourceImage` is a tagged union: a
  `BitmapSource` (8-bit sRGB `ImageBitmap`, web imports/samples) or an
  `F16Source` (16-bit **linear** half-float `Uint16Array`, native RAW). The
  renderer branches on `kind` for the texture upload format.

---

## 3. Import — what happens when an image comes in

### Web (`src/lib/importer.ts` → `src/lib/raw/decode.ts`)
1. `importFiles(files)` iterates `File`s, emitting staged progress.
2. `decodeImageFile(file)` routes by extension:
   - **JPEG/PNG/WebP/…** → `createImageBitmap(file)` (browser native).
   - **TIFF** → `utif2` decodes → RGBA → `ImageBitmap` (largest page).
   - **RAW (.raf/.dng/…)** → `libraw-wasm` in its Worker → **8-bit sRGB**,
     camera WB → `ImageBitmap`.
3. The `ImageBitmap` is wrapped in a `BitmapSource`, stored (`putImage`), and a
   `Photo` is built with `defaultEdits()` and a 320 px JPEG thumbnail (`makeThumb`).

### Native (`src/App.tsx` `importNativePaths` → Rust `decode_raw_f16`)
1. `pickImportPaths()` opens the OS dialog → file paths.
2. Per path:
   - **RAW** → `decodeRawNative(path, 3840)` invokes the Rust `decode_raw_f16`
     command. libraw decodes in **half-size mode** (fast) at **`output_bps = 16`,
     linear gamma** (`gamm = [1,1]`), sRGB primaries, camera WB — i.e. **16-bit
     scene-linear** RGB. Rust resizes to a ≤3840 px proxy, converts to **f16
     RGBA**, and writes a raw buffer to a **temp file** (`$TMPDIR/lr_*.f16rgba`),
     returning `{ width, height, fullWidth, fullHeight, temp_path }`. The frontend
     reads that file into a `Uint16Array` (host-endian = LE), deletes it, and
     wraps it as an `F16Source`. **No 8-bit/JPEG step** sits between libraw and the
     GPU — the transport is lossless 16-bit. `buildProxyPhoto` sets `width/height`
     = true full size, records `source`, and GPU-renders the thumbnail (an f16
     buffer has no `ImageBitmap` for a CPU `drawImage`).
   - **non-RAW** → `readNativeFileAsFile(path)` → reuse the web pipeline.

Net: native opens a 24 MP Fuji RAF proxy in **~1 s**, the proxy keeps editing
memory bounded (~80 MB f16) regardless of sensor size, and the preview now shows
**real 16-bit highlight/shadow latitude** instead of an 8-bit approximation.

---

## 4. The render pipeline (`src/lib/gl/`)

`GLRenderer` (`renderer.ts`) owns one **WebGL2** context per canvas (cached by
`rendererFor(canvas)` — a canvas yields only one context, and React StrictMode
remounts). WebGL2 is **required**: the constructor throws a clear error if it or
the `EXT_color_buffer_float` (float render target) extension is missing.
`setImage` branches on the `SourceImage` kind: web `BitmapSource` →
`RGBA8`/`UNSIGNED_BYTE` (linearized in-shader); native `F16Source` →
`RGBA16F`/`HALF_FLOAT` (already linear). A `uInputLinear` uniform tells the
shader which: `sampleImg` re-encodes linear input to the perceptual carrier the
NR/detail/artistic stages share, and the WB block re-linearizes it losslessly —
so both source kinds run one pipeline and **source headroom (> 1.0) survives**.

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
4b. **Profile / film-sim 3D LUT** (`uLut`, a `TEXTURE_3D` sampled trilinearly)
   on the base-developed `[0,1]` color, before the creative stages — so it acts
   like a camera profile. Off (identity) by default; `.cube` LUTs imported via
   the Profile panel (`lut.ts` parser → `lutStore`, referenced by
   `EditState.profile`; callers pass `resolveLut(edits)` to `render`).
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
`RenderOptions` supports `before` (default edits), `ignoreCrop` (crop tool), and
`tile` (Phase 4 tiled export). The fragment derives its full-image coordinate
`fUv` from `gl_FragCoord` + the tile's integer pixel offset (`uTileRect`/
`uFullSize`), not from an interpolated varying — so a tile renders **bit-identical**
to the whole image (the develop vertex shader needs only `gl_Position`).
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

The **Export dialog** (`ExportDialog.tsx`, opened from the TopBar or ⌘E) picks
format + options; `runExport` (`lib/exportImage.ts`) orchestrates render → encode
→ save. The **source** is resolved once: native re-decodes the RAW at full
resolution (16-bit f16), web uses the full image from `imageStore`. The same
develop shader feeds every format (one pipeline, preview ≡ export).

### Formats (`lib/offscreen.ts` render helpers)
- **JPEG** — `exportFromSource(source, edits, quality)` renders develop→display
  to the 8-bit canvas and `toBlob('image/jpeg', quality)`. Quality slider
  (High ≈ 0.92, Medium ≈ 0.80).
- **16-bit TIFF** (the pro deliverable) — `renderTiff16` renders the develop pass,
  reads the **linear `RGBA16F` FBO** back as half-float (`renderer.readFboHalf`),
  applies the output transform (linear → sRGB, 16-bit) via a cached 65536-entry
  LUT, and flips to top-origin. **Native:** the buffer is staged to a temp file
  and the Rust `encode_tiff` command (`src-tauri/src/encode.rs`, via the `image`
  crate) writes the TIFF (keeps a 100+ MB payload off IPC). **Web:** `lib/tiff.ts`
  packs a baseline 16-bit TIFF Blob in-JS (the data is already client-side).
- **Instagram** — `instagramTarget` center-crops to the chosen aspect (1:1
  1080², 4:5 1080×1350, 1.91:1 1080×566) or fits the long edge to 1080, then
  exports sRGB JPEG. IG re-compresses larger uploads, so 1080 minimizes its own
  degradation.

### Tiling (`renderTiles` in `offscreen.ts`) — Phase 4
TIFF export renders in **independent tiles** (default 2048²), so the GPU only ever
holds one tile-sized FBO regardless of output size (100 MP+). **No halo is
needed:** the develop shader's neighborhood stages (NR/clarity/sharpen) sample the
full *source* texture, never neighbour output, so tiles are independent. Each
fragment derives its full-image coordinate `fUv` from `gl_FragCoord` + the tile's
integer pixel offset (`uTileRect`, `uFullSize`) — integer arithmetic before a
single divide — so a tile is **bit-identical** to a whole-image render (verified:
zero diff with grain + sharpen + mask across non-power-of-2 tile boundaries).
- **Native** streams each tile to the Rust assembler (`export_tiff_open` →
  `export_tiff_write_tile` scatters rows into a raster scratch file →
  `export_tiff_finalize` encodes), so a 100 MP result never lives in JS either.
- **Web** assembles tiles into one JS buffer (`renderTiff16`) → `lib/tiff.ts`.
- Per-tile `onProgress` + an `AbortSignal` (Cancel) thread through `runExport`.
- A source **> 16384 px** would need tiled *source* (not just output) — currently
  a clear error; the common case (≤ GFX 100's 11648 px) is fully covered.

### Save
`saveExport(blob, name, filters)` writes via the native Save dialog (Tauri) or a
browser download; `pickTiffSavePath` + the `tiffStream*` helpers drive the
streaming TIFF assembly.

### Encoding notes
- ✅ **No double-encode.** libraw → GPU is lossless 16-bit f16 (Phase 2); TIFF is
  lossless end-to-end (16-bit), JPEG is lossy only because JPEG is.

---

## 6. Presets

- **Built-in** presets and **user presets** (`src/lib/userPresets.ts`).
- User presets persist in `localStorage` (`lightroom-web.user-presets.v1`).
- **`.lrwpreset`** share format = versioned JSON `{ format, version, presets[] }`.
  Import is **sanitized**: unknown keys dropped, numbers clamped to slider
  ranges, curve/HSL/colorGrade shapes validated, `crop` never imported.
- **Interop:** `parsePreset(filename, text)` (`lib/presets/`) routes by extension —
  **XMP** (Lightroom/ACR) → `xmp.ts` maps Adobe `crs:` params (exposure, contrast,
  highlights…blacks, clarity/dehaze/vibrance/sat, temp/tint, tone curve, HSL,
  color-grade/split-toning, sharpening, NR, vignette, grain) to a raw object →
  the **same sanitizer**. It's a *value translation, not pixel-identical* (Adobe's
  Process-2012 ranges + a different engine); the UI labels imported XMP as
  approximate, and local adjustments/masks are skipped. `.cube` LUTs ride the
  profile stage (§4). Otherwise → the native `.lrwpreset`/`.json` parser.
- Copy/paste settings between photos via the store clipboard.

---

## 7. Directory map

```
src/
  App.tsx                # shell, keyboard, import/export orchestration
  state/store.tsx        # single reducer (photos, selection, history, presets)
  types.ts               # EditState, Photo, Mask, ColorGrade, PhotoSource
  platform/index.ts      # isTauri() seam: native dialogs + decode_raw_f16 (f16 transport)
  lib/
    gl/renderer.ts       # WebGL2 two-pass renderer (develop FBO + display), uniforms, texture cache
    gl/shaders.ts        # the develop fragment shader (linear-light, GLSL ES 3.00)
    gl/displayShader.ts  # display pass: linear RGBA16F FBO → sRGB 8-bit canvas
    color.ts             # sRGB EOTF/OETF (TS + injected GLSL), half-float decode
    curve.ts             # monotone-cubic tone curve → 256-entry LUT
    histogram.ts         # RGB histogram from readback pixels
    imageStore.ts        # id → SourceImage (8-bit bitmap | 16-bit f16), outside React
    offscreen.ts         # shared offscreen renderer: histogram/thumb/export
    importer.ts          # File/proxy → Photo
    raw/decode.ts        # web decode routing (native/utif2/libraw-wasm)
    tiff.ts              # in-JS 16-bit RGB TIFF encoder (web export)
    exportImage.ts       # export orchestration: source → render → encode → save
    lut.ts               # .cube 3D LUT parser (+ identity)
    lutStore.ts          # loaded profile/film-sim LUTs (id → data), resolveLut(edits)
    presets/xmp.ts       # Lightroom/ACR XMP → EditState mapping (approximate)
    presets/index.ts     # parsePreset() dispatcher (xmp / .lrwpreset)
    userPresets.ts       # presets, .lrwpreset format, sanitizer (reused by xmp)
  components/            # Develop, Library, PhotoCanvas, ExportDialog, ProfilePanel, panels
src-tauri/
  src/lib.rs             # Tauri builder + decode_raw(_f16) / export_tiff_{open,write_tile,finalize}
  src/raw.rs             # libraw FFI: 8-bit jpeg proxy + 16-bit linear f16 decode
  src/encode.rs          # 16-bit RGB TIFF encoder + tiled raster assembly (image crate)
deploy/                  # web (VPS) Dockerfile / nginx / Caddy
.claude/                 # JOURNAL, ARCHITECTURE, plans, v2
```

---

## 8. Current limitations (the rewrite targets these)
- **Native** RAW is now **16-bit linear** end-to-end (Phase 2: decode → f16
  transport → `RGBA16F` → float pipeline), with real highlight/shadow latitude.
  **Web** imports are still **8-bit sRGB** (browser/`libraw-wasm` decode) — the
  math is 16-bit float but the web source caps the available latitude.
- Tiled *output* export is done (Phase 4); a **source > 16384 px** (giant
  panoramas) would still need tiled *source* — currently a clear error.
- **Profile / film-sim LUTs**: a 3D-LUT stage ships (import `.cube`, applied as a
  profile). Deferred: bundled film-sims, **RAF makernote auto-select**, `.dcp`
  profiles, non-unit LUT DOMAIN remap. LUTs are session-scoped (not persisted).
- **Preset interop**: XMP (Lightroom/ACR) import ships (approximate). Deferred:
  `.lrtemplate`, Capture One `.costyle`, `.dcp`, and XMP **sidecar** auto-apply on
  RAW import (the sidecar parser exists; matching it to the imported file is TODO).
- Catalog is **in-memory** (re-import after reload; presets persist).
- Native imports carry no **EXIF** (web imports do, via libraw-wasm).
