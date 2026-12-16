import type { ReactNode } from 'react'
import type { GpsStatus } from '../../types/location'
import type { PlaceResult } from '../../types/place'
import { CenterTargetIcon, MapPinIcon } from '../Icons'

interface PlaceSuggestionListProps {
  listboxId: string
  query: string
  results: PlaceResult[]
  highlightedIndex: number
  isLoading: boolean
  error: string | null
  hasSearched: boolean
  showUseGpsOption?: boolean
  gpsStatus?: GpsStatus
  onSelectResult: (result: PlaceResult) => void
  onHighlightIndex: (index: number) => void
  onUseGps?: () => void
  dualAssignActions?: {
    onAssignOrigin: (result: PlaceResult) => void
    onAssignDestination: (result: PlaceResult) => void
  }
}

function renderHighlightedText(text: string, rawQuery: string): ReactNode {
  const needle = rawQuery.trim()
  if (needle.length < 2) {
    return text
  }
  const idx = text.toLowerCase().indexOf(needle.toLowerCase())
  if (idx === -1) {
    return text
  }
  const before = text.slice(0, idx)
  const match = text.slice(idx, idx + needle.length)
  const after = text.slice(idx + needle.length)

  return (
    <>
      {before}
      <mark className="raasta-match-highlight">{match}</mark>
      {after}
    </>
  )
}

export function PlaceSuggestionList({
  listboxId,
  query,
  results,
  highlightedIndex,
  isLoading,
  error,
  hasSearched,
  showUseGpsOption = false,
  gpsStatus,
  onSelectResult,
  onHighlightIndex,
  onUseGps,
  dualAssignActions,
}: PlaceSuggestionListProps) {
  const gpsBusy =
    gpsStatus === 'locating' || gpsStatus === 'permission_required'

  return (
    <div
      className="raasta-suggestion-dropdown"
      role="listbox"
      id={listboxId}
      aria-label="Place suggestions"
    >
      {showUseGpsOption && onUseGps && (
        <button
          type="button"
          className="raasta-suggestion-gps-btn"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onUseGps}
          disabled={gpsBusy}
        >
          <CenterTargetIcon className="raasta-icon-xs" />
          <div className="raasta-suggestion-copy">
            <span className="raasta-suggestion-name">
              {gpsBusy ? 'Locating GPS…' : 'Use my current location'}
            </span>
            <span className="raasta-suggestion-addr">
              Use browser GPS coordinates as starting point
            </span>
          </div>
        </button>
      )}

      {isLoading && (
        <div className="raasta-suggestion-state" role="status">
          <span className="raasta-mini-spinner" aria-hidden="true" />
          <span>Searching places in India…</span>
        </div>
      )}

      {!isLoading && error && (
        <div className="raasta-suggestion-error" role="alert">
          {error}
        </div>
      )}

      {!isLoading &&
        !error &&
        results.map((place, index) => {
          const isHighlighted = index === highlightedIndex
          return (
            <div
              key={place.id}
              id={`${listboxId}-opt-${index}`}
              role="option"
              aria-selected={isHighlighted}
              className={`raasta-suggestion-item ${
                isHighlighted ? 'is-highlighted' : ''
              }`}
              onMouseEnter={() => onHighlightIndex(index)}
            >
              <button
                type="button"
                className="raasta-suggestion-select-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onSelectResult(place)}
              >
                <MapPinIcon className="raasta-suggestion-pin" />
                <div className="raasta-suggestion-copy">
                  <span className="raasta-suggestion-name">
                    {renderHighlightedText(place.name, query)}
                  </span>
                  {place.address && (
                    <span className="raasta-suggestion-addr">
                      {renderHighlightedText(place.address, query)}
                    </span>
                  )}
                </div>
              </button>

              {dualAssignActions && (
                <div className="raasta-quick-assign-btns">
                  <button
                    type="button"
                    className="raasta-quick-assign-pill is-origin"
                    title="Set as Starting point"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => dualAssignActions.onAssignOrigin(place)}
                  >
                    Start
                  </button>
                  <button
                    type="button"
                    className="raasta-quick-assign-pill is-dest"
                    title="Set as Destination"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => dualAssignActions.onAssignDestination(place)}
                  >
                    Dest
                  </button>
                </div>
              )}
            </div>
          )
        })}

      {!isLoading &&
        !error &&
        hasSearched &&
        results.length === 0 &&
        query.trim().length >= 3 && (
          <div className="raasta-suggestion-state">
            No places found in India for “{query.trim()}”.
          </div>
        )}
    </div>
  )
}
