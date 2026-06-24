import { useRef, useState } from 'react'
import type { EditState } from '../types'
import { parseCube } from '../lib/lut'
import { addLut, listLuts } from '../lib/lutStore'

interface ProfilePanelProps {
  edits: EditState
  onChange: (edits: EditState) => void
  onCommit: (label: string) => void
  onNotify: (message: string, kind?: 'info' | 'error') => void
}

/**
 * Profile / film-simulation picker: a neutral default plus any imported `.cube`
 * 3D LUTs. Bring-your-own-LUT — point it at a Fuji film-sim or any creative cube.
 * LUTs live in `lutStore` (session-scoped); `EditState.profile` holds the id.
 */
export function ProfilePanel({ edits, onChange, onCommit, onNotify }: ProfilePanelProps) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [, setTick] = useState(0)
  const luts = listLuts()

  const select = (id: string | undefined) => {
    onChange({ ...edits, profile: id })
    onCommit(id ? 'Profile' : 'No Profile')
  }

  const importCube = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    const file = files[0]
    try {
      const lut = parseCube(await file.text())
      const name = file.name.replace(/\.cube$/i, '')
      const id = addLut(name, lut)
      setTick((t) => t + 1)
      onChange({ ...edits, profile: id })
      onCommit('Profile')
      onNotify(`Loaded LUT ${name} (${lut.size}³)`)
    } catch (e) {
      onNotify(`Couldn't load .cube: ${(e as Error).message}`, 'error')
    }
  }

  return (
    <>
      <div className="profile-list">
        <div
          className={`profile-item ${!edits.profile ? 'active' : ''}`}
          onClick={() => select(undefined)}
        >
          None
        </div>
        {luts.map((l) => (
          <div
            key={l.id}
            className={`profile-item ${edits.profile === l.id ? 'active' : ''}`}
            onClick={() => select(l.id)}
          >
            <span className="profile-name">{l.name}</span>
            <span className="profile-size">{l.lut.size}³</span>
          </div>
        ))}
      </div>
      <button className="btn profile-import" onClick={() => fileRef.current?.click()}>
        Import .cube…
      </button>
      <input
        ref={fileRef}
        type="file"
        accept=".cube"
        hidden
        onChange={(e) => {
          void importCube(e.target.files)
          e.target.value = ''
        }}
      />
      <div className="profile-note">
        3D LUT applied after base tone — bring your own film-sim or creative cube.
      </div>
    </>
  )
}
