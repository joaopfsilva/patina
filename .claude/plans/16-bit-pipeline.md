# Implementation plan — true 16-bit / linear pipeline + pro export

Target: turn the 8-bit WebGL1 editor into a **16-bit, linear-light** pipeline
with professional export (JPEG quality, 16-bit TIFF, Instagram) and 100 MP+
support — **native-first**, but the float pipeline benefits web too.

Hand this to the implementing agent. Each phase is independently shippable and
has explicit acceptance criteria. Update [../ARCHITECTURE.md](../ARCHITECTURE.md)
and [../JOURNAL.md](../JOURNAL.md) as you land each phase.

---

## Principles & cross-cutting decisions

1. **One pipeline, WYSIWYG.** The same shader drives preview and export. The
   preview must look like the exported file. No second develop implementation.
2. **Linear working space.** Light-like operations (white balance, exposure,
   highlight/shadow recovery, whites/blacks, vignette) happen in **linear**
   light. Artistic operations (contrast S-curve, tone curve, HSL, saturation,
   color grading) stay in a gamma/perceptual space — that matches how Lightroom
   /C1 behave and avoids ugly linear-space saturation. Convert sRGB↔linear with
   the **proper sRGB EOTF/OETF**, not the current `col*col` approximation.
3. **Internal precision = `RGBA16F`.** Develop pass renders to a half-float
   framebuffer; a display pass tone-maps it to the 8-bit screen; export reads
   the float framebuffer back.
4. **WebGL2 required.** Confirmed available in the target WKWebView + browsers
   (M1 Pro: `EXT_color_buffer_float`, `EXT_color_buffer_half_float`,
   `OES_texture_float_linear`, `MAX_TEXTURE_SIZE = 16384`). Drop the WebGL1 path
   to avoid maintaining two; gate with a clear "WebGL2 required" error.
5. **Verifiability.** Rust decode/encode and color math are unit-testable
   headlessly (`cargo test`, vitest). The float FBO can be inspected via
   `preview_eval` (read back pixels, check no GL error, check headroom > 1.0
   survives). The live **native GUI window cannot be driven headlessly** — call
   that out; do a manual launch checklist at the end of each phase.

---

## Phase 1 — Float / linear pipeline core

**Goal:** convert the renderer to WebGL2 + `RGBA16F` with correct linear-light
processing. No new input data yet (still 8-bit sources) — this phase proves the
*mechanics*: float framebuffer preserves >1.0 headroom, sRGB round-trips
losslessly, and the look is unchanged on existing photos.

**Files:** `src/lib/gl/renderer.ts` (major), `src/lib/gl/shaders.ts` (port +
split), maybe `src/lib/gl/displayShader.ts` (new), `src/components/PhotoCanvas.tsx`
(minor).

**Steps:**
1. **Context:** `canvas.getContext('webgl2')`; throw a clear error if null.
   Enable `EXT_color_buffer_float` (or `_half_float`). Keep the existing
   `rendererFor()` WeakMap cache.
2. **Port shaders to GLSL ES 3.00** (`#version 300 es`): `attribute`→`in`,
   `varying`→`in/out`, `texture2D`→`texture`, declare `out vec4 fragColor`,
   drop `gl_FragColor`. Set `precision highp float;`.
3. **Two-pass render:**
   - **Develop pass** → render the existing stage chain into an **offscreen
     `RGBA16F` FBO** sized to the output. Work in linear (see step 4). Output
     can exceed 1.0 (headroom) and go slightly negative — that's fine in float.
   - **Display pass** → a tiny shader samples the FBO, applies the **output
     transform** (linear → sRGB OETF; later, optional output profile), writes to
     the 8-bit canvas. `PhotoCanvas` uses the display pass; export reads the FBO
     (Phase 3).
4. **Correct linear math** in the develop shader:
   - On sample: `lin = srgbToLinear(texel)` (real EOTF:
     `x <= 0.04045 ? x/12.92 : pow((x+0.055)/1.055, 2.4)`).
   - WB/exposure/highlights/shadows/whites/blacks/vignette: operate on `lin`
     (exposure = `lin *= exp2(EV)`; recovery masks computed on linear luma).
   - Convert to a working gamma space for contrast/curve/HSL/grade/saturation
     (e.g. `srgb = linearToSrgb(lin)`, run those, then back to linear or carry
     to the display pass). Pick one consistent ordering and document it in
     ARCHITECTURE.md §4.
   - Masks' local develop must use the same linear ops.
5. **Histograms/thumbnails** (`offscreen.ts`) use the same two-pass path
   (readback after the display pass for an 8-bit histogram, or compute from the
   FBO for a scene-linear histogram — keep 8-bit display histogram for now).

