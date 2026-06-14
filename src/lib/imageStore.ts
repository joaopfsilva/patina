/**
 * Full-resolution decoded images live outside React state — they are large,
 * mutable GPU-adjacent resources, not serializable data.
 *
 * A source is either an 8-bit sRGB `ImageBitmap` (web imports, samples) or a
 * 16-bit linear **f16** buffer (native RAW decode, Phase 2). The renderer
 * branches on `kind` to pick the texture upload format; everything downstream
 * (sizing, render, readback) is shared.
 */

/** 8-bit sRGB bitmap source (browser-decoded). */
export interface BitmapSource {
  kind: 'bitmap'
  bitmap: ImageBitmap
  width: number
  height: number
}

/** 16-bit linear source: raw IEEE half-float bit patterns, RGBA interleaved. */
export interface F16Source {
  kind: 'f16'
  data: Uint16Array
  width: number
  height: number
}

export type SourceImage = BitmapSource | F16Source

export function bitmapSource(bitmap: ImageBitmap): BitmapSource {
  return { kind: 'bitmap', bitmap, width: bitmap.width, height: bitmap.height }
}

export function f16Source(data: Uint16Array, width: number, height: number): F16Source {
  return { kind: 'f16', data, width, height }
}

const images = new Map<string, SourceImage>()

export function putImage(id: string, img: SourceImage) {
  images.set(id, img)
}

export function getImage(id: string): SourceImage | undefined {
  return images.get(id)
}

export function removeImage(id: string) {
  const img = images.get(id)
  if (img?.kind === 'bitmap') img.bitmap.close()
  images.delete(id)
}
