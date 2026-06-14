/**
 * sRGB transfer functions (IEC 61966-2-1) — the single source of truth for the
 * linear-light pipeline. The TS versions are unit-tested and used for CPU-side
 * checks; `GLSL_SRGB` injects the identical math into the develop + display
 * shaders so preview and export share one definition.
 *
 * The encode/decode pair is monotonic and round-trips for values > 1.0, so
 * highlight headroom carried in the float framebuffer survives the conversions.
 */

/** sRGB-encoded value -> linear light. Clamps negatives to 0; extrapolates > 1. */
export function srgbToLinear(c: number): number {
  if (c <= 0) return 0
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

/** Linear light -> sRGB-encoded value. Clamps negatives to 0; extrapolates > 1. */
export function linearToSrgb(c: number): number {
  if (c <= 0) return 0
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
}

/**
 * GLSL ES 3.00 source for the same two functions, injected into both shaders.
 * `max(c, 0.0)` guards `pow()` against NaN on the slightly-negative values that
 * sharpening/clarity can produce; the pair still round-trips above 1.0.
 */
export const GLSL_SRGB = `
float srgbToLinear1(float c) {
  c = max(c, 0.0);
  return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4);
}
vec3 srgbToLinear(vec3 c) {
  return vec3(srgbToLinear1(c.r), srgbToLinear1(c.g), srgbToLinear1(c.b));
}
float linearToSrgb1(float c) {
  c = max(c, 0.0);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * pow(c, 1.0 / 2.4) - 0.055;
}
vec3 linearToSrgb(vec3 c) {
  return vec3(linearToSrgb1(c.r), linearToSrgb1(c.g), linearToSrgb1(c.b));
}
`

/** Decode an IEEE 754 half-float (as a uint16 bit pattern) to a JS number. */
export function halfToFloat(h: number): number {
  const sign = h & 0x8000 ? -1 : 1
  const exp = (h & 0x7c00) >> 10
  const frac = h & 0x03ff
  if (exp === 0) return sign * Math.pow(2, -14) * (frac / 1024)
  if (exp === 0x1f) return frac ? NaN : sign * Infinity
  return sign * Math.pow(2, exp - 15) * (1 + frac / 1024)
}
