import { GLSL_SRGB } from '../color'

export const MAX_MASKS = 8

export const VERTEX_SHADER = `#version 300 es
in vec2 aPos;

void main() {
  // The fragment derives its full-image coordinate from gl_FragCoord (see fUv),
  // so the vertex stage only needs to place the fullscreen quad.
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`

/**
 * Develop pass. Runs the full stage chain and writes a **linear-light** color to
 * the RGBA16F framebuffer (the display pass applies the sRGB OETF). Light-like
 * operations (white balance, exposure) run in true linear via the sRGB EOTF;
 * artistic operations (contrast, curve, HSL, grade, saturation) stay in the
 * perceptual sRGB-encoded carrier, matching Lightroom/C1. See ARCHITECTURE.md §4.
 *
 * Headroom: values above 1.0 are intentionally **not** clamped in the light /
 * recovery stages, so the float buffer preserves blown-but-recoverable
 * highlights. We only clamp to [0,1] when a display-referred artistic stage is
 * actually active (it needs bounded input), and on final output to the screen.
 */
export const FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp sampler3D;

out vec4 fragColor;

uniform sampler2D uImage;
uniform sampler2D uCurve;
uniform vec2 uTexel;       // texel size of the source image
uniform vec4 uCrop;        // x, y, w, h in normalized image space (top-left origin)
uniform float uInputLinear; // 1.0 when uImage holds linear data (native 16-bit f16)
uniform vec4 uTileRect;    // this tile's pixel rect in the full output: (x0, y0, tileW, tileH)
uniform vec2 uFullSize;    // full output size in pixels (whole-image render: uTileRect = (0,0,W,H))

uniform float uTemp;       // -1..1
uniform float uTint;       // -1..1
uniform float uExposure;   // EV, -5..5
uniform float uContrast;   // -1..1
uniform float uHighlights; // -1..1
uniform float uShadows;    // -1..1
uniform float uWhites;     // -1..1
uniform float uBlacks;     // -1..1
uniform float uClarity;    // -1..1
uniform float uDehaze;     // -1..1
uniform float uVibrance;   // -1..1
uniform float uSaturation; // -1..1
uniform float uSharpen;    // 0..1
uniform float uLumNR;      // 0..1
uniform float uColorNR;    // 0..1
uniform float uVignette;   // -1..1 (negative darkens corners)
uniform float uGrain;      // 0..1
uniform float uGrainSeed;
uniform float uUseCurve;   // 1.0 when a non-identity tone curve is set
uniform float uUseHsl;     // 1.0 when any HSL band adjustment is set

uniform float uHslHue[8];  // -1..1 each
uniform float uHslSat[8];
uniform float uHslLum[8];
uniform float uBandHues[8];

// --- Profile / film-sim 3D LUT (camera profile or creative look).
uniform sampler3D uLut;
uniform float uUseLut;     // 1.0 when a profile LUT is active
uniform float uLutSize;    // LUT edge length (e.g. 33)

// --- Color grading: per-region chroma tints (zero-luma) + luminance, plus blend/balance.
uniform float uUseCG;
uniform vec3 uCGShadow;
uniform vec3 uCGMid;
uniform vec3 uCGHigh;
uniform vec3 uCGGlobal;
uniform float uCGShadowLum;
uniform float uCGMidLum;
uniform float uCGHighLum;
uniform float uCGGlobalLum;
uniform float uCGBalance;  // -1..1

// --- Masks (local adjustments).
uniform float uMaskCount;
uniform float uMaskType[8];    // 0 = radial, 1 = linear
uniform float uMaskInvert[8];  // 0/1
uniform vec4 uMaskGeoA[8];     // radial: (cx,cy,rx,ry) ; linear: (x1,y1,x2,y2)
uniform float uMaskFeather[8]; // radial feather 0..1
uniform vec4 uMaskTone[8];     // exposure, contrast, highlights, shadows
uniform vec4 uMaskTone2[8];    // whites, blacks, clarity, saturation
uniform vec4 uMaskWB[8];       // temp, tint, _, _

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

${GLSL_SRGB}

vec3 sampleImg(vec2 uv) {
  vec3 t = texture(uImage, uCrop.xy + uv * uCrop.zw).rgb;
  // 8-bit web sources are sRGB-encoded (use as-is). Native f16 is already linear;
  // re-encode to the perceptual carrier the NR/detail/artistic stages expect — the
  // WB block's srgbToLinear() then recovers the exact linear value (lossless), so
  // both source kinds share one pipeline and headroom (> 1.0) survives.
  return uInputLinear > 0.5 ? linearToSrgb(t) : t;
}

vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  float e = 1.0e-10;
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}

