import { memo, useEffect, useRef } from 'react'
import type { Photo } from '../types'

interface FilmstripProps {
  photos: Photo[]
  selectedId: string | null
  onSelect: (id: string) => void
  onOpen: (id: string) => void
}

const FilmstripItem = memo(function FilmstripItem({
  photo,
  selected,
  onSelect,
  onOpen,
}: {
  photo: Photo
  selected: boolean
  onSelect: (id: string) => void
  onOpen: (id: string) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (selected) {
      ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
    }
  }, [selected])
  return (
    <div
      ref={ref}
      className={`strip-item ${selected ? 'selected' : ''}`}
      title={photo.name}
      onClick={() => onSelect(photo.id)}
      onDoubleClick={() => onOpen(photo.id)}
    >
      <img src={photo.thumb} alt={photo.name} draggable={false} />
      {photo.rating > 0 && <span className="strip-rating">{'★'.repeat(photo.rating)}</span>}
    </div>
  )
})

export function Filmstrip({ photos, selectedId, onSelect, onOpen }: FilmstripProps) {
  return (
    <div className="filmstrip">
      {photos.map((p) => (
        <FilmstripItem
          key={p.id}
          photo={p}
          selected={p.id === selectedId}
          onSelect={onSelect}
          onOpen={onOpen}
        />
      ))}
    </div>
  )
}
