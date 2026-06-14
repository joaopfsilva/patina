/**
 * Minimal baseline 16-bit RGB TIFF encoder (uncompressed, little-endian) for the
 * **web** export path — the data is already a `Uint16Array` in JS, so we pack it
 * directly into a Blob rather than round-tripping through a codec. The native
 * build uses the Rust `encode_tiff` command instead (better for huge/tiled files).
 *
 * Output: 3 samples/pixel, 16 bits/sample, unsigned, PhotometricInterpretation
 * RGB — opens in Photoshop/Affinity/Preview as a full-depth 16-bit image.
 */
export function encodeTiffRgb16(data: Uint16Array, width: number, height: number): Blob {
  if (data.length !== width * height * 3) {
    throw new Error(`tiff: data length ${data.length} != ${width * height * 3}`)
  }
  const LE = true
  const SHORT = 3
  const LONG = 4
  const dataBytes = width * height * 3 * 2
  const ifdOffset = 8
  const numEntries = 11
  const ifdSize = 2 + numEntries * 12 + 4
  const bitsOffset = ifdOffset + ifdSize // BitsPerSample [16,16,16]
  const sampleFmtOffset = bitsOffset + 6 // SampleFormat  [1,1,1]
  const stripOffset = sampleFmtOffset + 6
  const total = stripOffset + dataBytes

  const buf = new ArrayBuffer(total)
  const dv = new DataView(buf)

  // Header: "II", 42, offset to first IFD.
  dv.setUint8(0, 0x49)
  dv.setUint8(1, 0x49)
  dv.setUint16(2, 42, LE)
  dv.setUint32(4, ifdOffset, LE)

  let p = ifdOffset
  dv.setUint16(p, numEntries, LE)
  p += 2
  const entry = (tag: number, type: number, count: number, value: number) => {
    dv.setUint16(p, tag, LE)
    dv.setUint16(p + 2, type, LE)
    dv.setUint32(p + 4, count, LE)
    dv.setUint32(p + 8, value, LE) // SHORT count-1 fits in the low 2 LE bytes
    p += 12
  }
  // Tags must be ascending.
  entry(256, LONG, 1, width) // ImageWidth
  entry(257, LONG, 1, height) // ImageLength
  entry(258, SHORT, 3, bitsOffset) // BitsPerSample -> [16,16,16]
  entry(259, SHORT, 1, 1) // Compression = none
  entry(262, SHORT, 1, 2) // PhotometricInterpretation = RGB
  entry(273, LONG, 1, stripOffset) // StripOffsets
  entry(277, SHORT, 1, 3) // SamplesPerPixel
  entry(278, LONG, 1, height) // RowsPerStrip = whole image
  entry(279, LONG, 1, dataBytes) // StripByteCounts
  entry(284, SHORT, 1, 1) // PlanarConfiguration = chunky
  entry(339, SHORT, 3, sampleFmtOffset) // SampleFormat -> [1,1,1] unsigned
  dv.setUint32(p, 0, LE) // next IFD = none

  dv.setUint16(bitsOffset, 16, LE)
  dv.setUint16(bitsOffset + 2, 16, LE)
  dv.setUint16(bitsOffset + 4, 16, LE)
  dv.setUint16(sampleFmtOffset, 1, LE)
  dv.setUint16(sampleFmtOffset + 2, 1, LE)
  dv.setUint16(sampleFmtOffset + 4, 1, LE)

  // Strip data: 16-bit samples, little-endian.
  const hostLE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1
  if (hostLE) {
    new Uint16Array(buf, stripOffset, width * height * 3).set(data)
  } else {
    for (let i = 0; i < data.length; i++) dv.setUint16(stripOffset + i * 2, data[i], LE)
  }

  return new Blob([buf], { type: 'image/tiff' })
}
