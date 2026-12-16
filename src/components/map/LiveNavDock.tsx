import type {
  CorridorTrafficResponse,
  RoadsidePoiCategory,
} from '@raasta/shared-types'
import type { SupportedRouteVehicle } from '../../hooks/useRouteCalculation'
import type { TrafficQueueAnalysis } from '../../utils/npcTrafficEngine'
import type { VehicleSizePreset } from '../../hooks/useVehiclePlayback'
import type { GpsSnapSource } from '../../types/location'
import { formatRemainingDuration } from '../../utils/turnNavigation'
import {
  CenterTargetIcon,
  FuelPumpIcon,
  HospitalCrossIcon,
} from '../Icons'
import { RealisticSpeedGauge } from './RealisticSpeedGauge'

interface LiveNavDockProps {
  vehicleType: SupportedRouteVehicle
  speedKmh: number
  maxSpeedKmh?: number
  headingDeg: number
  remainingMeters: number
  remainingSeconds: number
  isFollowing: boolean
  autoRotateMap: boolean
  sizeScale: VehicleSizePreset
  roadName: string | null
  isGpsConnected: boolean
  accuracyMeters?: number | null
  snapSource?: GpsSnapSource | null
  traffic?: CorridorTrafficResponse | null
  queueAnalysis?: TrafficQueueAnalysis | null
  activePoiCategory?: RoadsidePoiCategory | null
  onFindPoi?: (category: RoadsidePoiCategory) => void
  onToggleFollow: () => void
  onRecenter: () => void
  onToggleAutoRotate: () => void
  onCycleSize: () => void
  onEndNavigation: () => void
}

const COMPASS_POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const

function formatCardinal(deg: number): string {
  const norm = ((deg % 360) + 360) % 360
  return COMPASS_POINTS[Math.round(norm / 45) % 8] ?? 'N'
}

export function LiveNavDock({
  vehicleType,
  speedKmh,
  maxSpeedKmh = 0,
  headingDeg,
  remainingMeters,
  remainingSeconds,
  isFollowing,
  autoRotateMap,
  sizeScale,
  roadName,
  isGpsConnected,
  accuracyMeters = null,
  snapSource = null,
  traffic = null,
  queueAnalysis = null,
  activePoiCategory = null,
  onFindPoi,
  onToggleFollow,
  onRecenter,
  onToggleAutoRotate,
  onCycleSize,
  onEndNavigation,
}: LiveNavDockProps) {
  const gpsPrecisionLabel = isGpsConnected
    ? accuracyMeters !== null
      ? snapSource === 'route'
        ? `±${Math.round(accuracyMeters)}m · Route`
        : snapSource === 'road-tile'
          ? `±${Math.round(accuracyMeters)}m · Road`
          : `±${Math.round(accuracyMeters)}m · GNSS`
      : 'GPS Live'
    : 'Locating…'

  return (
    <section
      className="raasta-live-nav-dock"
      aria-label="Live travel speedometer and trip controls"
    >
      <div className="raasta-live-speed-cluster">
        <RealisticSpeedGauge
          speedKmh={speedKmh}
          size="dock"
          accuracyMeters={isGpsConnected ? accuracyMeters : null}
        />

        <div className="raasta-live-trip-summary">
          <div className="raasta-live-eta-row">
            <strong className="raasta-live-eta">
              {formatRemainingDuration(remainingSeconds)}
            </strong>
            <span className="raasta-live-km">
              {(remainingMeters / 1000).toFixed(1)} km
            </span>
          </div>
          <div className="raasta-live-road-row">
            <span className={`raasta-live-gps-pill ${isGpsConnected ? 'is-ok' : ''}`}>
              {gpsPrecisionLabel}
            </span>
            <span className="raasta-live-road-name">
              {roadName ?? `${vehicleType} · ${formatCardinal(headingDeg)}`}
              {traffic ? ` · Traffic ${traffic.overallCongestionPercent}%` : ''}
              {maxSpeedKmh > 0 ? ` · Max ${maxSpeedKmh}` : ''}
            </span>
          </div>
          {queueAnalysis && queueAnalysis.status !== 'clear' ? (
            <div className={`raasta-live-traffic-warn is-${queueAnalysis.status}`}>
              {queueAnalysis.headline} · {queueAnalysis.detail}
            </div>
          ) : traffic?.nextSlowdownNotice ? (
            <div className="raasta-live-traffic-warn">{traffic.nextSlowdownNotice}</div>
          ) : null}
        </div>
      </div>

      <div className="raasta-live-actions">
        {onFindPoi && (
          <>
            <button
              type="button"
              className={`raasta-live-action-btn is-fuel-btn ${
                activePoiCategory === 'fuel' ? 'is-active' : ''
              }`}
              onClick={() => onFindPoi('fuel')}
              title="Find nearest Petrol Pump ahead on route"
            >
              <FuelPumpIcon className="raasta-icon-xs" />
              <span>Fuel</span>
            </button>
            <button
              type="button"
              className={`raasta-live-action-btn is-hosp-btn ${
                activePoiCategory === 'hospital' ? 'is-active' : ''
              }`}
              onClick={() => onFindPoi('hospital')}
              title="Find nearest Hospital ahead"
            >
              <HospitalCrossIcon className="raasta-icon-xs" />
              <span>Hosp</span>
            </button>
          </>
        )}

        <button
          type="button"
          className={`raasta-live-action-btn ${isFollowing ? 'is-active' : 'is-recenter'}`}
          onClick={isFollowing ? onToggleFollow : onRecenter}
          title={isFollowing ? '3D follow locked' : 'Recenter on live vehicle'}
        >
          <CenterTargetIcon className="raasta-icon-xs" />
          <span>{isFollowing ? '3D Lock' : 'Recenter'}</span>
        </button>

        <button
          type="button"
          className={`raasta-live-action-btn ${autoRotateMap ? 'is-active' : ''}`}
          onClick={onToggleAutoRotate}
          title="Heading-up dynamic map rotation"
        >
          {autoRotateMap ? 'Rotate' : 'North'}
        </button>

        <button
          type="button"
          className="raasta-live-action-btn"
          onClick={onCycleSize}
          title="3D vehicle size scale"
        >
          {sizeScale}x
        </button>

        <button
          type="button"
          className="raasta-live-end-btn"
          onClick={onEndNavigation}
        >
          Exit
        </button>
      </div>
    </section>
  )
}
