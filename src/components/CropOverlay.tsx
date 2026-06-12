import { useEffect, useRef, useState } from 'react'
import { clamp } from '../lib/edits'
import type { CropRect } from '../types'

interface CropOverlayProps {
  dispW: number
  dispH: number
  initialCrop: CropRect | null
  onApply: (crop: CropRect | null) => void
  onCancel: () => void
}

interface PxRect {
  x: number
  y: number
  w: number
  h: number
}

type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'move'

const MIN_SIZE = 24

const ASPECTS: { id: string; label: string; ratio: number | 'original' | null }[] = [
  { id: 'free', label: 'Free', ratio: null },
  { id: 'original', label: 'Original', ratio: 'original' },
  { id: '1x1', label: '1 × 1', ratio: 1 },
  { id: '4x5', label: '4 × 5', ratio: 4 / 5 },
  { id: '3x2', label: '3 × 2', ratio: 3 / 2 },
  { id: '16x9', label: '16 × 9', ratio: 16 / 9 },
]

export function CropOverlay({ dispW, dispH, initialCrop, onApply, onCancel }: CropOverlayProps) {
  const [rect, setRect] = useState<PxRect>(() =>
    initialCrop
      ? {
          x: initialCrop.x * dispW,
          y: initialCrop.y * dispH,
          w: initialCrop.w * dispW,
          h: initialCrop.h * dispH,
        }
      : { x: 0, y: 0, w: dispW, h: dispH },
  )
  const [aspectId, setAspectId] = useState('free')
  const drag = useRef<{ handle: Handle; startRect: PxRect; px: number; py: number } | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)

  const ratioOf = (id: string): number | null => {
    const a = ASPECTS.find((x) => x.id === id)
    if (!a || a.ratio === null) return null
    return a.ratio === 'original' ? dispW / dispH : a.ratio
  }

  const apply = () => {
    const full = rect.x < 1 && rect.y < 1 && rect.w > dispW - 2 && rect.h > dispH - 2
    onApply(
      full
        ? null
        : {
            x: clamp(rect.x / dispW, 0, 1),
            y: clamp(rect.y / dispH, 0, 1),
            w: clamp(rect.w / dispW, 0.01, 1),
            h: clamp(rect.h / dispH, 0.01, 1),
          },
    )
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (e.key === 'Enter') {
        e.preventDefault()
        apply()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        onCancel()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // Keep the rect proportional if the displayed image is resized while cropping.
  const prevDims = useRef({ w: dispW, h: dispH })
  useEffect(() => {
    const prev = prevDims.current
    if (prev.w !== dispW || prev.h !== dispH) {
      const sx = dispW / prev.w
      const sy = dispH / prev.h
      setRect((r) => clampRect({ x: r.x * sx, y: r.y * sy, w: r.w * sx, h: r.h * sy }, dispW, dispH))
      prevDims.current = { w: dispW, h: dispH }
    }
  }, [dispW, dispH])

  const setAspect = (id: string) => {
    setAspectId(id)
    const ratio = ratioOf(id)
    if (!ratio) return
    // Refit the rect around its center with the new ratio.
    let w = rect.w
    let h = w / ratio
    if (h > dispH) {
      h = dispH
      w = h * ratio
    }
    if (w > dispW) {
      w = dispW
      h = w / ratio
    }
    const cx = rect.x + rect.w / 2
    const cy = rect.y + rect.h / 2
    setRect(clampRect({ x: cx - w / 2, y: cy - h / 2, w, h }, dispW, dispH))
  }

  const startDrag = (handle: Handle) => (e: React.PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    drag.current = { handle, startRect: { ...rect }, px: e.clientX, py: e.clientY }
    svgRef.current?.setPointerCapture(e.pointerId)
  }

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.px
    const dy = e.clientY - d.py
    const ratio = ratioOf(aspectId)
    setRect(resizeRect(d.startRect, d.handle, dx, dy, ratio, dispW, dispH))
  }

  const onUp = (e: React.PointerEvent) => {
    if (drag.current) {
      svgRef.current?.releasePointerCapture(e.pointerId)
      drag.current = null
    }
  }

  const { x, y, w, h } = rect
  const handles: { id: Handle; hx: number; hy: number; cursor: string }[] = [
    { id: 'nw', hx: x, hy: y, cursor: 'nwse-resize' },
    { id: 'n', hx: x + w / 2, hy: y, cursor: 'ns-resize' },
    { id: 'ne', hx: x + w, hy: y, cursor: 'nesw-resize' },
    { id: 'e', hx: x + w, hy: y + h / 2, cursor: 'ew-resize' },
    { id: 'se', hx: x + w, hy: y + h, cursor: 'nwse-resize' },
    { id: 's', hx: x + w / 2, hy: y + h, cursor: 'ns-resize' },
    { id: 'sw', hx: x, hy: y + h, cursor: 'nesw-resize' },
    { id: 'w', hx: x, hy: y + h / 2, cursor: 'ew-resize' },
  ]

  return (
    <div className="crop-overlay">
      <svg
        ref={svgRef}
        width={dispW}
        height={dispH}
        onPointerMove={onMove}
        onPointerUp={onUp}
      >
        <path
          d={`M0,0 H${dispW} V${dispH} H0 Z M${x},${y} V${y + h} H${x + w} V${y} Z`}
          fillRule="evenodd"
          className="crop-shade"
        />
        {/* Rule-of-thirds grid */}
        {[1, 2].map((i) => (
          <g key={i} className="crop-grid">
            <line x1={x + (w * i) / 3} y1={y} x2={x + (w * i) / 3} y2={y + h} />
            <line x1={x} y1={y + (h * i) / 3} x2={x + w} y2={y + (h * i) / 3} />
          </g>
        ))}
        <rect x={x} y={y} width={w} height={h} className="crop-border" />
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          fill="transparent"
          style={{ cursor: 'move' }}
          onPointerDown={startDrag('move')}
        />
        {handles.map(({ id, hx, hy, cursor }) => (
          <rect
            key={id}
            x={hx - 7}
            y={hy - 7}
            width={14}
            height={14}
            fill="transparent"
            style={{ cursor }}
            onPointerDown={startDrag(id)}
          >
            <title>{id}</title>
          </rect>
        ))}
        {handles.map(({ id, hx, hy }) => (
          <rect
            key={`v-${id}`}
            x={hx - 3.5}
            y={hy - 3.5}
            width={7}
            height={7}
            className="crop-handle"
            pointerEvents="none"
          />
        ))}
      </svg>
      <div className="crop-toolbar">
        <label>
          Aspect
          <select value={aspectId} onChange={(e) => setAspect(e.target.value)}>
            {ASPECTS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <button
          className="btn"
          onClick={() => setRect({ x: 0, y: 0, w: dispW, h: dispH })}
        >
          Reset
        </button>
        <button className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn primary" onClick={apply}>
          Done
        </button>
      </div>
    </div>
  )
}

function clampRect(r: PxRect, dispW: number, dispH: number): PxRect {
  const w = clamp(r.w, MIN_SIZE, dispW)
  const h = clamp(r.h, MIN_SIZE, dispH)
  return {
    x: clamp(r.x, 0, dispW - w),
    y: clamp(r.y, 0, dispH - h),
    w,
    h,
  }
}

/** Resize/move `start` by a pointer delta for the given handle, honoring an optional aspect ratio. */
function resizeRect(
  start: PxRect,
  handle: Handle,
  dx: number,
  dy: number,
  ratio: number | null,
  dispW: number,
  dispH: number,
): PxRect {
  if (handle === 'move') {
    return {
      ...start,
      x: clamp(start.x + dx, 0, dispW - start.w),
      y: clamp(start.y + dy, 0, dispH - start.h),
    }
  }

  let { x, y, w, h } = start
  const right = start.x + start.w
  const bottom = start.y + start.h

  const west = handle.includes('w')
  const east = handle.includes('e')
  const north = handle.includes('n')
  const south = handle.includes('s')

  if (east) w = clamp(start.w + dx, MIN_SIZE, dispW - start.x)
  if (south) h = clamp(start.h + dy, MIN_SIZE, dispH - start.y)
  if (west) {
    const nx = clamp(start.x + dx, 0, right - MIN_SIZE)
    w = right - nx
    x = nx
  }
  if (north) {
    const ny = clamp(start.y + dy, 0, bottom - MIN_SIZE)
    h = bottom - ny
    y = ny
  }

  if (ratio) {
    const isCorner = (east || west) && (north || south)
    if (isCorner) {
      // Anchor at the opposite corner; derive height from width (or vice versa for tall ratios).
      h = w / ratio
      if (north) y = bottom - h
      // Clamp inside the frame, shrinking proportionally if needed.
      if (y < 0) {
        h += y
        w = h * ratio
        y = 0
        if (north) y = bottom - h
      }
      if (y + h > dispH) {
        h = dispH - y
        w = h * ratio
      }
      if (west) x = right - w
      if (x < 0) {
        w += x
        h = w / ratio
        x = 0
        if (north) y = bottom - h
      }
      if (x + w > dispW) {
        w = dispW - x
        h = w / ratio
        if (north) y = bottom - h
      }
    } else if (east || west) {
      h = w / ratio
      const cy = start.y + start.h / 2
      y = clamp(cy - h / 2, 0, dispH - Math.min(h, dispH))
      if (h > dispH) {
        h = dispH
        w = h * ratio
        if (west) x = right - w
      }
    } else {
      w = h * ratio
      const cx = start.x + start.w / 2
      x = clamp(cx - w / 2, 0, dispW - Math.min(w, dispW))
      if (w > dispW) {
        w = dispW
        h = w / ratio
        if (north) y = bottom - h
      }
    }
  }

  return clampRect({ x, y, w, h }, dispW, dispH)
}