**Acceptance:**
- App renders with **no visible regression** on the sample photos (compare
  screenshots before/after on 2–3 photos + a preset).
- `preview_eval`: WebGL2 context, FBO is `RGBA16F`, `gl.getError()` clean.
- **Headroom test:** push exposure +3 then highlights −100 on a near-clipped
  area; in 8-bit this destroys data, in float the recovery is smooth. Verify by
  reading FBO pixels (>1.0 present pre-recovery) and visually.
- `pnpm typecheck` + `pnpm test` green.

**Risks:** linear-space ordering can shift the look — keep a screenshot diff
harness. `RGBA16F` render targets need the float extension enabled *before* FBO
creation. Half-float precision is fine for 16-bit imagery; use `RGBA32F` only if
banding appears.

---

## Phase 2 — 16-bit native decode + lossless transport

**Goal:** feed the float pipeline **real 16-bit linear** data from the RAW, with
**no lossy step** between libraw and the GPU. This is where latitude becomes
real.

**Files:** `src-tauri/src/raw.rs`, `src-tauri/src/lib.rs`, `src/platform/index.ts`,
`src/lib/imageStore.ts` (representation change), `src/lib/importer.ts`,
`src/lib/gl/renderer.ts` (upload path), `src/components/PhotoCanvas.tsx`.

**Key decisions:**
- **libraw output:** `output_bps = 16`, **linear gamma** (`gamm = [1,1]` i.e.
  no tone curve), `output_color = 1` (sRGB primaries), `use_camera_wb = 1`.
  Result: 16-bit **linear, sRGB-primary** RGB. (The current 8-bit/gamma path is
  removed for native.)
- **Transport must not pass through an 8-bit/clamping codec.** Browsers
  downsample 16-bit PNG to 8-bit via `createImageBitmap`, so **do not** use
  PNG/JPEG for the full-res transport. Instead:
  - Rust converts the 16-bit linear RGB → **half-float (f16) RGBA** and writes a
    raw buffer to a **temp file** (`$TMPDIR/lr_<id>_<kind>.f16rgba`), returning
    `{ path, width, height, fullWidth, fullHeight }`. (Temp file avoids 600 MB
    IPC for 100 MP.)
  - Frontend reads the temp file via the fs plugin → `Uint16Array` (raw f16 bit
    patterns) → `texImage2D(TEXTURE_2D, 0, RGBA16F, w, h, 0, RGBA, HALF_FLOAT,
    uint16Array)`. WebGL2 accepts a `Uint16Array` of f16 with `HALF_FLOAT`.
    Delete the temp file after upload.
- **Proxy is 16-bit too** (for accurate latitude in the preview): decode the
  proxy with `half_size = 1` at `output_bps = 16`, same f16 transport. ~3840 px
  f16 RGBA ≈ 80 MB in memory — acceptable. (A pure-8-bit preview would not show
  recoverable highlights; 16-bit proxy makes the preview honest.)
- **`imageStore` representation change:** today it holds `ImageBitmap`. Introduce
  a `SourceImage = { data: Uint16Array (f16) | ImageBitmap, width, height }` so
  web (8-bit `ImageBitmap`) and native (f16) coexist. The renderer's `setImage`
  branches on type for the upload format (`UNSIGNED_BYTE` vs `HALF_FLOAT`). Web
  8-bit uploads can stay `RGBA8` and be linearized in-shader; native uploads are
  already linear f16 (skip the in-shader sRGB→linear for those — pass a
  `uInputLinear` flag).

**Steps:**
1. `raw.rs`: add a `linear: bool` / `bps` path; emit f16 RGBA; write temp file;
   return metadata (no base64). Keep camera WB + half-size logic.
2. `lib.rs`: command returns the temp path + dims.
3. `platform`: `decodeRawNative` reads the f16 temp file → `Uint16Array` +
   dims; deletes the temp file.
4. `renderer.ts`: `setImage` accepts f16 data → `RGBA16F`/`HALF_FLOAT` upload;
   add `uInputLinear` uniform; shader skips sRGB→linear when set.
5. `importer.ts`: `buildProxyPhoto` stores the f16 `SourceImage`.

**Acceptance:**
- `cargo test`: decode the sample to 16-bit linear; assert dims + that values
  span a wider range than 8-bit (e.g. some channel > the 8-bit-equivalent of a
  bright patch; sanity on linearity).
- Preview a real RAF in the native app: recover blown highlights that the old
  8-bit path could not (manual launch check — document before/after).
- Web build unaffected (`isTauri()` guards; web still uploads 8-bit).
- `pnpm typecheck` + `pnpm test` green.

