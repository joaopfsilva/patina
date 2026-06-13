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

/**
 * Open the native file picker and read the chosen images into `File` objects so
 * they flow through the same import pipeline as the browser. Returns null on the
 * web (the caller falls back to an <input type=file>) or when the user cancels.
 */
export async function pickImportFiles(): Promise<File[] | null> {
  if (!isTauri()) return null
  const { open } = await import('@tauri-apps/plugin-dialog')
  const { readFile } = await import('@tauri-apps/plugin-fs')
  const selected = await open({
    multiple: true,
    filters: [{ name: 'Images', extensions: IMAGE_EXTENSIONS }],
  })
  if (!selected) return null
  const paths = Array.isArray(selected) ? selected : [selected]
  const files: File[] = []
  for (const path of paths) {
    const bytes = await readFile(path)
    files.push(new File([bytes], basename(path)))
  }
  return files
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

function basename(path: string): string {
  const parts = path.split(/[\\/]/)
  return parts[parts.length - 1] || 'image'
}
