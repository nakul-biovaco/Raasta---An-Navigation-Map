import type { GpsStatus } from '../../types/location'
import { CenterTargetIcon } from '../Icons'

interface LocationButtonProps {
  gpsStatus: GpsStatus
  isTracking: boolean
  isOpen: boolean
  onClick: () => void
}

export function LocationButton({
  gpsStatus,
  isTracking,
  isOpen,
  onClick,
}: LocationButtonProps) {
  const isBusy =
    gpsStatus === 'locating' || gpsStatus === 'permission_required'
  const isConnected = gpsStatus === 'connected' || gpsStatus === 'tracking'
  const isError = gpsStatus === 'error'

  const labelText = isTracking
    ? 'Live GPS'
    : isBusy
      ? 'Locating…'
      : 'My Location'

  return (
    <button
      type="button"
      className={`raasta-toolbar-btn is-live raasta-location-btn ${
        isOpen ? 'is-active' : ''
      } ${isTracking ? 'is-tracking' : ''} ${isConnected ? 'is-located' : ''} ${
        isError ? 'is-error' : ''
      }`}
      onClick={onClick}
      aria-expanded={isOpen}
      aria-label="My Location"
      title="Locate current GPS position and live tracking controls"
    >
      <CenterTargetIcon className="raasta-icon-sm" />
      <span className="raasta-toolbar-label">{labelText}</span>
      {isTracking && <span className="raasta-gps-live-dot" aria-hidden="true" />}
    </button>
  )
}
