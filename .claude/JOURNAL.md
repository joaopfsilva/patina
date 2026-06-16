# Engineering Journal

Why decisions were made, bottlenecks hit, and research findings. Read this to
understand the *reasoning* behind the code. Newest entries at the top.

> **Maintenance:** every substantive task must append an entry here — the
> decision, the alternatives weighed, and any bottleneck/research. Keep it
> honest (record dead ends too).

---

## 2026-06-16 — One-command setup script (`scripts/setup.sh`)

**Decision:** add a single bootstrap script a fresh cloner can run to get from
clone → running app, plus README "Quick start" docs. It checks Node 20+, enables
`pnpm` via corepack, runs `pnpm install`, and has combinable flags
(`--run`, `--build`, `--native`, `--native --build`) so the same script covers
both targets (web dev/build, native macOS dev/build).

**Alternatives considered:**
- *A Node-based setup (`scripts/setup.mjs`)* — cross-platform without a shell,
  but it can't run before deps exist and feels circular for a "get me started"
  tool. A plain `bash` script has zero prerequisites beyond a shell.
- *Auto-installing Node* — rejected. Too many environments (nvm/fnm/volta/brew/
  system) to mutate safely; the script detects + instructs instead, and leans on
  `.nvmrc` so `nvm install` Just Works.
- *Make targets / `package.json` scripts* — the gap was the pre-install
  bootstrap, which a package script can't fill before `pnpm install`.

**Notes (honest):** native setup is gated to macOS (`uname -s` = Darwin) since
the Tauri bundle targets are `.app`/`.dmg`; on other OSes it warns and stays
web-only. Rust install is opt-in (prompts before piping rustup). Verified the
happy path end-to-end (Node/pnpm checks + `pnpm install`) in this env; the
`--native` path and the `.dmg` build need a real macOS desktop session.

---

## 2026-06-14 — Add-on: preset interop (Lightroom/ACR XMP import)

**Decision:** `parsePreset(filename, text)` (`lib/presets/`) routes by extension;
`xmp.ts` maps Adobe `crs:` params → a raw settings object, then reuses the
**existing `sanitizeSettings`** (clamps to our slider ranges, validates curve/
HSL/color-grade). So XMP imports land in the normal User Presets list and apply
to any photo through the same path as `.lrwpreset`.

**Why regex, not DOM:** the mapping is unit-tested, and vitest runs in the **node**
environment where `DOMParser` isn't available (and adding jsdom is a dependency I
didn't want). XMP stores `crs:` values as *either* element attributes *or* child
elements, so a small regex reader handles both forms; the tone-curve `rdf:Seq` is
matched separately. Runs identically in node + browser.

**Mapping notes (honest):**
- 1:1 where ranges already match (-100..100): contrast/highlights/shadows/whites/
  blacks/clarity/dehaze/vibrance/saturation/tint, sharpening, NR, vignette, grain;
  exposure is stops both sides. **Adobe's 8 HSL bands are exactly ours**
  (Red…Magenta) → direct. Color grading hue 0..360 / sat 0..100 → direct (falls
  back to legacy split-toning).
- **Temperature is the fuzzy one:** a preset may store absolute Kelvin (≫100) or an
  incremental -100..100. Kelvin → our temp is a rough linear map (≈6500 K neutral).
  Flagged in the honest caveat.
- It's a **translation, not a port** — Adobe's Process-2012 semantics + a different
  render engine mean it won't be pixel-identical. The UI labels imported XMP
  "approximate"; local adjustments/masks are skipped (different model).

**Verification:** `vitest` (7 tests) maps a representative XMP (attribute form +
element-form tone curve + HSL + color grade) and checks the dispatcher routes
`.xmp` vs `.lrwpreset`. `preview_eval` end-to-end: a strong XMP (+1.5 EV, sat
-100) parsed → applied → rendered turned source (180,90,60) into a brighter grey
(168,168,168) — the look really applies. `typecheck` + 82 vitest + web `build`
green.

