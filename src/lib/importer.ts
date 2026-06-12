import type { Photo } from '../types'
import { defaultEdits, cloneEdits } from './edits'
import { putBitmap } from './imageStore'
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

function makePhoto(name: string, title: string, bmp: ImageBitmap, thumb: string): Photo {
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
    edits,
    history: [{ label: 'Import', edits: cloneEdits(edits) }],
    historyIndex: 0,
  }
}

export async function loadSamplePhotos(): Promise<Photo[]> {
  const samples = generateSamples()
  const photos: Photo[] = []
  for (const s of samples) {
    const bmp = await createImageBitmap(s.canvas)
    const photo = makePhoto(s.name, s.title, bmp, makeThumb(s.canvas))
    putBitmap(photo.id, bmp)
    photos.push(photo)
  }
  return photos
}

export async function importFiles(files: Iterable<File>): Promise<Photo[]> {
  const photos: Photo[] = []
  for (const file of files) {
    if (!file.type.startsWith('image/')) continue
    try {
      const bmp = await createImageBitmap(file)
      const title = file.name.replace(/\.[^.]+$/, '')
      const photo = makePhoto(file.name, title, bmp, makeThumb(bmp))
      putBitmap(photo.id, bmp)
      photos.push(photo)
    } catch {
      // Skip files the browser cannot decode (e.g. RAW); keep importing the rest.
    }
  }
  return photos
}
