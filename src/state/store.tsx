import { createContext, useContext, useMemo, useReducer, type ReactNode } from 'react'
import type { CatalogFilter, EditState, Module, Photo } from '../types'
import { cloneEdits, defaultEdits } from '../lib/edits'

export interface AppState {
  photos: Photo[]
  selectedId: string | null
  module: Module
  filter: CatalogFilter
  cropMode: boolean
  showBefore: boolean
}

export const initialState: AppState = {
  photos: [],
  selectedId: null,
  module: 'library',
  filter: 'all',
  cropMode: false,
  showBefore: false,
}

export type Action =
  | { type: 'addPhotos'; photos: Photo[]; select?: boolean }
  | { type: 'select'; id: string }
  | { type: 'setModule'; module: Module }
  | { type: 'setFilter'; filter: CatalogFilter }
  | { type: 'setRating'; id: string; rating: number }
  | { type: 'setEdits'; id: string; edits: EditState }
  | { type: 'commit'; id: string; label: string }
  | { type: 'undo'; id: string }
  | { type: 'redo'; id: string }
  | { type: 'restoreHistory'; id: string; index: number }
  | { type: 'resetEdits'; id: string }
  | { type: 'setThumb'; id: string; thumb: string }
  | { type: 'setCropMode'; on: boolean }
  | { type: 'setShowBefore'; on: boolean }

function updatePhoto(state: AppState, id: string, fn: (p: Photo) => Photo): AppState {
  return { ...state, photos: state.photos.map((p) => (p.id === id ? fn(p) : p)) }
}

export function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'addPhotos': {
      const photos = [...state.photos, ...action.photos]
      const selectedId =
        action.select && action.photos.length > 0
          ? action.photos[0].id
          : (state.selectedId ?? action.photos[0]?.id ?? null)
      return { ...state, photos, selectedId }
    }
    case 'select':
      return { ...state, selectedId: action.id, cropMode: false, showBefore: false }
    case 'setModule':
      return { ...state, module: action.module, cropMode: false, showBefore: false }
    case 'setFilter':
      return { ...state, filter: action.filter }
    case 'setRating':
      return updatePhoto(state, action.id, (p) => ({ ...p, rating: action.rating }))
    case 'setEdits':
      return updatePhoto(state, action.id, (p) => ({ ...p, edits: action.edits }))
    case 'commit':
      return updatePhoto(state, action.id, (p) => {
        const history = p.history.slice(0, p.historyIndex + 1)
        history.push({ label: action.label, edits: cloneEdits(p.edits) })
        return { ...p, history, historyIndex: history.length - 1 }
      })
    case 'undo':
      return updatePhoto(state, action.id, (p) => {
        if (p.historyIndex <= 0) return p
        const historyIndex = p.historyIndex - 1
        return { ...p, historyIndex, edits: cloneEdits(p.history[historyIndex].edits) }
      })
    case 'redo':
      return updatePhoto(state, action.id, (p) => {
        if (p.historyIndex >= p.history.length - 1) return p
        const historyIndex = p.historyIndex + 1
        return { ...p, historyIndex, edits: cloneEdits(p.history[historyIndex].edits) }
      })
    case 'restoreHistory':
      return updatePhoto(state, action.id, (p) => {
        const index = Math.max(0, Math.min(action.index, p.history.length - 1))
        return { ...p, historyIndex: index, edits: cloneEdits(p.history[index].edits) }
      })
    case 'resetEdits':
      return updatePhoto(state, action.id, (p) => {
        const history = p.history.slice(0, p.historyIndex + 1)
        const edits = defaultEdits()
        history.push({ label: 'Reset Settings', edits: cloneEdits(edits) })
        return { ...p, edits, history, historyIndex: history.length - 1 }
      })
    case 'setThumb':
      return updatePhoto(state, action.id, (p) => ({ ...p, thumb: action.thumb }))
    case 'setCropMode':
      return { ...state, cropMode: action.on, showBefore: false }
    case 'setShowBefore':
      return { ...state, showBefore: action.on }
  }
}

interface AppContextValue {
  state: AppState
  dispatch: React.Dispatch<Action>
}

const AppContext = createContext<AppContextValue | null>(null)

export function AppProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState)
  const value = useMemo(() => ({ state, dispatch }), [state])
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used inside AppProvider')
  return ctx
}

export function useSelectedPhoto(): Photo | null {
  const { state } = useApp()
  return state.photos.find((p) => p.id === state.selectedId) ?? null
}

export function filterPhotos(photos: Photo[], filter: CatalogFilter): Photo[] {
  switch (filter) {
    case 'all':
      return photos
    case 'rated':
      return photos.filter((p) => p.rating > 0)
    case 'edited':
      return photos.filter((p) => p.history.length > 1)
  }
}
