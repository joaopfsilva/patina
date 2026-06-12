import { describe, expect, it } from 'vitest'
import {
  STAGE_RANGES,
  overallProgress,
  withinFileProgress,
  type ImportProgress,
} from './importProgress'

describe('withinFileProgress', () => {
  it('starts at the stage floor and approaches but never reaches the ceiling', () => {
    for (const stage of ['reading', 'decoding', 'finishing'] as const) {
      const { from, to } = STAGE_RANGES[stage]
      expect(withinFileProgress(stage, 0)).toBeCloseTo(from, 5)
      expect(withinFileProgress(stage, 9999)).toBeLessThanOrEqual(to)
      expect(withinFileProgress(stage, 9999)).toBeGreaterThan(to - 0.01)
    }
  })

  it('is monotonically increasing over time', () => {
    let prev = -1
    for (let t = 0; t <= 30; t += 0.5) {
      const v = withinFileProgress('decoding', t)
      expect(v).toBeGreaterThanOrEqual(prev)
      prev = v
    }
  })

  it('stage windows are contiguous and ordered', () => {
    expect(STAGE_RANGES.reading.to).toBeCloseTo(STAGE_RANGES.decoding.from)
    expect(STAGE_RANGES.decoding.to).toBeCloseTo(STAGE_RANGES.finishing.from)
    expect(STAGE_RANGES.finishing.to).toBe(1)
  })
})

describe('overallProgress', () => {
  const p = (done: number, total: number, stage: ImportProgress['stage']): ImportProgress => ({
    done,
    total,
    currentName: stage ? 'file.raf' : null,
    stage,
  })

  it('combines completed files with within-file progress', () => {
    expect(overallProgress(p(1, 4, 'decoding'), 0.5)).toBeCloseTo((1 + 0.5) / 4)
  })

  it('is 1 when all files are done', () => {
    expect(overallProgress(p(4, 4, null), 0)).toBe(1)
  })

  it('ignores within-file progress when idle and clamps inputs', () => {
    expect(overallProgress(p(2, 4, null), 0.9)).toBeCloseTo(0.5)
    expect(overallProgress(p(0, 0, null), 0)).toBe(0)
    expect(overallProgress(p(1, 2, 'reading'), 5)).toBeLessThanOrEqual(1)
  })
})
