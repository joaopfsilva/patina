import type { ColorGrade, CurvePoint, EditState, Mask, MaskAdjust, MaskType } from '../types'

export const HSL_BANDS = [
  'Red',
  'Orange',
  'Yellow',
  'Green',
  'Aqua',
  'Blue',
  'Purple',
  'Magenta',
] as const

export const HSL_BAND_HUES = [0, 30, 60, 120, 180, 240, 280, 320]

export const HSL_BAND_COLORS = [
  '#e23434',
  '#e28b34',
  '#e2d234',
  '#4fc24f',
  '#3ec8c8',
  '#3e7ee2',
  '#9b5fe0',
  '#d65fb4',
]

export function defaultCurve(): CurvePoint[] {
  return [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ]
}

export function defaultColorGradeRegion() {
  return { hue: 0, sat: 0, lum: 0 }
}

export function defaultColorGrade(): ColorGrade {
  return {
    shadows: defaultColorGradeRegion(),
    midtones: defaultColorGradeRegion(),
    highlights: defaultColorGradeRegion(),
    global: defaultColorGradeRegion(),
    blending: 50,
    balance: 0,
  }
}

export function defaultMaskAdjust(): MaskAdjust {
  return {
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    temp: 0,
    tint: 0,
    saturation: 0,
    clarity: 0,
  }
}

export function defaultEdits(): EditState {
  return {
    temp: 0,
    tint: 0,
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    clarity: 0,
    dehaze: 0,
    vibrance: 0,
    saturation: 0,
    curve: defaultCurve(),
    hsl: {
      hue: [0, 0, 0, 0, 0, 0, 0, 0],
      sat: [0, 0, 0, 0, 0, 0, 0, 0],
      lum: [0, 0, 0, 0, 0, 0, 0, 0],
    },
    colorGrade: defaultColorGrade(),
    sharpen: 0,
    lumNR: 0,
    colorNR: 0,
    vignette: 0,
    grain: 0,
    crop: null,
    masks: [],
  }
}

export function cloneColorGrade(c: ColorGrade): ColorGrade {
  return {
    shadows: { ...c.shadows },
    midtones: { ...c.midtones },
    highlights: { ...c.highlights },
    global: { ...c.global },
    blending: c.blending,
    balance: c.balance,
  }
}

export function cloneMask(m: Mask): Mask {
  return { ...m, adjust: { ...m.adjust } }
}

export function cloneEdits(e: EditState): EditState {
  return {
    ...e,
    curve: e.curve.map((p) => ({ ...p })),
    hsl: { hue: [...e.hsl.hue], sat: [...e.hsl.sat], lum: [...e.hsl.lum] },
    colorGrade: cloneColorGrade(e.colorGrade),
    crop: e.crop ? { ...e.crop } : null,
    masks: e.masks.map(cloneMask),
    profile: e.profile,
  }
}

let maskCounter = 0

/** Create a new mask centered on the frame with neutral adjustments. */
export function createMask(type: MaskType): Mask {
  maskCounter++
  const base = {
    id: `mask-${Date.now().toString(36)}-${maskCounter}`,
    type,
    name: `${type === 'radial' ? 'Radial' : 'Linear'} ${maskCounter}`,
    invert: false,
    cx: 0.5,
    cy: 0.5,
    rx: 0.3,
    ry: 0.3,
    feather: 0.5,
    x1: 0.5,
    y1: 0.25,
    x2: 0.5,
    y2: 0.75,
    adjust: defaultMaskAdjust(),
  }
  return base
}

/** True when every develop setting matches defaults (crop is not considered an edit here). */
export function isDefaultEdits(e: EditState): boolean {
  const d = defaultEdits()
  const flat: (keyof EditState)[] = [
    'temp',
    'tint',
    'exposure',
    'contrast',
    'highlights',
    'shadows',
    'whites',
    'blacks',
    'clarity',
    'dehaze',
    'vibrance',
    'saturation',
    'sharpen',
    'lumNR',
    'colorNR',
    'vignette',
    'grain',
  ]
  if (flat.some((k) => e[k] !== d[k])) return false
  if (e.curve.length !== 2 || e.curve[0].x !== 0 || e.curve[0].y !== 0) return false
  if (e.curve[1].x !== 1 || e.curve[1].y !== 1) return false
  const bands = [...e.hsl.hue, ...e.hsl.sat, ...e.hsl.lum]
  if (!bands.every((v) => v === 0)) return false
  if (e.masks.length > 0) return false
  if (e.profile) return false
  return isDefaultColorGrade(e.colorGrade)
}

export function isDefaultColorGrade(c: ColorGrade): boolean {
  const regionsNeutral = (['shadows', 'midtones', 'highlights', 'global'] as const).every((r) => {
    const reg = c[r]
    return reg.sat === 0 && reg.lum === 0
  })
  return regionsNeutral && c.balance === 0
}

export type NumericEditKey =
  | 'temp'
  | 'tint'
  | 'exposure'
  | 'contrast'
  | 'highlights'
  | 'shadows'
  | 'whites'
  | 'blacks'
  | 'clarity'
  | 'dehaze'
  | 'vibrance'
  | 'saturation'
  | 'sharpen'
  | 'lumNR'
  | 'colorNR'
  | 'vignette'
  | 'grain'

export interface SliderSpec {
  key: NumericEditKey
  label: string
  min: number
  max: number
  step: number
  decimals?: number
}

