import type { CurvePoint } from '../types'

/**
 * Monotone cubic interpolation (Fritsch–Carlson) through sorted control points.
 * Returns a function mapping x in [0,1] to y in [0,1].
 */
export function curveFunction(points: CurvePoint[]): (x: number) => number {
  const pts = [...points].sort((a, b) => a.x - b.x)
  if (pts.length === 0) return (x) => x
  if (pts.length === 1) return () => clamp01(pts[0].y)

  const n = pts.length
  const xs = pts.map((p) => p.x)
  const ys = pts.map((p) => p.y)

  const dx: number[] = []
  const slope: number[] = []
  for (let i = 0; i < n - 1; i++) {
    const h = xs[i + 1] - xs[i]
    dx.push(h)
    slope.push(h > 1e-9 ? (ys[i + 1] - ys[i]) / h : 0)
  }

  // Tangents
  const m: number[] = new Array(n)
  m[0] = slope[0]
  m[n - 1] = slope[n - 2]
  for (let i = 1; i < n - 1; i++) {
    if (slope[i - 1] * slope[i] <= 0) m[i] = 0
    else m[i] = (slope[i - 1] + slope[i]) / 2
  }
  // Enforce monotonicity
  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(slope[i]) < 1e-9) {
      m[i] = 0
      m[i + 1] = 0
      continue
    }
    const a = m[i] / slope[i]
    const b = m[i + 1] / slope[i]
    const s = a * a + b * b
    if (s > 9) {
      const t = 3 / Math.sqrt(s)
      m[i] = t * a * slope[i]
      m[i + 1] = t * b * slope[i]
    }
  }

  return (x: number) => {
    if (x <= xs[0]) return clamp01(ys[0])
    if (x >= xs[n - 1]) return clamp01(ys[n - 1])
    // Find segment (n is small; linear scan is fine)
    let i = 0
    while (i < n - 2 && x > xs[i + 1]) i++
    const h = dx[i]
    if (h < 1e-9) return clamp01(ys[i])
    const t = (x - xs[i]) / h
    const t2 = t * t
    const t3 = t2 * t
    const h00 = 2 * t3 - 3 * t2 + 1
    const h10 = t3 - 2 * t2 + t
    const h01 = -2 * t3 + 3 * t2
    const h11 = t3 - t2
    return clamp01(h00 * ys[i] + h10 * h * m[i] + h01 * ys[i + 1] + h11 * h * m[i + 1])
  }
}

/** Bake the curve into a 256-entry 8-bit LUT. */
export function buildCurveLut(points: CurvePoint[]): Uint8Array {
  const f = curveFunction(points)
  const lut = new Uint8Array(256)
  for (let i = 0; i < 256; i++) {
    lut[i] = Math.round(f(i / 255) * 255)
  }
  return lut
}

export function isIdentityCurve(points: CurvePoint[]): boolean {
  return (
    points.length === 2 &&
    points[0].x === 0 &&
    points[0].y === 0 &&
    points[1].x === 1 &&
    points[1].y === 1
  )
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v))
}
