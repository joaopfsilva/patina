import { useRef } from 'react'
import { clamp } from '../lib/edits'
import type { Mask } from '../types'

interface MaskOverlayProps {
  dispW: number
  dispH: number
  mask: Mask
  showTint: boolean
  onChange: (mask: Mask) => void
  onCommit: () => void
}

type Handle = 'move' | 'n' | 's' | 'e' | 'w' | 'p1' | 'p2' | 'line'

export function MaskOverlay({
  dispW,
  dispH,
  mask,
  showTint,
  onChange,
  onCommit,
}: MaskOverlayProps) {
  const svgRef = useRef<SVGSVGElement>(null)
  const drag = useRef<{ handle: Handle; mask: Mask; px: number; py: number } | null>(null)

  const start = (handle: Handle) => (e: React.PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    drag.current = { handle, mask, px: e.clientX, py: e.clientY }
    svgRef.current?.setPointerCapture(e.pointerId)
  }

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dxN = (e.clientX - d.px) / dispW
    const dyN = (e.clientY - d.py) / dispH
    onChange(applyDrag(d.mask, d.handle, dxN, dyN, e, svgRef.current, dispW, dispH))
  }

  const onUp = (e: React.PointerEvent) => {
    if (drag.current) {
      svgRef.current?.releasePointerCapture(e.pointerId)
      drag.current = null
      onCommit()
    }
  }

  return (
    <div className="mask-overlay">
      <svg ref={svgRef} width={dispW} height={dispH} onPointerMove={onMove} onPointerUp={onUp}>
        <defs>
          {mask.type === 'radial' ? (
            <radialGradient id="maskTintR" cx="50%" cy="50%" r="50%">
              <stop offset={`${(1 - mask.feather) * 100}%`} stopColor="rgba(255,40,40,0.45)" />
              <stop offset="100%" stopColor="rgba(255,40,40,0)" />
            </radialGradient>
          ) : (
            <linearGradient
              id="maskTintL"
              x1={mask.x1 * dispW}
              y1={mask.y1 * dispH}
              x2={mask.x2 * dispW}
              y2={mask.y2 * dispH}
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="rgba(255,40,40,0.45)" />
              <stop offset="100%" stopColor="rgba(255,40,40,0)" />
            </linearGradient>
          )}
        </defs>
        {mask.type === 'radial'
          ? renderRadial(mask, dispW, dispH, showTint, start)
          : renderLinear(mask, dispW, dispH, showTint, start)}
      </svg>
    </div>
  )
}

function renderRadial(
  mask: Mask,
  W: number,
  H: number,
  showTint: boolean,
  start: (h: Handle) => (e: React.PointerEvent) => void,
) {
  const cx = mask.cx * W
  const cy = mask.cy * H
  const rx = mask.rx * W
  const ry = mask.ry * H
  const handle = (hx: number, hy: number, h: Handle, cursor: string) => (
    <circle
      key={h}
      cx={hx}
      cy={hy}
      r={6}
      className="mask-handle"
      style={{ cursor }}
      onPointerDown={start(h)}
    />
  )
  return (
    <g>
      {showTint && (
        <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill={mask.invert ? 'none' : 'url(#maskTintR)'} />
      )}
      <ellipse
        cx={cx}
        cy={cy}
        rx={rx}
        ry={ry}
        className="mask-ellipse"
        style={{ cursor: 'move' }}
        onPointerDown={start('move')}
      />
      {handle(cx, cy - ry, 'n', 'ns-resize')}
      {handle(cx, cy + ry, 's', 'ns-resize')}
      {handle(cx + rx, cy, 'e', 'ew-resize')}
      {handle(cx - rx, cy, 'w', 'ew-resize')}
      <circle cx={cx} cy={cy} r={3} className="mask-center" onPointerDown={start('move')} />
    </g>
  )
}

function renderLinear(
  mask: Mask,
  W: number,
  H: number,
  showTint: boolean,
  start: (h: Handle) => (e: React.PointerEvent) => void,
) {
  const p1 = { x: mask.x1 * W, y: mask.y1 * H }
  const p2 = { x: mask.x2 * W, y: mask.y2 * H }
  // Perpendicular direction for the band guide lines.
  const ax = p2.x - p1.x
  const ay = p2.y - p1.y
  const len = Math.hypot(ax, ay) || 1
  const perp = { x: -ay / len, y: ax / len }
  const span = Math.hypot(W, H)
  const guide = (p: { x: number; y: number }, cls: string) => (
    <line
      x1={p.x - perp.x * span}
      y1={p.y - perp.y * span}
      x2={p.x + perp.x * span}
      y2={p.y + perp.y * span}
      className={cls}
    />
  )
  const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 }
  return (
    <g>
      {showTint && (
        <rect x={0} y={0} width={W} height={H} fill={mask.invert ? 'none' : 'url(#maskTintL)'} />
      )}
      {guide(p1, 'mask-line-solid')}
      {guide(p2, 'mask-line-dashed')}
      <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} className="mask-axis" />
      <circle
        cx={mid.x}
        cy={mid.y}
        r={9}
        className="mask-grip"
        style={{ cursor: 'move' }}
        onPointerDown={start('line')}
      />
      <circle
        cx={p1.x}
        cy={p1.y}
        r={6}
        className="mask-handle"
        style={{ cursor: 'grab' }}
        onPointerDown={start('p1')}
      />
      <circle
        cx={p2.x}
        cy={p2.y}
        r={6}
        className="mask-handle"
        style={{ cursor: 'grab' }}
        onPointerDown={start('p2')}
      />
    </g>
  )
}

function applyDrag(
  base: Mask,
  handle: Handle,
  dxN: number,
  dyN: number,
  e: React.PointerEvent,
  svg: SVGSVGElement | null,
  W: number,
  H: number,
): Mask {
  const m = { ...base }
  // Pointer position in normalized coords (for direct-position handles).
  let pxN = 0.5
  let pyN = 0.5
  if (svg) {
    const rect = svg.getBoundingClientRect()
    pxN = clamp((e.clientX - rect.left) / W, 0, 1)
    pyN = clamp((e.clientY - rect.top) / H, 0, 1)
  }
  switch (handle) {
    case 'move':
      m.cx = clamp(base.cx + dxN, 0, 1)
      m.cy = clamp(base.cy + dyN, 0, 1)
      break
    case 'e':
    case 'w':
      m.rx = clamp(Math.abs(pxN - base.cx), 0.02, 1)
      break
    case 'n':
    case 's':
      m.ry = clamp(Math.abs(pyN - base.cy), 0.02, 1)
      break
    case 'p1':
      m.x1 = pxN
      m.y1 = pyN
      break
    case 'p2':
      m.x2 = pxN
      m.y2 = pyN
      break
    case 'line':
      m.x1 = clamp(base.x1 + dxN, 0, 1)
      m.y1 = clamp(base.y1 + dyN, 0, 1)
      m.x2 = clamp(base.x2 + dxN, 0, 1)
      m.y2 = clamp(base.y2 + dyN, 0, 1)
      break
  }
  return m
}
