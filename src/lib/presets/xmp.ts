/**
 * XMP → EditState mapping for Lightroom / Adobe Camera Raw presets & sidecars.
 *
 * Honest caveat: this is a *value translation*, not a pixel-identical port.
 * Adobe's Process-2012 ranges/semantics differ from ours and our render engine
 * is not Adobe's, so an imported look is faithful but approximate. Local
 * adjustments / masks use a different model and are skipped in v1.
 *
 * The output is a raw object; callers pass it through `sanitizeSettings`
 * (`userPresets.ts`), which clamps every value to our slider ranges and validates
 * the curve/HSL/color-grade shapes — so a malformed `.xmp` can't inject junk.
 *
 * Parsing is regex-based (no DOM dependency, runs in Node + browser): XMP stores
 * `crs:` values either as element attributes or as child elements, and we read
 * both forms.
 */

import { clamp } from '../edits'

const BANDS = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta']

/** Read a `crs:Key` value in either attribute (`crs:Key="v"`) or element form. */
function readCrs(xml: string, key: string): string | null {
  const attr = new RegExp(`crs:${key}\\s*=\\s*"([^"]*)"`).exec(xml)
  if (attr) return attr[1].trim()
  const el = new RegExp(`<crs:${key}>([^<]*)</crs:${key}>`).exec(xml)
  return el ? el[1].trim() : null
}

function readNum(xml: string, key: string): number | null {
  const v = readCrs(xml, key)
  if (v == null) return null
  const n = parseFloat(v)
  return Number.isFinite(n) ? n : null
}

/** Read the `<rdf:li>` items of a `crs:Key` Seq (used by the tone curve). */
function readSeq(xml: string, key: string): string[] {
  const block = new RegExp(`<crs:${key}>([\\s\\S]*?)</crs:${key}>`).exec(xml)
  if (!block) return []
  return [...block[1].matchAll(/<rdf:li>([^<]*)<\/rdf:li>/g)].map((m) => m[1].trim())
}

/**
 * Map an XMP document to a raw settings object (still needs `sanitizeSettings`).
 * Returns `{}` when nothing maps.
 */
export function parseXmp(xml: string): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const put = (key: string, val: number | null) => {
    if (val != null) out[key] = val
  }

  // Direct -100..100 → -100..100 (Process 2012 names).
  put('contrast', readNum(xml, 'Contrast2012'))
  put('highlights', readNum(xml, 'Highlights2012'))
  put('shadows', readNum(xml, 'Shadows2012'))
  put('whites', readNum(xml, 'Whites2012'))
  put('blacks', readNum(xml, 'Blacks2012'))
  put('clarity', readNum(xml, 'Clarity2012'))
  put('dehaze', readNum(xml, 'Dehaze'))
  put('vibrance', readNum(xml, 'Vibrance'))
  put('saturation', readNum(xml, 'Saturation'))
  put('tint', readNum(xml, 'Tint'))
  // Exposure is in stops both sides.
  put('exposure', readNum(xml, 'Exposure2012'))
  // Detail + effects (ranges already match ours).
  put('sharpen', readNum(xml, 'Sharpness'))
  put('lumNR', readNum(xml, 'LuminanceSmoothing'))
  put('colorNR', readNum(xml, 'ColorNoiseReduction'))
  put('vignette', readNum(xml, 'PostCropVignetteAmount'))
  put('grain', readNum(xml, 'GrainAmount'))

  // Temperature: a preset may store an absolute Kelvin (≫100) or an incremental
  // -100..100. Kelvin → our temp is a rough linear map (≈6500 K neutral).
  const kelvin = readNum(xml, 'Temperature')
  if (kelvin != null) {
    out.temp = kelvin > 100 ? clamp(Math.round((kelvin - 6500) / 60), -100, 100) : kelvin
  }

  // Tone curve: Adobe stores "x, y" pairs in 0..255; ours is 0..1.
  const pts = readSeq(xml, 'ToneCurvePV2012')
  const curvePts = (pts.length ? pts : readSeq(xml, 'ToneCurve'))
    .map((p) => p.split(',').map((s) => parseFloat(s.trim())))
    .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
    .map(([x, y]) => ({ x: x / 255, y: y / 255 }))
  if (curvePts.length >= 2) out.curve = curvePts

  // HSL — Adobe's 8 bands are exactly ours (Red…Magenta), so it's a 1:1 map.
  const hue = BANDS.map((b) => readNum(xml, `HueAdjustment${b}`) ?? 0)
  const sat = BANDS.map((b) => readNum(xml, `SaturationAdjustment${b}`) ?? 0)
  const lum = BANDS.map((b) => readNum(xml, `LuminanceAdjustment${b}`) ?? 0)
  if ([...hue, ...sat, ...lum].some((v) => v !== 0)) out.hsl = { hue, sat, lum }

  // Color grading (Process 2012). Hue 0..360, Sat 0..100 — direct. Falls back to
  // legacy split-toning (shadows/highlights only).
  const region = (prefix: string) => ({
    hue: readNum(xml, `${prefix}Hue`) ?? 0,
    sat: readNum(xml, `${prefix}Sat`) ?? 0,
    lum: readNum(xml, `${prefix}Lum`) ?? 0,
  })
  const hasColorGrade = [
    'ColorGradeShadowHue',
    'ColorGradeMidtoneHue',
    'ColorGradeHighlightHue',
    'ColorGradeGlobalHue',
  ].some((k) => readCrs(xml, k) != null)
  if (hasColorGrade) {
    out.colorGrade = {
      shadows: region('ColorGradeShadow'),
      midtones: region('ColorGradeMidtone'),
      highlights: region('ColorGradeHighlight'),
      global: region('ColorGradeGlobal'),
      blending: readNum(xml, 'ColorGradeBlending') ?? 50,
      balance: readNum(xml, 'ColorGradeBalance') ?? 0,
    }
  } else if (
    readCrs(xml, 'SplitToningShadowHue') != null ||
    readCrs(xml, 'SplitToningHighlightHue') != null
  ) {
    const zero = { hue: 0, sat: 0, lum: 0 }
    out.colorGrade = {
      shadows: {
        hue: readNum(xml, 'SplitToningShadowHue') ?? 0,
        sat: readNum(xml, 'SplitToningShadowSaturation') ?? 0,
        lum: 0,
      },
      midtones: zero,
      highlights: {
        hue: readNum(xml, 'SplitToningHighlightHue') ?? 0,
        sat: readNum(xml, 'SplitToningHighlightSaturation') ?? 0,
        lum: 0,
      },
      global: zero,
      blending: 50,
      balance: readNum(xml, 'SplitToningBalance') ?? 0,
    }
  }

  return out
}

/** True if the text looks like an XMP/Adobe document we can map. */
export function looksLikeXmp(text: string): boolean {
  return /<x:xmpmeta|crs:|adobe:ns:meta/.test(text)
}
