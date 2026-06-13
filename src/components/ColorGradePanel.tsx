import { useState } from 'react'
import type { ColorGrade, ColorGradeRegion, EditState } from '../types'
import { ColorWheel } from './ColorWheel'
import { Slider } from './Slider'

type RegionKey = 'global' | 'shadows' | 'midtones' | 'highlights'

const REGIONS: { id: RegionKey; label: string }[] = [
  { id: 'global', label: 'Global' },
  { id: 'shadows', label: 'Shadow' },
  { id: 'midtones', label: 'Midtone' },
  { id: 'highlights', label: 'Highlight' },
]

interface ColorGradePanelProps {
  edits: EditState
  onChange: (edits: EditState) => void
  onCommit: (label: string) => void
}

export function ColorGradePanel({ edits, onChange, onCommit }: ColorGradePanelProps) {
  const [region, setRegion] = useState<RegionKey>('global')
  const cg = edits.colorGrade
  const active = cg[region]

  const patch = (next: Partial<ColorGrade>) =>
    onChange({ ...edits, colorGrade: { ...cg, ...next } })

  const setRegionValue = (next: Partial<ColorGradeRegion>) =>
    patch({ [region]: { ...active, ...next } } as Partial<ColorGrade>)

  const label = REGIONS.find((r) => r.id === region)!.label

  return (
    <div className="colorgrade-panel">
      <div className="cg-tabs">
        {REGIONS.map((r) => (
          <button
            key={r.id}
            className={`cg-tab ${region === r.id ? 'active' : ''}`}
            onClick={() => setRegion(r.id)}
          >
            {r.label}
          </button>
        ))}
      </div>
      <div className="cg-wheel-wrap">
        <ColorWheel
          hue={active.hue}
          sat={active.sat}
          onChange={(hue, sat) => setRegionValue({ hue: Math.round(hue), sat: Math.round(sat) })}
          onCommit={() => onCommit(`${label} Color`)}
        />
        <div className="cg-readout">
          <span>H {Math.round(active.hue)}</span>
          <span>S {Math.round(active.sat)}</span>
        </div>
      </div>
      <Slider
        label="Luminance"
        value={active.lum}
        min={-100}
        max={100}
        step={1}
        onChange={(v) => setRegionValue({ lum: v })}
        onCommit={() => onCommit(`${label} Luminance`)}
      />
      <div className="cg-divider" />
      <Slider
        label="Blending"
        value={cg.blending}
        min={0}
        max={100}
        step={1}
        defaultValue={50}
        onChange={(v) => patch({ blending: v })}
        onCommit={() => onCommit('Grade Blending')}
      />
      <Slider
        label="Balance"
        value={cg.balance}
        min={-100}
        max={100}
        step={1}
        onChange={(v) => patch({ balance: v })}
        onCommit={() => onCommit('Grade Balance')}
      />
    </div>
  )
}
