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
  const buf = exact
    ? bytes.buffer
    : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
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

/** Open a native Save dialog for a TIFF and return the chosen path (Tauri only). */
export async function pickTiffSavePath(suggestedName: string): Promise<string | null> {
  if (!isTauri()) return null
  const { save } = await import('@tauri-apps/plugin-dialog')
  const path = await save({
    defaultPath: suggestedName,
    filters: [{ name: 'TIFF image', extensions: ['tif', 'tiff'] }],
  })
  return path ?? null
}

/**
 * Streaming TIFF assembly (Phase 4): the GPU renders one tile at a time, Rust
 * scatters each into a raster scratch file on disk, then encodes — so a 100 MP
 * result never lives in JS or on the GPU all at once.
 */
export async function tiffStreamOpen(
  rawPath: string,
  width: number,
  height: number,
): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core')
  await invoke('export_tiff_open', { rawPath, width, height })
}

export async function tiffStreamWriteTile(
  rawPath: string,
  tileData: Uint16Array,
  fullWidth: number,
  x0: number,
  y0: number,
  tileW: number,
  tileH: number,
): Promise<void> {
  const { writeFile, remove } = await import('@tauri-apps/plugin-fs')
  const { invoke } = await import('@tauri-apps/api/core')
  const dataPath = `${rawPath}.tile`
  await writeFile(
    dataPath,
    new Uint8Array(tileData.buffer, tileData.byteOffset, tileData.byteLength),
  )
  try {
    await invoke('export_tiff_write_tile', { rawPath, dataPath, fullWidth, x0, y0, tileW, tileH })
  } finally {
    await remove(dataPath).catch(() => {})
  }
}

export async function tiffStreamFinalize(
  rawPath: string,
  outPath: string,
  width: number,
  height: number,
): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core')
  await invoke('export_tiff_finalize', { rawPath, outPath, width, height })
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
  return [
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
  ].includes(ext)
}
