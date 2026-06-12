import { useEffect, useRef } from 'react'
import type { Photo } from '../types'
import { computeHistogram } from '../lib/histogram'
import { renderForHistogram } from '../lib/offscreen'

const CHANNELS: { key: 'r' | 'g' | 'b'; color: string }[] = [
  { key: 'r', color: 'rgb(225, 72, 72)' },
  { key: 'g', color: 'rgb(118, 205, 92)' },
  { key: 'b', color: 'rgb(96, 134, 235)' },
]

export function Histogram({ photo }: { photo: Photo }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(() => {
      const pixels = renderForHistogram(photo, photo.edits)
      const canvas = canvasRef.current
      if (cancelled || !pixels || !canvas) return
      const hist = computeHistogram(pixels)
      const ctx = canvas.getContext('2d')
      if (!ctx) return

      const w = canvas.width
      const h = canvas.height
      ctx.globalCompositeOperation = 'source-over'
      ctx.fillStyle = '#1d1d1d'
      ctx.fillRect(0, 0, w, h)

      ctx.globalCompositeOperation = 'screen'
      for (const { key, color } of CHANNELS) {
        const bins = hist[key]
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.moveTo(0, h)
        for (let i = 0; i < 256; i++) {
          const x = (i / 255) * w
          const v = Math.pow(bins[i] / hist.max, 0.6)
          ctx.lineTo(x, h - Math.min(1, v) * (h - 4))
        }
        ctx.lineTo(w, h)
        ctx.closePath()
        ctx.fill()
      }
    }, 80)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
    // Recompute only when the image or its edits change — not on rating/history updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photo.id, photo.edits])

  return (
    <div className="histogram">
      <canvas ref={canvasRef} width={252} height={130} />
    </div>
  )
}