**Risks:** f16 precision in very deep shadows (consider `RGBA32F` source if
banding). fs-plugin scope must allow the temp dir. Endianness of the f16 buffer
(write little-endian; `Uint16Array` is host-endian — assert match or byteswap).

---

## Phase 3 — Export dialog (JPEG quality / 16-bit TIFF / Instagram)

**Goal:** a real export UI with format + quality, rendering the **full-res**
develop result and encoding losslessly where asked.

**Files:** `src/components/ExportDialog.tsx` (new), `src/lib/offscreen.ts`
(render-to-FBO + readback variants), `src/platform/index.ts` (save + encode
commands), `src-tauri/src/lib.rs` + a new `src-tauri/src/encode.rs`,
`src-tauri/Cargo.toml` (`image` `tiff` feature, or the `tiff` crate),
`src/App.tsx` (open dialog).

**Export render path (shared):**
1. Ensure the **full-res source** is uploaded (native: re-decode full-res f16 via
   Phase 2; web: existing bitmap).
2. Render the develop pass to a full-res (or tiled — Phase 4) **`RGBA16F` FBO**
   at the cropped output size.
3. Read back: `gl.readPixels(..., RGBA, HALF_FLOAT, Float16Array)` →
   convert/copy to the target.

**Formats:**
- **16-bit TIFF (the pro deliverable):** from the FBO, apply the output transform
  (linear → **sRGB gamma**, 16-bit; optionally offer linear or ProPhoto later),
  producing 16-bit RGB. Send the 16-bit buffer to Rust (temp file) →
  `encode_tiff` writes an uncompressed/LZW 16-bit RGB TIFF → save dialog.
- **JPEG (quality selector):** tone-map FBO → 8-bit sRGB; encode JPEG at chosen
  quality. Two options — (a) browser `canvas.toBlob('image/jpeg', q)` after a
  display-pass render to an 8-bit canvas (simplest), or (b) Rust `image` JPEG at
  `q` for consistency with TIFF. Prefer (a) for JPEG; (b) for TIFF.
  Quality presets: High ≈ 0.92–0.95, Medium ≈ 0.80.
- **Instagram preset:** render/resize the output so the long edge is **1080 px**
  (offer 1:1 1080², 4:5 1080×1350, 1.91:1 1080×566), force **sRGB**, JPEG
  q ≈ 0.92. Rationale: IG displays feed at 1080 px wide and re-compresses larger
  uploads, so exporting at exactly 1080 minimizes IG's own degradation. Keep
  file < ~8 MB (trivial at 1080). Strip non-sRGB profiles.

**UI:** modal with format radio (JPEG / TIFF / Instagram), quality slider (JPEG),
size options, output color note, and a progress bar (Phase 4 exports are slow).
Save via native dialog (Tauri) or browser download.

**Acceptance:**
- `cargo test`: `encode_tiff` round-trips a known 16-bit buffer (decode it back,
  compare). JPEG quality param honored (file size scales with q).
- 16-bit TIFF opens in Photoshop/Affinity/Preview at full res, 16-bit, correct
  color. JPEG at High vs Medium differ in size/quality as expected. Instagram
  output is exactly 1080 px on the long edge, sRGB.
- `pnpm typecheck` + `pnpm test` green.

**Risks:** `readPixels` with `HALF_FLOAT` support varies — fall back to `RGBA32F`
FBO + `FLOAT` readback if needed. Float→16-bit-int quantization should round, not
truncate, and clamp [0,1] after the output transform.

---

## Phase 4 — Tiled export for 100 MP+

**Goal:** export beyond the `16384` px GPU texture limit and beyond comfortable
single-FBO memory, by rendering the output in tiles through the same shader.

**Files:** `src/lib/offscreen.ts` (tiled loop), `src-tauri/src/encode.rs` (tile
assembly), `ExportDialog` (progress).

**Steps:**
1. **Tiled output:** split the cropped output into e.g. 2048×2048 tiles. For
   each tile, set the shader's output region (extend `uCrop`/add a `uTileRect`)
   so `vUv` maps to that tile's slice of the image, render a tile-sized FBO, read
   back, and **stream the tile to Rust** (temp file append or per-tile files)
   which writes it into the final image buffer at the tile offset, then encodes
   (TIFF/JPEG). Avoids ever holding the whole 100 MP result on the GPU.
2. **Tiled source (only if `fullWidth/Height > 16384`, e.g. panoramas):** the
   source can't be one texture — upload the source in tiles too, or have Rust
   hand back the source in regions. For ≤16384 (covers GFX 100 at 11648 wide) a
   single source texture + tiled output is enough; implement tiled-source as a
   sub-task only when needed, and `log`/note the limit otherwise.
