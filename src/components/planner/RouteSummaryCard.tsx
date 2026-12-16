import { useState } from 'react'
import type {
  CorridorTrafficResponse,
  FlyoverGuidanceEvent,
  RoutePreferenceMode,
  RouteResponse,
} from '@raasta/shared-types'
import type { SupportedRouteVehicle } from '../../hooks/useRouteCalculation'
import type { NavigationMode } from '../../hooks/useVehiclePlayback'
import { AlertIcon, CloseIcon, RouteNavIcon } from '../Icons'

interface RouteSummaryCardProps {
  routeOptions: RouteResponse[]
  selectedRouteIndex: number
  vehicleType: SupportedRouteVehicle
  navigationMode: NavigationMode
  traffic?: CorridorTrafficResponse | null
  focusedFlyoverId?: string | null
  onInspectFlyover?: (flyover: FlyoverGuidanceEvent) => void
  onSelectRouteIndex: (index: number) => void
  onStartLiveNavigation: () => void
  onStartRoadPreview: () => void
  onClearRoute: () => void
}

const VEHICLE_LABELS: Record<SupportedRouteVehicle, string> = {
  car: 'Car',
  motorcycle: 'Motorcycle',
  truck: 'Truck',
  bicycle: 'Bicycle',
}

const MODE_LABELS: Record<RoutePreferenceMode, string> = {
  fastest: 'Fastest',
  shortest: 'Shortest',
  balanced: 'Balanced',
  scenic: 'Local / Scenic',
}

function formatDistanceKm(distanceMeters: number): string {
  const km = distanceMeters / 1000
  return km < 1 ? `${km.toFixed(2)} km` : `${km.toFixed(1)} km`
}

function formatDurationHrMin(durationSeconds: number): string {
  const totalMinutes = Math.max(1, Math.round(durationSeconds / 60))
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours === 0) {
    return `${minutes} min`
  }
  return `${hours} hr ${minutes} min`
}

function formatDeltaBadge(
  option: RouteResponse,
  baseline: RouteResponse,
  idx: number,
): string | null {
  if (idx === 0) return 'Recommended'
  const distDiffKm = (option.distanceMeters - baseline.distanceMeters) / 1000
  const timeDiffMin = Math.round(
    (option.durationSeconds - baseline.durationSeconds) / 60,
  )

  if (!option.tollInfo?.hasTolls && baseline.tollInfo?.hasTolls) {
    return 'Toll-free option'
  }
  if (distDiffKm <= -0.5) {
    return `${distDiffKm.toFixed(1)} km shorter`
  }
  if (timeDiffMin <= -2) {
    return `${Math.abs(timeDiffMin)} min faster`
  }
  if (timeDiffMin > 0) {
    return `+${timeDiffMin} min • ${distDiffKm >= 0 ? '+' : ''}${distDiffKm.toFixed(1)} km`
  }
  return 'Alt corridor'
}

