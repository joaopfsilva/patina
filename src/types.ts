export interface CurvePoint {
  x: number
  y: number
}

/** Normalized crop rect in original-image space, origin top-left, 0..1. */
export interface CropRect {
  x: number
  y: number
  w: number
  h: number
}

export interface HslAdjust {
  hue: number[]
  sat: number[]
  lum: number[]
}

/** One color-grading region: hue 0..360, sat 0..100, lum -100..100. */
export interface ColorGradeRegion {
  hue: number
  sat: number
  lum: number
}

export interface ColorGrade {
  shadows: ColorGradeRegion
  midtones: ColorGradeRegion
  highlights: ColorGradeRegion
  global: ColorGradeRegion
  /** How much the three regions overlap (0..100). */
  blending: number
  /** Shifts the shadow/highlight luminance split (-100..100). */
  balance: number
}

export type MaskType = 'radial' | 'linear'

/** Local adjustments applied within a mask. Subset of the global tools. */
export interface MaskAdjust {
  exposure: number
  contrast: number
  highlights: number
  shadows: number
  whites: number
  blacks: number
  temp: number
  tint: number
  saturation: number
  clarity: number
}

export interface Mask {
  id: string
  type: MaskType
  name: string
  invert: boolean
  /** Radial geometry, normalized to the displayed image (0..1). */
  cx: number
  cy: number
  rx: number
  ry: number
  feather: number
  /** Linear geometry: gradient runs from (x1,y1) [full] to (x2,y2) [zero]. */
  x1: number
  y1: number
  x2: number
  y2: number
  adjust: MaskAdjust
}

export interface EditState {
  temp: number
  tint: number
  exposure: number
  contrast: number
  highlights: number
  shadows: number
  whites: number
  blacks: number
  clarity: number
  dehaze: number
  vibrance: number
  saturation: number
  curve: CurvePoint[]
  hsl: HslAdjust
  colorGrade: ColorGrade
  sharpen: number
  lumNR: number
  colorNR: number
  vignette: number
  grain: number
  crop: CropRect | null
  masks: Mask[]
  /** Profile / film-sim LUT id (resolved via `lutStore`); absent = neutral. */
  profile?: string
}

export interface HistorySnapshot {
  label: string
  edits: EditState
}

export interface CameraMeta {
  make?: string
  model?: string
  iso?: number
  shutter?: number
  aperture?: number
  focalLen?: number
}

export interface UserPreset {
  id: string
  name: string
  settings: Partial<EditState>
}

/**
 * For natively-decoded RAW files: the on-disk path and true resolution. The
 * in-memory bitmap is a downscaled editing proxy; export re-decodes full-res
 * from this path. Absent for web imports (which hold the full image directly).
 */
export interface PhotoSource {
  path: string
  fullWidth: number
  fullHeight: number
}

export interface Photo {
  id: string
  name: string
  title: string
  width: number
  height: number
  rating: number
  addedAt: number
  thumb: string
  meta?: CameraMeta
  source?: PhotoSource
  edits: EditState
  history: HistorySnapshot[]
  historyIndex: number
}

export type Module = 'library' | 'develop'

export type CatalogFilter = 'all' | 'rated' | 'edited'
