import { useEffect, useState } from 'react'
import type { Photo } from '../types'
import {
  INSTAGRAM_PRESETS,
  outputDimensions,
  type ExportFormat,
  type ExportSettings,
} from '../lib/exportImage'

interface ExportDialogProps {
  photo: Photo
  onClose: () => void
  onExport: (settings: ExportSettings) => Promise<void>
}

const FORMATS: { id: ExportFormat; label: string; note: string }[] = [
  { id: 'jpeg', label: 'JPEG', note: '8-bit sRGB · adjustable quality' },
  { id: 'tiff', label: '16-bit TIFF', note: 'Lossless 16-bit sRGB · the pro deliverable' },
  { id: 'instagram', label: 'Instagram', note: '1080 px sRGB JPEG, sized for the feed' },
]

export function ExportDialog({ photo, onClose, onExport }: ExportDialogProps) {
  const [format, setFormat] = useState<ExportFormat>('jpeg')
  const [quality, setQuality] = useState(0.92)
  const [igPresetId, setIgPresetId] = useState('square')
  const [busy, setBusy] = useState(false)

  const settings: ExportSettings = { format, quality, igPresetId }
  const dims = outputDimensions(photo, photo.edits, settings)
  const note = FORMATS.find((f) => f.id === format)!.note

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const handleExport = async () => {
    setBusy(true)
    try {
      await onExport(settings)
    } finally {
      setBusy(false)
      onClose()
    }
  }

  return (
    <div className="modal-overlay" onClick={() => !busy && onClose()}>
      <div className="modal-card export-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-title">Export · {photo.title}</div>

        <div className="modal-section">Format</div>
        <div className="export-formats">
          {FORMATS.map((f) => (
            <button
              key={f.id}
              className={`seg ${format === f.id ? 'active' : ''}`}
              onClick={() => setFormat(f.id)}
              disabled={busy}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="export-note">{note}</div>

        {format === 'instagram' && (
          <>
            <div className="modal-section">Size</div>
            <select
              className="modal-input"
              value={igPresetId}
              onChange={(e) => setIgPresetId(e.target.value)}
              disabled={busy}
            >
              {INSTAGRAM_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </>
        )}

        {format !== 'tiff' && (
          <>
            <div className="modal-section">Quality · {Math.round(quality * 100)}%</div>
            <input
              type="range"
              min={0.5}
              max={1}
              step={0.01}
              value={quality}
              onChange={(e) => setQuality(Number(e.target.value))}
              disabled={busy}
              className="export-slider"
            />
            <div className="quality-chips">
              <button className={`chip ${quality === 0.92 ? 'active' : ''}`} onClick={() => setQuality(0.92)} disabled={busy}>
                High
              </button>
              <button className={`chip ${quality === 0.8 ? 'active' : ''}`} onClick={() => setQuality(0.8)} disabled={busy}>
                Medium
              </button>
            </div>
          </>
        )}

        <div className="export-dims">
          Output · {dims.w} × {dims.h} px{format === 'tiff' ? ' · 16-bit' : ' · 8-bit'} sRGB
        </div>

        {busy && (
          <div className="progress-track export-progress">
            <div className="progress-fill export-progress-fill" style={{ width: '100%' }} />
          </div>
        )}

        <div className="modal-actions">
          <button className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => void handleExport()} disabled={busy}>
            {busy ? 'Exporting…' : 'Export'}
          </button>
        </div>
      </div>
    </div>
  )
}
