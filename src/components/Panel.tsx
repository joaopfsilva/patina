import { useState, type ReactNode } from 'react'

interface PanelProps {
  title: string
  defaultOpen?: boolean
  headerRight?: ReactNode
  children: ReactNode
}

export function Panel({ title, defaultOpen = true, headerRight, children }: PanelProps) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section className={`panel ${open ? 'open' : ''}`}>
      <header className="panel-header" onClick={() => setOpen(!open)}>
        <span className={`panel-arrow ${open ? 'down' : ''}`}>▸</span>
        <span className="panel-title">{title}</span>
        {headerRight && (
          <span className="panel-header-right" onClick={(e) => e.stopPropagation()}>
            {headerRight}
          </span>
        )}
      </header>
      {open && <div className="panel-body">{children}</div>}
    </section>
  )
}
