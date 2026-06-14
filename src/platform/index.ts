/**
 * Platform seam: the web and native (Tauri) builds share one codebase and
 * differ only in how they touch the host — file open/save here, and (later)
 * native RAW decode and an on-disk catalog.
 *
 * Tauri packages are imported lazily inside `isTauri()` guards so the web
 * bundle never loads them and works unchanged in a plain browser.
 */

import { f16Source, type SourceImage } from '../lib/imageStore'

const IMAGE_EXTENSIONS = [
  'jpg',
  'jpeg',
  'png',
  'webp',
  'avif',
  'gif',
  'bmp',
  'tif',
  'tiff',
  'raf',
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
]

export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

export function platformName(): 'web' | 'native' {
  return isTauri() ? 'native' : 'web'
}

/** Read a file from disk into a `File` so it flows through the web pipeline (Tauri only). */
export async function readNativeFileAsFile(path: string): Promise<File> {
  const { readFile } = await import('@tauri-apps/plugin-fs')
  const bytes = await readFile(path)
  return new File([bytes], basename(path))
}

interface SaveFilter {
  name: string
  extensions: string[]
}

/**
 * Save an exported blob through the native Save dialog. Returns false on the web
 * so the caller falls back to a browser download.
 */
export async function saveExport(
  blob: Blob,
  suggestedName: string,
  filters: SaveFilter[] = [{ name: 'JPEG image', extensions: ['jpg', 'jpeg'] }],
): Promise<boolean> {
  if (!isTauri()) return false
  const { save } = await import('@tauri-apps/plugin-dialog')
  const { writeFile } = await import('@tauri-apps/plugin-fs')
  const path = await save({ defaultPath: suggestedName, filters })
  if (!path) return false
  await writeFile(path, new Uint8Array(await blob.arrayBuffer()))
  return true
}

/**
 * Save a 16-bit RGB buffer as a TIFF via the native encoder (Tauri only). The
 * raw buffer is staged to a sibling temp file (kept off IPC), Rust packs it into
 * a TIFF at the chosen path, then the staging file is removed. Returns false on
 * the web (caller uses the in-JS TIFF encoder + download instead).
 */
export async function saveTiffNative(
  data: Uint16Array,
  width: number,
  height: number,
  suggestedName: string,
): Promise<boolean> {
  if (!isTauri()) return false
  const { save } = await import('@tauri-apps/plugin-dialog')
  const outPath = await save({
    defaultPath: suggestedName,
    filters: [{ name: 'TIFF image', extensions: ['tif', 'tiff'] }],
  })
  if (!outPath) return false
  const { writeFile, remove } = await import('@tauri-apps/plugin-fs')
  const { invoke } = await import('@tauri-apps/api/core')
  const tmpPath = `${outPath}.lr16tmp`
  await writeFile(tmpPath, new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
  try {
    await invoke('encode_tiff', { inPath: tmpPath, outPath, width, height })
  } finally {
    await remove(tmpPath).catch(() => {})
  }
  return true
}

export interface NativeDecoded {
  /** 16-bit linear f16 source (proxy or full-res), ready for an RGBA16F upload. */
  source: SourceImage
  /** True decoded resolution (a proxy still reports the full size here). */
  fullWidth: number
  fullHeight: number
  width: number
  height: number
}

/**
 * Decode a RAW file with the native Rust decoder (Tauri only). `maxEdge = 0`
 * decodes full resolution; a positive value returns a downscaled editing proxy.
 *
 * Transport is **lossless 16-bit**: Rust writes a raw f16-RGBA buffer to a temp
 * file (never an 8-bit/JPEG codec, which browsers would downsample), and we read
 * it straight into a `Uint16Array` of half-float bit patterns.
 */
export async function decodeRawNative(path: string, maxEdge: number): Promise<NativeDecoded> {
  const { invoke } = await import('@tauri-apps/api/core')
  const res = await invoke<{
    full_width: number
    full_height: number
    width: number
    height: number
    temp_path: string
  }>('decode_raw_f16', { path, maxEdge })

  const { readFile, remove } = await import('@tauri-apps/plugin-fs')
  const bytes = await readFile(res.temp_path)
  // Reinterpret the raw bytes as f16 (host-endian == little-endian on macOS,
  // matching the Rust writer). Zero-copy when the buffer is exact, else sliced.
  const exact = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
  const buf = exact ? bytes.buffer : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  const data = new Uint16Array(buf)
  remove(res.temp_path).catch(() => {}) // best-effort cleanup; OS clears $TMPDIR anyway

  return {
    source: f16Source(data, res.width, res.height),
    fullWidth: res.full_width,
    fullHeight: res.full_height,
    width: res.width,
    height: res.height,
  }
}

/** Open the native picker and return the raw file paths (Tauri only). */
export async function pickImportPaths(): Promise<string[] | null> {
  if (!isTauri()) return null
  const { open } = await import('@tauri-apps/plugin-dialog')
  const selected = await open({
    multiple: true,
    filters: [{ name: 'Images', extensions: IMAGE_EXTENSIONS }],
  })
  if (!selected) return null
  return Array.isArray(selected) ? selected : [selected]
}

export function basename(path: string): string {
  const parts = path.split(/[\\/]/)
  return parts[parts.length - 1] || 'image'
}

export function isRawPath(path: string): boolean {
  const ext = path.toLowerCase().split('.').pop() ?? ''
  return ['raf', 'dng', 'nef', 'nrw', 'arw', 'cr2', 'cr3', 'orf', 'rw2', 'pef', 'srw', 'x3f'].includes(ext)
}
