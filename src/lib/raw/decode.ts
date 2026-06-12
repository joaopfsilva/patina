import LibRaw from 'libraw-wasm'
import * as UTIF from 'utif2'
import type { CameraMeta } from '../../types'

export type DecodeKind = 'native' | 'tiff' | 'raw'

const RAW_EXTS = new Set([
  'raf', // Fujifilm
  'dng',
  'nef',
  'nrw',
  'arw',
  'cr2',
  'cr3',
  'orf',
  'rw2',
  'pef',
  'srw',
  'x3f',
])

const TIFF_EXTS = new Set(['tif', 'tiff'])

export function fileExtension(name: string): string {
  const m = /\.([^.]+)$/.exec(name.toLowerCase())
  return m ? m[1] : ''
}

/** Which decode path a file takes, based on its extension. */
export function decoderFor(name: string): DecodeKind {
  const ext = fileExtension(name)
  if (RAW_EXTS.has(ext)) return 'raw'
  if (TIFF_EXTS.has(ext)) return 'tiff'
  return 'native'
}

export function isRawFile(name: string): boolean {
  return decoderFor(name) === 'raw'
}

/**
 * RAW and TIFF files usually arrive with an empty or generic MIME type, so
 * importability is judged by extension as well as type.
 */
export function isImportableFile(file: Pick<File, 'name' | 'type'>): boolean {
  return file.type.startsWith('image/') || decoderFor(file.name) !== 'native'
}

export interface DecodedImage {
  bitmap: ImageBitmap
  meta?: CameraMeta
}

export type DecodeStage = 'reading' | 'decoding'

export async function decodeImageFile(
  file: File,
  onStage?: (stage: DecodeStage) => void,
): Promise<DecodedImage> {
  switch (decoderFor(file.name)) {
    case 'raw':
      return decodeRaw(file, onStage)
    case 'tiff':
      return decodeTiff(file, onStage)
    default:
      onStage?.('decoding')
      return { bitmap: await createImageBitmap(file) }
  }
}

// ---------- TIFF ----------

async function decodeTiff(
  file: File,
  onStage?: (stage: DecodeStage) => void,
): Promise<DecodedImage> {
  onStage?.('reading')
  const buf = await file.arrayBuffer()
  onStage?.('decoding')
  const ifds = UTIF.decode(buf)
  if (!ifds.length) throw new Error('No image found in TIFF')
  // Multi-page TIFFs: pick the largest page.
  const area = (ifd: UTIF.IFD) => tagNumber(ifd, 't256') * tagNumber(ifd, 't257')
  const best = ifds.reduce((a, b) => (area(b) > area(a) ? b : a), ifds[0])
  UTIF.decodeImage(buf, best)
  const rgba = UTIF.toRGBA8(best)
  return { bitmap: await bitmapFromRgba(rgba, best.width, best.height) }
}

function tagNumber(ifd: UTIF.IFD, tag: string): number {
  const v = ifd[tag]
  if (Array.isArray(v)) return Number(v[0]) || 0
  return Number(v) || 0
}

// ---------- RAW (LibRaw WASM) ----------

/**
 * One LibRaw instance is kept alive (it owns a worker + WASM heap); decodes
 * are serialized through a queue because the instance holds one file at a time.
 */
let librawInstance: LibRaw | null = null
let rawQueue: Promise<unknown> = Promise.resolve()

function withLibRaw<T>(fn: (lr: LibRaw) => Promise<T>): Promise<T> {
  if (!librawInstance) librawInstance = new LibRaw()
  const lr = librawInstance
  const run = rawQueue.then(() => fn(lr))
  rawQueue = run.catch(() => undefined)
  return run
}

async function decodeRaw(
  file: File,
  onStage?: (stage: DecodeStage) => void,
): Promise<DecodedImage> {
  onStage?.('reading')
  const bytes = new Uint8Array(await file.arrayBuffer())
  onStage?.('decoding')
  return withLibRaw(async (lr) => {
    await lr.open(bytes, {
      useCameraWb: true, // start from the white balance the camera recorded
      outputBps: 8,
      outputColor: 1, // sRGB
    })
    const meta = await lr.metadata()
    const img = await lr.imageData()
    if (!img || !img.width || !img.height) throw new Error('RAW decode produced no image')
    const rgba = toRgba(img.data, img.width, img.height, img.colors)
    const bitmap = await bitmapFromRgba(rgba, img.width, img.height)
    return { bitmap, meta: meta ? cameraMetaFrom(meta) : undefined }
  })
}

function cameraMetaFrom(meta: {
  camera_make?: string
  camera_model?: string
  iso_speed?: number
  shutter?: number
  aperture?: number
  focal_len?: number
}): CameraMeta {
  return {
    make: meta.camera_make || undefined,
    model: meta.camera_model || undefined,
    iso: meta.iso_speed || undefined,
    shutter: meta.shutter || undefined,
    aperture: meta.aperture || undefined,
    focalLen: meta.focal_len || undefined,
  }
}

function toRgba(
  data: Uint8Array | Uint16Array,
  width: number,
  height: number,
  colors: number,
): Uint8ClampedArray {
  const px = width * height
  const out = new Uint8ClampedArray(px * 4)
  // LibRaw was asked for 8 bits, but guard against 16-bit output anyway.
  const shift = data instanceof Uint16Array ? 8 : 0
  if (colors === 3) {
    for (let i = 0; i < px; i++) {
      out[i * 4] = data[i * 3] >> shift
      out[i * 4 + 1] = data[i * 3 + 1] >> shift
      out[i * 4 + 2] = data[i * 3 + 2] >> shift
      out[i * 4 + 3] = 255
    }
  } else if (colors === 4) {
    for (let i = 0; i < px; i++) {
      out[i * 4] = data[i * 4] >> shift
      out[i * 4 + 1] = data[i * 4 + 1] >> shift
      out[i * 4 + 2] = data[i * 4 + 2] >> shift
      out[i * 4 + 3] = 255
    }
  } else if (colors === 1) {
    for (let i = 0; i < px; i++) {
      const v = data[i] >> shift
      out[i * 4] = v
      out[i * 4 + 1] = v
      out[i * 4 + 2] = v
      out[i * 4 + 3] = 255
    }
  } else {
    throw new Error(`Unsupported RAW channel count: ${colors}`)
  }
  return out
}

async function bitmapFromRgba(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): Promise<ImageBitmap> {
  // All buffers here come from `new Uint8*Array(n)` or decoder output — always a
  // plain ArrayBuffer, never SharedArrayBuffer, so the ImageDataArray cast is safe.
  const clamped = (
    rgba instanceof Uint8ClampedArray
      ? rgba
      : new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength)
  ) as Uint8ClampedArray<ArrayBuffer>
  return createImageBitmap(new ImageData(clamped, width, height))
}
