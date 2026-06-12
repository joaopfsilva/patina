import type { EditState, UserPreset } from '../types'
import { cloneEdits } from './edits'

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
  { id: 'detail', label: 'Detail' },
  { id: 'effects', label: 'Effects' },
]

const GROUP_KEYS: Record<string, (keyof EditState)[]> = {
  wb: ['temp', 'tint'],
  tone: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'],
  presence: ['clarity', 'vibrance', 'saturation'],
  curve: ['curve'],
  hsl: ['hsl'],
  detail: ['sharpen'],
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

const STORAGE_KEY = 'lightroom-web.user-presets.v1'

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
    const raw = store.getItem(STORAGE_KEY)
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
