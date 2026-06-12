import { describe, expect, it } from 'vitest'
import { buildCurveLut, curveFunction, isIdentityCurve } from './curve'
import { defaultCurve } from './edits'

describe('curveFunction', () => {
  it('is identity for the default two-point curve', () => {
    const f = curveFunction(defaultCurve())
    for (const x of [0, 0.25, 0.5, 0.75, 1]) {
      expect(f(x)).toBeCloseTo(x, 5)
    }
  })

  it('passes through all control points', () => {
    const pts = [
      { x: 0, y: 0.1 },
      { x: 0.4, y: 0.6 },
      { x: 1, y: 0.9 },
    ]
    const f = curveFunction(pts)
    for (const p of pts) {
      expect(f(p.x)).toBeCloseTo(p.y, 5)
    }
  })

  it('is monotone for monotone control points', () => {
    const f = curveFunction([
      { x: 0, y: 0 },
      { x: 0.3, y: 0.7 },
      { x: 0.6, y: 0.75 },
      { x: 1, y: 1 },
    ])
    let prev = -Infinity
    for (let i = 0; i <= 100; i++) {
      const y = f(i / 100)
      expect(y).toBeGreaterThanOrEqual(prev - 1e-9)
      prev = y
    }
  })

  it('clamps outside the endpoint range', () => {
    const f = curveFunction([
      { x: 0.2, y: 0.3 },
      { x: 0.8, y: 0.7 },
    ])
    expect(f(0)).toBeCloseTo(0.3)
    expect(f(1)).toBeCloseTo(0.7)
  })
})

describe('buildCurveLut', () => {
  it('produces a full-range identity LUT by default', () => {
    const lut = buildCurveLut(defaultCurve())
    expect(lut.length).toBe(256)
    expect(lut[0]).toBe(0)
    expect(lut[255]).toBe(255)
    expect(lut[128]).toBeGreaterThanOrEqual(127)
    expect(lut[128]).toBeLessThanOrEqual(129)
  })
})

describe('isIdentityCurve', () => {
  it('detects the default curve', () => {
    expect(isIdentityCurve(defaultCurve())).toBe(true)
  })

  it('detects non-identity curves', () => {
    expect(
      isIdentityCurve([
        { x: 0, y: 0.1 },
        { x: 1, y: 1 },
      ]),
    ).toBe(false)
    expect(
      isIdentityCurve([
        { x: 0, y: 0 },
        { x: 0.5, y: 0.6 },
        { x: 1, y: 1 },
      ]),
    ).toBe(false)
  })
})
