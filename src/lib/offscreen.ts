import type { EditState, Photo } from '../types'
import { halfToFloat, linearToSrgb } from './color'
import { defaultEdits } from './edits'
import { GLRenderer } from './gl/renderer'
import { getImage, type SourceImage } from './imageStore'

/** Optional explicit output size (Instagram presets / resized export). */
export interface TargetSize {
  w: number
  h: number
}

/**
 * A single shared offscreen WebGL renderer used for histograms, filmstrip
 * thumbnails, and full-resolution export, so we don't burn GL contexts. It runs
 * the same two-pass develop→display path and reads back the 8-bit canvas.
 */
let shared: GLRenderer | null = null

function getRenderer(): GLRenderer {
  if (!shared) {
    const canvas = document.createElement('canvas')
    shared = new GLRenderer(canvas)
  }
  return shared
}

function ensureTexture(r: GLRenderer, photo: Photo): boolean {
  if (r.hasImage(photo.id)) return true
  const img = getImage(photo.id)
  if (!img) return false
  r.setImage(photo.id, img)
  return true
}

export function croppedSize(photo: Photo, edits: EditState): { w: number; h: number } {
  const crop = edits.crop ?? { x: 0, y: 0, w: 1, h: 1 }
  return { w: Math.max(1, Math.round(photo.width * crop.w)), h: Math.max(1, Math.round(photo.height * crop.h)) }
}

/** Render at a small size and return RGBA pixels for histogram computation. */
export function renderForHistogram(photo: Photo, edits: EditState): Uint8Array | null {
  const r = getRenderer()
  if (!ensureTexture(r, photo)) return null
  const { w, h } = croppedSize(photo, edits)
  const targetW = 160
  const targetH = Math.max(1, Math.round((h / w) * targetW))
  r.canvas.width = targetW
  r.canvas.height = targetH
  r.render(photo.id, edits)
  return r.readPixels()
}

/** Render an edited thumbnail as a JPEG data URL. */
export function renderThumbnail(photo: Photo, edits: EditState, maxEdge = 320): string | null {
  const r = getRenderer()
  if (!ensureTexture(r, photo)) return null
  const { w, h } = croppedSize(photo, edits)
  const scale = Math.min(1, maxEdge / Math.max(w, h))
  r.canvas.width = Math.max(1, Math.round(w * scale))
  r.canvas.height = Math.max(1, Math.round(h * scale))
  r.render(photo.id, edits)
  return r.canvas.toDataURL('image/jpeg', 0.82)
}

/**
 * Render a thumbnail straight from a source image (used at import time, before a
 * Photo exists in the store). Works for f16 sources too — a CPU `drawImage`
 * can't, since the data is a half-float buffer, not an `ImageBitmap`.
 */
export function renderSourceThumbnail(source: SourceImage, maxEdge = 320): string {
  const r = getRenderer()
  const key = '__thumb_src__'
  r.dropImage(key)
  r.setImage(key, source)
  const scale = Math.min(1, maxEdge / Math.max(source.width, source.height))
  r.canvas.width = Math.max(1, Math.round(source.width * scale))
  r.canvas.height = Math.max(1, Math.round(source.height * scale))
  r.render(key, defaultEdits())
  const url = r.canvas.toDataURL('image/jpeg', 0.82)
  r.dropImage(key)
  return url
}

/**
 * Export to JPEG from an explicitly supplied full-resolution source rather than
 * the cached (proxy) one — used for native RAW (re-decoded full-res) and for
 * Instagram/resized output (`target` overrides the cropped-full dimensions).
 */
export function exportFromSource(
  full: SourceImage,
  edits: EditState,
  quality = 0.92,
  target?: TargetSize,
): Promise<Blob | null> {
  const r = getRenderer()
  const key = '__export_full__'
  r.dropImage(key)
  r.setImage(key, full)
  const crop = edits.crop ?? { x: 0, y: 0, w: 1, h: 1 }
  r.canvas.width = target ? target.w : Math.max(1, Math.round(full.width * crop.w))
  r.canvas.height = target ? target.h : Math.max(1, Math.round(full.height * crop.h))
  r.render(key, edits)
  return new Promise((resolve) =>
    r.canvas.toBlob((blob) => {
      r.dropImage(key)
      resolve(blob)
    }, 'image/jpeg', quality),
  )
}

// f16-bits → 16-bit sRGB output LUT (linear FBO value → display-encoded u16).
// Built once: the OETF is a pow(), so a per-pixel call would dominate a 100 MP
// export; a 65536-entry lookup makes the readback conversion a memcpy-speed loop.
let srgb16Lut: Uint16Array | null = null
function getSrgb16Lut(): Uint16Array {
  if (srgb16Lut) return srgb16Lut
  const lut = new Uint16Array(65536)
  for (let bits = 0; bits < 65536; bits++) {
    const s = Math.min(1, Math.max(0, linearToSrgb(halfToFloat(bits))))
    lut[bits] = Math.round(s * 65535)
  }
  srgb16Lut = lut
  return lut
}

/**
 * Render the develop result and return **16-bit sRGB RGB** data for TIFF export.
 * The develop pass writes linear to the float FBO; we read it back as half-float
 * and apply the output transform (linear → sRGB, 16-bit) via a LUT. Rows are
 * flipped to top-origin so the encoded TIFF is upright.
 */
export function renderTiff16(
  full: SourceImage,
  edits: EditState,
  target?: TargetSize,
): { data: Uint16Array; width: number; height: number } {
  const r = getRenderer()
  const key = '__export_tiff__'
  r.dropImage(key)
  r.setImage(key, full)
  const crop = edits.crop ?? { x: 0, y: 0, w: 1, h: 1 }
  const w = target ? target.w : Math.max(1, Math.round(full.width * crop.w))
  const h = target ? target.h : Math.max(1, Math.round(full.height * crop.h))
  r.canvas.width = w
  r.canvas.height = h
  r.render(key, edits)
  const { data: lin } = r.readFboHalf() // RGBA f16, bottom-origin
  const lut = getSrgb16Lut()
  const out = new Uint16Array(w * h * 3)
  for (let y = 0; y < h; y++) {
    const srcRow = (h - 1 - y) * w * 4 // flip to top-origin
    const dstRow = y * w * 3
    for (let x = 0; x < w; x++) {
      const s = srcRow + x * 4
      const d = dstRow + x * 3
      out[d] = lut[lin[s]]
      out[d + 1] = lut[lin[s + 1]]
      out[d + 2] = lut[lin[s + 2]]
    }
  }
  r.dropImage(key)
  return { data: out, width: w, height: h }
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}
