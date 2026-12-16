import type { SelectedLocation } from '../../types/place'
import { CloseIcon } from '../Icons'

interface SelectedLocationCardProps {
  origin: SelectedLocation | null
  destination: SelectedLocation | null
  onClearOrigin: () => void
  onClearDestination: () => void
}

export function SelectedLocationCard({
  origin,
  destination,
  onClearOrigin,
  onClearDestination,
}: SelectedLocationCardProps) {
  if (!origin && !destination) {
    return null
  }

  return (
    <div
      className="raasta-selected-summary"
      aria-label="Selected route locations"
    >
      {origin && (
        <div className="raasta-selected-row">
          <span
            className="raasta-selected-badge is-origin"
            aria-hidden="true"
          >
            A
          </span>
          <div className="raasta-selected-copy">
            <span className="raasta-selected-name">{origin.name}</span>
            <span className="raasta-selected-addr">{origin.address}</span>
          </div>
          <button
            type="button"
            className="raasta-selected-remove"
            onClick={onClearOrigin}
            aria-label="Remove starting point"
          >
            <CloseIcon className="raasta-icon-xs" />
          </button>
        </div>
      )}

      {destination && (
        <div className="raasta-selected-row">
          <span
            className="raasta-selected-badge is-destination"
            aria-hidden="true"
          >
            B
          </span>
          <div className="raasta-selected-copy">
            <span className="raasta-selected-name">{destination.name}</span>
            <span className="raasta-selected-addr">{destination.address}</span>
          </div>
          <button
            type="button"
            className="raasta-selected-remove"
            onClick={onClearDestination}
            aria-label="Remove destination"
          >
            <CloseIcon className="raasta-icon-xs" />
          </button>
        </div>
      )}
    </div>
  )
}
