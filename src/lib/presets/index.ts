import type { EditState } from '../../types'
import { parsePresetFile, sanitizeSettings } from '../userPresets'
import { parseXmp } from './xmp'

export interface ParsedPreset {
  name: string
  settings: Partial<EditState>
  /** True for cross-engine translations (XMP) — surface as "approximate" in the UI. */
  approximate?: boolean
}

/**
 * Route an imported preset file by extension to the right adapter, returning
 * sanitized presets ready for the user-preset list. XMP (Lightroom/ACR) is
 * mapped to our `EditState` (approximate); everything else is the native
 * `.lrwpreset` / `.json` format. Throws only on an unparseable native file.
 */
export function parsePreset(filename: string, text: string): ParsedPreset[] {
  const ext = filename.toLowerCase().split('.').pop() ?? ''
  if (ext === 'xmp') {
    const base =
      filename
        .replace(/\.[^.]+$/, '')
        .trim()
        .slice(0, 60) || 'Imported XMP'
    const settings = sanitizeSettings(parseXmp(text))
    return settings ? [{ name: base, settings, approximate: true }] : []
  }
  return parsePresetFile(text).map((p) => ({ name: p.name, settings: p.settings }))
}
