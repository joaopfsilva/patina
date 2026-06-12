import { useRef, useState } from 'react'
import type { CurvePoint } from '../types'
import { curveFunction } from '../lib/curve'

interface CurveEditorProps {
  points: CurvePoint[]
  onChange: (points: CurvePoint[]) => void
  onCommit: () => void
}

const SIZE = 100
const HIT_RADIUS = 7

export function CurveEditor({ points, onChange, onCommit }: CurveEditorProps) {
  const svgRef = useRef<SVGSVGElement>(null)
  // The drag index lives in a ref so pointermove/up handlers see it immediately,
  // independent of React's state flush timing.
  const dragRef = useRef<number | null>(null)
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const setDrag = (i: number | null) => {
    dragRef.current = i
    setDragIndex(i)
  }

  const toSvg = (e: React.PointerEvent): CurvePoint => {
    const rect = svgRef.current!.getBoundingClientRect()
    const x = ((e.clientX - rect.left) / rect.width) * SIZE
    const y = ((e.clientY - rect.top) / rect.height) * SIZE
    return { x: clamp01(x / SIZE), y: clamp01(1 - y / SIZE) }
  }

  const handleDown = (e: React.PointerEvent) => {
    const pos = toSvg(e)
    let index = -1
    let best = Infinity
    points.forEach((p, i) => {
      const d = Math.hypot((p.x - pos.x) * SIZE, (p.y - pos.y) * SIZE)
      if (d < best) {
        best = d
        index = i
      }
    })
    let next = points
    if (best > HIT_RADIUS) {
      // Insert a new point at the click position, keeping x order.
      const insertAt = points.findIndex((p) => p.x > pos.x)
      index = insertAt === -1 ? points.length : insertAt
      if (index === 0 || index === points.length) return // outside the endpoints
      next = [...points.slice(0, index), pos, ...points.slice(index)]
      onChange(next)
    }
    setDrag(index)
    svgRef.current?.setPointerCapture(e.pointerId)
  }

  const handleMove = (e: React.PointerEvent) => {
    const dragging = dragRef.current
    if (dragging === null) return
    const pos = toSvg(e)
    const next = points.map((p) => ({ ...p }))
    const p = next[dragging]
    if (!p) return
    p.y = pos.y
    if (dragging > 0 && dragging < next.length - 1) {
      const minX = next[dragging - 1].x + 0.02
      const maxX = next[dragging + 1].x - 0.02
      p.x = Math.min(maxX, Math.max(minX, pos.x))
    }
    onChange(next)
  }

  const handleUp = (e: React.PointerEvent) => {
    if (dragRef.current !== null) {
      svgRef.current?.releasePointerCapture(e.pointerId)
      setDrag(null)
      onCommit()
    }
  }

  const removePoint = (index: number) => {
    if (index === 0 || index === points.length - 1) return
    onChange(points.filter((_, i) => i !== index))
    onCommit()
  }

  const f = curveFunction(points)
  const path = Array.from({ length: 65 }, (_, i) => {
    const x = i / 64
    const y = 1 - f(x)
    return `${i === 0 ? 'M' : 'L'}${(x * SIZE).toFixed(2)},${(y * SIZE).toFixed(2)}`
  }).join(' ')

  return (
    <svg
      ref={svgRef}
      className="curve-editor"
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
    >
      <rect x="0" y="0" width={SIZE} height={SIZE} className="curve-bg" />
      {[25, 50, 75].map((v) => (
        <g key={v} className="curve-grid">
          <line x1={v} y1="0" x2={v} y2={SIZE} />
          <line x1="0" y1={v} x2={SIZE} y2={v} />
        </g>
      ))}
      <line x1="0" y1={SIZE} x2={SIZE} y2="0" className="curve-diagonal" />
      <path d={path} className="curve-line" />
      {points.map((p, i) => (
        <circle
          key={i}
          cx={p.x * SIZE}
          cy={(1 - p.y) * SIZE}
          r="2.6"
          className={`curve-point ${i === dragIndex ? 'active' : ''}`}
          onDoubleClick={(e) => {
            e.stopPropagation()
            removePoint(i)
          }}
        />
      ))}
    </svg>
  )
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v))
}