export const WB_SLIDERS: SliderSpec[] = [
  { key: 'temp', label: 'Temp', min: -100, max: 100, step: 1 },
  { key: 'tint', label: 'Tint', min: -100, max: 100, step: 1 },
]

export const TONE_SLIDERS: SliderSpec[] = [
  { key: 'exposure', label: 'Exposure', min: -5, max: 5, step: 0.05, decimals: 2 },
  { key: 'contrast', label: 'Contrast', min: -100, max: 100, step: 1 },
  { key: 'highlights', label: 'Highlights', min: -100, max: 100, step: 1 },
  { key: 'shadows', label: 'Shadows', min: -100, max: 100, step: 1 },
  { key: 'whites', label: 'Whites', min: -100, max: 100, step: 1 },
  { key: 'blacks', label: 'Blacks', min: -100, max: 100, step: 1 },
]

export const PRESENCE_SLIDERS: SliderSpec[] = [
  { key: 'clarity', label: 'Clarity', min: -100, max: 100, step: 1 },
  { key: 'dehaze', label: 'Dehaze', min: -100, max: 100, step: 1 },
  { key: 'vibrance', label: 'Vibrance', min: -100, max: 100, step: 1 },
  { key: 'saturation', label: 'Saturation', min: -100, max: 100, step: 1 },
]

export const DETAIL_SLIDERS: SliderSpec[] = [
  { key: 'sharpen', label: 'Sharpening', min: 0, max: 150, step: 1 },
  { key: 'lumNR', label: 'Noise Reduction', min: 0, max: 100, step: 1 },
  { key: 'colorNR', label: 'Color NR', min: 0, max: 100, step: 1 },
]

export const EFFECTS_SLIDERS: SliderSpec[] = [
  { key: 'vignette', label: 'Vignette', min: -100, max: 100, step: 1 },
  { key: 'grain', label: 'Grain', min: 0, max: 100, step: 1 },
]

/** Local-adjustment sliders shown for the selected mask. */
export const MASK_SLIDERS: {
  key: keyof MaskAdjust
  label: string
  min: number
  max: number
  step: number
  decimals?: number
}[] = [
  { key: 'exposure', label: 'Exposure', min: -5, max: 5, step: 0.05, decimals: 2 },
  { key: 'contrast', label: 'Contrast', min: -100, max: 100, step: 1 },
  { key: 'highlights', label: 'Highlights', min: -100, max: 100, step: 1 },
  { key: 'shadows', label: 'Shadows', min: -100, max: 100, step: 1 },
  { key: 'whites', label: 'Whites', min: -100, max: 100, step: 1 },
  { key: 'blacks', label: 'Blacks', min: -100, max: 100, step: 1 },
  { key: 'temp', label: 'Temp', min: -100, max: 100, step: 1 },
  { key: 'tint', label: 'Tint', min: -100, max: 100, step: 1 },
  { key: 'saturation', label: 'Saturation', min: -100, max: 100, step: 1 },
  { key: 'clarity', label: 'Clarity', min: -100, max: 100, step: 1 },
]

export interface Preset {
  name: string
  settings: Partial<EditState>
}

export const PRESETS: Preset[] = [
  {
    name: 'Punch',
    settings: { contrast: 25, clarity: 30, vibrance: 25, saturation: 5 },
  },
  {
    name: 'Bright & Airy',
    settings: {
      exposure: 0.45,
      contrast: -10,
      highlights: -40,
      shadows: 40,
      whites: 20,
      vibrance: 15,
      temp: 6,
    },
  },
  {
    name: 'Golden Hour',
    settings: { temp: 35, tint: 8, exposure: 0.15, highlights: -25, vibrance: 22 },
  },
  {
    name: 'Matte Film',
    settings: {
      contrast: -12,
      grain: 35,
      vibrance: -8,
      saturation: -6,
      curve: [
        { x: 0, y: 0.09 },
        { x: 0.32, y: 0.34 },
        { x: 0.75, y: 0.78 },
        { x: 1, y: 0.97 },
      ],
    },
  },
  {
    name: 'Moody B&W',
    settings: {
      saturation: -100,
      contrast: 32,
      shadows: -18,
      clarity: 22,
      grain: 28,
      vignette: -32,
    },
  },
  {
    name: 'Cool Chrome',
    settings: { temp: -24, contrast: 14, clarity: 18, saturation: -14, vignette: -12 },
  },
  {
    name: 'Velvia Pop',
    settings: { vibrance: 45, saturation: 12, contrast: 12, sharpen: 40 },
  },
  {
    name: 'Faded Retro',
    settings: {
      temp: 12,
      contrast: -20,
      blacks: 26,
      grain: 42,
      vignette: -18,
      saturation: -22,
      curve: [
        { x: 0, y: 0.12 },
        { x: 0.5, y: 0.5 },
        { x: 1, y: 0.92 },
      ],
    },
  },
]

/** Apply a preset on top of current edits (preset defines only the settings it owns). */
export function applyPreset(current: EditState, preset: Preset): EditState {
  const next = { ...cloneEdits(current), ...preset.settings }
  if (preset.settings.curve) next.curve = preset.settings.curve.map((p) => ({ ...p }))
  if (preset.settings.hsl) {
    next.hsl = {
      hue: [...preset.settings.hsl.hue],
      sat: [...preset.settings.hsl.sat],
      lum: [...preset.settings.hsl.lum],
    }
  }
  if (preset.settings.colorGrade) next.colorGrade = cloneColorGrade(preset.settings.colorGrade)
  if (preset.settings.masks) next.masks = preset.settings.masks.map(cloneMask)
  return next
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}
