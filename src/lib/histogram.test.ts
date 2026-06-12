import { describe, expect, it } from 'vitest'
import { computeHistogram } from './histogram'

describe('computeHistogram', () => {
  it('counts each channel independently', () => {
    // Two pixels: pure red and mid gray.
    const px = new Uint8Array([255, 0, 0, 255, 128, 128, 128, 255])
    const h = computeHistogram(px)
    expect(h.r[255]).toBe(1)
    expect(h.r[128]).toBe(1)
    expect(h.g[0]).toBe(1)
    expect(h.g[128]).toBe(1)
    expect(h.b[0]).toBe(1)
    expect(h.b[128]).toBe(1)
  })

  it('bins sum to the pixel count per channel', () => {
    const n = 64
    const px = new Uint8Array(n * 4)
    for (let i = 0; i < n; i++) {
      px[i * 4] = i * 4
      px[i * 4 + 1] = 255 - i * 4
      px[i * 4 + 2] = 7
      px[i * 4 + 3] = 255
    }
    const h = computeHistogram(px)
    const sum = (bins: Uint32Array) => bins.reduce((a, b) => a + b, 0)
    expect(sum(h.r)).toBe(n)
    expect(sum(h.g)).toBe(n)
    expect(sum(h.b)).toBe(n)
  })

  it('ignores extreme bins when computing the display max', () => {
    // 100 black pixels and one mid pixel — max should reflect the mid bin, not the clipped spike.
    const px = new Uint8Array(101 * 4)
    px[100 * 4] = 120
    px[100 * 4 + 1] = 120
    px[100 * 4 + 2] = 120
    const h = computeHistogram(px)
    expect(h.max).toBe(1)
  })
})
