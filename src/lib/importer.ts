import type { CameraMeta, Photo, PhotoSource } from '../types'
import { defaultEdits, cloneEdits } from './edits'
import { putBitmap } from './imageStore'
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
  bmp: ImageBitmap,
  thumb: string,
  meta?: CameraMeta,
): Photo {
  const edits = defaultEdits()
  return {
    id: nextId(),
    name,
    title,
    width: bmp.width,
    height: bmp.height,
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
 * Build a Photo from a natively-decoded RAW. The in-memory bitmap is a
 * downscaled editing proxy; `source` records the on-disk path and true size so
 * export can re-decode at full resolution. `width`/`height` report the true
 * size (display and metadata are correct; the proxy is just lighter to edit).
 */
export function buildProxyPhoto(
  name: string,
  proxy: ImageBitmap,
  source: PhotoSource,
  meta?: CameraMeta,
): Photo {
  const photo = makePhoto(name, name.replace(/\.[^.]+$/, ''), proxy, makeThumb(proxy), meta)
  photo.width = source.fullWidth
  photo.height = source.fullHeight
  photo.source = source
  putBitmap(photo.id, proxy)
  return photo
}

export async function loadSamplePhotos(): Promise<Photo[]> {
  const samples = generateSamples()
  return Promise.all(
    samples.map(async (s) => {
      const bmp = await createImageBitmap(s.canvas)
      const photo = makePhoto(s.name, s.title, bmp, makeThumb(s.canvas))
      putBitmap(photo.id, bmp)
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
      const photo = makePhoto(file.name, title, bitmap, makeThumb(bitmap), meta)
      putBitmap(photo.id, bitmap)
      photos.push(photo)
    } catch (err) {
      console.warn(`Could not decode ${file.name}`, err)
      failed.push(file.name)
    }
  }
  onProgress?.({ done: total, total, currentName: null, stage: null })
  return { photos, failed }
}
