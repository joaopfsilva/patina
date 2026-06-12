import { useState } from 'react'
import { ALL_GROUP_IDS, PRESET_GROUPS } from '../lib/userPresets'

interface CreatePresetDialogProps {
  onCreate: (name: string, groups: string[]) => void
  onClose: () => void
}

export function CreatePresetDialog({ onCreate, onClose }: CreatePresetDialogProps) {
  const [name, setName] = useState('')
  const [groups, setGroups] = useState<Set<string>>(new Set(ALL_GROUP_IDS))

  const toggle = (id: string) => {
    setGroups((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const canCreate = name.trim().length > 0 && groups.size > 0
  const create = () => {
    if (canCreate) onCreate(name.trim(), [...groups])
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-title">New Preset</div>
        <input
          className="modal-input"
          type="text"
          placeholder="Preset name"
          value={name}
          autoFocus
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') create()
            if (e.key === 'Escape') onClose()
          }}
        />
        <div className="modal-section">Include settings</div>
        <div className="modal-checks">
          {PRESET_GROUPS.map((g) => (
            <label key={g.id} className="modal-check">
              <input type="checkbox" checked={groups.has(g.id)} onChange={() => toggle(g.id)} />
              {g.label}
            </label>
          ))}
        </div>
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!canCreate} onClick={create}>
            Create
          </button>
        </div>
      </div>
    </div>
  )
}
