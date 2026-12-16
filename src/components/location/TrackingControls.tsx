import type { GeolocationCoordinatesSnapshot, GpsStatus } from '../../types/location'

interface TrackingControlsProps {
  status: GpsStatus
  position: GeolocationCoordinatesSnapshot | null
  isTracking: boolean
  isFollowing: boolean
  snapToRoad: boolean
  isCalibrating: boolean
  onLocateNow: () => void
  onRecenter: () => void
  onRecalibrate: () => void
  onToggleTracking: () => void
  onToggleFollow: () => void
  onToggleSnapToRoad: () => void
  onClearLocation: () => void
}

export function TrackingControls({
  status,
  position,
  isTracking,
  isFollowing,
  snapToRoad,
  isCalibrating,
  onLocateNow,
  onRecenter,
  onRecalibrate,
  onToggleTracking,
  onToggleFollow,
  onToggleSnapToRoad,
  onClearLocation,
}: TrackingControlsProps) {
  const isBusy = status === 'locating' || status === 'permission_required'
  const hasFix = position !== null

  return (
    <div className="raasta-gps-controls">
      <div className="raasta-gps-action-row">
        <button
          type="button"
          className="raasta-gps-btn is-primary"
          onClick={hasFix ? onRecenter : onLocateNow}
          disabled={isBusy}
        >
          {isBusy
            ? 'Locating…'
            : hasFix
              ? 'Center Map'
              : 'Locate Me'}
        </button>

        <button
          type="button"
          className={`raasta-gps-btn ${isTracking ? 'is-danger' : 'is-secondary'}`}
          onClick={onToggleTracking}
        >
          {isTracking ? 'Stop Tracking' : 'Live Track'}
        </button>
      </div>

      {hasFix && (
        <button
          type="button"
          className="raasta-gps-calibrate-btn"
          onClick={onRecalibrate}
          disabled={isCalibrating}
        >
          {isCalibrating
            ? 'Calibrating high-accuracy fix…'
            : 'Calibrate High-Precision Lock'}
        </button>
      )}

      <div className="raasta-gps-follow-row">
        <div className="raasta-layer-copy">
          <span className="raasta-layer-name">Follow Mode</span>
          <span className="raasta-layer-desc">
            {isFollowing
              ? 'Camera tracks filtered GPS movement'
              : 'Pan map freely without snapping back'}
          </span>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={isFollowing}
          aria-label="Follow my location mode"
          className={`raasta-switch ${isFollowing ? 'is-on' : ''}`}
          disabled={!hasFix && !isTracking}
          onClick={onToggleFollow}
        >
          <span className="raasta-switch-thumb" />
        </button>
      </div>

      <div className="raasta-gps-follow-row">
        <div className="raasta-layer-copy">
          <span className="raasta-layer-name">Snap to Road</span>
          <span className="raasta-layer-desc">
            Align GPS dot onto nearby mapped street centerlines
          </span>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={snapToRoad}
          aria-label="Snap GPS position to road"
          className={`raasta-switch ${snapToRoad ? 'is-on' : ''}`}
          onClick={onToggleSnapToRoad}
        >
          <span className="raasta-switch-thumb" />
        </button>
      </div>

      {(hasFix || isTracking) && (
        <button
          type="button"
          className="raasta-gps-clear-btn"
          onClick={onClearLocation}
        >
          Turn Off Location
        </button>
      )}
    </div>
  )
}
