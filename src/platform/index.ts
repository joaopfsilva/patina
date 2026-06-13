/**
 * Platform seam: the web and native (Tauri) builds share one codebase and
 * differ only in how they touch the host — file open/save here, and (later)
 * native RAW decode and an on-disk catalog.
 *
 * Tauri packages are imported lazily inside `isTauri()` guards so the web
 * bundle never loads them and works unchanged in a plain browser.
 */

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

/**
 * Save an exported blob through the native Save dialog. Returns false on the web
 * so the caller falls back to a browser download.
 */
export async function saveExport(blob: Blob, suggestedName: string): Promise<boolean> {
  if (!isTauri()) return false
  const { save } = await import('@tauri-apps/plugin-dialog')
  const { writeFile } = await import('@tauri-apps/plugin-fs')
  const path = await save({
    defaultPath: suggestedName,
    filters: [{ name: 'JPEG image', extensions: ['jpg', 'jpeg'] }],
  })
  if (!path) return false
  await writeFile(path, new Uint8Array(await blob.arrayBuffer()))
  return true
}

export interface NativeDecoded {
  bitmap: ImageBitmap
  /** True decoded resolution (a proxy bitmap still reports the full size here). */
  fullWidth: number
  fullHeight: number
  width: number
  height: number
}

/**
 * Decode a RAW file with the native Rust decoder (Tauri only). `maxEdge = 0`
 * decodes full resolution; a positive value returns a downscaled editing proxy.
 */
export async function decodeRawNative(path: string, maxEdge: number): Promise<NativeDecoded> {
  const { invoke } = await import('@tauri-apps/api/core')
  const res = await invoke<{
    full_width: number
    full_height: number
    width: number
    height: number
    jpeg_base64: string
  }>('decode_raw', { path, maxEdge })
  const blob = await (await fetch(`data:image/jpeg;base64,${res.jpeg_base64}`)).blob()
  const bitmap = await createImageBitmap(blob)
  return {
    bitmap,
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
