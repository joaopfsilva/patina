import { describe, expect, it } from 'vitest'
import { halfToFloat, linearToSrgb, srgbToLinear } from './color'

describe('sRGB transfer functions', () => {
  it('pins the endpoints', () => {
    expect(srgbToLinear(0)).toBe(0)
    expect(linearToSrgb(0)).toBe(0)
    expect(srgbToLinear(1)).toBeCloseTo(1, 6)
    expect(linearToSrgb(1)).toBeCloseTo(1, 6)
  })

  it('matches known sRGB <-> linear values', () => {
    // Mid sRGB 0.5 is ~0.214 in linear light (the whole point of linearizing).
    expect(srgbToLinear(0.5)).toBeCloseTo(0.2140, 3)
    // 18% linear grey encodes to ~0.461 sRGB (the standard ~118/255 middle grey).
    expect(linearToSrgb(0.18)).toBeCloseTo(0.4614, 3)
  })

  it('round-trips losslessly across [0,1]', () => {
    for (let i = 0; i <= 100; i++) {
      const c = i / 100
      expect(linearToSrgb(srgbToLinear(c))).toBeCloseTo(c, 6)
    }
  })

  it('round-trips above 1.0 so float headroom survives', () => {
    for (const v of [1.5, 2.0, 4.0, 8.0]) {
      expect(srgbToLinear(linearToSrgb(v))).toBeCloseTo(v, 4)
      // A linear value with headroom encodes to > 1 in display space.
      expect(linearToSrgb(v)).toBeGreaterThan(1)
    }
  })

  it('clamps negatives to zero (no NaN)', () => {
    expect(srgbToLinear(-0.2)).toBe(0)
    expect(linearToSrgb(-0.2)).toBe(0)
  })
})

describe('halfToFloat', () => {
  it('decodes representative half-float bit patterns', () => {
    expect(halfToFloat(0x0000)).toBe(0)
    expect(halfToFloat(0x3c00)).toBe(1) // 1.0
    expect(halfToFloat(0x4000)).toBe(2) // 2.0
    expect(halfToFloat(0x3800)).toBeCloseTo(0.5, 6)
    expect(halfToFloat(0xc000)).toBe(-2) // -2.0
    expect(halfToFloat(0x4400)).toBe(4) // 4.0, proves > 1 readback
  })
})
