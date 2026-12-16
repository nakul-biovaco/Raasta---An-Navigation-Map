import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type {
  CorridorTrafficResponse,
  FlyoverGuidanceEvent,
  RoutePreferenceMode,
} from '@raasta/shared-types'
import { GEOCODING_CONFIG } from '../../config/geocoding'
import type { SupportedRouteVehicle, UseRouteCalculationResult } from '../../hooks/useRouteCalculation'
import type { NavigationMode } from '../../hooks/useVehiclePlayback'
import type { CorridorDownloadProgress } from '../../services/corridorOfflineDb'
import { usePlaceSearch } from '../../hooks/usePlaceSearch'
import type { GpsStatus } from '../../types/location'
import type {
  PlaceCoordinates,
  PlaceResult,
  SelectedLocation,
} from '../../types/place'
import { toSelectedLocation } from '../../types/place'
import {
  AlertIcon,
  ChevronIcon,
  CloseIcon,
  MapPinIcon,
  SearchIcon,
  SlidersIcon,
} from '../Icons'
import { LocationInput } from './LocationInput'
import { PlaceSuggestionList } from './PlaceSuggestionList'
import { RouteSummaryCard } from './RouteSummaryCard'
import { SwapLocationsButton } from './SwapLocationsButton'

const VEHICLE_MODES: Array<{
  id: SupportedRouteVehicle
  label: string
  fullLabel: string
}> = [
  { id: 'car', label: 'Car', fullLabel: 'Car' },
  { id: 'motorcycle', label: 'Moto', fullLabel: 'Motorcycle' },
  { id: 'bicycle', label: 'Cycle', fullLabel: 'Bicycle' },
  { id: 'truck', label: 'Truck', fullLabel: 'Truck' },
]

const PREFERENCE_MODES: Array<{
  id: RoutePreferenceMode
  label: string
  hint: string
}> = [
  { id: 'balanced', label: 'Balanced', hint: 'Smart mix of distance & speed' },
  { id: 'fastest', label: 'Fastest', hint: 'Prioritize fastest NH & expressways' },
  { id: 'shortest', label: 'Shortest', hint: 'Minimize total road km' },
  { id: 'scenic', label: 'Scenic', hint: 'Prefer regional & town roads' },
]

function describeBias(bias: number): string {
  if (bias <= 15) return 'Pure Shortest km'
  if (bias <= 40) return 'Distance-biased'
  if (bias <= 65) return 'Balanced mix'
  if (bias <= 85) return 'Speed-biased'
  return 'Fastest Highway'
}

interface RoutePlannerProps {
  origin: SelectedLocation | null
  destination: SelectedLocation | null
  gpsProximity: PlaceCoordinates | null
  gpsStatus: GpsStatus
  routeControl: UseRouteCalculationResult
  navigationMode: NavigationMode
  corridorProgress: CorridorDownloadProgress
  traffic: CorridorTrafficResponse | null
  focusedFlyoverId?: string | null
  onInspectFlyover?: (flyover: FlyoverGuidanceEvent) => void
  onStartLiveNavigation: () => void
  onStartRoadPreview: () => void
  onSelectOrigin: (location: SelectedLocation) => void
  onSelectDestination: (location: SelectedLocation) => void
  onClearOrigin: () => void
  onClearDestination: () => void
  onSwapLocations: () => void
  onUseGpsAsOrigin: () => void
}

