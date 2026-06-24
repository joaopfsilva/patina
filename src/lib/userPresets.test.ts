import { describe, expect, it } from 'vitest'
import { createMask, defaultEdits } from './edits'
import {
  ALL_GROUP_IDS,
  loadUserPresets,
  parsePresetFile,
  presetFileName,
  sanitizeSettings,
  saveUserPresets,
  serializePresets,
  settingsFromEdits,
  uniquePresetName,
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

describe('preset file export/import', () => {
  const preset: UserPreset = {
    id: 'p1',
    name: 'Fuji Warm',
    settings: { temp: 25, contrast: 18, vibrance: 10 },
  }

  it('round-trips a preset through the file format', () => {
    const text = serializePresets([preset])
    const parsed = JSON.parse(text)
    expect(parsed.format).toBe('patina-preset')
    expect(parsed.version).toBe(1)
    const imported = parsePresetFile(text)
    expect(imported).toHaveLength(1)
    expect(imported[0].name).toBe('Fuji Warm')
    expect(imported[0].settings).toEqual(preset.settings)
    expect(imported[0].id).not.toBe(preset.id) // fresh id on import
  })

  it('accepts bare arrays and single preset objects', () => {
    expect(parsePresetFile(JSON.stringify([{ name: 'A', settings: { temp: 5 } }]))).toHaveLength(1)
    expect(parsePresetFile(JSON.stringify({ name: 'B', settings: { tint: -5 } }))).toHaveLength(1)
  })

  it('rejects unrecognized containers and invalid JSON', () => {
    expect(() => parsePresetFile('{"format":"other","presets":[]}')).toThrow()
    expect(() => parsePresetFile('not json')).toThrow()
    expect(() => parsePresetFile('42')).toThrow()
  })

  it('drops entries with no valid settings', () => {
    const text = JSON.stringify([
      { name: 'Empty', settings: { bogus: 1 } },
      { name: 'Valid', settings: { exposure: 0.5 } },
    ])
    const imported = parsePresetFile(text)
    expect(imported.map((p) => p.name)).toEqual(['Valid'])
  })
})

describe('color grading in presets', () => {
  it('captures color grading via the colorgrade group and excludes masks', () => {
    const edits = defaultEdits()
    edits.colorGrade.highlights.hue = 45
    edits.colorGrade.highlights.sat = 30
    edits.masks = [createMask('radial')]
    const settings = settingsFromEdits(edits, ALL_GROUP_IDS)
    expect(settings.colorGrade?.highlights.hue).toBe(45)
    expect('masks' in settings).toBe(false)
  })

  it('round-trips color grading through the file format', () => {
    const edits = defaultEdits()
    edits.colorGrade.shadows.hue = 220
    edits.colorGrade.shadows.sat = 25
    edits.colorGrade.balance = -20
    const preset = {
      id: 'x',
      name: 'Teal Shadows',
      settings: settingsFromEdits(edits, ['colorgrade']),
    }
    const imported = parsePresetFile(serializePresets([preset]))
    expect(imported[0].settings.colorGrade?.shadows.hue).toBe(220)
    expect(imported[0].settings.colorGrade?.balance).toBe(-20)
  })
})

describe('sanitizeSettings', () => {
  it('clamps numbers to slider ranges and drops unknown keys', () => {
    const s = sanitizeSettings({ exposure: 99, contrast: -500, evil: 'x', crop: { x: 0 } })!
    expect(s.exposure).toBe(5)
    expect(s.contrast).toBe(-100)
    expect('evil' in s).toBe(false)
    expect('crop' in s).toBe(false)
  })

  it('handles the new dehaze and noise-reduction sliders', () => {
    const s = sanitizeSettings({ dehaze: 50, lumNR: 999, colorNR: -10 })!
    expect(s.dehaze).toBe(50)
    expect(s.lumNR).toBe(100)
    expect(s.colorNR).toBe(0)
  })

  it('clamps color grading regions and drops a neutral grade', () => {
    const s = sanitizeSettings({
      colorGrade: { shadows: { hue: 999, sat: 500, lum: -500 }, balance: 300 },
    })!
    expect(s.colorGrade?.shadows.hue).toBe(360)
    expect(s.colorGrade?.shadows.sat).toBe(100)
    expect(s.colorGrade?.shadows.lum).toBe(-100)
    expect(s.colorGrade?.balance).toBe(100)
    // A grade with only neutral regions contributes nothing.
    expect(sanitizeSettings({ colorGrade: { midtones: { hue: 120, sat: 0, lum: 0 } } })).toBeNull()
  })

  it('validates curve shape and clamps points', () => {
    const good = sanitizeSettings({
      curve: [
        { x: -1, y: 2 },
        { x: 1, y: 1 },
      ],
    })!
    expect(good.curve).toEqual([
      { x: 0, y: 1 },
      { x: 1, y: 1 },
    ])
    expect(sanitizeSettings({ curve: [{ x: 0, y: 0 }] })).toBeNull() // too few points
    expect(
      sanitizeSettings({
        curve: [
          { x: 0, y: 'a' },
          { x: 1, y: 1 },
        ],
      }),
    ).toBeNull()
  })

  it('validates HSL band arrays', () => {
    const hsl = { hue: Array(8).fill(0), sat: Array(8).fill(200), lum: Array(8).fill(-200) }
    const s = sanitizeSettings({ hsl })!
    expect(s.hsl!.sat.every((v) => v === 100)).toBe(true)
    expect(s.hsl!.lum.every((v) => v === -100)).toBe(true)
    expect(sanitizeSettings({ hsl: { hue: [0], sat: [], lum: [] } })).toBeNull()
  })

  it('rejects non-finite numbers', () => {
    expect(sanitizeSettings({ exposure: NaN })).toBeNull()
    expect(sanitizeSettings({ exposure: Infinity })).toBeNull()
  })
})

describe('uniquePresetName / presetFileName', () => {
  it('suffixes duplicate names', () => {
    const taken = new Set(['Warm', 'Warm (2)'])
    expect(uniquePresetName(taken, 'Warm')).toBe('Warm (3)')
    expect(uniquePresetName(taken, 'Fresh')).toBe('Fresh')
  })

  it('slugifies file names', () => {
    expect(presetFileName('My Fuji Warm!')).toBe('my-fuji-warm.patina')
    expect(presetFileName('***')).toBe('preset.patina')
  })
})