**Deferred:** `.lrtemplate`, Capture One `.costyle`, `.dcp` profiles, and XMP
**sidecar** auto-apply on RAW import (the parser handles sidecar content; wiring
it to the matching imported file is the remaining piece).

---

## 2026-06-14 — Add-on: profile / film-sim 3D-LUT stage

**Decision:** added a WebGL2 `TEXTURE_3D` LUT stage to the develop shader for
camera profiles / Fuji film-sims. Applied to the **base-developed `[0,1]` color**
(right after the headroom clamp, before the creative stages), trilinear-sampled,
identity by default. `.cube` LUTs are parsed (`lut.ts`) into a red-fastest RGB
array that uploads directly as a 3D texture; they live in `lutStore` (session-
scoped) and are referenced by `EditState.profile` — callers pass
`resolveLut(edits)` to `render`, mirroring how `imageStore` keeps heavy data out
of edit state.

**Gotchas:**
- **`sampler3D` needs an explicit precision** in GLSL ES 3.00 (`sampler2D` got a
  default; `sampler3D` did not) → "No precision specified" compile error until I
  added `precision highp sampler3D;`. Classic blank-screen-on-shader-error trap.
- **Half-texel LUT addressing.** Sampling a size-N LUT at raw `[0,1]` clamps at
  the edges; map to node centers with `col*(N-1)/N + 0.5/N` so the endpoints hit
  the corner nodes exactly.
- **8-bit RGBA8 3D texture** for the LUT nodes (not f16): trilinear filtering of
  RGBA8 is guaranteed everywhere, and the GPU interpolates at higher precision
  between nodes, so a 33³ creative LUT is smooth. (f16 nodes would be marginally
  better but add a float-linear-filter dependency for little gain.)

