export interface HistogramData {
  r: Uint32Array
  g: Uint32Array
  b: Uint32Array
  max: number
}

/**
 * Compute per-channel histograms from RGBA pixel data.
 * `max` is the highest single-bin count across channels (for display normalization),
 * computed ignoring the extreme bins which often spike from clipping.
 */
export function computeHistogram(pixels: Uint8Array | Uint8ClampedArray): HistogramData {
  const r = new Uint32Array(256)
  const g = new Uint32Array(256)
  const b = new Uint32Array(256)
  for (let i = 0; i < pixels.length; i += 4) {
    r[pixels[i]]++
    g[pixels[i + 1]]++
    b[pixels[i + 2]]++
  }
  let max = 1
  for (let i = 1; i < 255; i++) {
    if (r[i] > max) max = r[i]
    if (g[i] > max) max = g[i]
    if (b[i] > max) max = b[i]
  }
  return { r, g, b, max }
}
