interface StarRatingProps {
  rating: number
  onChange?: (rating: number) => void
  small?: boolean
}

export function StarRating({ rating, onChange, small }: StarRatingProps) {
  return (
    <span className={`stars ${small ? 'stars-small' : ''}`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <span
          key={n}
          className={`star ${n <= rating ? 'filled' : ''} ${onChange ? 'clickable' : ''}`}
          onClick={
            onChange
              ? (e) => {
                  e.stopPropagation()
                  onChange(n === rating ? 0 : n)
                }
              : undefined
          }
        >
          ★
        </span>
      ))}
    </span>
  )
}