**Where it sits:** including `uUseLut` in the `artistic` bool means the float
headroom is clamped to `[0,1]` before the LUT (a LUT's domain is `[0,1]`), exactly
as the other display-referred stages.

**Verification (headless):** `cargo`-free — `vitest` covers the `.cube` parser (5
tests: identity, fractional, bad-count, missing-size, 1D rejection). `preview_eval`
proved the GPU stage: a 2³ **R↔B-swap** LUT turns source (200,100,50) into
(50,100,200); an identity LUT and no-LUT both leave it unchanged; `getError`
clean. `lutStore` add/resolve/list verified. The Profile panel renders in Develop;
`typecheck` + 75 vitest + web `build` green.

**Deferred (honest):** no bundled film-sims (no real Fuji LUT data to ship —
bring-your-own `.cube`), no RAF-makernote auto-select, no `.dcp`, no non-unit
DOMAIN remap. The core stage + import path is fully working.

---

## 2026-06-14 — Phase 4: tiled export for 100 MP+

**Decision:** TIFF export renders in independent tiles (`renderTiles`, default
2048²) so the GPU only ever holds a tile-sized FBO. Native streams each tile to a
Rust raster scratch file on disk (`export_tiff_open`/`write_tile`/`finalize`) so a
100 MP result never lives in JS either; web assembles in a JS buffer.

**Research finding that simplified everything — no halo needed.** The plan
budgeted a per-tile halo for NR/clarity/sharpen. But those stages sample the
**source texture**, never neighbouring *output* — and the source is one complete
texture (≤ 16384 px). So each output pixel depends only on source texels, making
output tiles **embarrassingly independent**. Halo/overlap is only needed for tiled
*source* (panoramas > 16384 px), which the plan defers — I throw a clear error.

**Bottleneck → the real fix: coordinate determinism.** First cut mapped a tile via
a normalized rect (`fUv = uTile.xy + vUv*uTile.zw`, interpolated varying). Diffing
tiled vs single-pass showed **~10 pixels off by ≤21/65535** — not a seam, but not
bit-exact. Cause: with non-power-of-2 tile fractions, the float rounding of that
transform (and of the rasterizer's `vUv` interpolation across a differently-scaled
quad) drifts sub-ULP, which `grain`'s `floor()` and the mask `smoothstep` edges
amplify to ±1. Clean power-of-2 boundaries (x=64) were already bit-identical,
which pinned it to coordinate rounding.
  - **Fix:** derive `fUv` from `gl_FragCoord` + the tile's *integer* pixel offset
    (`uTileRect`, `uFullSize`): `fUv = (uTileRect.xy + vec2(gl_FragCoord.x,
    uTileRect.w - gl_FragCoord.y)) / uFullSize`. The numerator is exact integer
    arithmetic (pixel + 0.5) identical across any tiling; one divide by the same
    full size. Result: **bit-identical** (0 diff) with grain + sharpen + mask
    across non-power-of-2 boundaries. The develop vertex shader no longer needs a
    `vUv` varying at all.
  - This also made the preview coordinate exact (was interpolated) — sub-ULP, no
    visible change; unedited identity (128→128) and f16 headroom (4.0) still hold.

**Cleanup:** the streaming path supersedes Phase 3's `saveTiffNative`, so I removed
it and the now-unused `encode_tiff` command (its encoder fn `encode_tiff16_file`
lives on — `export_finalize` uses it). Cancel = `AbortController`; the tile loop
checks `signal` and `await`s a macrotask each tile so the UI can paint + abort.

**Verification (headless — strong):**
- `cargo test`: `tiled_assembly_places_tiles_correctly` scatters two tiles into a
  4×2 raster and round-trips the exact pixels; the 16-bit TIFF encoder round-trips.
  4/4 Rust tests pass, no warnings.
- `preview_eval`: tiled (non-pow2 `tileSize=60`, 2×2) vs single-pass with grain +
  sharpen + clarity + vignette + mask → **maxDiff 0, bit-identical**. GPU memory
  bounded (tile FBO ≤ tileSize). No Phase 1/2 regression. `typecheck` + 70 vitest +
  web `build` green.
- The per-tile yield is throttled in the *headless* preview (background-tab timer
  clamping made many-tile runs time out at 30 s) — a test-harness artifact, not a
  real-app issue; verified with few tiles instead.

**Needs manual confirmation (native GUI):** `pnpm tauri:dev`, export a 100 MP-class
TIFF and watch memory stay bounded (no full-result GPU/JS allocation); confirm the
streamed Rust assembly + progress + Cancel. Mechanics are cargo-tested + browser-
proven; only the live Tauri streaming path is unverified.

---

## 2026-06-14 — Phase 3: export dialog (JPEG quality / 16-bit TIFF / Instagram)

**Decision:** a real export UI (`ExportDialog`) + an orchestration module
(`lib/exportImage.ts`, `runExport`) that resolves the full-res source once
(native re-decode f16 / web bitmap) and routes by format. The **same develop
shader** feeds every format — preview ≡ export, no second develop path.

**16-bit TIFF — getting 16-bit out of the GPU.** The develop pass writes *linear*
to the `RGBA16F` FBO. For TIFF I read it back as half-float (`readFboHalf`) and
apply the output transform (linear → sRGB, 16-bit). The OETF is a `pow()`, so a
per-pixel call would dominate a 100 MP export — instead a **65536-entry LUT keyed
by the f16 bit pattern** turns the readback into a memcpy-speed loop (build cost:
65536 `pow`s, once). Rows are flipped to top-origin (the FBO is bottom-origin).

**Two TIFF encoders, by platform — deliberate, not duplication for its own sake:**
- **Web** (`lib/tiff.ts`): the 16-bit data is already a `Uint16Array` in JS, so a
  ~60-line baseline TIFF writer packs it into a Blob directly — no codec, no Rust,
  and it's the path the browser preview can actually verify.
- **Native** (`encode.rs` + `encode_tiff` command): the buffer is staged to a temp
  file and the `image` crate writes the TIFF. Keeps a 100+ MB payload off IPC and
  is the encoder the **Phase 4 tiled exporter** will stream tiles into.
Both are tested (vitest round-trips the JS container; `cargo test` round-trips the
Rust encoder at full 16-bit depth), so they can't silently diverge.

**JPEG / Instagram** stay on the browser `canvas.toBlob('image/jpeg', q)` (after
the display pass), which is the right tool and keeps the 8-bit path simple.
Instagram center-crops to the chosen aspect (composing the IG sub-crop onto the
user's edit crop) or fits the long edge to 1080.

**Gotchas:**
- **TIFF row order.** The float FBO is bottom-origin (GL); TIFF is top-origin.
  Flip when packing or the file is upside-down.
- **fs scope for the native temp.** The 16-bit staging file is written *beside* the
  chosen output path (covered by the `$HOME`/`/Volumes` write scope), so I widened
  `fs:allow-remove` to match. Avoids `$TEMP` symlink/scope guesswork.
- **⌘E** now opens the dialog (was a direct one-shot JPEG export).

**Verification (headless — strong):**
- `cargo test`: `encode_tiff` round-trips a known 16-bit buffer **exactly** (decode
  back, compare all samples) — proves real 16-bit, not 8-bit upscaled.
- `vitest`: the JS TIFF encoder round-trips (parse header + samples back).
- `preview_eval`: an f16 linear gradient through `renderTiff16` yields **600
  distinct 16-bit levels** (8-bit caps at 256), a valid `II,42` TIFF container;
  JPEG q=0.5 vs 0.95 scales file size; Instagram presets are *exactly* 1080 on the
  long edge (1080², 1080×1350, 1080×566, fit 1080×810). The dialog opens from the
  real Export button, switches formats, and shows live output dims + the right
  controls per format. `typecheck` + 70 vitest + web `build` green.

**Needs manual confirmation (native GUI):** `pnpm tauri:dev`, export a 16-bit TIFF
of a real RAF and open it in Photoshop/Preview (full res, 16-bit, correct color);
confirm the native Save dialog + `encode_tiff` temp-file round-trip. The encoder
is cargo-tested; only the live Tauri save/IPC path is unverified.

---

## 2026-06-14 — Phase 2: 16-bit native decode + lossless f16 transport

**Decision:** native RAW now decodes to **16-bit scene-linear** and reaches the
GPU with **no lossy step**. libraw runs at `output_bps = 16`, `gamm = [1,1]`
(unity gamma = no tone curve), sRGB primaries, camera WB. Rust normalizes the
u16 (white = 65535 → 1.0), converts to **f16 RGBA**, and writes a raw buffer to
`$TMPDIR/lr_*.f16rgba`; the frontend reads it into a `Uint16Array` and uploads
`RGBA16F`/`HALF_FLOAT`. The old base64-JPEG transport is gone for native.

**Why a temp file, not IPC:** an f16 RGBA proxy is ~80 MB; a full 24 MP frame is
~190 MB; 100 MP ≈ 800 MB. Base64 over the IPC bridge would inflate that ~33% and
stall. A temp file the frontend memory-maps and deletes is the cheap path the
plan called for.

**Why convert linear→perceptual on *sample* (the key shader insight):** the
NR/detail/artistic stages were tuned for an sRGB-encoded carrier. Rather than
fork them, `sampleImg` does `uInputLinear ? linearToSrgb(texel) : texel`, so a
native linear texel enters the *same* perceptual carrier as a web sRGB texel;
the WB block's `srgbToLinear()` then recovers the exact linear value losslessly.
One pipeline, both source kinds, and **source headroom (> 1.0) flows straight
through** — an 8-bit source maxes at linear 1.0, but a 16-bit source can deliver
linear 4.0 and have it survive into the float FBO with no exposure push.

**`imageStore` is now a tagged union** `SourceImage = BitmapSource | F16Source`.
`setImage` branches on `kind` for the upload format; `TexEntry.linear` drives
`uInputLinear`. f16 proxies have no `ImageBitmap`, so their import thumbnail is
**GPU-rendered** (`renderSourceThumbnail`) instead of a CPU `drawImage`.

**Gotchas / decisions:**
- **Endianness.** libraw emits native-endian u16; Rust writes f16 **little-endian**
  (`to_le_bytes`) and the frontend reads a host-endian `Uint16Array`. All Tauri
  desktop targets (macOS x86_64/aarch64) are LE, so they agree. Documented at
  both ends; would need a byteswap on a BE host (none shipped).
- **fs scope.** macOS `temp_dir()` is `/var/folders/...`, a symlink to
  `/private/var/...`. Rust `canonicalize()`s the path so it matches the existing
  `/private/**` read scope; added `fs:allow-remove` for cleanup.
- **`no_auto_bright = 0`** kept (same baseline exposure as the old 8-bit proxy),
  so the look doesn't jump — the win is 16-bit *precision/latitude*, not a
  re-exposure. Auto-bright clips a few % of highlights at the white level either
  way; recoverable highlights are the ones below it that 8-bit quantized away.
- Kept the old `decode_raw` (8-bit JPEG) command + test alongside the new
  `decode_raw_f16` — proves the legacy path still compiles/runs and avoids
  dead-code churn.

**Verification (headless — strong):**
- `cargo test` on the real X-T2 RAF: 16-bit proxy decodes to **16 120 distinct
  levels** (8-bit holds ≤256), max linearity error **0.0492** vs
  `srgbToLinear(8-bit sRGB)`, and midtones sit below their sRGB values — i.e. the
  buffer really is linear. The f16 temp file is exactly `w*h*4*2` bytes.
- `preview_eval` with a **synthesized f16 source** (no native app needed):
  a linear-4.0 source yields `fboStats().max = 4.0` with **no** exposure (source
  headroom an 8-bit input can't hold); −3 EV recovers that "blown" patch from 255
  to **187** (detail back); a linear-0.25 source displays at **137** =
  `linearToSrgb(0.25)·255`. `getError` clean. The web 8-bit path stays
  pixel-identical (128→128) and all samples still render in the UI.
- `pnpm typecheck` + 68 vitest + web `pnpm build` green.

**Needs manual confirmation (native GUI — cannot headless):** `pnpm tauri:dev`,
import the real RAF, confirm WKWebView gives the f16 proxy (fast), the temp-file
IPC round-trip works end-to-end, and pulling exposure/highlights down reveals
highlight gradation the old 8-bit proxy couldn't. The decode + GPU mechanics are
both proven above; only the live WKWebView + Tauri-IPC/fs path is unverified.

---

## 2026-06-14 — Phase 1: float / linear pipeline core (WebGL2 + RGBA16F)

**Decision:** converted the renderer from WebGL1 single-pass to **WebGL2
two-pass**: a develop shader renders the stage chain into an offscreen
**`RGBA16F`** framebuffer in **linear light**, then a tiny display shader applies
the sRGB OETF to the 8-bit canvas. Dropped WebGL1 entirely (clear "WebGL2
required" throw) rather than maintain two paths. The sRGB transfer functions now
live once in `src/lib/color.ts` (real IEC piecewise EOTF/OETF) and are exported
both as TS (unit-tested) and as a GLSL string injected into both shaders — one
source of truth, replacing the old `col*col`/`sqrt` gamma-2.0 approximation.

**The ordering question (the crux), and how I resolved the tension between "no
visible regression" and "correct linear math":**
- Light-like ops (WB, exposure) run in **true linear**; artistic ops (contrast,
  curve, HSL, grade, saturation, masks) stay in the **perceptual sRGB carrier**,
  like Lightroom/C1. Highlights/shadows/whites/blacks act on the perceptual
  carrier but I **removed the unconditional `clamp(col,0,1)`** that used to sit
  after them.
- **Key insight that makes regression near-zero:** `linearToSrgb∘srgbToLinear` is
  the identity, so an **unedited photo is pixel-identical** to the old pipeline
  (verified: 128→128, 250→250, 255→255; old-vs-new mean diff = 0.00). Only
  exposure/WB-pushed edits shift, and only by ~1%, in the *more correct*
  true-sRGB direction (Bright & Airy mean Δ ≤ 2.1/255).
- **Headroom mechanism:** clamp to [0,1] only when a display-referred artistic
  stage is *actually active* (it needs bounded input); a light-only edit flows
  unclamped into the float FBO. Headroom test confirmed: +3 EV → FBO max **7.996**
  (8-bit would clamp to 1.0); +3 EV then highlights −100 → **1.254** (smooth
  recovery, data not destroyed).

**Bottleneck / gotcha — the display-pass vertical flip:** the develop pass's
`vUv` bakes in a top-left-origin flip meant for sampling the *source* image. The
display pass must **not** reuse it to resample the FBO (that double-flips and
mirrors the image). Fix: the display vertex shader samples in raw framebuffer
coords (`aPos*0.5+0.5`), so screen pixel P reads FBO pixel P. Net orientation is
identical to the old single-pass output (the offscreen export/thumbnail callers
needed no change).

**Alternatives weighed:**
- *FBO stores perceptual sRGB* (trivial display pass) vs *FBO stores linear*
  (display applies OETF). Chose **linear FBO** — Phase 3 export reads it back and
  applies the output transform, so this keeps preview≡export with one shader.
- *Move highlights/shadows into linear too* (plan's literal suggestion) vs *keep
  them perceptual*. Kept **perceptual** to preserve the tuned look (thresholds
  were calibrated in perceptual luma); they still benefit from the removed clamp
  + float precision. Documented the ordering in ARCHITECTURE.md §4 as required.

**Verification:** `preview_eval` against the real renderer — WebGL2 context +
`EXT_color_buffer_float` present, `gl.getError()` clean (0), `RGBA16F` FBO
readback proves >1.0 survives (an 8-bit buffer can't). Live develop view renders
the samples correctly and applies presets. `pnpm typecheck` + 68 vitest tests +
web `pnpm build` all green. The native Tauri GUI was **not** driven (can't be
headless) — see the manual-launch checklist note below.

**Needs manual confirmation (native GUI):** `pnpm tauri:dev`, import a RAF,
confirm WKWebView gives a WebGL2 context with the float extension and the preview
matches the web preview. (Web/Chromium is proven; WKWebView is the remaining
unknown until Phase 2's manual check.)

**Red herring for future readers:** during stash/reload churn the Vite dev
console showed `does not provide an export named 'pickImportFiles'` — a **stale
HMR ghost** (timestamp decoded to the *previous day*; the symbol exists nowhere
in the tree; `pnpm build` is clean). Not a real error.

---

## 2026-06-14 — Renamed the app to "Patina"

**Decision:** the product is now **Patina** (was "Lightroom", an Adobe
trademark — unusable for a real release). "Patina" = the crafted aesthetic
character a photo takes on as you develop it; badge "Pa" in verdigris green
(#86cdad on #233028). Renamed across UI (TopBar, favicon, title), configs
(`package.json`, `tauri.conf.json` productName + bundle id
`co.codeandwaves.patina`, Cargo package + `patina_lib`, launch.json), the app
icon, and docs.

**Kept on purpose:** "Lightroom/Capture One-**style**" genre descriptors and
references to importing real **Lightroom `.xmp`** files — those name the
category/interop, not our product.

**Backward-compat:** preset format marker is now `patina-preset` and the
extension `.patina`, but the parser still accepts the old `lightroom-web-preset`
/ `.lrwpreset`, and `loadUserPresets` falls back to the old localStorage key —
so nothing a user already saved is lost.

---

## 2026-06-14 — Preset/profile interop added to the plan

**Gap found:** we only import our own `.lrwpreset`/`.json`. Saving a custom
preset + applying it to other photos already works; choosing export format/
quality is covered by the pipeline plan's Phase 3; but importing **XMP**
(Lightroom) and other common formats was missing from both code and plan.

**Decision:** add a preset/profile interop workstream to the plan — XMP
(primary), `.lrtemplate`, `.cube` LUTs, `.dcp` profiles, `.costyle`. Map each
to our `EditState` (or the profile/LUT stage) through the existing sanitizer so
imports land in the normal user-preset list. **Honest caveat:** XMP import is a
*value translation*, not Adobe-identical — different engine + Process-2012
ranges; label imported looks as approximate in the UI.

---

## 2026-06-14 — Path to true 16-bit / pro color (planned)

**Decision:** commit to a **16-bit, linear-light WebGL2 float pipeline** for the
native app, because an 8-bit pipeline cannot give professionals real
highlight/shadow recovery latitude. See [plans/16-bit-pipeline.md](plans/16-bit-pipeline.md).

**Research — GPU capability (confirmed on M1 Pro, ANGLE Metal):** WebGL2 +
`EXT_color_buffer_float` (render to `RGBA32F`) + `EXT_color_buffer_half_float`
(`RGBA16F`) + `OES_texture_float_linear` are all available. `MAX_TEXTURE_SIZE`
is 16384 → images wider than ~16k px need **tiled export**.

**Color science research (why "match Capture One" is the wrong target):**
- Capture One's loved Fuji color comes from **proprietary ICC profiles** + a
  closed engine — not DCP, and not available. We cannot clone it.
- Lightroom's weaker Fuji reputation is mostly **X-Trans demosaic** artifacts
  ("worms") + base-color preference, *not* DCP. DCP is actually Adobe's
  film-sim *mechanism*. We already use libraw's Markesteijn demosaic (good).
- Realistic path to authentic Fuji color: **film-sim LUTs** (Provia, Classic
  Neg, …), ideally generated from the user's own RAF+JPEG pairs, applied via a
  GPU **profile/LUT stage** (rides on WebGL2 3D textures). Custom *measured*
  camera profiles (ColorChecker) are parked in [v2/color-checker.md](v2/color-checker.md).

**Known quality flaws to fix in the rewrite:**
- Working space is **8-bit sRGB** (libraw `output_bps=8`) — loses raw latitude.
- Native export **double-JPEGs**: the full-res decode is JPEG'd (q92) for IPC
  transport, then the WebGL export JPEG's again. Transport must become lossless.

---

## 2026-06-14 — Native RAW decode (libraw)

**Decision:** decode RAW natively in Rust via **`libraw-rs-sys`** (vendors +
statically compiles libraw 0.20.1 — no system dependency).

**Bottleneck → pivot:** first tried **imagepipe / rawloader** (pure Rust). It
compiled but **failed on the real file**: `"Don't know how to decode image"`.
Cause: the sample is a *14-bit **compressed** RAF*, and rawloader only handles
*uncompressed* Fuji RAF. Modern Fuji bodies shoot compressed/lossless by
default, so this was disqualifying. libraw handles compressed X-Trans
(`fuji_compressed.cpp` + `xtrans_demosaic.cpp` are in the vendored source).

**Performance findings (24 MP X-T2 compressed RAF, Apple Silicon):**
- Editing import uses libraw **half-size mode** (skips the costly demosaic) →
  **~1.3 s** proxy vs **~18 s** for the old WASM decode (~14×).
- Full-resolution decode (export) is **~14 s** — dominated by the Markesteijn
  3-pass X-Trans demosaic. `opt-level` did *not* move this much.

**Decisions made along the way:**
- Release `opt-level` was `"s"` (size) → made the vendored libraw compile `-Os`
  (slow runtime). Changed to **`opt-level = 3`** so libraw compiles `-O3`.
- Used the **sys-level FFI directly** (not the high-level `libraw-rs` wrapper)
  to set `use_camera_wb = 1` (the wrapper can't) and `half_size` for the proxy.

**Gotchas:**
- The sys crate's Rust lib name is **`libraw_sys`**, not `libraw_rs_sys`.
- `git commit -m "...backticks..."` in zsh ran the backticked words as commands
  and silently dropped them from the message. Use a heredoc.

---

## 2026-06-13/14 — Two distribution targets (web + native)

**Decision:** ship **both** a static web app (VPS, `deploy/`) and a **native
macOS app via Tauri** (`src-tauri/`), from **one codebase**.

**Why Tauri over Swift/Xcode (user asked):** the whole editor is already
React + WebGL; Tauri reuses it via the system WebView and adds a thin Rust
layer. Swift/Metal means rewriting everything. Crucially, for 100 MB+ images
the **performance ceiling lives in the native (Rust) layer either way**, so
Swift's only real edge (zero-overhead interactive rendering) is moot once we
edit a proxy. And we want both web + native → a shared codebase is decisive.
Electron is the fallback if WebGL misbehaves in WKWebView (it didn't matter
here since heavy work is in Rust + small tiles).

**Architecture for heavy images:** edit a **proxy**, render the **full-res
export natively/tiled**, because the browser/WebView hits hard walls at 100 MP:
tab memory (~2–4 GB), canvas/texture caps (WebKit), and WASM decode time. Tauri
inherits WKWebView's limits, so the full-res path must stay out of the WebView.

**Bottleneck:** the `.dmg` bundling step (`bundle_dmg.sh`) needs an interactive
Finder/AppleScript session and fails headlessly; the `.app` builds fine.

**Research:** libraw-wasm runs **single-threaded** in a Worker, so no
COOP/COEP cross-origin-isolation headers are needed (confirmed empirically —
the web app decoded a real RAF without them).

---

## 2026-06-13 — Pro develop features (masking, color grading, NR/dehaze)

**Decision:** of the many Lightroom/C1 features missing, built the **3 most
defining**: local-adjustment **masks** (radial + linear), **color grading**
(3-way wheels), **noise reduction + dehaze**. Deferred: brush masks,
healing/clone, geometry/straighten, lens corrections, catalog persistence.

**Bottleneck (shader crash → blank app):** GLSL ES 1.0 forbids indexing a
uniform array by a **function parameter** — only a constant-bound loop index.
The mask-weight helper took `int i` → compile error → since `PhotoCanvas` has
**no error boundary**, the whole app went blank. Fix: **inline** the mask loop
so `uMaskGeoA[i]` is indexed by the loop variable. Lesson: when the screen goes
black, manually compile the shader (`import('/src/lib/gl/shaders.ts')`).

---

## 2026-06-12/13 — RAW/TIFF import + preset sharing (web)

**Decision:** decode RAW in-browser with **libraw-wasm** (its own Worker) and
TIFF with **utif2**; extension-routed in `src/lib/raw/decode.ts`.

**Decision (preset sharing):** a versioned **`.lrwpreset`** JSON format with a
**sanitizing importer** — untrusted files from other users have unknown keys
dropped, numbers clamped to slider ranges, curve/HSL/grade shapes validated, so
a malicious file can't corrupt edit state.

**Decision (import progress):** LibRaw gives no mid-decode progress, so the bar
tracks **real stage boundaries** (read → decode → finish) and glides
asymptotically within the long decode stage.

---

## 2026-06-12 — Project genesis

**Decision:** built a Lightroom-style editor as **Vite + React 19 + TypeScript**
with a **WebGL fragment-shader** develop pipeline (real-time, GPU per-pixel).
Edits are **normalized parameters** on an immutable `EditState`, giving
non-destructive editing + undo/redo via history snapshots.

**Bottleneck:** `PhotoCanvas` created a `GLRenderer` per mount; React
StrictMode's double-invoke + remounts created multiple WebGL contexts on one
canvas (a canvas yields only one). Fix: a **`rendererFor(canvas)` WeakMap
cache**. Also: pnpm 11 blocked esbuild's postinstall; allow it via
`onlyBuiltDependencies` / `pnpm-workspace.yaml`.
