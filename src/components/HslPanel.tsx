import { useState } from 'react'
import type { EditState, HslAdjust } from '../types'
import { HSL_BANDS, HSL_BAND_COLORS } from '../lib/edits'
import { Slider } from './Slider'

type HslMode = keyof HslAdjust

const MODES: { id: HslMode; label: string }[] = [
  { id: 'hue', label: 'Hue' },
  { id: 'sat', label: 'Saturation' },
  { id: 'lum', label: 'Luminance' },
]

interface HslPanelProps {
  edits: EditState
  onChange: (edits: EditState) => void
  onCommit: (label: string) => void
}

export function HslPanel({ edits, onChange, onCommit }: HslPanelProps) {
  const [mode, setMode] = useState<HslMode>('sat')

  const setBand = (index: number, value: number) => {
    const hsl: HslAdjust = {
      hue: [...edits.hsl.hue],
      sat: [...edits.hsl.sat],
      lum: [...edits.hsl.lum],
    }
    hsl[mode][index] = value
    onChange({ ...edits, hsl })
  }

  return (
    <div className="hsl-panel">
      <div className="hsl-tabs">
        {MODES.map((m) => (
          <button
            key={m.id}
            className={`hsl-tab ${mode === m.id ? 'active' : ''}`}
            onClick={() => setMode(m.id)}
          >
            {m.label}
          </button>
        ))}
      </div>
      {HSL_BANDS.map((band, i) => (
        <Slider
          key={`${mode}-${band}`}
          label={band}
          value={edits.hsl[mode][i]}
          min={-100}
          max={100}
          step={1}
          swatch={HSL_BAND_COLORS[i]}
          onChange={(v) => setBand(i, v)}
          onCommit={() => onCommit(`${band} ${MODES.find((m) => m.id === mode)?.label}`)}
        />
      ))}
    </div>
  )
}
