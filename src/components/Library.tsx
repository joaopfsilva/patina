import { memo, useState } from 'react'
import { isRawFile } from '../lib/raw/decode'
import { filterPhotos, useApp, useSelectedPhoto } from '../state/store'
import type { CatalogFilter, Photo } from '../types'
import { Histogram } from './Histogram'
import { Panel } from './Panel'
import { StarRating } from './StarRating'

function formatShutter(s: number): string {
  return s >= 1 ? `${s.toFixed(1)}s` : `1/${Math.round(1 / s)}`
}

const GridCell = memo(function GridCell({
  photo,
  selected,
  onSelect,
  onOpen,
  onRate,
}: {
  photo: Photo
  selected: boolean
  onSelect: (id: string) => void
  onOpen: (id: string) => void
  onRate: (id: string, rating: number) => void
}) {
  return (
    <div
      className={`grid-cell ${selected ? 'selected' : ''}`}
      onClick={() => onSelect(photo.id)}
      onDoubleClick={() => onOpen(photo.id)}
    >
      <div className="cell-img">
        <img src={photo.thumb} alt={photo.name} draggable={false} loading="lazy" />
        {isRawFile(photo.name) && <span className="cell-badge">RAW</span>}
      </div>
      <div className="cell-meta">
        <span className="cell-name">{photo.name}</span>
        <StarRating small rating={photo.rating} onChange={(r) => onRate(photo.id, r)} />
      </div>
    </div>
  )
})

const FILTERS: { id: CatalogFilter; label: string }[] = [
  { id: 'all', label: 'All Photographs' },
  { id: 'edited', label: 'Edited' },
  { id: 'rated', label: 'Rated' },
]

export function Library() {
  const { state, dispatch } = useApp()
  const selected = useSelectedPhoto()
  const [thumbSize, setThumbSize] = useState(190)
  const photos = filterPhotos(state.photos, state.filter)

  const counts: Record<CatalogFilter, number> = {
    all: state.photos.length,
    edited: filterPhotos(state.photos, 'edited').length,
    rated: filterPhotos(state.photos, 'rated').length,
  }

  const openInDevelop = (id: string) => {
    dispatch({ type: 'select', id })
    dispatch({ type: 'setModule', module: 'develop' })
  }

  return (
    <div className="library">
      <aside className="side-panel side-left">
        <Panel title="Catalog">
          {FILTERS.map((f) => (
            <div
              key={f.id}
              className={`catalog-item ${state.filter === f.id ? 'active' : ''}`}
              onClick={() => dispatch({ type: 'setFilter', filter: f.id })}
            >
              <span>{f.label}</span>
              <span className="catalog-count">{counts[f.id]}</span>
            </div>
          ))}
        </Panel>
      </aside>

      <main className="center">
        {photos.length === 0 ? (
          <div className="empty-state">
            {state.photos.length === 0
              ? 'No photos yet — click Import… or drop images here'
              : 'No photos match this filter'}
          </div>
        ) : (
          <div
            className="library-grid"
            style={{ ['--cell' as string]: `${thumbSize}px` }}
          >
            {photos.map((p) => (
              <GridCell
                key={p.id}
                photo={p}
                selected={p.id === state.selectedId}
                onSelect={(id) => dispatch({ type: 'select', id })}
                onOpen={openInDevelop}
                onRate={(id, rating) => dispatch({ type: 'setRating', id, rating })}
              />
            ))}
          </div>
        )}
        <div className="library-toolbar">
          <span>
            {photos.length} photo{photos.length === 1 ? '' : 's'}
          </span>
          <span className="toolbar-spacer" />
          <label className="thumb-size">
            Thumbnails
            <input
              type="range"
              min={120}
              max={300}
              value={thumbSize}
              onChange={(e) => setThumbSize(Number(e.target.value))}
            />
          </label>
        </div>
      </main>

      <aside className="side-panel side-right">
        {selected ? (
          <>
            <Panel title="Histogram">
              <Histogram photo={selected} />
            </Panel>
            <Panel title="Metadata">
              <table className="meta-table">
                <tbody>
                  <tr>
                    <td>File</td>
                    <td>{selected.name}</td>
                  </tr>
                  <tr>
                    <td>Title</td>
                    <td>{selected.title}</td>
                  </tr>
                  <tr>
                    <td>Size</td>
                    <td>
                      {selected.width} × {selected.height}
                    </td>
                  </tr>
                  <tr>
                    <td>Megapixels</td>
                    <td>{((selected.width * selected.height) / 1e6).toFixed(1)} MP</td>
                  </tr>
                  {selected.meta?.model && (
                    <tr>
                      <td>Camera</td>
                      <td>
                        {[selected.meta.make, selected.meta.model].filter(Boolean).join(' ')}
                      </td>
                    </tr>
                  )}
                  {selected.meta?.iso ? (
                    <tr>
                      <td>Exposure</td>
                      <td>
                        {selected.meta.shutter ? `${formatShutter(selected.meta.shutter)} · ` : ''}
                        {selected.meta.aperture ? `ƒ/${selected.meta.aperture.toFixed(1)} · ` : ''}
                        ISO {selected.meta.iso}
                      </td>
                    </tr>
                  ) : null}
                  {selected.meta?.focalLen ? (
                    <tr>
                      <td>Focal length</td>
                      <td>{selected.meta.focalLen.toFixed(0)} mm</td>
                    </tr>
                  ) : null}
                  <tr>
                    <td>Edits</td>
                    <td>{selected.history.length - 1}</td>
                  </tr>
                  <tr>
                    <td>Rating</td>
                    <td>
                      <StarRating
                        rating={selected.rating}
                        onChange={(r) =>
                          dispatch({ type: 'setRating', id: selected.id, rating: r })
                        }
                      />
                    </td>
                  </tr>
                </tbody>
              </table>
            </Panel>
          </>
        ) : (
          <div className="empty-state small">No photo selected</div>
        )}
      </aside>
    </div>
  )
}
