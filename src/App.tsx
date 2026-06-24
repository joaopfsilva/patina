import { useCallback, useEffect, useRef, useState } from 'react'
import { Develop } from './components/Develop'
import { ExportDialog } from './components/ExportDialog'
import { Filmstrip } from './components/Filmstrip'
import { ImportProgressToast } from './components/ImportProgressToast'
import { Library } from './components/Library'
import { TopBar } from './components/TopBar'
import { runExport, type ExportHooks, type ExportSettings } from './lib/exportImage'
import { buildProxyPhoto, importFiles, loadSamplePhotos } from './lib/importer'
import type { ImportProgress } from './lib/importProgress'
import type { Photo } from './types'
import { saveUserPresets } from './lib/userPresets'
import {
  basename,
  decodeRawNative,
  isRawPath,
  isTauri,
  pickImportPaths,
  readNativeFileAsFile,
} from './platform'
import { AppProvider, filterPhotos, useApp } from './state/store'

const IMPORT_ACCEPT =
  'image/*,.raf,.dng,.nef,.nrw,.arw,.cr2,.cr3,.orf,.rw2,.pef,.srw,.x3f,.tif,.tiff'
// Editing proxy long-edge for native RAW: keeps interaction fast and memory
// bounded regardless of sensor size; export re-decodes full resolution.
const PROXY_MAX_EDGE = 3840

let samplesRequested = false

