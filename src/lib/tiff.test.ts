import { describe, expect, it } from 'vitest'
import { encodeTiffRgb16 } from './tiff'

/** Parse our own TIFF back far enough to prove the 16-bit samples survive. */
async function readBack(
  blob: Blob,
): Promise<{ width: number; height: number; bits: number[]; samples: Uint16Array }> {
  const buf = await blob.arrayBuffer()
  const dv = new DataView(buf)
  expect(dv.getUint8(0)).toBe(0x49) // "II"
  expect(dv.getUint16(2, true)).toBe(42)
  const ifd = dv.getUint32(4, true)
  const n = dv.getUint16(ifd, true)
  const tags = new Map<number, { type: number; count: number; value: number }>()
  for (let i = 0; i < n; i++) {
    const p = ifd + 2 + i * 12
    tags.set(dv.getUint16(p, true), {
      type: dv.getUint16(p + 2, true),
      count: dv.getUint32(p + 4, true),
      value: dv.getUint32(p + 8, true),
    })
  }
  const width = tags.get(256)!.value
  const height = tags.get(257)!.value
  const bitsPtr = tags.get(258)!.value
  const bits = [0, 2, 4].map((o) => dv.getUint16(bitsPtr + o, true))
  const strip = tags.get(273)!.value
  const samples = new Uint16Array(width * height * 3)
  for (let i = 0; i < samples.length; i++) samples[i] = dv.getUint16(strip + i * 2, true)
  return { width, height, bits, samples }
}

describe('encodeTiffRgb16', () => {
  it('writes a valid 16-bit RGB TIFF that round-trips exactly', async () => {
    const w = 3
    const h = 2
    const data = new Uint16Array(w * h * 3)
    // Values that 8-bit truncation would destroy (not multiples of 256).
    for (let i = 0; i < data.length; i++) data[i] = (i * 4097 + 123) & 0xffff

    const blob = encodeTiffRgb16(data, w, h)
    expect(blob.type).toBe('image/tiff')

    const out = await readBack(blob)
    expect(out.width).toBe(w)
    expect(out.height).toBe(h)
    expect(out.bits).toEqual([16, 16, 16])
    expect([...out.samples]).toEqual([...data])
    // Confirm genuine 16-bit depth (some sample > 255 and not a multiple of 256).
    expect([...data].some((v) => v > 255 && v % 256 !== 0)).toBe(true)
  })

  it('rejects a mismatched buffer length', () => {
    expect(() => encodeTiffRgb16(new Uint16Array(5), 2, 2)).toThrow()
  })
})