3. **Overlap:** neighborhood stages (NR, clarity, sharpen) sample neighbors, so
   render tiles with a small **halo** (e.g. 16 px) and crop it off when writing,
   to avoid seams.
4. **Progress + cancel** in the dialog.

**Acceptance:**
- Export a synthetic/large image; output is bit-correct vs a single-pass render
  for a size that fits both (diff the two). No visible tile seams (halo works).
- Memory stays bounded (monitor — never allocate the full result on GPU).

**Risks:** seams from neighborhood ops (mitigate with halo). Tile/stitch
off-by-one. Very large exports are slow — needs progress + cancel.

---

## Add-on — profile / LUT stage (rides on Phase 1)

Once on WebGL2, add a **3D-texture LUT stage** (and a 3×3 matrix + tone curve)
right after the linear conversion, for camera profiles and **Fuji film-sim
LUTs**. WebGL2 `TEXTURE_3D` + `OES_texture_float_linear` give hardware trilinear
LUT sampling. Parse `.cube` LUTs; read the film-sim tag from the RAF (libraw
makernotes) to auto-select. This needs **no ColorChecker** — that profiler is
[../v2/color-checker.md](../v2/color-checker.md). Slot it into Phase 1 or right
after; keep it a toggleable stage with identity default.

---

## Add-on — Preset & profile interop (import XMP, LUTs, profiles)

**Goal:** let users bring looks in from other apps instead of being locked to
our `.lrwpreset`. Today only `.lrwpreset`/`.json` import; **saving** a custom
preset and applying it to other images already works (User Presets panel) — so
imported presets just need to land in that same list.

**Formats, by value/effort:**
- **XMP — Lightroom/ACR presets & sidecars (primary ask).** XML, `crs:`
  namespace. Map Adobe params → our `EditState` via a mapping table (exposure,
  contrast, highlights/shadows/whites/blacks, clarity, dehaze, vibrance,
  saturation, temp/tint, tone curve, HSL, split-toning/color-grade, sharpening,
  NR, vignette, grain). Also handle `.xmp` **sidecars** (per-photo settings)
  applied when importing the matching RAW.
  - **Honest caveat (put in the UI):** Adobe's Process-2012 ranges/semantics
    differ from ours and our render engine ≠ Adobe's, so an imported XMP is a
    faithful **translation, not pixel-identical**. Local adjustments/masks use a
    different model — skip or approximate in v1.
- **.lrtemplate** (older Lightroom) — same idea, lower priority.
- **.cube 3D LUTs** — apply via the profile/LUT stage above (portable, high
  fidelity).
- **.dcp camera profiles** — parse matrix + HueSatMap + tone curve into the
  profile stage (high-fidelity color). Medium effort.
- **.costyle** (Capture One styles) — XML, map like XMP, lower priority.

**Approach:** a `parsePreset(file)` dispatcher routes by extension to a
format adapter → produces a `Partial<EditState>` → run it through the **existing
sanitizer** (`userPresets.ts`) → add to the user-preset list (reuses #3's
save/apply flow). Keep mapping tables in one module with unit tests (sample
XMP → expected `EditState`).

**Files:** `src/lib/presets/xmp.ts` (+ `dcp.ts`, `cube.ts`), broaden the import
`accept` filter in `Develop.tsx`, tests with sample files.

**Acceptance:** importing a known Lightroom preset `.xmp` populates the sliders
with the mapped values (unit test on the mapping); it appears in User Presets
and applies to any photo; the UI labels imported looks as approximate.

---

## Testing strategy (per phase)

- **Headless (do always):** `cargo test` for Rust decode/encode/color math;
  `vitest` for TS logic; `preview_eval` to inspect the GL context/FBO/readback
  and run the headroom test; screenshot diffs for no-regression.
- **Manual launch checklist (end of each phase):** `pnpm tauri:dev`, import a
  real RAF, confirm: opens fast (proxy), highlight recovery works (Phase 2+),
  export produces the right file (Phase 3+), large file exports (Phase 4).
  Document results in JOURNAL.md — the GUI can't be auto-verified.

## Risk register (summary)
- Linear-space ordering changing the look → screenshot diffs.
- 16-bit transport via an 8-bit codec (silent quality loss) → use raw f16 temp
  files, never PNG/JPEG for the working data.
- Float FBO / readback format support → prefer `RGBA16F`/`HALF_FLOAT`, fall back
  to `RGBA32F`/`FLOAT`.
- Tile seams → render with a halo.
- WKWebView differences vs the Chromium preview → the manual launch checklist is
  the real proof.
