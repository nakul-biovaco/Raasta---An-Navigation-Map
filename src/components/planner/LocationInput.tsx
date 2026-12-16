import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { GEOCODING_CONFIG } from '../../config/geocoding'
import { usePlaceSearch } from '../../hooks/usePlaceSearch'
import type { GpsStatus } from '../../types/location'
import type {
  PlaceCoordinates,
  PlaceResult,
  SelectedLocation,
} from '../../types/place'
import { toSelectedLocation } from '../../types/place'
import { CloseIcon } from '../Icons'
import { PlaceSuggestionList } from './PlaceSuggestionList'

interface LocationInputProps {
  id: string
  label: string
  placeholder: string
  icon: ReactNode
  selectedLocation: SelectedLocation | null
  proximity?: PlaceCoordinates | null
  showUseGpsOption?: boolean
  gpsStatus?: GpsStatus
  onSelectLocation: (location: SelectedLocation) => void
  onClearLocation: () => void
  onUseGps?: () => void
}

export function LocationInput({
  id,
  label,
  placeholder,
  icon,
  selectedLocation,
  proximity,
  showUseGpsOption = false,
  gpsStatus,
  onSelectLocation,
  onClearLocation,
  onUseGps,
}: LocationInputProps) {
  const [draftValue, setDraftValue] = useState('')
  const [isEditing, setIsEditing] = useState(false)
  const [isDropdownOpen, setIsDropdownOpen] = useState(false)
  const [highlightedIndex, setHighlightedIndex] = useState(0)

  const containerRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listboxId = `${id}-listbox`

  const inputValue = isEditing ? draftValue : (selectedLocation?.name ?? draftValue)

  const shouldSearch =
    isDropdownOpen &&
    isEditing &&
    inputValue.trim().length >= GEOCODING_CONFIG.minQueryLength

  const { results, isLoading, error, hasSearched, clearResults } =
    usePlaceSearch({
      query: inputValue,
      active: shouldSearch,
      proximity,
    })

  const clampedHighlightIndex =
    results.length === 0
      ? -1
      : highlightedIndex >= 0 && highlightedIndex < results.length
        ? highlightedIndex
        : 0

  useEffect(() => {
    const handleOutside = (event: Event) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('focusin', handleOutside)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('focusin', handleOutside)
    }
  }, [])

  const handleSelectResult = (place: PlaceResult) => {
    const selected = toSelectedLocation(place)
    setDraftValue(selected.name)
    setIsEditing(false)
    setIsDropdownOpen(false)
    clearResults()
    onSelectLocation(selected)
  }

  const handleClear = () => {
    setDraftValue('')
    setIsEditing(false)
    setHighlightedIndex(0)
    clearResults()
    onClearLocation()
    inputRef.current?.focus()
  }

  const handleUseGpsClick = () => {
    setDraftValue('')
    setIsDropdownOpen(false)
    setIsEditing(false)
    clearResults()
    onUseGps?.()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      setIsDropdownOpen(false)
      return
    }

    if (event.key === 'ArrowDown') {
      if (!isDropdownOpen) {
        setIsDropdownOpen(true)
        return
      }
      if (results.length > 0) {
        event.preventDefault()
        setHighlightedIndex((clampedHighlightIndex + 1) % results.length)
      }
      return
    }

    if (event.key === 'ArrowUp') {
      if (results.length > 0) {
        event.preventDefault()
        setHighlightedIndex(
          clampedHighlightIndex <= 0
            ? results.length - 1
            : clampedHighlightIndex - 1,
        )
      }
      return
    }

    if (event.key === 'Enter' && isDropdownOpen && results.length > 0) {
      event.preventDefault()
      const idx = clampedHighlightIndex >= 0 ? clampedHighlightIndex : 0
      handleSelectResult(results[idx])
    }
  }

  const hasTypedText = inputValue.trim().length > 0
  const showSuggestionPanel =
    isDropdownOpen &&
    (showUseGpsOption ||
      isLoading ||
      Boolean(error) ||
      results.length > 0 ||
      (hasSearched &&
        inputValue.trim().length >= GEOCODING_CONFIG.minQueryLength))

  useEffect(() => {
    if (
      !showSuggestionPanel ||
      typeof window === 'undefined' ||
      window.innerWidth >= 768
    ) {
      return
    }
    const timer = window.setTimeout(() => {
      const el = containerRef.current
      const scrollParent = el?.closest('.raasta-sidebar-scroll')
      if (el && scrollParent) {
        const delta =
          el.getBoundingClientRect().top -
          scrollParent.getBoundingClientRect().top
        if (Math.abs(delta - 8) > 4) {
          scrollParent.scrollBy({ top: delta - 8, behavior: 'smooth' })
        }
      }
    }, 60)
    return () => window.clearTimeout(timer)
  }, [showSuggestionPanel, results.length])

  const activeDescendant =
    clampedHighlightIndex >= 0
      ? `${listboxId}-opt-${clampedHighlightIndex}`
      : undefined

  return (
    <div
      ref={containerRef}
      className={`raasta-location-combobox ${
        isDropdownOpen ? 'is-focused' : ''
      }`}
    >
      <div
        className={`raasta-location-field ${
          selectedLocation ? 'is-selected' : ''
        }`}
      >
        <span className="raasta-location-icon" aria-hidden="true">
          {icon}
        </span>

        <div className="raasta-location-input-wrap">
          <label htmlFor={id} className="raasta-location-label">
            {label}
          </label>
          <input
            ref={inputRef}
            id={id}
            type="text"
            className="raasta-location-input"
            placeholder={placeholder}
            value={inputValue}
            autoComplete="off"
            role="combobox"
            aria-expanded={showSuggestionPanel}
            aria-controls={listboxId}
            aria-activedescendant={activeDescendant}
            aria-autocomplete="list"
            onFocus={() => setIsDropdownOpen(true)}
            onChange={(event) => {
              const next = event.target.value
              setDraftValue(next)
              setIsEditing(true)
              setHighlightedIndex(0)
              setIsDropdownOpen(true)
              if (selectedLocation && next !== selectedLocation.name) {
                onClearLocation()
              }
            }}
            onKeyDown={handleKeyDown}
          />
          {selectedLocation && !isEditing && selectedLocation.address && (
            <span className="raasta-location-selected-addr">
              {selectedLocation.address}
            </span>
          )}
        </div>

        {(hasTypedText || selectedLocation) && (
          <button
            type="button"
            className="raasta-input-clear-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleClear}
            aria-label={`Clear ${label}`}
            title={`Clear ${label}`}
          >
            <CloseIcon className="raasta-icon-xs" />
          </button>
        )}
      </div>

      {!isDropdownOpen &&
        !selectedLocation &&
        inputValue.trim().length >= GEOCODING_CONFIG.minQueryLength && (
          <p className="raasta-location-hint">
            Choose a result from suggestions to confirm this location.
          </p>
        )}

      {showSuggestionPanel && (
        <PlaceSuggestionList
          listboxId={listboxId}
          query={inputValue}
          results={results}
          highlightedIndex={clampedHighlightIndex}
          isLoading={isLoading}
          error={error}
          hasSearched={hasSearched}
          showUseGpsOption={showUseGpsOption}
          gpsStatus={gpsStatus}
          onSelectResult={handleSelectResult}
          onHighlightIndex={setHighlightedIndex}
          onUseGps={handleUseGpsClick}
        />
      )}
    </div>
  )
}
