export type ImportStage = 'reading' | 'decoding' | 'finishing'

export interface ImportProgress {
  /** Completed files. */
  done: number
  total: number
  currentName: string | null
  stage: ImportStage | null
}

/**
 * Per-stage progress windows within a single file. Decoders don't report
 * fine-grained progress (LibRaw decodes opaquely in its worker), so the bar
 * advances to real stage boundaries and glides asymptotically inside them:
 * within = from + (to - from) * (1 - e^(-t/tau)).
 */
export const STAGE_RANGES: Record<ImportStage, { from: number; to: number; tau: number }> = {
  reading: { from: 0.02, to: 0.3, tau: 0.8 },
  decoding: { from: 0.3, to: 0.92, tau: 7 },
  finishing: { from: 0.92, to: 1, tau: 0.4 },
}

/** Estimated 0..1 progress within the current file for a stage running `elapsedSec`. */
export function withinFileProgress(stage: ImportStage, elapsedSec: number): number {
  const r = STAGE_RANGES[stage]
  const t = Math.max(0, elapsedSec)
  return Math.min(r.to, r.from + (r.to - r.from) * (1 - Math.exp(-t / r.tau)))
}

/** Overall 0..1 progress across all files. */
export function overallProgress(p: ImportProgress, withinFile: number): number {
  if (p.total <= 0) return 0
  const within = p.stage && p.done < p.total ? Math.min(1, Math.max(0, withinFile)) : 0
  return Math.min(1, Math.max(0, (p.done + within) / p.total))
}
