import type { RoadsidePoiCategory } from '@raasta/shared-types'
import type { SupportedRouteVehicle } from '../../hooks/useRouteCalculation'
import type {
  PlaybackSpeedMultiplier,
  VehicleSizePreset,
} from '../../hooks/useVehiclePlayback'
import {
  CloseIcon,
  FuelPumpIcon,
  HospitalCrossIcon,
  RotateLeftIcon,
} from '../Icons'

interface VehiclePlaybackBarProps {
  vehicleType: SupportedRouteVehicle
  isPlaying: boolean
  speedMultiplier: PlaybackSpeedMultiplier
  sizeScale: VehicleSizePreset
  progressRatio: number
  traveledKm: number
  totalKm: number
  speedKmh: number
  isFollowingVehicle: boolean
  autoRotateMap: boolean
  isSoundMuted: boolean
  activePoiCategory?: RoadsidePoiCategory | null
  onFindPoi?: (category: RoadsidePoiCategory) => void
  onTogglePlay: () => void
  onResetToStart: () => void
  onScrubRatio: (ratio: number) => void
  onCycleSpeed: () => void
  onCycleSize: () => void
  onToggleFollow: () => void
  onRecenter: () => void
  onToggleAutoRotate: () => void
  onToggleSound: () => void
  onExitPreview: () => void
}

const VEHICLE_TITLE: Record<SupportedRouteVehicle, string> = {
  car: 'Car',
  motorcycle: 'Moto',
  bicycle: 'Cycle',
  truck: 'Truck',
}

export function VehiclePlaybackBar({
  vehicleType,
  isPlaying,
  speedMultiplier,
  sizeScale,
  progressRatio,
  traveledKm,
  totalKm,
  speedKmh,
  isFollowingVehicle,
  autoRotateMap,
  isSoundMuted,
  activePoiCategory = null,
  onFindPoi,
  onTogglePlay,
  onResetToStart,
  onScrubRatio,
  onCycleSpeed,
  onCycleSize,
  onToggleFollow,
  onRecenter,
  onToggleAutoRotate,
  onToggleSound,
  onExitPreview,
}: VehiclePlaybackBarProps) {
  const pct = Math.round(progressRatio * 100)

  return (
    <section
      className="raasta-playback-hud"
      aria-label="Road preview simulation controls"
    >
      <div className="raasta-playback-top">
        <div className="raasta-playback-title-wrap">
          <span className="raasta-playback-dot" aria-hidden="true" />
          <span className="raasta-playback-title">
            Road Check · {VEHICLE_TITLE[vehicleType]}
          </span>
          <span className="raasta-playback-km">
            {traveledKm.toFixed(1)}/{totalKm.toFixed(0)} km
          </span>
          <span className="raasta-playback-mobile-speed">
            {Math.round(speedKmh)} km/h
          </span>
        </div>

        <div className="raasta-playback-actions">
          <button
            type="button"
            className={`raasta-playback-btn is-primary ${isPlaying ? 'is-playing' : ''}`}
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause road preview' : 'Resume road preview'}
          >
            {isPlaying ? 'Pause' : pct >= 99 ? 'Replay' : 'Play'}
          </button>

          <button
            type="button"
            className="raasta-playback-btn"
            onClick={onCycleSpeed}
            title="Cycle inspection speed (0.25x, 0.5x, 0.75x, 1x, 2x, 4x)"
            aria-label={`Preview speed ${speedMultiplier}x`}
          >
            {speedMultiplier}x
          </button>

          <button
            type="button"
            className="raasta-playback-btn"
            onClick={onCycleSize}
            title="Adjust 3D vehicle size"
            aria-label={`Vehicle scale ${sizeScale}x`}
          >
            {sizeScale}x
          </button>

          <button
            type="button"
            className={`raasta-playback-btn ${
              isFollowingVehicle ? 'is-active' : 'is-recenter'
            }`}
            onClick={isFollowingVehicle ? onToggleFollow : onRecenter}
            title={
              isFollowingVehicle
                ? '3D chase camera locked'
                : 'Recenter camera onto vehicle'
            }
            aria-pressed={isFollowingVehicle}
          >
            {isFollowingVehicle ? '3D Cam' : 'Recenter'}
          </button>

          <button
            type="button"
            className={`raasta-playback-btn ${autoRotateMap ? 'is-active' : ''}`}
            onClick={onToggleAutoRotate}
            title="Rotate map dynamically along road direction"
            aria-pressed={autoRotateMap}
          >
            {autoRotateMap ? 'Rotate' : 'North'}
          </button>

          <button
            type="button"
            className={`raasta-playback-btn ${!isSoundMuted ? 'is-active' : ''}`}
            onClick={onToggleSound}
            aria-pressed={!isSoundMuted}
            title={isSoundMuted ? 'Enable 3D vehicle sound' : 'Mute 3D vehicle sound'}
          >
            {isSoundMuted ? 'Sound Off' : 'Sound On'}
          </button>

          {onFindPoi && (
            <>
              <button
                type="button"
                className={`raasta-playback-btn ${activePoiCategory === 'fuel' ? 'is-active' : ''}`}
                onClick={() => onFindPoi('fuel')}
                title="Find nearby Petrol Pumps along this road"
              >
                <FuelPumpIcon className="raasta-icon-xs" />
                <span>Fuel</span>
              </button>
              <button
                type="button"
                className={`raasta-playback-btn ${activePoiCategory === 'hospital' ? 'is-active' : ''}`}
                onClick={() => onFindPoi('hospital')}
                title="Find nearby Hospitals along this road"
              >
                <HospitalCrossIcon className="raasta-icon-xs" />
                <span>Hospital</span>
              </button>
            </>
          )}

          <button
            type="button"
            className="raasta-playback-icon-btn"
            onClick={onResetToStart}
            title="Restart road preview from point A"
            aria-label="Restart preview"
          >
            <RotateLeftIcon className="raasta-icon-xs" />
          </button>

          <button
            type="button"
            className="raasta-playback-icon-btn is-exit"
            onClick={onExitPreview}
            title="Exit road preview card"
            aria-label="Exit road preview"
          >
            <CloseIcon className="raasta-icon-xs" />
          </button>
        </div>
      </div>

      <div className="raasta-playback-scrubber-row">
        <span className="raasta-playback-end">A</span>
        <input
          type="range"
          min={0}
          max={1000}
          value={Math.round(progressRatio * 1000)}
          className="raasta-playback-slider"
          aria-label="Scrub road preview position"
          onChange={(e) => onScrubRatio(Number(e.target.value) / 1000)}
        />
        <span className="raasta-playback-end">B</span>
      </div>
    </section>
  )
}
