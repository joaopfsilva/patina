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
  vibrance: number
  saturation: number
  curve: CurvePoint[]
  hsl: HslAdjust
  sharpen: number
  vignette: number
  grain: number
  crop: CropRect | null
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
  edits: EditState
  history: HistorySnapshot[]
  historyIndex: number
}

export type Module = 'library' | 'develop'

export type CatalogFilter = 'all' | 'rated' | 'edited'
