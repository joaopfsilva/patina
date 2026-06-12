/**
 * Full-resolution decoded images live outside React state — they are large,
 * mutable GPU-adjacent resources, not serializable data.
 */
const bitmaps = new Map<string, ImageBitmap>()

export function putBitmap(id: string, bmp: ImageBitmap) {
  bitmaps.set(id, bmp)
}

export function getBitmap(id: string): ImageBitmap | undefined {
  return bitmaps.get(id)
}

export function removeBitmap(id: string) {
  bitmaps.get(id)?.close()
  bitmaps.delete(id)
}
