import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CropRect, Mask, Photo } from '../types'
import { rendererFor } from '../lib/gl/renderer'
import { getImage } from '../lib/imageStore'
import { resolveLut } from '../lib/lutStore'
import { CropOverlay } from './CropOverlay'
import { MaskOverlay } from './MaskOverlay'

interface PhotoCanvasProps {
  photo: Photo
  showBefore: boolean
  cropMode: boolean
  mask: Mask | null
  showMaskTint: boolean
  onMaskChange: (mask: Mask) => void
  onMaskCommit: () => void
  onApplyCrop: (crop: CropRect | null) => void
  onCancelCrop: () => void
}

const PADDING = 24

export function PhotoCanvas({
  photo,
  showBefore,
  cropMode,
  mask,
  showMaskTint,
  onMaskChange,
  onMaskCommit,
  onApplyCrop,
  onCancelCrop,
}: PhotoCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rafRef = useRef(0)
  const [stage, setStage] = useState({ w: 0, h: 0 })

  // Aspect of what is being displayed: full image in crop mode, cropped otherwise.
  const crop = !cropMode && photo.edits.crop ? photo.edits.crop : { x: 0, y: 0, w: 1, h: 1 }
  const imgW = photo.width * crop.w
  const imgH = photo.height * crop.h

  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return
    const update = () => {
      const cw = Math.max(50, el.clientWidth - PADDING * 2)
      const ch = Math.max(50, el.clientHeight - PADDING * 2)
      const scale = Math.min(cw / imgW, ch / imgH)
      setStage({
        w: Math.max(1, Math.floor(imgW * scale)),
        h: Math.max(1, Math.floor(imgH * scale)),
      })
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [imgW, imgH])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || stage.w === 0) return
    const renderer = rendererFor(canvas)

    cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(() => {
      const dpr = window.devicePixelRatio || 1
      const pw = Math.round(stage.w * dpr)
      const ph = Math.round(stage.h * dpr)
      if (canvas.width !== pw) canvas.width = pw
      if (canvas.height !== ph) canvas.height = ph

      if (!renderer.hasImage(photo.id)) {
        const img = getImage(photo.id)
        if (!img) return
        renderer.setImage(photo.id, img)
      }
      renderer.render(photo.id, photo.edits, {
        before: showBefore,
        ignoreCrop: cropMode,
        lut: resolveLut(photo.edits),
      })
    })
    return () => cancelAnimationFrame(rafRef.current)
  }, [photo, showBefore, cropMode, stage])

  return (
    <div ref={containerRef} className="canvas-container">
      <div className="canvas-stage" style={{ width: stage.w, height: stage.h }}>
        <canvas ref={canvasRef} style={{ width: stage.w, height: stage.h }} />
        {showBefore && <div className="before-badge">Before</div>}
        {cropMode && stage.w > 0 && (
          <CropOverlay
            key={photo.id}
            dispW={stage.w}
            dispH={stage.h}
            initialCrop={photo.edits.crop}
            onApply={onApplyCrop}
            onCancel={onCancelCrop}
          />
        )}
        {!cropMode && !showBefore && mask && stage.w > 0 && (
          <MaskOverlay
            dispW={stage.w}
            dispH={stage.h}
            mask={mask}
            showTint={showMaskTint}
            onChange={onMaskChange}
            onCommit={onMaskCommit}
          />
        )}
      </div>
    </div>
  )
}
