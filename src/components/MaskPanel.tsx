import { MASK_SLIDERS, createMask } from '../lib/edits'
import type { EditState, Mask, MaskType } from '../types'
import { Slider } from './Slider'

interface MaskPanelProps {
  edits: EditState
  selectedMaskId: string | null
  showTint: boolean
  onSelectMask: (id: string | null) => void
  onToggleTint: () => void
  onChange: (edits: EditState) => void
  onCommit: (label: string) => void
}

export function MaskPanel({
  edits,
  selectedMaskId,
  showTint,
  onSelectMask,
  onToggleTint,
  onChange,
  onCommit,
}: MaskPanelProps) {
  const masks = edits.masks
  const selected = masks.find((m) => m.id === selectedMaskId) ?? null

  const addMask = (type: MaskType) => {
    const mask = createMask(type)
    onChange({ ...edits, masks: [...masks, mask] })
    onCommit(`Add ${type === 'radial' ? 'Radial' : 'Linear'} Mask`)
    onSelectMask(mask.id)
  }

  const updateMask = (id: string, patch: Partial<Mask>) => {
    onChange({ ...edits, masks: masks.map((m) => (m.id === id ? { ...m, ...patch } : m)) })
  }

  const updateAdjust = (id: string, key: keyof Mask['adjust'], value: number) => {
    onChange({
      ...edits,
      masks: masks.map((m) => (m.id === id ? { ...m, adjust: { ...m.adjust, [key]: value } } : m)),
    })
  }

  const deleteMask = (id: string) => {
    onChange({ ...edits, masks: masks.filter((m) => m.id !== id) })
    onCommit('Delete Mask')
    if (selectedMaskId === id) onSelectMask(null)
  }

  return (
    <div className="mask-panel">
      <div className="mask-add-row">
        <button className="btn mask-add" onClick={() => addMask('radial')}>
          ◯ Radial
        </button>
        <button className="btn mask-add" onClick={() => addMask('linear')}>
          ▤ Linear
        </button>
      </div>

      {masks.length === 0 ? (
        <div className="preset-empty">
          Add a radial or linear mask to adjust part of the photo (sky, subject, background…).
        </div>
      ) : (
        <div className="mask-list">
          {masks.map((m) => (
            <div
              key={m.id}
              className={`mask-item ${m.id === selectedMaskId ? 'active' : ''}`}
              onClick={() => onSelectMask(m.id === selectedMaskId ? null : m.id)}
            >
              <span className="mask-icon">{m.type === 'radial' ? '◯' : '▤'}</span>
              <span className="mask-name">{m.name}</span>
              <span
                className="preset-action"
                title="Delete mask"
                onClick={(e) => {
                  e.stopPropagation()
                  deleteMask(m.id)
                }}
              >
                ×
              </span>
            </div>
          ))}
        </div>
      )}

      {selected && (
        <div className="mask-detail">
          <div className="mask-toggles">
            <label className="mask-check">
              <input
                type="checkbox"
                checked={selected.invert}
                onChange={(e) => {
                  updateMask(selected.id, { invert: e.target.checked })
                  onCommit('Invert Mask')
                }}
              />
              Invert
            </label>
            <label className="mask-check">
              <input type="checkbox" checked={showTint} onChange={onToggleTint} />
              Show overlay
            </label>
          </div>
          {selected.type === 'radial' && (
            <Slider
              label="Feather"
              value={Math.round(selected.feather * 100)}
              min={0}
              max={100}
              step={1}
              defaultValue={50}
              onChange={(v) => updateMask(selected.id, { feather: v / 100 })}
              onCommit={() => onCommit('Mask Feather')}
            />
          )}
          <div className="group-label">Local Adjustments</div>
          {MASK_SLIDERS.map((spec) => (
            <Slider
              key={spec.key}
              label={spec.label}
              value={selected.adjust[spec.key]}
              min={spec.min}
              max={spec.max}
              step={spec.step}
              decimals={spec.decimals}
              onChange={(v) => updateAdjust(selected.id, spec.key, v)}
              onCommit={() => onCommit(`Mask ${spec.label}`)}
            />
          ))}
        </div>
      )}
    </div>
  )
}
