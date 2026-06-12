import { useApp } from '../state/store'
import type { Module } from '../types'

interface TopBarProps {
  onImport: () => void
  onExport: () => void
}

const MODULES: { id: Module; label: string }[] = [
  { id: 'library', label: 'Library' },
  { id: 'develop', label: 'Develop' },
]

export function TopBar({ onImport, onExport }: TopBarProps) {
  const { state, dispatch } = useApp()
  return (
    <header className="topbar">
      <div className="identity">
        <span className="identity-badge">Lr</span>
        <span className="identity-name">
          Lightroom <span className="identity-sub">Web</span>
        </span>
      </div>
      <nav className="modules">
        {MODULES.map((m) => (
          <button
            key={m.id}
            className={`module-btn ${state.module === m.id ? 'active' : ''}`}
            onClick={() => dispatch({ type: 'setModule', module: m.id })}
          >
            {m.label}
          </button>
        ))}
      </nav>
      <div className="topbar-actions">
        <button className="btn" onClick={onImport}>
          Import…
        </button>
        <button className="btn" onClick={onExport} disabled={!state.selectedId}>
          Export
        </button>
      </div>
    </header>
  )
}
