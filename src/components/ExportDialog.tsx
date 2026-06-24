import { useEffect, useRef, useState } from 'react'
import type { Photo } from '../types'
import {
  INSTAGRAM_PRESETS,
  outputDimensions,
  type ExportFormat,
  type ExportHooks,
  type ExportSettings,
} from '../lib/exportImage'

interface ExportDialogProps {
  photo: Photo
  onClose: () => void
  onExport: (settings: ExportSettings, hooks: ExportHooks) => Promise<void>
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
  const [progress, setProgress] = useState(0)
  const controllerRef = useRef<AbortController | null>(null)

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
    const controller = new AbortController()
    controllerRef.current = controller
    setBusy(true)
    setProgress(0)
    try {
      await onExport(settings, { onProgress: setProgress, signal: controller.signal })
    } finally {
      setBusy(false)
      onClose()
    }
  }

  const handleCancelClick = () => {
    if (busy) controllerRef.current?.abort()
    else onClose()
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
              <button
                className={`chip ${quality === 0.92 ? 'active' : ''}`}
                onClick={() => setQuality(0.92)}
                disabled={busy}
              >
                High
              </button>
              <button
                className={`chip ${quality === 0.8 ? 'active' : ''}`}
                onClick={() => setQuality(0.8)}
                disabled={busy}
              >
                Medium
              </button>
            </div>
          </>
        )}

        <div className="export-dims">
          Output · {dims.w} × {dims.h} px{format === 'tiff' ? ' · 16-bit' : ' · 8-bit'} sRGB
        </div>

        {busy && (
          <div className="export-progress">
            <div className="progress-track">
              <div
                className={`progress-fill ${progress > 0 ? '' : 'export-progress-pulse'}`}
                style={{ width: progress > 0 ? `${Math.round(progress * 100)}%` : '100%' }}
              />
            </div>
            <div className="export-progress-text">
              {progress > 0 ? `Exporting · ${Math.round(progress * 100)}%` : 'Working…'}
            </div>
          </div>
        )}

        <div className="modal-actions">
          <button className="btn" onClick={handleCancelClick}>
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
