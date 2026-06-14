# Engineering Journal

Why decisions were made, bottlenecks hit, and research findings. Read this to
understand the *reasoning* behind the code. Newest entries at the top.

> **Maintenance:** every substantive task must append an entry here — the
> decision, the alternatives weighed, and any bottleneck/research. Keep it
> honest (record dead ends too).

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
