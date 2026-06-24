import { useEffect, useRef, useState } from 'react'
import { useApp, useSelectedPhoto } from '../state/store'
import type { CropRect, EditState, UserPreset } from '../types'
import {
  DETAIL_SLIDERS,
  EFFECTS_SLIDERS,
  PRESENCE_SLIDERS,
  PRESETS,
  TONE_SLIDERS,
  WB_SLIDERS,
  applyPreset,
  type SliderSpec,
} from '../lib/edits'
import { downloadBlob, renderThumbnail } from '../lib/offscreen'
import {
  PRESET_FILE_EXTENSION,
  newPresetId,
  presetFileName,
  serializePresets,
  settingsFromEdits,
  uniquePresetName,
} from '../lib/userPresets'
import { parsePreset } from '../lib/presets'
import { ColorGradePanel } from './ColorGradePanel'
import { CreatePresetDialog } from './CreatePresetDialog'
import { CurveEditor } from './CurveEditor'
import { Histogram } from './Histogram'
import { HslPanel } from './HslPanel'
import { MaskPanel } from './MaskPanel'
import { Panel } from './Panel'
import { PhotoCanvas } from './PhotoCanvas'
import { ProfilePanel } from './ProfilePanel'
import { Slider } from './Slider'

export function Develop() {
  const { state, dispatch } = useApp()
  const photo = useSelectedPhoto()
  const [showCreatePreset, setShowCreatePreset] = useState(false)
  const [selectedMaskId, setSelectedMaskId] = useState<string | null>(null)
  const [showMaskTint, setShowMaskTint] = useState(true)
  const presetFileRef = useRef<HTMLInputElement>(null)

  // Mask ids are per-photo; drop the selection when the active photo changes.
  const photoId = photo?.id
  useEffect(() => {
    setSelectedMaskId(null)
  }, [photoId])

  const exportPreset = (preset: UserPreset) => {
    const blob = new Blob([serializePresets([preset])], { type: 'application/json' })
    downloadBlob(blob, presetFileName(preset.name))
  }

  const importPresetFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    const taken = new Set(state.userPresets.map((p) => p.name))
    let added = 0
    let approximate = false
    const failed: string[] = []
    for (const file of files) {
      try {
        const presets = parsePreset(file.name, await file.text())
        if (presets.length === 0) {
          failed.push(file.name)
          continue
        }
        for (const preset of presets) {
          const name = uniquePresetName(taken, preset.name)
          taken.add(name)
          if (preset.approximate) approximate = true
          dispatch({
            type: 'addUserPreset',
            preset: { id: newPresetId(), name, settings: preset.settings },
          })
          added++
        }
      } catch {
        failed.push(file.name)
      }
    }
    if (added > 0) {
      const note = approximate ? ' — XMP looks are an approximate translation' : ''
      dispatch({
        type: 'notify',
        message: `Imported ${added} preset${added === 1 ? '' : 's'}${note}`,
      })
    }
    if (failed.length > 0) {
      dispatch({
        type: 'notify',
        message: `Not a valid preset file: ${failed.join(', ')}`,
        kind: 'error',
      })
    }
  }

  // Refresh the filmstrip/grid thumbnail after each committed edit.
  const historyIndex = photo?.historyIndex ?? -1
  useEffect(() => {
    if (!photo) return
    const timer = setTimeout(() => {
      const thumb = renderThumbnail(photo, photo.edits)
      if (thumb) dispatch({ type: 'setThumb', id: photo.id, thumb })
    }, 350)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photo?.id, historyIndex])

  if (!photo) {
    return <div className="empty-state">Import photos to start developing</div>
  }

  const setEdits = (edits: EditState) => dispatch({ type: 'setEdits', id: photo.id, edits })
  const commit = (label: string) => dispatch({ type: 'commit', id: photo.id, label })

  const selectedMask = photo.edits.masks.find((m) => m.id === selectedMaskId) ?? null

  const applyCrop = (crop: CropRect | null) => {
    setEdits({ ...photo.edits, crop })
    dispatch({ type: 'commit', id: photo.id, label: crop ? 'Crop' : 'Reset Crop' })
    dispatch({ type: 'setCropMode', on: false })
  }

  const sliderGroup = (specs: SliderSpec[]) =>
    specs.map((spec) => (
      <Slider
        key={spec.key}
        label={spec.label}
        value={photo.edits[spec.key]}
        min={spec.min}
        max={spec.max}
        step={spec.step}
        decimals={spec.decimals}
        onChange={(v) => setEdits({ ...photo.edits, [spec.key]: v })}
        onCommit={() => commit(spec.label)}
      />
    ))

  return (
    <div className="develop">
      <aside className="side-panel side-left">
        <Panel title="Presets">
          <div className="preset-list">
            {PRESETS.map((p) => (
              <div
                key={p.name}
                className="preset-item"
                onClick={() => {
                  setEdits(applyPreset(photo.edits, p))
                  commit(`Preset: ${p.name}`)
                }}
              >
                {p.name}
              </div>
            ))}
          </div>
        </Panel>
        <Panel
          title="User Presets"
          headerRight={
            <span className="panel-header-buttons">
              <button
                className="panel-add"
                title="Create preset from current settings"
                onClick={() => setShowCreatePreset(true)}
              >
                +
              </button>
              <button
                className="panel-add panel-import"
                title={`Import presets from ${PRESET_FILE_EXTENSION} or Lightroom .xmp files`}
                onClick={() => presetFileRef.current?.click()}
              >
                Import…
              </button>
            </span>
          }
        >
          <div className="preset-list">
            {state.userPresets.length === 0 && (
              <div className="preset-empty">
                Click + to save the current settings as a preset, or Import… to load shared{' '}
                {PRESET_FILE_EXTENSION} files
              </div>
            )}
            {state.userPresets.map((p) => (
              <div
                key={p.id}
                className="preset-item preset-user"
                onClick={() => {
                  setEdits(applyPreset(photo.edits, { name: p.name, settings: p.settings }))
                  commit(`Preset: ${p.name}`)
                }}
              >
                <span className="preset-name">{p.name}</span>
                <span
                  className="preset-action"
                  title="Export preset to file"
                  onClick={(e) => {
                    e.stopPropagation()
                    exportPreset(p)
                  }}
                >
                  ⤓
                </span>
                <span
                  className="preset-action preset-delete"
                  title="Delete preset"
                  onClick={(e) => {
                    e.stopPropagation()
                    dispatch({ type: 'deleteUserPreset', id: p.id })
                  }}
                >
                  ×
                </span>
              </div>
            ))}
          </div>
          <input
            ref={presetFileRef}
            type="file"
            accept={`${PRESET_FILE_EXTENSION},.lrwpreset,.json,.xmp,application/json`}
            multiple
            hidden
            onChange={(e) => {
              void importPresetFiles(e.target.files)
              e.target.value = ''
            }}
          />
        </Panel>
        <Panel title="History">
          <div className="history-list">
            {photo.history
              .map((snap, i) => ({ snap, i }))
              .reverse()
              .map(({ snap, i }) => (
                <div
                  key={i}
                  className={`history-item ${i === photo.historyIndex ? 'current' : ''}`}
                  onClick={() => dispatch({ type: 'restoreHistory', id: photo.id, index: i })}
                >
                  {snap.label}
                </div>
              ))}
          </div>
        </Panel>
      </aside>

      <main className="center">
        <PhotoCanvas
          photo={photo}
          showBefore={state.showBefore}
          cropMode={state.cropMode}
          mask={state.cropMode ? null : selectedMask}
          showMaskTint={showMaskTint}
          onMaskChange={(mask) =>
            setEdits({
              ...photo.edits,
              masks: photo.edits.masks.map((m) => (m.id === mask.id ? mask : m)),
            })
          }
          onMaskCommit={() => commit('Adjust Mask')}
          onApplyCrop={applyCrop}
          onCancelCrop={() => dispatch({ type: 'setCropMode', on: false })}
        />
        <div className="develop-toolbar">
          <button
            className={`btn tool-btn ${state.cropMode ? 'active' : ''}`}
            title="Crop (R)"
            onClick={() => dispatch({ type: 'setCropMode', on: !state.cropMode })}
          >
            Crop
          </button>
          <button
            className={`btn tool-btn ${state.showBefore ? 'active' : ''}`}
            title="Before / After (\)"
            disabled={state.cropMode}
            onClick={() => dispatch({ type: 'setShowBefore', on: !state.showBefore })}
          >
            Before / After
          </button>
          <span className="toolbar-name">
            {photo.name} — {photo.width} × {photo.height}
          </span>
          <button
            className="btn"
            title="Copy develop settings (⌘⇧C)"
            onClick={() => dispatch({ type: 'copySettings' })}
          >
            Copy
          </button>
          <button
            className="btn"
            title="Paste develop settings (⌘⇧V)"
            disabled={!state.clipboard}
            onClick={() => dispatch({ type: 'pasteSettings', id: photo.id })}
          >
            Paste
          </button>
          <button className="btn" onClick={() => dispatch({ type: 'resetEdits', id: photo.id })}>
            Reset
          </button>
        </div>
      </main>

      <aside className="side-panel side-right">
        <Panel title="Histogram">
          <Histogram photo={photo} />
        </Panel>
        <Panel title="Basic">
          <div className="group-label">White Balance</div>
          {sliderGroup(WB_SLIDERS)}
          <div className="group-label">Tone</div>
          {sliderGroup(TONE_SLIDERS)}
          <div className="group-label">Presence</div>
          {sliderGroup(PRESENCE_SLIDERS)}
        </Panel>
        <Panel title="Profile" defaultOpen={false}>
          <ProfilePanel
            edits={photo.edits}
            onChange={setEdits}
            onCommit={commit}
            onNotify={(message, kind) => dispatch({ type: 'notify', message, kind })}
          />
        </Panel>
        <Panel title="Tone Curve">
          <CurveEditor
            points={photo.edits.curve}
            onChange={(curve) => setEdits({ ...photo.edits, curve })}
            onCommit={() => commit('Tone Curve')}
          />
        </Panel>
        <Panel title="HSL / Color" defaultOpen={false}>
          <HslPanel edits={photo.edits} onChange={setEdits} onCommit={commit} />
        </Panel>
        <Panel title="Color Grading" defaultOpen={false}>
          <ColorGradePanel edits={photo.edits} onChange={setEdits} onCommit={commit} />
        </Panel>
        <Panel
          title="Masking"
          defaultOpen={false}
          headerRight={
            photo.edits.masks.length > 0 ? (
              <span className="panel-count">{photo.edits.masks.length}</span>
            ) : null
          }
        >
          <MaskPanel
            edits={photo.edits}
            selectedMaskId={selectedMaskId}
            showTint={showMaskTint}
            onSelectMask={setSelectedMaskId}
            onToggleTint={() => setShowMaskTint((v) => !v)}
            onChange={setEdits}
            onCommit={commit}
          />
        </Panel>
        <Panel title="Detail" defaultOpen={false}>
          {sliderGroup(DETAIL_SLIDERS)}
        </Panel>
        <Panel title="Effects" defaultOpen={false}>
          {sliderGroup(EFFECTS_SLIDERS)}
        </Panel>
      </aside>

      {showCreatePreset && (
        <CreatePresetDialog
          onClose={() => setShowCreatePreset(false)}
          onCreate={(name, groups) => {
            dispatch({
              type: 'addUserPreset',
              preset: { id: newPresetId(), name, settings: settingsFromEdits(photo.edits, groups) },
            })
            setShowCreatePreset(false)
          }}
        />
      )}
    </div>
  )
}
