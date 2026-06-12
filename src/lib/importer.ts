import type { CameraMeta, Photo } from '../types'
import { defaultEdits, cloneEdits } from './edits'
import { putBitmap } from './imageStore'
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

export async function importFiles(files: Iterable<File>): Promise<ImportResult> {
  const photos: Photo[] = []
  const failed: string[] = []
  for (const file of files) {
    if (!isImportableFile(file)) {
      failed.push(file.name)
      continue
    }
    try {
      const { bitmap, meta } = await decodeImageFile(file)
      const title = file.name.replace(/\.[^.]+$/, '')
      const photo = makePhoto(file.name, title, bitmap, makeThumb(bitmap), meta)
      putBitmap(photo.id, bitmap)
      photos.push(photo)
    } catch (err) {
      console.warn(`Could not decode ${file.name}`, err)
      failed.push(file.name)
    }
  }
  return { photos, failed }
}
