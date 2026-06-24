import type {
  ColorGrade,
  ColorGradeRegion,
  CurvePoint,
  EditState,
  HslAdjust,
  UserPreset,
} from '../types'
import {
  DETAIL_SLIDERS,
  EFFECTS_SLIDERS,
  PRESENCE_SLIDERS,
  TONE_SLIDERS,
  WB_SLIDERS,
  clamp,
  cloneEdits,
  defaultColorGrade,
  isDefaultColorGrade,
  type SliderSpec,
} from './edits'

export interface PresetGroup {
  id: string
  label: string
}

export const PRESET_GROUPS: PresetGroup[] = [
  { id: 'wb', label: 'White Balance' },
  { id: 'tone', label: 'Tone' },
  { id: 'presence', label: 'Presence' },
  { id: 'curve', label: 'Tone Curve' },
  { id: 'hsl', label: 'HSL / Color' },
  { id: 'colorgrade', label: 'Color Grading' },
  { id: 'detail', label: 'Detail' },
  { id: 'effects', label: 'Effects' },
]

const GROUP_KEYS: Record<string, (keyof EditState)[]> = {
  wb: ['temp', 'tint'],
  tone: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'],
  presence: ['clarity', 'dehaze', 'vibrance', 'saturation'],
  curve: ['curve'],
  hsl: ['hsl'],
  colorgrade: ['colorGrade'],
  detail: ['sharpen', 'lumNR', 'colorNR'],
  effects: ['vignette', 'grain'],
}

export const ALL_GROUP_IDS = PRESET_GROUPS.map((g) => g.id)

/**
 * Snapshot the settings belonging to the chosen groups from the current edits.
 * Crop is deliberately never part of a preset.
 */
export function settingsFromEdits(edits: EditState, groups: string[]): Partial<EditState> {
  const snap = cloneEdits(edits)
  const out: Partial<EditState> = {}
  for (const group of groups) {
    for (const key of GROUP_KEYS[group] ?? []) {
      Object.assign(out, { [key]: snap[key] })
    }
  }
  return out
}

const STORAGE_KEY = 'patina.user-presets.v1'
// Presets saved before the rename live under the old key; read them as a fallback.
const LEGACY_STORAGE_KEY = 'lightroom-web.user-presets.v1'

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function defaultStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

export function loadUserPresets(store: StorageLike | null = defaultStorage()): UserPreset[] {
  if (!store) return []
  try {
    const raw = store.getItem(STORAGE_KEY) ?? store.getItem(LEGACY_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (p): p is UserPreset =>
        !!p &&
        typeof p === 'object' &&
        typeof (p as UserPreset).id === 'string' &&
        typeof (p as UserPreset).name === 'string' &&
        typeof (p as UserPreset).settings === 'object',
    )
  } catch {
    return []
  }
}

export function saveUserPresets(
  presets: UserPreset[],
  store: StorageLike | null = defaultStorage(),
) {
  try {
    store?.setItem(STORAGE_KEY, JSON.stringify(presets))
  } catch {
    // Storage may be full or blocked; presets simply won't persist.
  }
}