vec3 hsv2rgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

void nrTap(vec2 uv, vec2 off, float l0, inout vec3 acc, inout float wsum) {
  vec3 s = sampleImg(uv + off);
  // Range weight stops the blur at edges (large luma difference => low weight).
  float rw = 1.0 - smoothstep(0.0, 0.22, abs(dot(s, LUMA) - l0));
  acc += s * rw;
  wsum += rw;
}

/** Local develop applied inside a mask. Mirrors the global tonal math in compact form. */
vec3 applyLocal(vec3 col, vec4 tone, vec4 tone2, vec2 wb, float clarityDetail) {
  float exposure = tone.x;
  float contrast = tone.y;
  float highlights = tone.z;
  float shadows = tone.w;
  float whites = tone2.x;
  float blacks = tone2.y;
  float clarity = tone2.z;
  float sat = tone2.w;

  vec3 c = col;

  float l0 = dot(c, LUMA);
  float midW = clamp(1.0 - abs(l0 - 0.5) * 1.6, 0.0, 1.0);
  c += clarityDetail * clarity * 0.9 * midW;

  // White balance + exposure in true linear light (same as the global path).
  vec3 lin = srgbToLinear(c);
  lin.r *= 1.0 + wb.x * 0.5;
  lin.b *= 1.0 - wb.x * 0.5;
  lin.g *= 1.0 - wb.y * 0.25;
  lin *= exp2(exposure);
  c = linearToSrgb(lin);

  float lum = dot(c, LUMA);
  c *= 1.0 + highlights * smoothstep(0.45, 1.0, lum) * 0.55;
  c *= 1.0 + shadows * (1.0 - smoothstep(0.0, 0.55, lum)) * 0.55;
  c *= 1.0 + whites * 0.22;
  c += blacks * 0.22 * (1.0 - smoothstep(0.0, 0.6, lum));
  c = clamp(c, 0.0, 1.0);

  if (contrast > 0.0) {
    vec3 s = c * c * (3.0 - 2.0 * c);
    c = mix(c, s, contrast * 0.9);
  } else {
    c = mix(c, vec3(0.5) + (c - vec3(0.5)) * 0.72, -contrast);
  }

  vec3 g = vec3(dot(c, LUMA));
  c = mix(g, c, 1.0 + sat);
  return clamp(c, 0.0, 1.0);
}

