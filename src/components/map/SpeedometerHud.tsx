import type { CorridorTrafficResponse } from '@raasta/shared-types'
import type { TrafficQueueAnalysis } from '../../utils/npcTrafficEngine'
import type { SupportedRouteVehicle } from '../../hooks/useRouteCalculation'
import type { VehicleSizePreset } from '../../hooks/useVehiclePlayback'
import type { GpsSnapSource } from '../../types/location'
import { RealisticSpeedGauge } from './RealisticSpeedGauge'

interface SpeedometerHudProps {
  vehicleType: SupportedRouteVehicle
  speedKmh: number
  maxSpeedKmh?: number
  headingDeg: number
  isLiveGps: boolean
  isPlayingSim: boolean
  isFollowing: boolean
  autoRotateMap: boolean
  sizeScale: VehicleSizePreset
  roadName: string | null
  accuracyMeters?: number | null
  snapSource?: GpsSnapSource | null
  traffic?: CorridorTrafficResponse | null
  queueAnalysis?: TrafficQueueAnalysis | null
  onToggleFollow: () => void
  onRecenter: () => void
  onToggleAutoRotate: () => void
  onCycleSize: () => void
}

const COMPASS_POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const

function formatCardinal(deg: number): string {
  const norm = ((deg % 360) + 360) % 360
  const idx = Math.round(norm / 45) % 8
  return COMPASS_POINTS[idx] ?? 'N'
}

const VEHICLE_SHORT: Record<SupportedRouteVehicle, string> = {
  car: 'Car',
  motorcycle: 'Moto',
  bicycle: 'Cycle',
  truck: 'Truck',
}

export function SpeedometerHud({
  vehicleType,
  speedKmh,
  maxSpeedKmh = 0,
  headingDeg,
  isLiveGps,
  isPlayingSim,
  isFollowing,
  autoRotateMap,
  sizeScale,
  roadName,
  accuracyMeters = null,
  snapSource = null,
  traffic = null,
  queueAnalysis = null,
  onToggleFollow,
  onRecenter,
  onToggleAutoRotate,
  onCycleSize,
}: SpeedometerHudProps) {
  const modeLabel = isPlayingSim
    ? 'SIM'
    : isLiveGps
      ? snapSource === 'route'
        ? 'ROUTE LOCK'
        : snapSource === 'road-tile'
          ? 'ROAD LOCK'
          : 'GNSS'
      : 'READY'

  return (
    <aside
      className="raasta-speedometer-hud"
      aria-label="Live vehicle speedometer and 3D camera controls"
    >
      <div className="raasta-speedo-gauge-row">
        <RealisticSpeedGauge
          speedKmh={speedKmh}
          isSim={isPlayingSim}
          size="hud"
          accuracyMeters={!isPlayingSim ? accuracyMeters : null}
        />

        <div className="raasta-speedo-meta">
          <div className="raasta-speedo-status-line">
            <span
              className={`raasta-speedo-badge ${
                isLiveGps ? 'is-gps' : isPlayingSim ? 'is-sim' : ''
              }`}
            >
              {modeLabel}
            </span>
            <span className="raasta-speedo-vehicle">
              3D {VEHICLE_SHORT[vehicleType]}
            </span>
          </div>

          <div className="raasta-speedo-heading-line">
            <span>
              {formatCardinal(headingDeg)} ({Math.round(headingDeg)}°)
            </span>
            {maxSpeedKmh > 0 && (
              <span className="raasta-speedo-peak">Peak {maxSpeedKmh} km/h</span>
            )}
            {traffic && (
              <span className={`raasta-traffic-pill is-${traffic.overallLevel}`}>
                Traffic {traffic.overallCongestionPercent}% ·{' '}
                {traffic.overallLevel === 'free'
                  ? 'Clear'
                  : traffic.overallLevel === 'moderate'
                    ? 'Mod'
                    : 'Busy'}
              </span>
            )}
            {roadName && <span className="raasta-speedo-road">{roadName}</span>}
          </div>
        </div>
      </div>

      {queueAnalysis && queueAnalysis.status !== 'clear' && (
        <div
          className={`raasta-queue-pill is-${queueAnalysis.status}`}
          role="status"
          title={queueAnalysis.detail}
        >
          <span className="raasta-queue-dot" />
          <span>{queueAnalysis.headline}</span>
        </div>
      )}

      <div className="raasta-speedo-controls">
        <button
          type="button"
          className={`raasta-speedo-chip ${
            isFollowing ? 'is-active' : 'is-recenter'
          }`}
          onClick={isFollowing ? onToggleFollow : onRecenter}
          aria-pressed={isFollowing}
          title={
            isFollowing
              ? '3D chase camera locked onto vehicle'
              : 'Recenter camera onto vehicle'
          }
        >
          {isFollowing ? 'Follow On' : 'Recenter'}
        </button>

        <button
          type="button"
          className={`raasta-speedo-chip ${autoRotateMap ? 'is-active' : ''}`}
          onClick={onToggleAutoRotate}
          aria-pressed={autoRotateMap}
          title={
            autoRotateMap
              ? 'Heading-up: map rotates dynamically with vehicle direction'
              : 'North-up: map orientation fixed'
          }
        >
          {autoRotateMap ? 'Heading' : 'North'}
        </button>

        <button
          type="button"
          className="raasta-speedo-chip"
          onClick={onCycleSize}
          title="Adjust 3D vehicle size on map"
          aria-label={`3D vehicle scale ${sizeScale}x`}
        >
          {sizeScale}x
        </button>
      </div>
    </aside>
  )
}