export function RoutePlanner({
  origin,
  destination,
  gpsProximity,
  gpsStatus,
  routeControl,
  navigationMode,
  corridorProgress,
  traffic,
  focusedFlyoverId = null,
  onInspectFlyover,
  onStartLiveNavigation,
  onStartRoadPreview,
  onSelectOrigin,
  onSelectDestination,
  onClearOrigin,
  onClearDestination,
  onSwapLocations,
  onUseGpsAsOrigin,
}: RoutePlannerProps) {
  const {
    vehicleType,
    setVehicleType,
    supportedVehicles,
    preferences,
    selectPreferenceMode,
    setTimeVsDistanceBias,
    toggleAvoidTolls,
    toggleAvoidHighways,
    route,
    routeOptions,
    selectedRouteIndex,
    selectRouteIndex,
    isCalculating: isCalculatingRoute,
    routeError,
    calculateActiveRoute: onFindRoutes,
    clearRoute: onClearRoute,
    dismissRouteError: onDismissRouteError,
  } = routeControl
  const [quickQuery, setQuickQuery] = useState('')
  const [isQuickOpen, setIsQuickOpen] = useState(false)
  const [highlightedIndex, setHighlightedIndex] = useState(0)
  const [isCustomizeOpen, setIsCustomizeOpen] = useState(false)
  const quickSearchRef = useRef<HTMLDivElement | null>(null)
  const quickListboxId = 'raasta-quick-search-listbox'

  const quickSearchActive =
    isQuickOpen && quickQuery.trim().length >= GEOCODING_CONFIG.minQueryLength

  const {
    results: quickResults,
    isLoading: isQuickLoading,
    error: quickError,
    hasSearched: quickHasSearched,
    clearResults: clearQuickResults,
  } = usePlaceSearch({
    query: quickQuery,
    active: quickSearchActive,
    proximity: gpsProximity,
  })

  const clampedHighlightIndex =
    quickResults.length === 0
      ? -1
      : highlightedIndex >= 0 && highlightedIndex < quickResults.length
        ? highlightedIndex
        : 0

  useEffect(() => {
    const handleOutside = (event: Event) => {
      if (
        quickSearchRef.current &&
        !quickSearchRef.current.contains(event.target as Node)
      ) {
        setIsQuickOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('focusin', handleOutside)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('focusin', handleOutside)
    }
  }, [])

  const assignQuickResult = (
    place: PlaceResult,
    target: 'auto' | 'origin' | 'destination',
  ) => {
    const selected = toSelectedLocation(place)
    const resolveToDest =
      target === 'destination' || (target === 'auto' && origin !== null)
    if (resolveToDest) {
      onSelectDestination(selected)
    } else {
      onSelectOrigin(selected)
    }
    setQuickQuery(selected.name)
    setIsQuickOpen(false)
    clearQuickResults()
  }

  const handleQuickKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      setIsQuickOpen(false)
      return
    }
    if (event.key === 'ArrowDown' && quickResults.length > 0) {
      event.preventDefault()
      setHighlightedIndex((clampedHighlightIndex + 1) % quickResults.length)
      return
    }
    if (event.key === 'ArrowUp' && quickResults.length > 0) {
      event.preventDefault()
      setHighlightedIndex(
        clampedHighlightIndex <= 0
          ? quickResults.length - 1
          : clampedHighlightIndex - 1,
      )
      return
    }
    if (event.key === 'Enter' && isQuickOpen && quickResults.length > 0) {
      event.preventDefault()
      const idx = clampedHighlightIndex >= 0 ? clampedHighlightIndex : 0
      assignQuickResult(quickResults[idx], 'auto')
    }
  }

  const showQuickDropdown =
    isQuickOpen &&
    (isQuickLoading ||
      Boolean(quickError) ||
      quickResults.length > 0 ||
      (quickHasSearched &&
        quickQuery.trim().length >= GEOCODING_CONFIG.minQueryLength))

  const hasAnySelection = origin !== null || destination !== null

  return (
    <section
      className="raasta-planner-root"
      aria-labelledby="raasta-planner-heading"
    >
      <div
        ref={quickSearchRef}
        className={`raasta-location-combobox ${isQuickOpen ? 'is-focused' : ''}`}
      >
        <div className="raasta-search-field is-live">
          <SearchIcon className="raasta-search-icon" />
          <input
            type="search"
            className="raasta-search-input is-live"
            placeholder="Quick search anywhere in India…"
            value={quickQuery}
            autoComplete="off"
            role="combobox"
            aria-expanded={showQuickDropdown}
            aria-controls={quickListboxId}
            aria-label="Search India locations"
            onFocus={() => setIsQuickOpen(true)}
            onChange={(e) => {
              setQuickQuery(e.target.value)
              setHighlightedIndex(0)
              setIsQuickOpen(true)
            }}
            onKeyDown={handleQuickKeyDown}
          />
          {quickQuery.length > 0 && (
            <button
              type="button"
              className="raasta-input-clear-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setQuickQuery('')
                setHighlightedIndex(0)
                clearQuickResults()
              }}
              aria-label="Clear quick search"
            >
              <CloseIcon className="raasta-icon-xs" />
            </button>
          )}
        </div>

        {showQuickDropdown && (
          <PlaceSuggestionList
            listboxId={quickListboxId}
            query={quickQuery}
            results={quickResults}
            highlightedIndex={clampedHighlightIndex}
            isLoading={isQuickLoading}
            error={quickError}
            hasSearched={quickHasSearched}
            onSelectResult={(place) => assignQuickResult(place, 'auto')}
            onHighlightIndex={setHighlightedIndex}
            dualAssignActions={{
              onAssignOrigin: (place) => assignQuickResult(place, 'origin'),
              onAssignDestination: (place) =>
                assignQuickResult(place, 'destination'),
            }}
          />
        )}
      </div>

      <div className="raasta-vehicle-mode-bar">
        <h2 id="raasta-planner-heading" className="raasta-sr-only">
          Route planner
        </h2>
        <div
          className="raasta-vehicle-mode-group is-segmented"
          role="radiogroup"
          aria-label="Vehicle mode"
        >
          {VEHICLE_MODES.map((mode) => {
            const isSupported = supportedVehicles.includes(mode.id)
            const isSelected = vehicleType === mode.id
            return (
              <button
                key={mode.id}
                type="button"
                role="radio"
                aria-checked={isSelected}
                disabled={!isSupported || isCalculatingRoute}
                title={
                  isSupported
                    ? `Route as ${mode.fullLabel}`
                    : `${mode.fullLabel} is unavailable`
                }
                className={`raasta-vehicle-mode-btn ${isSelected ? 'is-selected' : ''}`}
                onClick={() => setVehicleType(mode.id)}
              >
                {mode.label}
              </button>
            )
          })}
        </div>
      </div>

      <div className="raasta-route-inputs-stack">
        <LocationInput
          id="raasta-origin-input"
          label="From"
          placeholder="Starting point"
          icon={<span className="raasta-origin-marker" />}
          selectedLocation={origin}
          proximity={gpsProximity}
          showUseGpsOption
          gpsStatus={gpsStatus}
          onSelectLocation={onSelectOrigin}
          onClearLocation={onClearOrigin}
          onUseGps={onUseGpsAsOrigin}
        />

        <SwapLocationsButton
          disabled={!hasAnySelection}
          onSwap={onSwapLocations}
        />

        <LocationInput
          id="raasta-destination-input"
          label="To"
          placeholder="Choose destination"
          icon={<MapPinIcon className="raasta-icon-sm raasta-dest-pin-icon" />}
          selectedLocation={destination}
          proximity={gpsProximity}
          onSelectLocation={onSelectDestination}
          onClearLocation={onClearDestination}
        />
      </div>

      <div className="raasta-preferences-clean">
        <div className="raasta-preferences-top">
          <div
            className="raasta-pref-preset-row"
            role="radiogroup"
            aria-label="Routing strategy"
          >
            {PREFERENCE_MODES.map((preset) => {
              const active = preferences.mode === preset.id
              return (
                <button
                  key={preset.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  title={preset.hint}
                  className={`raasta-pref-pill ${active ? 'is-selected' : ''}`}
                  onClick={() => selectPreferenceMode(preset.id)}
                >
                  {preset.label}
                </button>
              )
            })}
          </div>

          <button
            type="button"
            className={`raasta-tune-btn ${isCustomizeOpen ? 'is-open' : ''}`}
            onClick={() => setIsCustomizeOpen((prev) => !prev)}
            aria-expanded={isCustomizeOpen}
            title="Fine-tune speed vs distance, tolls, and expressways"
          >
            <SlidersIcon className="raasta-icon-xs" />
            <span>Options</span>
            <ChevronIcon className="raasta-icon-xs" rotated={isCustomizeOpen} />
          </button>
        </div>

        {isCustomizeOpen && (
          <div className="raasta-customize-drawer">
            <div className="raasta-bias-slider-wrap">
              <div className="raasta-bias-slider-labels">
                <span>Short km</span>
                <span>{describeBias(preferences.timeVsDistanceBias)}</span>
                <span>Fast Hwy</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={preferences.timeVsDistanceBias}
                aria-label="Dynamic balance between shortest distance and fastest highway travel"
                className="raasta-bias-slider"
                onChange={(e) => setTimeVsDistanceBias(Number(e.target.value))}
              />
            </div>

            <div className="raasta-avoid-toggles">
              <button
                type="button"
                role="switch"
                aria-checked={preferences.avoidTolls}
                className={`raasta-avoid-chip ${preferences.avoidTolls ? 'is-active' : ''}`}
                onClick={toggleAvoidTolls}
              >
                Avoid Tolls
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={preferences.avoidHighways}
                className={`raasta-avoid-chip ${preferences.avoidHighways ? 'is-active' : ''}`}
                onClick={toggleAvoidHighways}
              >
                Avoid Expressways
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="raasta-planner-action">
        <button
          type="button"
          className="raasta-primary-btn"
          disabled={!origin || !destination || isCalculatingRoute}
          aria-busy={isCalculatingRoute}
          onClick={onFindRoutes}
        >
          {isCalculatingRoute && (
            <span className="raasta-btn-spinner" aria-hidden="true" />
          )}
          <span>
            {isCalculatingRoute ? 'Calculating route…' : 'Find Routes'}
          </span>
        </button>

        {!route && !routeError && (!origin || !destination) && (
          <p className="raasta-upcoming-note">
            Select starting point and destination to calculate road routes.
          </p>
        )}

        {routeError && (
          <div className="raasta-route-error-alert" role="alert">
            <AlertIcon className="raasta-icon-sm raasta-route-error-icon" />
            <span className="raasta-route-error-text">{routeError}</span>
            <button
              type="button"
              className="raasta-selected-remove"
              onClick={onDismissRouteError}
              aria-label="Dismiss route error"
            >
              <CloseIcon className="raasta-icon-xs" />
            </button>
          </div>
        )}

        {routeOptions.length > 0 && (
          <>
            {corridorProgress.totalCount > 0 && (
              <div className="raasta-corridor-cache-pill" role="status">
                <span
                  className={`raasta-corridor-dot ${
                    corridorProgress.status === 'ready' ? 'is-ready' : 'is-syncing'
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {corridorProgress.status === 'ready'
                    ? `Corridor offline (${corridorProgress.downloadedCount} tiles · ${(corridorProgress.cachedBytes / (1024 * 1024)).toFixed(1)} MB) · auto-clears after trip`
                    : `Caching offline A→B map ${corridorProgress.downloadedCount}/${corridorProgress.totalCount} tiles…`}
                </span>
              </div>
            )}
            <RouteSummaryCard
              routeOptions={routeOptions}
              selectedRouteIndex={selectedRouteIndex}
              vehicleType={vehicleType}
              navigationMode={navigationMode}
              traffic={traffic}
              focusedFlyoverId={focusedFlyoverId}
              onInspectFlyover={onInspectFlyover}
              onSelectRouteIndex={selectRouteIndex}
              onStartLiveNavigation={onStartLiveNavigation}
              onStartRoadPreview={onStartRoadPreview}
              onClearRoute={onClearRoute}
            />
          </>
        )}
      </div>
    </section>
  )
}
