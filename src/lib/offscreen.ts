import type { EditState, Photo } from '../types'
import { defaultEdits } from './edits'
import { GLRenderer } from './gl/renderer'
import { getImage, type SourceImage } from './imageStore'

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

/** Render at full resolution and return a JPEG blob for download. */
export function exportJpeg(photo: Photo, edits: EditState): Promise<Blob | null> {
  const r = getRenderer()
  if (!ensureTexture(r, photo)) return Promise.resolve(null)
  const { w, h } = croppedSize(photo, edits)
  r.canvas.width = w
  r.canvas.height = h
  r.render(photo.id, edits)
  return new Promise((resolve) => r.canvas.toBlob(resolve, 'image/jpeg', 0.92))
}

/**
 * Export using an explicitly supplied full-resolution source rather than the
 * cached (proxy) one — used for native RAW photos, whose edit image is a
 * downscaled proxy and whose full-res pixels are re-decoded only at export.
 */
export function exportFromSource(full: SourceImage, edits: EditState): Promise<Blob | null> {
  const r = getRenderer()
  const key = '__export_full__'
  r.dropImage(key)
  r.setImage(key, full)
  const crop = edits.crop ?? { x: 0, y: 0, w: 1, h: 1 }
  r.canvas.width = Math.max(1, Math.round(full.width * crop.w))
  r.canvas.height = Math.max(1, Math.round(full.height * crop.h))
  r.render(key, edits)
  return new Promise((resolve) =>
    r.canvas.toBlob((blob) => {
      r.dropImage(key)
      resolve(blob)
    }, 'image/jpeg', 0.92),
  )
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}
