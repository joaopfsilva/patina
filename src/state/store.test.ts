import { describe, expect, it } from 'vitest'
import type { Photo } from '../types'
import { cloneEdits, defaultEdits } from '../lib/edits'
import { initialState, reducer, type AppState } from './store'

function makePhoto(id: string): Photo {
  const edits = defaultEdits()
  return {
    id,
    name: `${id}.jpg`,
    title: id,
    width: 100,
    height: 80,
    rating: 0,
    addedAt: 0,
    thumb: '',
    edits,
    history: [{ label: 'Import', edits: cloneEdits(edits) }],
    historyIndex: 0,
  }
}

function stateWithPhoto(): AppState {
  return reducer(initialState, { type: 'addPhotos', photos: [makePhoto('a')], select: true })
}

describe('store reducer', () => {
  it('adds and selects photos', () => {
    const s = stateWithPhoto()
    expect(s.photos).toHaveLength(1)
    expect(s.selectedId).toBe('a')
  })

  it('commits edits to history and supports undo/redo', () => {
    let s = stateWithPhoto()
    const edited = { ...cloneEdits(s.photos[0].edits), exposure: 1 }
    s = reducer(s, { type: 'setEdits', id: 'a', edits: edited })
    s = reducer(s, { type: 'commit', id: 'a', label: 'Exposure' })
    expect(s.photos[0].history).toHaveLength(2)
    expect(s.photos[0].historyIndex).toBe(1)

    s = reducer(s, { type: 'undo', id: 'a' })
    expect(s.photos[0].edits.exposure).toBe(0)
    expect(s.photos[0].historyIndex).toBe(0)

    s = reducer(s, { type: 'redo', id: 'a' })
    expect(s.photos[0].edits.exposure).toBe(1)
  })

  it('truncates forward history on a new commit after undo', () => {
    let s = stateWithPhoto()
    s = reducer(s, {
      type: 'setEdits',
      id: 'a',
      edits: { ...cloneEdits(s.photos[0].edits), exposure: 1 },
    })
    s = reducer(s, { type: 'commit', id: 'a', label: 'Exposure' })
    s = reducer(s, { type: 'undo', id: 'a' })
    s = reducer(s, {
      type: 'setEdits',
      id: 'a',
      edits: { ...cloneEdits(s.photos[0].edits), contrast: 50 },
    })
    s = reducer(s, { type: 'commit', id: 'a', label: 'Contrast' })
    expect(s.photos[0].history).toHaveLength(2)
    expect(s.photos[0].history[1].label).toBe('Contrast')
    expect(s.photos[0].edits.exposure).toBe(0)
  })

  it('undo at the start of history is a no-op', () => {
    let s = stateWithPhoto()
    s = reducer(s, { type: 'undo', id: 'a' })
    expect(s.photos[0].historyIndex).toBe(0)
  })

  it('history snapshots are isolated from later live edits', () => {
    let s = stateWithPhoto()
    const edited = { ...cloneEdits(s.photos[0].edits), exposure: 1 }
    s = reducer(s, { type: 'setEdits', id: 'a', edits: edited })
    s = reducer(s, { type: 'commit', id: 'a', label: 'Exposure' })
    // Mutating the live edits object must not corrupt the committed snapshot.
    edited.exposure = 5
    expect(s.photos[0].history[1].edits.exposure).toBe(1)
  })

  it('copy/paste transfers develop settings but not crop', () => {
    let s = stateWithPhoto()
    s = reducer(s, { type: 'addPhotos', photos: [makePhoto('b')] })
    const edited = {
      ...cloneEdits(s.photos[0].edits),
      exposure: 2,
      crop: { x: 0, y: 0, w: 0.5, h: 0.5 },
    }
    s = reducer(s, { type: 'setEdits', id: 'a', edits: edited })
    s = reducer(s, { type: 'copySettings' }) // photo 'a' is selected
    s = reducer(s, { type: 'pasteSettings', id: 'b' })
    const b = s.photos[1]
    expect(b.edits.exposure).toBe(2)
    expect(b.edits.crop).toBeNull()
    expect(b.history[b.historyIndex].label).toBe('Paste Settings')
  })

  it('paste without a copied clipboard is a no-op', () => {
    let s = stateWithPhoto()
    const before = s.photos[0]
    s = reducer(s, { type: 'pasteSettings', id: 'a' })
    expect(s.photos[0]).toBe(before)
  })

  it('adds and deletes user presets', () => {
    let s = stateWithPhoto()
    s = reducer(s, {
      type: 'addUserPreset',
      preset: { id: 'u1', name: 'Mine', settings: { contrast: 10 } },
    })
    expect(s.userPresets.some((p) => p.id === 'u1')).toBe(true)
    s = reducer(s, { type: 'deleteUserPreset', id: 'u1' })
    expect(s.userPresets.some((p) => p.id === 'u1')).toBe(false)
  })

  it('resetEdits returns to defaults as a new history entry', () => {
    let s = stateWithPhoto()
    s = reducer(s, {
      type: 'setEdits',
      id: 'a',
      edits: { ...cloneEdits(s.photos[0].edits), exposure: 2 },
    })
    s = reducer(s, { type: 'commit', id: 'a', label: 'Exposure' })
    s = reducer(s, { type: 'resetEdits', id: 'a' })
    expect(s.photos[0].edits.exposure).toBe(0)
    expect(s.photos[0].history).toHaveLength(3)
    expect(s.photos[0].history[2].label).toBe('Reset Settings')
  })
})
