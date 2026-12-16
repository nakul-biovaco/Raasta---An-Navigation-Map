import type { GpsSignalQuality, LocationState } from '../../types/location'
import { AlertIcon, CloseIcon } from '../Icons'
import { TrackingControls } from './TrackingControls'

interface LocationStatusProps {
  locationState: LocationState
  onLocateNow: () => void
  onRecenter: () => void
  onRecalibrate: () => void
  onToggleTracking: () => void
  onToggleFollow: () => void
  onToggleSnapToRoad: () => void
  onClearLocation: () => void
  onClose: () => void
}

function formatGpsStatusLabel(state: LocationState): {
  label: string
  tone: 'neutral' | 'warn' | 'active' | 'live' | 'error'
} {
  if (state.isCalibrating) {
    return { label: 'Calibrating…', tone: 'warn' }
  }
  switch (state.status) {
    case 'permission_required':
      return { label: 'Permission', tone: 'warn' }
    case 'locating':
      return { label: 'Locating…', tone: 'warn' }
    case 'connected':
      return { label: 'Locked', tone: 'active' }
    case 'tracking':
      return { label: 'Live', tone: 'live' }
    case 'error':
      return { label: 'Error', tone: 'error' }
    default:
      return { label: 'Standby', tone: 'neutral' }
  }
}

function formatSignalQuality(quality?: GpsSignalQuality): string {
  switch (quality) {
    case 'high':
      return 'High Precision'
    case 'good':
      return 'Good'
    case 'moderate':
      return 'Moderate'
    case 'coarse':
      return 'Coarse (Wi-Fi / IP)'
    default:
      return '—'
  }
}

function formatUpdatedTime(timestampMs: number | null): string {
  if (timestampMs === null || !Number.isFinite(timestampMs)) {
    return '—'
  }
  return new Date(timestampMs).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

export function LocationStatus({
  locationState,
  onLocateNow,
  onRecenter,
  onRecalibrate,
  onToggleTracking,
  onToggleFollow,
  onToggleSnapToRoad,
  onClearLocation,
  onClose,
}: LocationStatusProps) {
  const {
    status,
    position,
    error,
    isTracking,
    isFollowing,
    snapToRoad,
    isCalibrating,
    lastUpdatedAt,
  } = locationState
  const badge = formatGpsStatusLabel(locationState)

  const accuracySummary =
    position && position.accuracy !== null
      ? position.rawAccuracy != null &&
        Math.round(position.rawAccuracy) > Math.round(position.accuracy) + 2
        ? `±${Math.round(position.accuracy)} m (raw ±${Math.round(position.rawAccuracy)} m)`
        : `±${Math.round(position.accuracy)} m`
      : 'Unavailable'

  const isCoarseDesktopFix =
    position !== null &&
    (position.signalQuality === 'coarse' || (position.accuracy ?? 0) > 100)

  return (
    <section
      className="raasta-map-popover raasta-gps-popover"
      aria-label="GPS location status and tracking"
    >
      <div className="raasta-popover-header">
        <div>
          <h3 className="raasta-popover-title">My Location</h3>
          <p className="raasta-popover-subtitle">
            {position?.roadName
              ? `On ${position.roadName} · ±${Math.round(position.snapOffsetMeters ?? 0)} m snap`
              : position
                ? `Kalman-filtered ${formatSignalQuality(position.signalQuality)} fix`
                : 'Device location & live compass'}
          </p>
        </div>

        <div className="raasta-gps-header-right">
          <span
            className={`raasta-gps-badge is-${badge.tone}`}
            data-gps-status={status}
          >
            {badge.label}
          </span>
          <button
            type="button"
            className="raasta-popover-close"
            onClick={onClose}
            aria-label="Close GPS location panel"
          >
            <CloseIcon className="raasta-icon-xs" />
          </button>
        </div>
      </div>

      {error && (
        <div className="raasta-gps-error-box" role="alert">
          <AlertIcon className="raasta-icon-xs raasta-gps-error-icon" />
          <div className="raasta-gps-error-body">
            <p className="raasta-gps-error-text">{error.message}</p>
            <button
              type="button"
              className="raasta-gps-retry-link"
              onClick={onLocateNow}
            >
              Retry GPS Request
            </button>
          </div>
        </div>
      )}

      {position ? (
        <dl className="raasta-gps-metrics">
          <div className="raasta-gps-metric">
            <dt>Coordinates</dt>
            <dd data-gps-lat>
              {position.latitude.toFixed(5)}°, {position.longitude.toFixed(5)}°
            </dd>
          </div>
          <div className="raasta-gps-metric">
            <dt>Precision</dt>
            <dd data-gps-accuracy>{accuracySummary}</dd>
          </div>
          <div className="raasta-gps-metric">
            <dt>Signal</dt>
            <dd>{formatSignalQuality(position.signalQuality)}</dd>
          </div>
          <div className="raasta-gps-metric">
            <dt>Updated</dt>
            <dd>{formatUpdatedTime(lastUpdatedAt)}</dd>
          </div>
          <div className="raasta-gps-metric">
            <dt>Map Match</dt>
            <dd>
              {position.snapSource === 'route'
                ? `Route + GPS${position.roadName ? ` (${position.roadName})` : ''}`
                : position.roadName ?? (snapToRoad ? 'GNSS Free' : 'Disabled')}
            </dd>
          </div>
          <div className="raasta-gps-metric">
            <dt>Heading · Speed</dt>
            <dd>
              {position.heading !== null
                ? `${Math.round(position.heading)}°`
                : '—'}
              {position.speed !== null && position.speed > 0.2
                ? ` · ${(position.speed * 3.6).toFixed(1)} km/h`
                : ' · Stationary'}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="raasta-gps-waiting-note">
          Location permission is requested only when you tap Locate or Live
          Track.
        </p>
      )}

      {isCoarseDesktopFix && (
        <p className="raasta-gps-coarse-tip">
          Coarse fix detected. On laptops, enable Wi-Fi scanning for tighter
          triangulation, or open on mobile GPS for &lt;15 m precision.
        </p>
      )}

      <TrackingControls
        status={status}
        position={position}
        isTracking={isTracking}
        isFollowing={isFollowing}
        snapToRoad={snapToRoad}
        isCalibrating={isCalibrating}
        onLocateNow={onLocateNow}
        onRecenter={onRecenter}
        onRecalibrate={onRecalibrate}
        onToggleTracking={onToggleTracking}
        onToggleFollow={onToggleFollow}
        onToggleSnapToRoad={onToggleSnapToRoad}
        onClearLocation={onClearLocation}
      />
    </section>
  )
}
