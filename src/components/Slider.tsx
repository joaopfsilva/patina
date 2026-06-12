interface SliderProps {
  label: string
  value: number
  min: number
  max: number
  step: number
  decimals?: number
  defaultValue?: number
  swatch?: string
  onChange: (value: number) => void
  onCommit: () => void
}

function formatValue(v: number, decimals = 0): string {
  const s = v.toFixed(decimals)
  return v > 0 ? `+${s}` : s
}

export function Slider({
  label,
  value,
  min,
  max,
  step,
  decimals = 0,
  defaultValue = 0,
  swatch,
  onChange,
  onCommit,
}: SliderProps) {
  const reset = () => {
    onChange(defaultValue)
    onCommit()
  }
  return (
    <div className="slider-row">
      <div className="slider-head">
        <span className="slider-label" onDoubleClick={reset} title="Double-click to reset">
          {swatch && <span className="slider-swatch" style={{ background: swatch }} />}
          {label}
        </span>
        <span className="slider-value" onDoubleClick={reset}>
          {formatValue(value, decimals)}
        </span>
      </div>
      <input
        type="range"
        className="slider-input"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={onCommit}
        onKeyUp={(e) => {
          if (e.key.startsWith('Arrow')) onCommit()
        }}
      />
    </div>
  )
}