export function RouteSummaryCard({
  routeOptions,
  selectedRouteIndex,
  vehicleType,
  navigationMode,
  traffic = null,
  focusedFlyoverId = null,
  onInspectFlyover,
  onSelectRouteIndex,
  onStartLiveNavigation,
  onStartRoadPreview,
  onClearRoute,
}: RouteSummaryCardProps) {
  const [flyoverListExpanded, setFlyoverListExpanded] = useState(false)

  if (routeOptions.length === 0) return null

  const baseline = routeOptions[0]!
  const activeRoute = routeOptions[selectedRouteIndex] ?? baseline
  const flyoverList = activeRoute.flyoverAdvisories ?? []
  const skipFlyoverCount = flyoverList.filter(
    (f) => f.action === 'keep_side_road' || f.action === 'keep_surface_road',
  ).length
  const takeFlyoverCount = flyoverList.length - skipFlyoverCount

  return (
    <div
      className="raasta-route-summary-card"
      role="region"
      aria-label="Calculated road route options"
    >
      <div className="raasta-route-summary-top">
        <span className="raasta-route-summary-title">
          {routeOptions.length} {VEHICLE_LABELS[vehicleType]} Routes
        </span>

        <button
          type="button"
          className="raasta-selected-remove"
          onClick={onClearRoute}
          aria-label="Clear calculated routes"
          title="Clear routes from map"
        >
          <CloseIcon className="raasta-icon-xs" />
        </button>
      </div>

      {traffic && (
        <div className={`raasta-route-traffic-strip is-${traffic.overallLevel}`}>
          <span className="raasta-route-traffic-dot" aria-hidden="true" />
          <span>Traffic: {traffic.headline}</span>
        </div>
      )}

      <div
        className="raasta-route-options-list"
        role="listbox"
        aria-label="Selectable road route corridors"
      >
        {routeOptions.map((option, idx) => {
          const isSelected = idx === selectedRouteIndex
          const durationLabel = formatDurationHrMin(option.durationSeconds)
          const distanceLabel = formatDistanceKm(option.distanceMeters)
          const modeKey =
            option.metadata.appliedPreferences?.mode ?? 'fastest'
          const optionLabel = option.summaryLabel ?? MODE_LABELS[modeKey]
          const deltaText = formatDeltaBadge(option, baseline, idx)
          const statusTag =
            idx === 0
              ? 'Best'
              : option.tollInfo && !option.tollInfo.hasTolls && baseline.tollInfo?.hasTolls
                ? 'Toll-free'
                : deltaText

          return (
            <button
              key={option.routeId}
              type="button"
              role="option"
              aria-selected={isSelected}
              className={`raasta-route-option-btn ${isSelected ? 'is-selected' : ''}`}
              onClick={() => onSelectRouteIndex(idx)}
            >
              <div className="raasta-route-option-metrics">
                <div className="raasta-route-primary-stat">
                  <strong className="raasta-route-option-time">
                    {durationLabel}
                  </strong>
                  <span className="raasta-route-option-dist">
                    {distanceLabel}
                  </span>
                </div>

                {statusTag && (
                  <span
                    className={`raasta-route-tag ${
                      idx === 0
                        ? 'is-best'
                        : statusTag === 'Toll-free'
                          ? 'is-tollfree'
                          : ''
                    }`}
                  >
                    {statusTag}
                  </span>
                )}
              </div>

              <div className="raasta-route-option-via">
                <span className="raasta-route-corridor-kind">{optionLabel}</span>
                {option.viaSummary ? ` · ${option.viaSummary}` : ''}
                {option.tollInfo?.hasTolls ? ' · Tolls' : ''}
                {(option.flyoverAdvisories?.length ?? 0) > 0
                  ? ` · ${option.flyoverAdvisories!.length} Flyover split${option.flyoverAdvisories!.length > 1 ? 's' : ''}`
                  : ''}
              </div>
            </button>
          )
        })}
      </div>

      {flyoverList.length > 0 && (
        <div className="raasta-route-flyover-box">
          <button
            type="button"
            className="raasta-route-flyover-toggle"
            aria-expanded={flyoverListExpanded}
            onClick={() => setFlyoverListExpanded((prev) => !prev)}
          >
            <span>
              Flyover & Side-Road Safety ({takeFlyoverCount} flyover ·{' '}
              {skipFlyoverCount} side-road)
            </span>
            <span className="raasta-route-flyover-caret">
              {flyoverListExpanded ? 'Hide' : 'Inspect'}
            </span>
          </button>

          {flyoverListExpanded && (
            <ul
              className="raasta-route-flyover-list"
              aria-label="Flyover and side-road lane splits along selected route"
            >
              {flyoverList.map((ev) => {
                const isSkip =
                  ev.action === 'keep_side_road' ||
                  ev.action === 'keep_surface_road'
                const isFocused = focusedFlyoverId === ev.id
                return (
                  <li key={ev.id}>
                    <button
                      type="button"
                      className={`raasta-route-flyover-item ${isSkip ? 'is-skip' : 'is-deck'} ${isFocused ? 'is-focused' : ''}`}
                      onClick={() => onInspectFlyover?.(ev)}
                    >
                      <div className="raasta-rf-head">
                        <span className="raasta-rf-pill">
                          {ev.action === 'keep_side_road'
                            ? `Keep ${ev.recommendedSide.toUpperCase()} Side`
                            : ev.action === 'keep_surface_road'
                              ? `Keep ${ev.recommendedSide.toUpperCase()} Surface`
                              : ev.action === 'take_underpass'
                                ? `Take ${ev.recommendedSide.toUpperCase()} Underpass`
                                : `Take ${ev.recommendedSide.toUpperCase()} Flyover`}
                        </span>
                        <span className="raasta-rf-km">
                          @ {(ev.entryDistanceMeters / 1000).toFixed(1)} km
                        </span>
                      </div>
                      <strong className="raasta-rf-title">{ev.headline}</strong>
                      <div className="raasta-rf-safe">
                        <strong>Safe:</strong>{' '}
                        {ev.safeSideDetail.replace(/^Safe lane:\s*/i, '')}
                      </div>
                      <div className="raasta-rf-avoid">
                        <strong>Avoid:</strong>{' '}
                        {ev.harmfulSideWarning.replace(/^Harmful\s*\/\s*Avoid:\s*/i, '')}
                      </div>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}

      <div className="raasta-nav-cta-row">
        <button
          type="button"
          className={`raasta-start-nav-btn ${navigationMode === 'live_nav' ? 'is-running' : ''}`}
          onClick={onStartLiveNavigation}
        >
          <RouteNavIcon className="raasta-icon-sm" />
          <span>{navigationMode === 'live_nav' ? 'Navigating Live' : 'Start'}</span>
        </button>

        <button
          type="button"
          className={`raasta-preview-road-btn ${navigationMode === 'preview' ? 'is-running' : ''}`}
          onClick={onStartRoadPreview}
        >
          <span>{navigationMode === 'preview' ? 'Previewing…' : 'Preview Road'}</span>
        </button>
      </div>

      {activeRoute.warnings.length > 0 && (
        <ul
          className="raasta-route-warnings-list"
          aria-label="Routing notices for selected option"
        >
          {activeRoute.warnings.map((warning, idx) => (
            <li
              key={`${warning.code}-${idx}`}
              className={`raasta-route-warning-item is-${warning.severity}`}
            >
              <AlertIcon className="raasta-icon-xs" />
              <span>{warning.message}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
