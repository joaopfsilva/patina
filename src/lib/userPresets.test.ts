import { describe, expect, it } from 'vitest'
import { defaultEdits } from './edits'
import {
  ALL_GROUP_IDS,
  loadUserPresets,
  saveUserPresets,
  settingsFromEdits,
} from './userPresets'
import type { UserPreset } from '../types'

function fakeStorage(): Pick<Storage, 'getItem' | 'setItem'> & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  }
}

describe('settingsFromEdits', () => {
  it('snapshots only the chosen groups', () => {
    const edits = defaultEdits()
    edits.exposure = 1.2
    edits.temp = 30
    edits.sharpen = 50
    const settings = settingsFromEdits(edits, ['tone'])
    expect(settings.exposure).toBe(1.2)
    expect(settings.temp).toBeUndefined()
    expect(settings.sharpen).toBeUndefined()
  })

  it('never includes crop', () => {
    const edits = defaultEdits()
    edits.crop = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }
    const settings = settingsFromEdits(edits, ALL_GROUP_IDS)
    expect(settings.crop).toBeUndefined()
  })

  it('deep-copies nested structures', () => {
    const edits = defaultEdits()
    edits.hsl.sat[0] = 40
    const settings = settingsFromEdits(edits, ['hsl'])
    edits.hsl.sat[0] = -10
    expect(settings.hsl!.sat[0]).toBe(40)
  })
})

describe('load/save user presets', () => {
  it('round-trips presets through storage', () => {
    const store = fakeStorage()
    const presets: UserPreset[] = [
      { id: 'p1', name: 'My Fuji Look', settings: { exposure: 0.3, vibrance: 20 } },
    ]
    saveUserPresets(presets, store)
    const loaded = loadUserPresets(store)
    expect(loaded).toEqual(presets)
  })

  it('returns [] for empty or corrupt storage', () => {
    const store = fakeStorage()
    expect(loadUserPresets(store)).toEqual([])
    store.setItem('lightroom-web.user-presets.v1', '{not json')
    expect(loadUserPresets(store)).toEqual([])
    store.setItem('lightroom-web.user-presets.v1', '{"a":1}')
    expect(loadUserPresets(store)).toEqual([])
  })

  it('filters malformed entries', () => {
    const store = fakeStorage()
    store.setItem(
      'lightroom-web.user-presets.v1',
      JSON.stringify([{ id: 'ok', name: 'Good', settings: {} }, { name: 'missing id' }, 42]),
    )
    const loaded = loadUserPresets(store)
    expect(loaded).toHaveLength(1)
    expect(loaded[0].id).toBe('ok')
  })
})
