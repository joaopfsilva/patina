import { describe, expect, it } from 'vitest'
import { PRESETS, applyPreset, cloneEdits, defaultEdits, isDefaultEdits } from './edits'

describe('defaultEdits', () => {
  it('starts with everything neutral', () => {
    expect(isDefaultEdits(defaultEdits())).toBe(true)
  })
})

describe('cloneEdits', () => {
  it('deep-copies nested structures', () => {
    const a = defaultEdits()
    const b = cloneEdits(a)
    b.curve[0].y = 0.5
    b.hsl.sat[2] = 40
    b.exposure = 1
    expect(a.curve[0].y).toBe(0)
    expect(a.hsl.sat[2]).toBe(0)
    expect(a.exposure).toBe(0)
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

  it('produces non-default edits for every preset', () => {
    for (const p of PRESETS) {
      expect(isDefaultEdits(applyPreset(defaultEdits(), p))).toBe(false)
    }
  })
})
