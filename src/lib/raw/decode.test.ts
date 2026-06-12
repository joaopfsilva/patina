import { describe, expect, it } from 'vitest'
import { decoderFor, fileExtension, isImportableFile, isRawFile } from './decode'

describe('decoderFor', () => {
  it('routes Fujifilm RAF (any case) to the raw decoder', () => {
    expect(decoderFor('DSCF1234.RAF')).toBe('raw')
    expect(decoderFor('dscf1234.raf')).toBe('raw')
  })

  it('routes other common raw formats to the raw decoder', () => {
    for (const name of ['a.dng', 'b.NEF', 'c.arw', 'd.CR2', 'e.cr3', 'f.orf', 'g.rw2']) {
      expect(decoderFor(name)).toBe('raw')
    }
  })

  it('routes TIFF files to the tiff decoder', () => {
    expect(decoderFor('scan.tif')).toBe('tiff')
    expect(decoderFor('scan.TIFF')).toBe('tiff')
  })

  it('routes browser-native formats to native decode', () => {
    expect(decoderFor('photo.jpg')).toBe('native')
    expect(decoderFor('photo.png')).toBe('native')
    expect(decoderFor('photo.webp')).toBe('native')
    expect(decoderFor('noextension')).toBe('native')
  })
})

describe('fileExtension', () => {
  it('extracts the lowercased extension', () => {
    expect(fileExtension('A.B.RAF')).toBe('raf')
    expect(fileExtension('none')).toBe('')
  })
})

describe('isImportableFile', () => {
  it('accepts files with image MIME types', () => {
    expect(isImportableFile({ name: 'x.jpg', type: 'image/jpeg' })).toBe(true)
  })

  it('accepts RAF/TIF files even with an empty MIME type', () => {
    expect(isImportableFile({ name: 'DSCF0001.RAF', type: '' })).toBe(true)
    expect(isImportableFile({ name: 'scan.tif', type: '' })).toBe(true)
  })

  it('rejects non-image files', () => {
    expect(isImportableFile({ name: 'notes.txt', type: 'text/plain' })).toBe(false)
  })
})

describe('isRawFile', () => {
  it('detects raw files by extension', () => {
    expect(isRawFile('DSCF0001.RAF')).toBe(true)
    expect(isRawFile('photo.jpg')).toBe(false)
  })
})