void main() {
  // fUv = this fragment's coordinate in the FULL output (0..1), derived from the
  // integer pixel grid via gl_FragCoord (top-origin) + the tile's pixel offset.
  // Doing the arithmetic in integer pixels before a single divide makes a tile's
  // result *bit-identical* to a whole-image render (no rasterizer-interpolation
  // drift), so source sampling and spatial effects are seamless across tiles.
  vec2 fUv = (uTileRect.xy + vec2(gl_FragCoord.x, uTileRect.w - gl_FragCoord.y)) / uFullSize;
  vec2 uv = fUv;
  vec3 col = sampleImg(uv);

  // --- Noise reduction: edge-aware luma/chroma smoothing on the source.
  if (uLumNR > 0.0 || uColorNR > 0.0) {
    float l0 = dot(col, LUMA);
    vec3 acc = col;
    float wsum = 1.0;
    vec2 px = uTexel;
    nrTap(uv, vec2(px.x, 0.0), l0, acc, wsum);
    nrTap(uv, vec2(-px.x, 0.0), l0, acc, wsum);
    nrTap(uv, vec2(0.0, px.y), l0, acc, wsum);
    nrTap(uv, vec2(0.0, -px.y), l0, acc, wsum);
    nrTap(uv, vec2(px.x, px.y), l0, acc, wsum);
    nrTap(uv, vec2(-px.x, px.y), l0, acc, wsum);
    nrTap(uv, vec2(px.x, -px.y), l0, acc, wsum);
    nrTap(uv, vec2(-px.x, -px.y), l0, acc, wsum);
    nrTap(uv, vec2(px.x, 0.0) * 2.0, l0, acc, wsum);
    nrTap(uv, vec2(-px.x, 0.0) * 2.0, l0, acc, wsum);
    nrTap(uv, vec2(0.0, px.y) * 2.0, l0, acc, wsum);
    nrTap(uv, vec2(0.0, -px.y) * 2.0, l0, acc, wsum);
    vec3 mean = acc / wsum;
    float lm = dot(mean, LUMA);
    float newL = mix(l0, lm, uLumNR);
    vec3 newChroma = mix(col - l0, mean - lm, uColorNR);
    col = clamp(vec3(newL) + newChroma, 0.0, 1.0);
  }

  // --- Detail signals for clarity, sharpening, and local-mask clarity.
  float clarityDetail = 0.0;
  bool anyMask = uMaskCount > 0.5;
  if (uClarity != 0.0 || uSharpen > 0.0 || anyMask) {
    float l = dot(col, LUMA);

    float ls = 0.0;
    ls += dot(sampleImg(uv + vec2(uTexel.x, 0.0)), LUMA);
    ls += dot(sampleImg(uv - vec2(uTexel.x, 0.0)), LUMA);
    ls += dot(sampleImg(uv + vec2(0.0, uTexel.y)), LUMA);
    ls += dot(sampleImg(uv - vec2(0.0, uTexel.y)), LUMA);
    ls *= 0.25;

    vec2 r = uTexel * 7.0;
    float lc = 0.0;
    lc += dot(sampleImg(uv + vec2(r.x, 0.0)), LUMA);
    lc += dot(sampleImg(uv - vec2(r.x, 0.0)), LUMA);
    lc += dot(sampleImg(uv + vec2(0.0, r.y)), LUMA);
    lc += dot(sampleImg(uv - vec2(0.0, r.y)), LUMA);
    lc += dot(sampleImg(uv + r * 0.7), LUMA);
    lc += dot(sampleImg(uv - r * 0.7), LUMA);
    lc /= 6.0;

    clarityDetail = l - lc;
    float midW = clamp(1.0 - abs(l - 0.5) * 1.6, 0.0, 1.0);
    col += (l - ls) * uSharpen * 1.5 + clarityDetail * uClarity * 0.9 * midW;
  }

  // --- White balance + exposure in true linear light (sRGB EOTF, not col*col).
  // Output may exceed 1.0; left unclamped so the float buffer keeps headroom.
  vec3 lin = srgbToLinear(col);
  lin.r *= 1.0 + uTemp * 0.5;
  lin.b *= 1.0 - uTemp * 0.5;
  lin.g *= 1.0 - uTint * 0.25;
  lin *= exp2(uExposure);
  col = linearToSrgb(lin);

  float lum = dot(col, LUMA);

  // --- Highlights / shadows recovery (perceptual luma-masked, headroom-aware).
  float hMask = smoothstep(0.45, 1.0, lum);
  float sMask = 1.0 - smoothstep(0.0, 0.55, lum);
  col *= 1.0 + uHighlights * hMask * 0.55;
  col *= 1.0 + uShadows * sMask * 0.55;

  // --- Whites / blacks endpoints.
  col *= 1.0 + uWhites * 0.22;
  col += uBlacks * 0.22 * (1.0 - smoothstep(0.0, 0.6, lum));

  // Display-referred (artistic) stages need bounded input. Clamp to [0,1] only
  // when one is actually active, so a light-only edit keeps its float headroom.
  bool artistic = uContrast != 0.0 || uDehaze != 0.0 || uUseCurve > 0.5 ||
                  uUseHsl > 0.5 || uUseCG > 0.5 || uSaturation != 0.0 ||
                  uVibrance != 0.0 || uUseLut > 0.5 || anyMask;
  if (artistic) col = clamp(col, 0.0, 1.0);

  // --- Profile / film-sim 3D LUT. Trilinear-sampled on the base-developed [0,1]
  // color, before creative tone/color edits, so it acts like a camera profile.
  // The half-texel scale/offset maps [0,1] onto LUT node centers.
  if (uUseLut > 0.5) {
    vec3 lc = col * ((uLutSize - 1.0) / uLutSize) + (0.5 / uLutSize);
    col = texture(uLut, clamp(lc, 0.0, 1.0)).rgb;
  }

  // --- Contrast: smooth S-curve toward midpoint.
  if (uContrast > 0.0) {
    vec3 s = col * col * (3.0 - 2.0 * col);
    col = mix(col, s, uContrast * 0.9);
  } else if (uContrast < 0.0) {
    col = mix(col, vec3(0.5) + (col - vec3(0.5)) * 0.72, -uContrast);
  }

  // --- Dehaze: local-contrast + saturation lift, with veiling-light removal when positive.
  if (uDehaze != 0.0) {
    vec3 d = (col - 0.5) * (1.0 + uDehaze * (uDehaze > 0.0 ? 0.5 : 0.3)) + 0.5;
    if (uDehaze > 0.0) d -= uDehaze * 0.05;
    vec3 dg = vec3(dot(d, LUMA));
    d = mix(dg, d, 1.0 + uDehaze * 0.4);
    col = clamp(d, 0.0, 1.0);
  }

  // --- Tone curve LUT.
  if (uUseCurve > 0.5) {
    col.r = texture(uCurve, vec2(col.r, 0.5)).r;
    col.g = texture(uCurve, vec2(col.g, 0.5)).r;
    col.b = texture(uCurve, vec2(col.b, 0.5)).r;
  }

  // --- HSL color mixer (8 bands).
  if (uUseHsl > 0.5) {
    vec3 hsv = rgb2hsv(col);
    float hue = hsv.x * 360.0;
    float satW = smoothstep(0.02, 0.25, hsv.y);
    float hueShift = 0.0;
    float satAdj = 0.0;
    float lumAdj = 0.0;
    for (int i = 0; i < 8; i++) {
      float dh = abs(mod(hue - uBandHues[i] + 180.0, 360.0) - 180.0);
      float w = max(0.0, 1.0 - dh / 45.0);
      hueShift += uHslHue[i] * w;
      satAdj += uHslSat[i] * w;
      lumAdj += uHslLum[i] * w;
    }
    hsv.x = fract(hsv.x + hueShift * (30.0 / 360.0) + 1.0);
    hsv.y = clamp(hsv.y * (1.0 + satAdj * satW), 0.0, 1.0);
    hsv.z = clamp(hsv.z * (1.0 + lumAdj * 0.45 * satW), 0.0, 1.0);
    col = hsv2rgb(hsv);
  }

  // --- Color grading: tint shadows / midtones / highlights / global.
  if (uUseCG > 0.5) {
    float L = dot(col, LUMA);
    float split = 0.5 + uCGBalance * 0.3;
    float shW = 1.0 - smoothstep(0.0, split, L);
    float hiW = smoothstep(split, 1.0, L);
    float miW = clamp(1.0 - shW - hiW, 0.0, 1.0);
    col += (uCGShadow * shW + uCGMid * miW + uCGHigh * hiW + uCGGlobal) * 0.6;
    float lAdj = uCGShadowLum * shW + uCGMidLum * miW + uCGHighLum * hiW + uCGGlobalLum;
    col *= 1.0 + lAdj * 0.3;
    col = clamp(col, 0.0, 1.0);
  }

  // --- Vibrance (protects already-saturated pixels) and saturation.
  if (uSaturation != 0.0 || uVibrance != 0.0) {
    float maxc = max(col.r, max(col.g, col.b));
    float minc = min(col.r, min(col.g, col.b));
    float pxSat = maxc - minc;
    vec3 gray = vec3(dot(col, LUMA));
    col = mix(gray, col, 1.0 + uSaturation);
    col = mix(col, mix(gray, col, 1.0 + uVibrance), 1.0 - pxSat * 0.85);
    col = clamp(col, 0.0, 1.0);
  }

  // --- Local adjustment masks. Inlined so uniform arrays are indexed by the
  // loop variable (kept from the GLSL ES 1.0 era; harmless in 3.00).
  if (anyMask) {
    for (int i = 0; i < 8; i++) {
      if (float(i) >= uMaskCount) break;
      vec4 geo = uMaskGeoA[i];
      float w;
      if (uMaskType[i] < 0.5) {
        vec2 d = (fUv - geo.xy) / max(geo.zw, vec2(1e-4));
        float feather = clamp(uMaskFeather[i], 0.001, 1.0);
        w = 1.0 - smoothstep(1.0 - feather, 1.0, length(d));
      } else {
        vec2 axis = geo.zw - geo.xy;
        float t = dot(fUv - geo.xy, axis) / max(dot(axis, axis), 1e-6);
        w = 1.0 - smoothstep(0.0, 1.0, clamp(t, 0.0, 1.0));
      }
      if (uMaskInvert[i] > 0.5) w = 1.0 - w;
      if (w > 0.002) {
        vec3 local = applyLocal(col, uMaskTone[i], uMaskTone2[i], uMaskWB[i].xy, clarityDetail);
        col = mix(col, local, clamp(w, 0.0, 1.0));
      }
    }
  }

  // --- Post-crop vignette.
  vec2 vd = fUv - 0.5;
  float vig = smoothstep(0.25, 0.85, length(vd) * 1.3);
  col *= 1.0 + uVignette * vig * 0.85;

  // --- Film grain.
  if (uGrain > 0.0) {
    float gn = hash(floor(fUv * 900.0) + uGrainSeed);
    float gn2 = hash(floor(fUv * 900.0) + uGrainSeed + 7.31);
    col += (gn + gn2 - 1.0) * uGrain * 0.12;
  }

  // Write linear-light color to the RGBA16F buffer; the display pass applies the
  // sRGB OETF. srgbToLinear() clamps negatives, keeps headroom above 1.0.
  fragColor = vec4(srgbToLinear(col), 1.0);
}
`
