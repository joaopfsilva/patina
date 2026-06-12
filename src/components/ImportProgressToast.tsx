import { useEffect, useRef, useState } from 'react'
import {
  overallProgress,
  withinFileProgress,
  type ImportProgress,
} from '../lib/importProgress'
import { isRawFile } from '../lib/raw/decode'

const STAGE_LABELS: Record<string, string> = {
  reading: 'reading',
  decoding: 'decoding',
  finishing: 'finishing',
}

export function ImportProgressToast({ progress }: { progress: ImportProgress }) {
  const [within, setWithin] = useState(0)
  const stageStart = useRef(0)

  // Glide the bar inside the current stage; real stage/file boundaries reset the clock.
  useEffect(() => {
    stageStart.current = performance.now()
    if (!progress.stage) {
      setWithin(0)
      return
    }
    const stage = progress.stage
    let raf = 0
    const tick = () => {
      setWithin(withinFileProgress(stage, (performance.now() - stageStart.current) / 1000))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [progress.stage, progress.done, progress.currentName])

  const fraction = overallProgress(progress, within)
  const fileNo = Math.min(progress.done + 1, progress.total)
  const decodingRaw =
    progress.stage === 'decoding' && progress.currentName && isRawFile(progress.currentName)

  return (
    <div className="toast toast-progress">
      <div className="toast-progress-text">
        Importing {fileNo} of {progress.total}
        {progress.currentName ? ` — ${progress.currentName}` : ''}
        {progress.stage && (
          <span className="toast-stage">
            {' '}
            ({decodingRaw ? 'decoding raw — this can take a moment' : STAGE_LABELS[progress.stage]}
            …)
          </span>
        )}
      </div>
      <div className="progress-track">
        <div className="progress-fill" style={{ width: `${Math.round(fraction * 1000) / 10}%` }} />
      </div>
    </div>
  )
}
