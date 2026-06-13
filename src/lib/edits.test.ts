import { describe, expect, it } from 'vitest'
import {
  PRESETS,
  applyPreset,
  cloneEdits,
  createMask,
  defaultEdits,
  isDefaultColorGrade,
  isDefaultEdits,
} from './edits'

describe('defaultEdits', () => {
  it('starts with everything neutral', () => {
    expect(isDefaultEdits(defaultEdits())).toBe(true)
  })

  it('treats masks, color grading, dehaze and NR as edits', () => {
    const withMask = defaultEdits()
    withMask.masks = [createMask('radial')]
    expect(isDefaultEdits(withMask)).toBe(false)

    const withGrade = defaultEdits()
    withGrade.colorGrade.shadows.sat = 30
    expect(isDefaultEdits(withGrade)).toBe(false)
    expect(isDefaultColorGrade(withGrade.colorGrade)).toBe(false)

    for (const key of ['dehaze', 'lumNR', 'colorNR'] as const) {
      const e = defaultEdits()
      e[key] = 20
      expect(isDefaultEdits(e)).toBe(false)
    }
  })
})

describe('cloneEdits', () => {
  it('deep-copies nested structures', () => {
    const a = defaultEdits()
    a.masks = [createMask('radial')]
    const b = cloneEdits(a)
    b.curve[0].y = 0.5
    b.hsl.sat[2] = 40
    b.exposure = 1
    b.colorGrade.midtones.hue = 200
    b.masks[0].adjust.exposure = 2
    b.masks[0].cx = 0.1
    expect(a.curve[0].y).toBe(0)
    expect(a.hsl.sat[2]).toBe(0)
    expect(a.exposure).toBe(0)
    expect(a.colorGrade.midtones.hue).toBe(0)
    expect(a.masks[0].adjust.exposure).toBe(0)
    expect(a.masks[0].cx).toBe(0.5)
  })
})

describe('createMask', () => {
  it('creates radial and linear masks with neutral adjustments and unique ids', () => {
    const r = createMask('radial')
    const l = createMask('linear')
    expect(r.type).toBe('radial')
    expect(l.type).toBe('linear')
    expect(r.id).not.toBe(l.id)
    expect(r.adjust.exposure).toBe(0)
    expect(r.invert).toBe(false)
  })
})

describe('applyPreset', () => {
  it('applies only the settings the preset defines', () => {
    const base = defaultEdits()
    base.exposure = 1.5
    const punch = PRESETS.find((p) => p.name === 'Punch')!
    const next = applyPreset(base, punch)
    expect(next.contrast).toBe(25)
    expect(next.vibrance).toBe(25)
    // Settings the preset does not own are preserved.
    expect(next.exposure).toBe(1.5)
  })

  it('does not share curve references with the preset definition', () => {
    const matte = PRESETS.find((p) => p.name === 'Matte Film')!
    const next = applyPreset(defaultEdits(), matte)
    expect(next.curve).not.toBe(matte.settings.curve)
    next.curve[0].y = 0.9
    expect(matte.settings.curve![0].y).not.toBe(0.9)
  })

  it('deep-copies color grading from a preset definition', () => {
    const settings = { colorGrade: defaultEdits().colorGrade }
    settings.colorGrade.shadows.hue = 210
    settings.colorGrade.shadows.sat = 40
    const next = applyPreset(defaultEdits(), { name: 'teal', settings })
    expect(next.colorGrade.shadows.hue).toBe(210)
    expect(next.colorGrade).not.toBe(settings.colorGrade)
    next.colorGrade.shadows.hue = 50
    expect(settings.colorGrade.shadows.hue).toBe(210)
  })

  it('produces non-default edits for every preset', () => {
    for (const p of PRESETS) {
      expect(isDefaultEdits(applyPreset(defaultEdits(), p))).toBe(false)
    }
  })
})
