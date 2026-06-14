# v2 — Custom camera profiling (ColorChecker)

**Status:** deferred (parked for v2). Not being built now. This documents the
idea so we can pick it up later.

The goal: build *our own* camera color profiles and color engine, calibrated to
a specific Fujifilm body (e.g. X-T5), instead of relying on libraw's generic
matrix or licensed Adobe DCP / Capture One profiles. With this we can claim
measurably accurate, body-specific color that is genuinely ours.

---

## 1. Motivation

- **Fuji color parity.** Capture One is loved for Fuji rendering because it
  ships proprietary, hand-tuned per-camera ICC profiles. Those are closed —
  we cannot copy them. The only way to legitimately get "C1-class" color that
  is *ours* is to characterize the camera ourselves.
- **Accuracy, not vibes.** A measured profile lets us report objective color
  error (mean / 95th / max ΔE2000) and optimize against it — the same way real
  profiling tools do. "Our color" becomes a number, not an opinion.
- **Body-specific.** Sensor + color-filter-array response varies slightly
  between samples and models. A profile made from *your* camera beats any
  generic one.
- **No licensing risk.** We never redistribute Adobe's or Capture One's
  profiles. Everything is generated from the user's own camera.
- **Foundation for the look.** Once neutral/accurate color is nailed, the
  creative film-sim looks (Provia, Classic Neg, Nostalgic Neg, Eterna…) sit on
  top as LUTs — ideally generated from the camera's own RAF+JPEG pairs.

---

## 2. Background — how camera color works

A camera does not record color; it records sensor RGB values that depend on the
CFA spectral sensitivities. To get *correct* color you need a characterization:

```
raw mosaic → demosaic → camera-native linear RGB → [PROFILE] → CIE XYZ
           → working space → edits → output space (sRGB / Display P3 / …)
```

The `[PROFILE]` step is what we want to build. A profile is typically:

- a **3×3 color matrix** (camera RGB → XYZ) — the colorimetric core,
- optionally a **HueSat/3D LUT** correcting residual errors the linear matrix
  cannot (especially saturated colors),
- optionally a **tone curve**,
- ideally **two illuminants** (e.g. daylight + tungsten) so color is correct
  across lighting (Bradford chromatic adaptation between them).

libraw already applies a built-in matrix (decent baseline). DCP/ICC are just
container formats for the same data. Our profile can be our own format and/or
exported as DCP/ICC for interop.

---

## 3. The advantage (what we gain)

| Without (today) | With a measured profile |
|---|---|
| libraw's generic X-Trans matrix | Calibrated to *this* body |
| color quality = "looks fine" | color quality = measured ΔE2000 |
| dependent on others' profiles | our own engine + IP |
| single-illuminant approximation | dual-illuminant, correct across light |

Realistic ceiling: a 24-patch ColorChecker profile gets **colorimetrically
accurate** color (often mean ΔE < 1.5). Matching Capture One's *aesthetic* is
separate craft (the look), but accuracy we can match or beat.

---

## 4. Hardware required

**Minimum (good):**
- An **X-Rite / Calibrite ColorChecker** target:
  - Classic (24 patches, ~$80–100) — fine for a solid matrix profile.
  - Passport Photo (~$120) — portable, includes a creative-enhancement target.
- **Even, high-CRI lighting:** overcast daylight / open shade for a daylight
  profile, or a high-CRI continuous/strobe source. No glare, target flat to the
  sensor, evenly lit corner-to-corner.
- **Tripod**, base ISO, manual exposure (lightest neutral patch just below
  clipping), fixed manual WB.

**Better (pro accuracy):**
- **ColorChecker SG / Digital SG** (140 patches) — far better LUT, especially
  saturated colors and skin tones.
- A **spectrophotometer** (e.g. i1Pro/i1Studio) to *measure your specific
  chart's* patch values — printed reference values drift as the chart ages.
- **Two illuminants** (a daylight-balanced and a tungsten-balanced shot) for a
  dual-illuminant profile.

**Lab-grade (overkill):**
- A **monochromator** to measure the camera's true spectral sensitivities —
  the gold standard, but unnecessary for excellent results.

---

## 5. How to build it

### 5a. Capture workflow (the user does this once per body)
1. Light the chart evenly with a known source; mount camera on a tripod.
2. Base ISO, manual WB, expose the brightest neutral patch just under clipping.
3. Shoot RAF (optionally also a JPEG per film sim for the look LUTs).
4. (Optional) repeat under a second illuminant for dual-illuminant accuracy.

### 5b. The profiler (the software we build)
1. **Decode** the RAF to linear, demosaiced, *camera-native* RGB — no matrix,
   no creative tone. White-balance to neutral using the gray patches.
2. **Detect the chart** and average the RGB of each patch (auto-locate from the
   corners, or manual placement).
3. **Reference values:** the known CIE XYZ/Lab of each patch (X-Rite published
   values, or measured with a spectro for that exact chart).
4. **Solve** for the camera-RGB→XYZ matrix that minimizes ΔE2000 over all
   patches (white-point-preserving constrained least squares; optionally
   root-polynomial terms). Then fit a **3D LUT** to mop up residual error.
5. **Validate:** report mean / 95th-percentile / max ΔE2000. Iterate.
6. **Output:** store as our profile (matrix + LUT + tone curve); optionally
   export DCP/ICC.

### 5c. Don't reinvent the math — proven prior art
- **dcamprof** (Anders Torger, open source): generates DCP/ICC from
  ColorChecker or spectral data, with ΔE reporting. We can integrate / shell
  out to it, or port its core.
- **Argyll CMS:** ICC camera profiling.
- **colour-science** (Python): the underlying colorimetry math.

So this is a *solved* problem we implement/wrap, not novel research.

### 5d. The film-sim "look" (separate from accuracy)
For the Fuji film simulations, shoot **RAF + in-camera JPEG pairs** per sim and
derive a 3D LUT mapping our neutral render → the camera's JPEG. This reproduces
*your* X-T5's looks exactly, with no licensing issues. Read the film-sim tag
embedded in the RAF to auto-apply the matching LUT.

---

## 6. How it plugs into the engine

The main app's 16-bit float pipeline gets a **profile stage** right after
decode: apply (matrix → 3D LUT → tone curve) on the GPU (WebGL2 3D textures +
linear float filtering, already confirmed on the target hardware). The profiler
above is a separate tool that *produces* the data this stage consumes. Building
the profile stage does **not** require the ColorChecker — film-sim LUTs and
imported profiles use the same stage — so the stage can ship first and the
measured-profile generator lands when we do the ColorChecker work.

---

## 7. Effort

Multi-phase R&D, but bounded:
1. Profile **application** stage in the pipeline (no chart needed).
2. ColorChecker **capture + patch extraction** tooling.
3. Matrix + LUT **solver** with ΔE validation (or integrate dcamprof).
4. Dual-illuminant + film-sim LUT generation.

---

## 8. References
- DNG 1.x spec — camera profile (DCP) structure: ColorMatrix, ForwardMatrix,
  HueSatMap, ProfileToneCurve.
- dcamprof docs (Anders Torger) — camera profiling theory + workflow.
- Argyll CMS documentation.
- X-Rite/Calibrite ColorChecker reference values.