function Shell() {
  const { state, dispatch } = useApp()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const dragDepth = useRef(0)
  const [dragging, setDragging] = useState(false)
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(null)
  const [showExport, setShowExport] = useState(false)

  const photos = filterPhotos(state.photos, state.filter)
  const selected = state.photos.find((p) => p.id === state.selectedId) ?? null

  // Seed the catalog with generated sample photos on first launch.
  useEffect(() => {
    if (samplesRequested) return
    samplesRequested = true
    void loadSamplePhotos().then((ps) => dispatch({ type: 'addPhotos', photos: ps, select: true }))
  }, [dispatch])

  // Persist user presets whenever they change.
  useEffect(() => {
    saveUserPresets(state.userPresets)
  }, [state.userPresets])

  // Auto-dismiss notification toasts.
  useEffect(() => {
    if (!state.notice) return
    const timer = setTimeout(() => dispatch({ type: 'clearNotice' }), 6000)
    return () => clearTimeout(timer)
  }, [state.notice, dispatch])

  const handleExport = useCallback(
    async (settings: ExportSettings, hooks: ExportHooks) => {
      if (!selected) return
      try {
        const result = await runExport(selected, selected.edits, settings, hooks)
        if (result) {
          dispatch({
            type: 'notify',
            message: `${result.savedNatively ? 'Exported' : 'Downloaded'} ${result.filename}`,
          })
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          dispatch({ type: 'notify', message: 'Export cancelled' })
        } else {
          console.warn('Export failed', err)
          dispatch({ type: 'notify', message: 'Export failed', kind: 'error' })
        }
      }
    },
    [selected, dispatch],
  )

  const handleImport = useCallback(
    async (files: FileList | File[] | null) => {
      if (!files || files.length === 0) return
      setImportProgress({ done: 0, total: files.length, currentName: null, stage: null })
      try {
        const { photos: added, failed } = await importFiles(files, setImportProgress)
        if (added.length > 0) {
          dispatch({ type: 'addPhotos', photos: added, select: true })
          dispatch({ type: 'setModule', module: 'library' })
        }
        if (failed.length > 0) {
          dispatch({
            type: 'notify',
            message: `Couldn't import: ${failed.join(', ')}`,
            kind: 'error',
          })
        }
      } finally {
        setImportProgress(null)
      }
    },
    [dispatch],
  )

  // Native import: RAW files are decoded natively into a fast editing proxy;
  // everything else is read into a File and run through the shared pipeline.
  const importNativePaths = useCallback(
    async (paths: string[]) => {
      setImportProgress({ done: 0, total: paths.length, currentName: null, stage: null })
      const added: Photo[] = []
      const failed: string[] = []
      try {
        for (let i = 0; i < paths.length; i++) {
          const path = paths[i]
          const name = basename(path)
          setImportProgress({ done: i, total: paths.length, currentName: name, stage: 'decoding' })
          try {
            if (isRawPath(path)) {
              const d = await decodeRawNative(path, PROXY_MAX_EDGE)
              added.push(
                buildProxyPhoto(name, d.source, {
                  path,
                  fullWidth: d.fullWidth,
                  fullHeight: d.fullHeight,
                }),
              )
            } else {
              const file = await readNativeFileAsFile(path)
              const { photos, failed: fail } = await importFiles([file])
              added.push(...photos)
              failed.push(...fail)
            }
          } catch (err) {
            console.warn(`Could not import ${path}`, err)
            failed.push(name)
          }
        }
        if (added.length > 0) {
          dispatch({ type: 'addPhotos', photos: added, select: true })
          dispatch({ type: 'setModule', module: 'library' })
        }
        if (failed.length > 0) {
          dispatch({
            type: 'notify',
            message: `Couldn't import: ${failed.join(', ')}`,
            kind: 'error',
          })
        }
      } finally {
        setImportProgress(null)
      }
    },
    [dispatch],
  )

  // Native build opens the OS file picker; web falls back to the hidden <input>.
  const triggerImport = useCallback(async () => {
    if (isTauri()) {
      const paths = await pickImportPaths()
      if (paths) await importNativePaths(paths)
    } else {
      fileInputRef.current?.click()
    }
  }, [importNativePaths])

  // Global keyboard shortcuts, Lightroom-style.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (
        t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable)
      ) {
        return
      }
      // The crop overlay owns Enter/Escape while active.
      if (state.cropMode && (e.key === 'Enter' || e.key === 'Escape')) return

      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (state.selectedId) {
          dispatch({ type: e.shiftKey ? 'redo' : 'undo', id: state.selectedId })
        }
        return
      }
      if (mod && e.key.toLowerCase() === 'e') {
        e.preventDefault()
        if (selected) setShowExport(true)
        return
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'c') {
        e.preventDefault()
        dispatch({ type: 'copySettings' })
        return
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'v') {
        e.preventDefault()
        if (state.selectedId) dispatch({ type: 'pasteSettings', id: state.selectedId })
        return
      }
      if (mod) return

      const nav = (dir: number) => {
        if (photos.length === 0) return
        const idx = photos.findIndex((p) => p.id === state.selectedId)
        const next = photos[(idx + dir + photos.length) % photos.length]
        if (next) dispatch({ type: 'select', id: next.id })
      }

      switch (e.key) {
        case 'g':
        case 'G':
          dispatch({ type: 'setModule', module: 'library' })
          break
        case 'd':
        case 'D':
          dispatch({ type: 'setModule', module: 'develop' })
          break
        case 'r':
        case 'R':
          if (state.module !== 'develop') dispatch({ type: 'setModule', module: 'develop' })
          dispatch({ type: 'setCropMode', on: state.module === 'develop' ? !state.cropMode : true })
          break
        case '\\':
          if (state.module === 'develop' && !state.cropMode) {
            dispatch({ type: 'setShowBefore', on: !state.showBefore })
          }
          break
        case 'ArrowLeft':
          e.preventDefault()
          nav(-1)
          break
        case 'ArrowRight':
          e.preventDefault()
          nav(1)
          break
        default:
          if (/^[0-5]$/.test(e.key) && state.selectedId) {
            dispatch({ type: 'setRating', id: state.selectedId, rating: Number(e.key) })
          }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [state, dispatch, photos, selected])

  return (
    <div
      className="app"
      onDragEnter={(e) => {
        e.preventDefault()
        dragDepth.current++
        setDragging(true)
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1)
        if (dragDepth.current === 0) setDragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        dragDepth.current = 0
        setDragging(false)
        void handleImport(e.dataTransfer.files)
      }}
    >
      <TopBar
        onImport={() => void triggerImport()}
        onExport={() => selected && setShowExport(true)}
      />
      {state.module === 'library' ? <Library /> : <Develop />}
      <Filmstrip
        photos={photos}
        selectedId={state.selectedId}
        onSelect={(id) => dispatch({ type: 'select', id })}
        onOpen={(id) => {
          dispatch({ type: 'select', id })
          dispatch({ type: 'setModule', module: 'develop' })
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        accept={IMPORT_ACCEPT}
        multiple
        hidden
        onChange={(e) => {
          void handleImport(e.target.files)
          e.target.value = ''
        }}
      />
      {dragging && <div className="drop-overlay">Drop photos to import</div>}
      {showExport && selected && (
        <ExportDialog
          photo={selected}
          onClose={() => setShowExport(false)}
          onExport={handleExport}
        />
      )}
      <div className="toast-stack">
        {importProgress && importProgress.done < importProgress.total && (
          <ImportProgressToast progress={importProgress} />
        )}
        {state.notice && (
          <div className={`toast ${state.notice.kind === 'error' ? 'toast-error' : ''}`}>
            {state.notice.message}
          </div>
        )}
      </div>
    </div>
  )
}

export default function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  )
}
