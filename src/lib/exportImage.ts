import type { CropRect, EditState, Photo } from '../types'
import {
  decodeRawNative,
  isTauri,
  pickTiffSavePath,
  saveExport,
  tiffStreamFinalize,
  tiffStreamOpen,
  tiffStreamWriteTile,
} from '../platform'
import { getImage, type SourceImage } from './imageStore'
import {
  downloadBlob,
  exportFromSource,
  outputSize,
  renderTiff16,
  renderTiles,
  type TargetSize,
} from './offscreen'
import { encodeTiffRgb16 } from './tiff'

export type ExportFormat = 'jpeg' | 'tiff' | 'instagram'

export interface InstagramPreset {
  id: string
  label: string
  /** Output pixels; `w === 0` means "fit" (keep aspect, long edge 1080). */
  w: number
  h: number
}

/** Instagram displays the feed at 1080 px wide and re-compresses larger uploads,
 *  so exporting at exactly 1080 minimizes IG's own degradation. */
export const INSTAGRAM_PRESETS: InstagramPreset[] = [
  { id: 'square', label: 'Square · 1080×1080', w: 1080, h: 1080 },
  { id: 'portrait', label: 'Portrait · 1080×1350', w: 1080, h: 1350 },
  { id: 'landscape', label: 'Landscape · 1080×566', w: 1080, h: 566 },
  { id: 'fit', label: 'Fit · long edge 1080', w: 0, h: 0 },
]

export interface ExportSettings {
  format: ExportFormat
  /** JPEG / Instagram quality, 0..1. */
  quality: number
  igPresetId: string
}

export interface ExportResult {
  filename: string
  /** True when written via the native Save dialog; false when downloaded (web). */
  savedNatively: boolean
}

export interface ExportHooks {
  /** 0..1 progress (per-tile for tiled TIFF). */
  onProgress?: (fraction: number) => void
  /** Abort a long (tiled) export; the loop checks it between tiles. */
  signal?: AbortSignal
}

/** Cropped-view pixel size for a photo (full image minus the edit crop). */
function viewSize(photo: Photo, edits: EditState): { vw: number; vh: number; crop: CropRect } {
  const crop = edits.crop ?? { x: 0, y: 0, w: 1, h: 1 }
  return { vw: photo.width * crop.w, vh: photo.height * crop.h, crop }
}

/**
 * Resolve the Instagram output size + a (possibly tightened) crop. Fixed-aspect
 * presets center-crop the current view to that aspect; "fit" keeps the aspect and
 * scales the long edge to 1080.
 */
export function instagramTarget(
  photo: Photo,
  edits: EditState,
  preset: InstagramPreset,
): { target: TargetSize; edits: EditState } {
  const { vw, vh, crop } = viewSize(photo, edits)
  if (preset.w === 0) {
    const scale = 1080 / Math.max(vw, vh)
    return {
      target: { w: Math.max(1, Math.round(vw * scale)), h: Math.max(1, Math.round(vh * scale)) },
      edits,
    }
  }
  const aspect = preset.w / preset.h
  let { x: cx, y: cy, w: cw, h: ch } = crop
  if (vw / vh > aspect) {
    const frac = (vh * aspect) / vw
    cw = crop.w * frac
    cx = crop.x + (crop.w - cw) / 2
  } else {
    const frac = vw / aspect / vh
    ch = crop.h * frac
    cy = crop.y + (crop.h - ch) / 2
  }
  return {
    target: { w: preset.w, h: preset.h },
    edits: { ...edits, crop: { x: cx, y: cy, w: cw, h: ch } },
  }
}

/** Final output pixel dimensions for the chosen settings (for the dialog preview). */
export function outputDimensions(
  photo: Photo,
  edits: EditState,
  s: ExportSettings,
): { w: number; h: number } {
  if (s.format === 'instagram') {
    const preset = INSTAGRAM_PRESETS.find((p) => p.id === s.igPresetId) ?? INSTAGRAM_PRESETS[0]
    return instagramTarget(photo, edits, preset).target
  }
  const { vw, vh } = viewSize(photo, edits)
  return { w: Math.max(1, Math.round(vw)), h: Math.max(1, Math.round(vh)) }
}

/**
 * Render + encode + save a photo per the export settings. One render pipeline
 * (the develop shader) feeds every format: JPEG/Instagram tone-map to 8-bit via
 * the display canvas; TIFF reads the 16-bit float FBO and writes 16-bit sRGB.
 *
 * Native TIFF streams tiles to the Rust assembler (bounded memory — the 100 MP
 * path); web TIFF assembles in JS. Returns `null` if the user cancels the native
 * Save dialog; throws `AbortError` if a tiled export is cancelled mid-flight.
 */
export async function runExport(
  photo: Photo,
  edits: EditState,
  s: ExportSettings,
  hooks: ExportHooks = {},
): Promise<ExportResult | null> {
  // Full-res source: native re-decodes the RAW at full size (16-bit f16); web
  // already holds the full image in the store.
  const source: SourceImage | undefined =
    isTauri() && photo.source
      ? (await decodeRawNative(photo.source.path, 0)).source
      : getImage(photo.id)
  if (!source) throw new Error('No image data to export')

  const base = photo.name.replace(/\.[^.]+$/, '')

  if (s.format === 'tiff') {
    const filename = `${base}_edited.tif`
    if (isTauri()) {
      const outPath = await pickTiffSavePath(filename)
      if (!outPath) return null // user cancelled the Save dialog
      const { w, h } = outputSize(source, edits)
      const rawPath = `${outPath}.lr16raw`
      await tiffStreamOpen(rawPath, w, h)
      await renderTiles(
        source,
        edits,
        undefined,
        (tile, x0, y0, tw, th) => tiffStreamWriteTile(rawPath, tile, w, x0, y0, tw, th),
        hooks,
      )
      await tiffStreamFinalize(rawPath, outPath, w, h)
      return { filename, savedNatively: true }
    }
    const { data, width, height } = await renderTiff16(source, edits, undefined, hooks)
    downloadBlob(encodeTiffRgb16(data, width, height), filename)
    hooks.onProgress?.(1)
    return { filename, savedNatively: false }
  }

  let target: TargetSize | undefined
  let renderEdits = edits
  if (s.format === 'instagram') {
    const preset = INSTAGRAM_PRESETS.find((p) => p.id === s.igPresetId) ?? INSTAGRAM_PRESETS[0]
    const r = instagramTarget(photo, edits, preset)
    target = r.target
    renderEdits = r.edits
  }
  hooks.onProgress?.(0.1)
  const blob = await exportFromSource(source, renderEdits, s.quality, target)
  if (!blob) throw new Error('Export render failed')
  hooks.onProgress?.(1)
  const filename = `${base}${s.format === 'instagram' ? '_ig' : '_edited'}.jpg`
  const savedNatively = await saveExport(blob, filename)
  if (!savedNatively) downloadBlob(blob, filename)
  return { filename, savedNatively }
}