export function newPresetId(): string {
  return `preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

// ---------- Preset file format (.patina) ----------
//
// A preset file is JSON:
//   { "format": "patina-preset", "version": 1, "presets": [{ name, settings }] }
//
// Imports are liberal in what they accept (bare arrays or single preset
// objects also work) but every setting is validated and clamped before it
// touches the app, so files from other users can't inject junk. Files written
// before the rename ("lightroom-web-preset" / .lrwpreset) still import.

export const PRESET_FILE_FORMAT = 'patina-preset'
const LEGACY_PRESET_FILE_FORMAT = 'lightroom-web-preset'
export const PRESET_FILE_VERSION = 1
export const PRESET_FILE_EXTENSION = '.patina'

const NUMERIC_SPECS: SliderSpec[] = [
  ...WB_SLIDERS,
  ...TONE_SLIDERS,
  ...PRESENCE_SLIDERS,
  ...DETAIL_SLIDERS,
  ...EFFECTS_SLIDERS,
]

export function serializePresets(presets: UserPreset[]): string {
  return JSON.stringify(
    {
      format: PRESET_FILE_FORMAT,
      version: PRESET_FILE_VERSION,
      exportedAt: new Date().toISOString(),
      presets: presets.map((p) => ({ name: p.name, settings: p.settings })),
    },
    null,
    2,
  )
}

/**
 * Parse a preset file. Returns sanitized presets with fresh ids.
 * Throws on unparseable JSON or an unrecognized container shape.
 */
export function parsePresetFile(text: string): UserPreset[] {
  const parsed: unknown = JSON.parse(text)
  let entries: unknown[]
  if (Array.isArray(parsed)) {
    entries = parsed
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>
    if (
      (obj.format === PRESET_FILE_FORMAT || obj.format === LEGACY_PRESET_FILE_FORMAT) &&
      Array.isArray(obj.presets)
    ) {
      entries = obj.presets
    } else if (typeof obj.name === 'string' && obj.settings) {
      entries = [obj]
    } else {
      throw new Error('Not a Patina preset file')
    }
  } else {
    throw new Error('Not a Patina preset file')
  }

  const presets: UserPreset[] = []
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue
    const e = entry as Record<string, unknown>
    if (typeof e.name !== 'string') continue
    const name = e.name.trim().slice(0, 60)
    const settings = sanitizeSettings(e.settings)
    if (!name || !settings) continue
    presets.push({ id: newPresetId(), name, settings })
  }
  return presets
}

/**
 * Reduce untrusted input to a valid Partial<EditState>: unknown keys are
 * dropped, numbers clamped to slider ranges, curve/HSL shapes validated.
 * Crop is never importable. Returns null when nothing valid remains.
 */
export function sanitizeSettings(raw: unknown): Partial<EditState> | null {
  if (!raw || typeof raw !== 'object') return null
  const input = raw as Record<string, unknown>
  const out: Partial<EditState> = {}

  for (const spec of NUMERIC_SPECS) {
    const v = input[spec.key]
    if (typeof v === 'number' && Number.isFinite(v)) {
      Object.assign(out, { [spec.key]: clamp(v, spec.min, spec.max) })
    }
  }

  const curve = sanitizeCurve(input.curve)
  if (curve) out.curve = curve

  const hsl = sanitizeHsl(input.hsl)
  if (hsl) out.hsl = hsl

  const colorGrade = sanitizeColorGrade(input.colorGrade)
  if (colorGrade) out.colorGrade = colorGrade

  return Object.keys(out).length > 0 ? out : null
}

function sanitizeColorGrade(raw: unknown): ColorGrade | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const region = (v: unknown): ColorGradeRegion => {
    const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
    const num = (x: unknown, min: number, max: number) =>
      typeof x === 'number' && Number.isFinite(x) ? clamp(x, min, max) : 0
    return { hue: num(r.hue, 0, 360), sat: num(r.sat, 0, 100), lum: num(r.lum, -100, 100) }
  }
  const cg = defaultColorGrade()
  cg.shadows = region(o.shadows)
  cg.midtones = region(o.midtones)
  cg.highlights = region(o.highlights)
  cg.global = region(o.global)
  if (typeof o.blending === 'number' && Number.isFinite(o.blending)) {
    cg.blending = clamp(o.blending, 0, 100)
  }
  if (typeof o.balance === 'number' && Number.isFinite(o.balance)) {
    cg.balance = clamp(o.balance, -100, 100)
  }
  return isDefaultColorGrade(cg) ? null : cg
}

function sanitizeCurve(raw: unknown): CurvePoint[] | null {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 32) return null
  const pts: CurvePoint[] = []
  for (const p of raw) {
    if (!p || typeof p !== 'object') return null
    const { x, y } = p as Record<string, unknown>
    if (typeof x !== 'number' || typeof y !== 'number') return null
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null
    pts.push({ x: clamp(x, 0, 1), y: clamp(y, 0, 1) })
  }
  pts.sort((a, b) => a.x - b.x)
  return pts
}

function sanitizeHsl(raw: unknown): HslAdjust | null {
  if (!raw || typeof raw !== 'object') return null
  const bands = (v: unknown): number[] | null => {
    if (!Array.isArray(v) || v.length !== 8) return null
    const nums = v.map((n) =>
      typeof n === 'number' && Number.isFinite(n) ? clamp(n, -100, 100) : null,
    )
    return nums.every((n): n is number => n !== null) ? nums : null
  }
  const o = raw as Record<string, unknown>
  const hue = bands(o.hue)
  const sat = bands(o.sat)
  const lum = bands(o.lum)
  if (!hue || !sat || !lum) return null
  return { hue, sat, lum }
}

/** De-duplicate an imported preset name against existing names: "Name (2)", "Name (3)", … */
export function uniquePresetName(taken: Set<string>, name: string): string {
  if (!taken.has(name)) return name
  for (let i = 2; ; i++) {
    const candidate = `${name} (${i})`
    if (!taken.has(candidate)) return candidate
  }
}

export function presetFileName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `${slug || 'preset'}${PRESET_FILE_EXTENSION}`
}
