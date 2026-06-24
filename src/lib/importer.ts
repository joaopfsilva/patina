import type { CameraMeta, Photo, PhotoSource } from '../types'
import { defaultEdits, cloneEdits } from './edits'
import { bitmapSource, putImage, type SourceImage } from './imageStore'
import { renderSourceThumbnail } from './offscreen'
import type { ImportProgress, ImportStage } from './importProgress'
import { decodeImageFile, isImportableFile } from './raw/decode'
import { generateSamples } from './samples'

let uid = 0
function nextId(): string {
  return `photo-${++uid}-${Math.random().toString(36).slice(2, 8)}`
}

function makeThumb(source: ImageBitmap | HTMLCanvasElement, maxEdge = 320): string {
  const scale = Math.min(1, maxEdge / Math.max(source.width, source.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(source.width * scale))
  canvas.height = Math.max(1, Math.round(source.height * scale))
  const ctx = canvas.getContext('2d')
  if (ctx) ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.82)
}

function makePhoto(
  name: string,
  title: string,
  width: number,
  height: number,
  thumb: string,
  meta?: CameraMeta,
): Photo {
  const edits = defaultEdits()
  return {
    id: nextId(),
    name,
    title,
    width,
    height,
    rating: 0,
    addedAt: Date.now(),
    thumb,
    meta,
    edits,
    history: [{ label: 'Import', edits: cloneEdits(edits) }],
    historyIndex: 0,
  }
}

/**
 * Build a Photo from a natively-decoded RAW. The in-memory source is a
 * downscaled editing proxy (16-bit f16 for native); `source` records the on-disk
 * path and true size so export can re-decode at full resolution. `width`/`height`
 * report the true size (display and metadata are correct; the proxy is lighter).
 */
export function buildProxyPhoto(
  name: string,
  proxy: SourceImage,
  source: PhotoSource,
  meta?: CameraMeta,
): Photo {
  // f16 proxies have no ImageBitmap, so the thumbnail is GPU-rendered.
  const thumb = proxy.kind === 'bitmap' ? makeThumb(proxy.bitmap) : renderSourceThumbnail(proxy)
  const photo = makePhoto(
    name,
    name.replace(/\.[^.]+$/, ''),
    source.fullWidth,
    source.fullHeight,
    thumb,
    meta,
  )
  photo.source = source
  putImage(photo.id, proxy)
  return photo
}

export async function loadSamplePhotos(): Promise<Photo[]> {
  const samples = generateSamples()
  return Promise.all(
    samples.map(async (s) => {
      const bmp = await createImageBitmap(s.canvas)
      const photo = makePhoto(s.name, s.title, bmp.width, bmp.height, makeThumb(s.canvas))
      putImage(photo.id, bitmapSource(bmp))
      return photo
    }),
  )
}

export interface ImportResult {
  photos: Photo[]
  failed: string[]
}

export async function importFiles(
  files: Iterable<File>,
  onProgress?: (progress: ImportProgress) => void,
): Promise<ImportResult> {
  const list = [...files]
  const photos: Photo[] = []
  const failed: string[] = []
  const total = list.length
  for (let i = 0; i < total; i++) {
    const file = list[i]
    const emit = (stage: ImportStage) =>
      onProgress?.({ done: i, total, currentName: file.name, stage })
    if (!isImportableFile(file)) {
      failed.push(file.name)
      continue
    }
    try {
      const { bitmap, meta } = await decodeImageFile(file, emit)
      emit('finishing')
      const title = file.name.replace(/\.[^.]+$/, '')
      const photo = makePhoto(
        file.name,
        title,
        bitmap.width,
        bitmap.height,
        makeThumb(bitmap),
        meta,
      )
      putImage(photo.id, bitmapSource(bitmap))
      photos.push(photo)
    } catch (err) {
      console.warn(`Could not decode ${file.name}`, err)
      failed.push(file.name)
    }
  }
  onProgress?.({ done: total, total, currentName: null, stage: null })
  return { photos, failed }
}
