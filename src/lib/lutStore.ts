import type { EditState } from '../types'
import type { Lut3D } from './lut'

/**
 * Loaded 3D LUTs (profiles / film-sims) live outside React state — keyed by id,
 * referenced from `EditState.profile`. Like `imageStore`, the heavy data stays
 * out of serializable edit state; `EditState` only holds the id (session-scoped).
 */
export interface StoredLut {
  id: string
  name: string
  lut: Lut3D
}

let counter = 0
const luts = new Map<string, StoredLut>()

export function addLut(name: string, lut: Lut3D): string {
  const id = `lut-${(++counter).toString(36)}-${name.replace(/[^a-z0-9]+/gi, '').slice(0, 12)}`
  luts.set(id, { id, name, lut })
  return id
}

export function getLut(id: string): StoredLut | undefined {
  return luts.get(id)
}

export function listLuts(): StoredLut[] {
  return [...luts.values()]
}

/** The texture payload a render needs for `EditState.profile`, or null if none/unknown. */
export function resolveLut(
  edits: EditState,
): { id: string; size: number; data: Float32Array } | null {
  if (!edits.profile) return null
  const stored = luts.get(edits.profile)
  if (!stored) return null
  return { id: stored.id, size: stored.lut.size, data: stored.lut.data }
}
