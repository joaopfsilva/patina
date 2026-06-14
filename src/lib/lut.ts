/**
 * 3D LUT parsing (`.cube`) for the profile / film-simulation stage. The develop
 * shader samples the LUT as a 3D texture (hardware trilinear) right after the
 * base tone develop, so it acts like a camera profile / creative film-sim.
 *
 * Data layout matches a WebGL `TEXTURE_3D`: RGB triples, **red varying fastest**
 * (then green, then blue) — i.e. the native `.cube` 3D ordering, so parsed lines
 * upload directly. Values are in [0,1]; DOMAIN is assumed [0,1] (the common case
 * for creative LUTs — non-unit domains are not remapped yet).
 */
export interface Lut3D {
  size: number
  /** size³ RGB triples, red-fastest. Length = size*size*size*3. */
  data: Float32Array
}

export function parseCube(text: string): Lut3D {
  let size = 0
  const values: number[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const upper = line.toUpperCase()
    if (upper.startsWith('TITLE') || upper.startsWith('DOMAIN_')) continue
    if (upper.startsWith('LUT_1D_SIZE')) throw new Error('1D .cube LUTs are not supported')
    if (upper.startsWith('LUT_3D_SIZE')) {
      size = parseInt(line.split(/\s+/)[1], 10)
      continue
    }
    const parts = line.split(/\s+/)
    if (parts.length >= 3) {
      const r = parseFloat(parts[0])
      const g = parseFloat(parts[1])
      const b = parseFloat(parts[2])
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) values.push(r, g, b)
    }
  }
  if (!Number.isFinite(size) || size < 2) throw new Error('Missing or invalid LUT_3D_SIZE')
  const expected = size * size * size * 3
  if (values.length !== expected) {
    throw new Error(`.cube has ${values.length / 3} entries, expected ${size ** 3}`)
  }
  return { size, data: new Float32Array(values) }
}

/** Neutral pass-through LUT (output == input) — the identity/default profile. */
export function identityLut(size = 2): Lut3D {
  const data = new Float32Array(size * size * size * 3)
  let i = 0
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        data[i++] = r / (size - 1)
        data[i++] = g / (size - 1)
        data[i++] = b / (size - 1)
      }
    }
  }
  return { size, data }
}
