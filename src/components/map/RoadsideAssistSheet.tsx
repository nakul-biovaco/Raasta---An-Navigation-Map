import type {
  RoadsidePoiCategory,
  RoadsidePoiItem,
  CorridorPoiResponse,
} from '@raasta/shared-types'
import { CloseIcon } from '../Icons'

interface RoadsideAssistSheetProps {
  category: RoadsidePoiCategory
  poiResult: CorridorPoiResponse | null
  selectedPoiId: string | null
  isLoading: boolean
  error: string | null
  hasActiveDestination: boolean
  isRouting: boolean
  isUnderTbt?: boolean
  onSelectPoi: (poi: RoadsidePoiItem) => void
  onRouteViaStop: (poi: RoadsidePoiItem) => void
  onRideDirect: (poi: RoadsidePoiItem) => void
  onClose: () => void
}

function formatDistanceLabel(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`
  return `${Math.max(50, Math.round(meters / 50) * 50)} m`
}

export function RoadsideAssistSheet({
  category,
  poiResult,
  selectedPoiId,
  isLoading,
  error,
  hasActiveDestination,
  isRouting,
  isUnderTbt = false,
  onSelectPoi,
  onRouteViaStop,
  onRideDirect,
  onClose,
}: RoadsideAssistSheetProps) {
  const isFuel = category === 'fuel'
  const title = isFuel ? 'Nearby Petrol Pumps' : 'Nearby Hospitals'
  const items = poiResult?.items ?? []
  const focused =
    items.find((i) => i.id === selectedPoiId) ??
    poiResult?.nearestAhead ??
    poiResult?.nearestOverall ??
    null

  return (
    <section
      className={`raasta-poi-sheet ${isFuel ? 'is-fuel' : 'is-hospital'} ${
        isUnderTbt ? 'is-under-tbt' : ''
      }`}
      aria-label={title}
    >
      <header className="raasta-poi-head">
        <div className="raasta-poi-title-wrap">
          <span className="raasta-poi-badge" aria-hidden="true">
            {isFuel ? '⛽' : '+'}
          </span>
          <div>
            <h4>{title}</h4>
            <span>
              {isLoading
                ? 'Scanning road corridor…'
                : items.length > 0
                  ? `${items.length} real OSM places found`
                  : 'OpenStreetMap corridor check'}
            </span>
          </div>
        </div>

        <button
          type="button"
          className="raasta-poi-close"
          onClick={onClose}
          aria-label={`Close ${title}`}
        >
          <CloseIcon className="raasta-icon-xs" />
        </button>
      </header>

      {isLoading ? (
        <div className="raasta-poi-state">
          Checking nearest {isFuel ? 'fuel stations' : 'hospitals'} ahead on your route…
        </div>
      ) : error ? (
        <div className="raasta-poi-state is-err">{error}</div>
      ) : items.length === 0 ? (
        <div className="raasta-poi-state">
          No mapped {isFuel ? 'petrol pumps' : 'hospitals'} found within range on OpenStreetMap.
        </div>
      ) : (
        <>
          {focused && (
            <div className="raasta-poi-hero">
              <div className="raasta-poi-hero-top">
                <div>
                  <span className="raasta-poi-nearest-tag">
                    {focused.isAheadOnRoute ? 'AHEAD ON ROAD' : 'NEARBY'}
                  </span>
                  <strong className="raasta-poi-hero-name">{focused.name}</strong>
                  {focused.brand && (
                    <span className="raasta-poi-brand">{focused.brand}</span>
                  )}
                </div>

                <div className="raasta-poi-dist-box">
                  <strong>{formatDistanceLabel(focused.distanceFromCurrentMeters)}</strong>
                  <span>{focused.etaMinutes} min</span>
                </div>
              </div>

              <div className="raasta-poi-hero-sub">
                {focused.detourMeters !== null
                  ? focused.detourMeters <= 120
                    ? 'Directly on route'
                    : `${formatDistanceLabel(focused.detourMeters)} off route`
                  : 'Calculated from current location'}
                {focused.address ? ` · ${focused.address}` : ''}
              </div>

              <div className="raasta-poi-cta-row">
                {hasActiveDestination && (
                  <button
                    type="button"
                    disabled={isRouting}
                    className="raasta-poi-primary-btn"
                    onClick={() => onRouteViaStop(focused)}
                  >
                    {isRouting
                      ? 'Updating route…'
                      : isFuel
                        ? 'Refuel First & Continue'
                        : 'Stop Here First & Continue'}
                  </button>
                )}

                <button
                  type="button"
                  disabled={isRouting}
                  className={
                    hasActiveDestination
                      ? 'raasta-poi-secondary-btn'
                      : 'raasta-poi-primary-btn'
                  }
                  onClick={() => onRideDirect(focused)}
                >
                  {isFuel ? 'Ride Straight to Pump' : 'Go Direct to Hospital'}
                </button>
              </div>
            </div>
          )}

          <ul className="raasta-poi-list">
            {items.slice(0, 6).map((poi) => {
              const isSelected = focused?.id === poi.id
              return (
                <li key={poi.id}>
                  <button
                    type="button"
                    className={`raasta-poi-row-btn ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => onSelectPoi(poi)}
                  >
                    <div className="raasta-poi-row-left">
                      <strong>{poi.name}</strong>
                      <span>
                        {poi.isAheadOnRoute ? 'Ahead on route' : 'Off-route nearby'}
                        {poi.detourMeters !== null && poi.detourMeters > 120
                          ? ` · +${formatDistanceLabel(poi.detourMeters)} detour`
                          : ''}
                      </span>
                    </div>
                    <div className="raasta-poi-row-right">
                      <strong>{formatDistanceLabel(poi.distanceFromCurrentMeters)}</strong>
                      <span>{poi.etaMinutes} min</span>
                    </div>
                  </button>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </section>
  )
}
