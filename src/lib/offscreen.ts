import type { EditState, Photo } from '../types'
import { halfToFloat, linearToSrgb } from './color'
import { defaultEdits } from './edits'
import { GLRenderer } from './gl/renderer'
import { getImage, type SourceImage } from './imageStore'
import { resolveLut } from './lutStore'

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
  return {
    w: Math.max(1, Math.round(photo.width * crop.w)),
    h: Math.max(1, Math.round(photo.height * crop.h)),
  }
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
  r.render(photo.id, edits, { lut: resolveLut(edits) })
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
  r.render(photo.id, edits, { lut: resolveLut(edits) })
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
  r.render(key, edits, { lut: resolveLut(edits) })
  return new Promise((resolve) =>
    r.canvas.toBlob(
      (blob) => {
        r.dropImage(key)
        resolve(blob)
      },
      'image/jpeg',
      quality,
    ),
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

/** Output pixel size for an export (cropped-full, or the explicit target). */
export function outputSize(full: SourceImage, edits: EditState, target?: TargetSize): TargetSize {
  if (target) return target
  const crop = edits.crop ?? { x: 0, y: 0, w: 1, h: 1 }
  return {
    w: Math.max(1, Math.round(full.width * crop.w)),
    h: Math.max(1, Math.round(full.height * crop.h)),
  }
}

/** Receives one tile's 16-bit sRGB RGB data (top-origin) + its position in the full image. */
export type TileSink = (
  tile: Uint16Array,
  x0: number,
  y0: number,
  tileW: number,
  tileH: number,
) => void | Promise<void>

export interface TileOptions {
  tileSize?: number
  onProgress?: (fraction: number) => void
  signal?: AbortSignal
}

/**
 * Render the develop result in independent tiles, handing each to `sink` as
 * 16-bit sRGB RGB (top-origin). The GPU only ever holds one tile-sized FBO, so
 * memory stays bounded regardless of output size. **No halo is needed:** the
 * shader's neighborhood stages (NR/clarity/sharpen) sample the full SOURCE
 * texture, never neighbour output, so each output tile is independent and the
 * result is bit-identical to a single-pass render. (Requires one source texture
 * ≤ 16384 px; a larger source would need tiled-source support — see the throw.)
 */
export async function renderTiles(
  full: SourceImage,
  edits: EditState,
  target: TargetSize | undefined,
  sink: TileSink,
  opts: TileOptions = {},
): Promise<TargetSize> {
  const r = getRenderer()
  const key = '__export_tiles__'
  r.dropImage(key)
  const entry = r.setImage(key, full)
  if (Math.max(entry.width, entry.height) > 16384) {
    r.dropImage(key)
    throw new Error(
      `Source is ${entry.width}×${entry.height}px; tiled-source export (> 16384px) is not yet supported`,
    )
  }
  const { w: W, h: H } = outputSize(full, edits, target)
  const tileSize = Math.max(16, opts.tileSize ?? 2048)
  const lut = getSrgb16Lut()
  const cols = Math.ceil(W / tileSize)
  const rows = Math.ceil(H / tileSize)
  const total = cols * rows
  let done = 0
  try {
    for (let ty = 0; ty < rows; ty++) {
      for (let tx = 0; tx < cols; tx++) {
        if (opts.signal?.aborted) throw new DOMException('Export cancelled', 'AbortError')
        const x0 = tx * tileSize
        const y0 = ty * tileSize
        const tw = Math.min(tileSize, W - x0)
        const th = Math.min(tileSize, H - y0)
        r.canvas.width = tw
        r.canvas.height = th
        r.render(key, edits, { tile: { x0, y0, fullW: W, fullH: H }, lut: resolveLut(edits) })
        const { data: lin } = r.readFboHalf() // tw×th RGBA f16, bottom-origin
        const tile = new Uint16Array(tw * th * 3)
        for (let y = 0; y < th; y++) {
          const srcRow = (th - 1 - y) * tw // flip to top-origin
          const dstRow = y * tw * 3
          for (let x = 0; x < tw; x++) {
            const s = (srcRow + x) * 4
            const d = dstRow + x * 3
            tile[d] = lut[lin[s]]
            tile[d + 1] = lut[lin[s + 1]]
            tile[d + 2] = lut[lin[s + 2]]
          }
        }
        await sink(tile, x0, y0, tw, th)
        done++
        opts.onProgress?.(done / total)
        await new Promise((res) => setTimeout(res)) // yield: paint progress, stay cancellable
      }
    }
  } finally {
    r.dropImage(key)
  }
  return { w: W, h: H }
}

/**
 * Render the develop result to a single in-memory 16-bit sRGB RGB buffer for
 * TIFF export (web, or moderate native exports). Internally tiled, so the GPU
 * stays bounded; the assembled buffer lives in JS. For 100 MP native exports use
 * the streaming path (`renderTiles` + the Rust assembler) to bound JS memory too.
 */
export async function renderTiff16(
  full: SourceImage,
  edits: EditState,
  target?: TargetSize,
  opts: TileOptions = {},
): Promise<{ data: Uint16Array; width: number; height: number }> {
  const { w: W, h: H } = outputSize(full, edits, target)
  const out = new Uint16Array(W * H * 3)
  await renderTiles(
    full,
    edits,
    target,
    (tile, x0, y0, tw, th) => {
      for (let y = 0; y < th; y++) {
        const src = y * tw * 3
        out.set(tile.subarray(src, src + tw * 3), ((y0 + y) * W + x0) * 3)
      }
    },
    opts,
  )
  return { data: out, width: W, height: H }
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}
