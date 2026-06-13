import { useRef } from 'react'

interface ColorWheelProps {
  hue: number
  sat: number
  size?: number
  onChange: (hue: number, sat: number) => void
  onCommit: () => void
}

/**
 * Hue/saturation color wheel: angle = hue (clockwise from top, matching the CSS
 * conic gradient), radius = saturation. The knob shows the selected color.
 */
export function ColorWheel({ hue, sat, size = 96, onChange, onCommit }: ColorWheelProps) {
  const ref = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const radius = size / 2

  const fromPointer = (e: React.PointerEvent) => {
    const rect = ref.current!.getBoundingClientRect()
    const dx = e.clientX - (rect.left + radius)
    const dy = e.clientY - (rect.top + radius)
    const angle = (Math.atan2(dx, -dy) * 180) / Math.PI
    const h = (angle + 360) % 360
    const s = Math.min(1, Math.hypot(dx, dy) / radius) * 100
    return { h, s }
  }

  const handleDown = (e: React.PointerEvent) => {
    dragging.current = true
    ref.current?.setPointerCapture(e.pointerId)
    const { h, s } = fromPointer(e)
    onChange(h, s)
  }
  const handleMove = (e: React.PointerEvent) => {
    if (!dragging.current) return
    const { h, s } = fromPointer(e)
    onChange(h, s)
  }
  const handleUp = (e: React.PointerEvent) => {
    if (!dragging.current) return
    dragging.current = false
    ref.current?.releasePointerCapture(e.pointerId)
    onCommit()
  }

  const r = (sat / 100) * radius
  const rad = (hue * Math.PI) / 180
  const knobX = radius + Math.sin(rad) * r
  const knobY = radius - Math.cos(rad) * r

  return (
    <div
      ref={ref}
      className="color-wheel"
      style={{ width: size, height: size }}
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onDoubleClick={() => {
        onChange(hue, 0)
        onCommit()
      }}
    >
      <div className="color-wheel-knob" style={{ left: knobX, top: knobY }} />
    </div>
  )
}
