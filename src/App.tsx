import { useCallback, useEffect, useRef, useState } from 'react'
import { Develop } from './components/Develop'
import { Filmstrip } from './components/Filmstrip'
import { Library } from './components/Library'
import { TopBar } from './components/TopBar'
import { importFiles, loadSamplePhotos } from './lib/importer'
import { downloadBlob, exportJpeg } from './lib/offscreen'
import { AppProvider, filterPhotos, useApp } from './state/store'

let samplesRequested = false

function Shell() {
  const { state, dispatch } = useApp()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const dragDepth = useRef(0)
  const [dragging, setDragging] = useState(false)

  const photos = filterPhotos(state.photos, state.filter)
  const selected = state.photos.find((p) => p.id === state.selectedId) ?? null

  // Seed the catalog with generated sample photos on first launch.
  useEffect(() => {
    if (samplesRequested) return
    samplesRequested = true
    void loadSamplePhotos().then((ps) => dispatch({ type: 'addPhotos', photos: ps, select: true }))
  }, [dispatch])

  const handleExport = useCallback(async () => {
    if (!selected) return
    const blob = await exportJpeg(selected, selected.edits)
    if (blob) {
      const base = selected.name.replace(/\.[^.]+$/, '')
      downloadBlob(blob, `${base}_edited.jpg`)
    }
  }, [selected])

  const handleImport = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0) return
      const added = await importFiles(files)
      if (added.length > 0) {
        dispatch({ type: 'addPhotos', photos: added, select: true })
        dispatch({ type: 'setModule', module: 'library' })
      }
    },
    [dispatch],
  )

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
        void handleExport()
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
  }, [state, dispatch, photos, handleExport])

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
      <TopBar onImport={() => fileInputRef.current?.click()} onExport={() => void handleExport()} />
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
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          void handleImport(e.target.files)
          e.target.value = ''
        }}
      />
      {dragging && <div className="drop-overlay">Drop photos to import</div>}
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
