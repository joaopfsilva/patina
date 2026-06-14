import { describe, expect, it } from 'vitest'
import { identityLut, parseCube } from './lut'

describe('parseCube', () => {
  it('parses a size-2 identity LUT (comments, title, domain ignored)', () => {
    const cube = `# a comment
TITLE "Identity"
LUT_3D_SIZE 2
DOMAIN_MIN 0 0 0
DOMAIN_MAX 1 1 1
0 0 0
1 0 0
0 1 0
1 1 0
0 0 1
1 0 1
0 1 1
1 1 1`
    const lut = parseCube(cube)
    expect(lut.size).toBe(2)
    expect(lut.data.length).toBe(2 * 2 * 2 * 3)
    // Red-fastest: index 1 is (r=1,g=0,b=0).
    expect([...lut.data.slice(0, 3)]).toEqual([0, 0, 0])
    expect([...lut.data.slice(3, 6)]).toEqual([1, 0, 0])
    expect([...lut.data.slice(21, 24)]).toEqual([1, 1, 1])
  })

  it('parses fractional values', () => {
    const cube = 'LUT_3D_SIZE 2\n' + Array.from({ length: 8 }, () => '0.25 0.5 0.75').join('\n')
    const lut = parseCube(cube)
    expect(lut.data[0]).toBeCloseTo(0.25, 6)
    expect(lut.data[1]).toBeCloseTo(0.5, 6)
    expect(lut.data[2]).toBeCloseTo(0.75, 6)
  })

  it('rejects a wrong entry count', () => {
    expect(() => parseCube('LUT_3D_SIZE 2\n0 0 0\n1 1 1')).toThrow(/entries/)
  })

  it('rejects missing size and 1D LUTs', () => {
    expect(() => parseCube('0 0 0\n1 1 1')).toThrow(/LUT_3D_SIZE/)
    expect(() => parseCube('LUT_1D_SIZE 16\n0 0 0')).toThrow(/1D/)
  })
})

describe('identityLut', () => {
  it('maps every node to itself', () => {
    const lut = identityLut(3)
    expect(lut.size).toBe(3)
    // First node (0,0,0) -> 0; last node (2,2,2) -> 1.
    expect([...lut.data.slice(0, 3)]).toEqual([0, 0, 0])
    expect([...lut.data.slice(-3)]).toEqual([1, 1, 1])
    // Node at r=1 (mid) on the first row -> 0.5 in red.
    expect(lut.data[3]).toBeCloseTo(0.5, 6)
  })
})
