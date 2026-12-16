import {
  INDIA_PITCH_LIMITS,
  MAP_CONTROL_STEPS,
} from '../../config/mapConfig'
import type { MapCameraActions } from '../../hooks/useMapLibreMap'
import type { MapViewState } from '../../types/map'
import {
  CenterTargetIcon,
  RotateLeftIcon,
  RotateRightIcon,
  TiltDownIcon,
  TiltUpIcon,
} from '../Icons'

interface MapControlsPanelProps {
  viewState: MapViewState
  actions: MapCameraActions
  onResetView: () => void
}

export function MapControlsPanel({
  viewState,
  actions,
  onResetView,
}: MapControlsPanelProps) {
  const roundedBearing = Math.round(viewState.bearing)
  const roundedPitch = Math.round(viewState.pitch)
  const isTilted = roundedPitch >= 10

  return (
    <div
      className="raasta-camera-controls"
      role="group"
      aria-label="Map rotation and pitch controls"
    >
      <div className="raasta-control-group">
        <span className="raasta-control-label">Rotate</span>
        <div className="raasta-control-row">
          <button
            type="button"
            className="raasta-ctrl-btn"
            onClick={() => actions.rotateBy(-MAP_CONTROL_STEPS.bearingStepDeg)}
            aria-label="Rotate map left 15 degrees"
            title="Rotate left (-15°)"
          >
            <RotateLeftIcon className="raasta-icon-sm" />
          </button>

          <button
            type="button"
            className="raasta-ctrl-readout"
            onClick={actions.resetNorth}
            aria-label={`Reset bearing to North (current ${roundedBearing} degrees)`}
            title="Click to reset bearing to North (0°)"
          >
            {roundedBearing === 0 ? 'N' : `${roundedBearing}°`}
          </button>

          <button
            type="button"
            className="raasta-ctrl-btn"
            onClick={() => actions.rotateBy(MAP_CONTROL_STEPS.bearingStepDeg)}
            aria-label="Rotate map right 15 degrees"
            title="Rotate right (+15°)"
          >
            <RotateRightIcon className="raasta-icon-sm" />
          </button>
        </div>
      </div>

      <div className="raasta-control-divider" />

      <div className="raasta-control-group">
        <span className="raasta-control-label">Pitch (0–180°)</span>
        <div className="raasta-control-row">
          <button
            type="button"
            className="raasta-ctrl-btn"
            onClick={() => actions.pitchBy(-MAP_CONTROL_STEPS.pitchStepDeg)}
            disabled={viewState.pitch <= INDIA_PITCH_LIMITS.minPitch + 0.5}
            aria-label="Decrease map pitch"
            title="Decrease tilt (-15°)"
          >
            <TiltDownIcon className="raasta-icon-sm" />
          </button>

          <button
            type="button"
            className={`raasta-ctrl-readout ${isTilted ? 'is-active' : ''}`}
            onClick={() =>
              actions.setPitch(
                isTilted
                  ? INDIA_PITCH_LIMITS.minPitch
                  : INDIA_PITCH_LIMITS.presetTiltPitch,
              )
            }
            aria-label={
              isTilted
                ? `Switch to 2D flat view (current pitch ${roundedPitch} degrees)`
                : `Tilt to 3D perspective (current pitch ${roundedPitch} degrees)`
            }
            title={
              isTilted ? 'Switch to 2D view (0°)' : 'Tilt to 3D view (60°)'
            }
          >
            {roundedPitch}°
          </button>

          <button
            type="button"
            className="raasta-ctrl-btn"
            onClick={() => actions.pitchBy(MAP_CONTROL_STEPS.pitchStepDeg)}
            disabled={viewState.pitch >= INDIA_PITCH_LIMITS.maxPitch - 0.5}
            aria-label="Increase map pitch"
            title="Increase tilt (+15°)"
          >
            <TiltUpIcon className="raasta-icon-sm" />
          </button>
        </div>

        <input
          type="range"
          className="raasta-mini-pitch-slider"
          min={INDIA_PITCH_LIMITS.minPitch}
          max={INDIA_PITCH_LIMITS.maxPitch}
          step={1}
          value={roundedPitch}
          onChange={(e) => actions.setImmediatePitch(Number(e.target.value))}
          aria-label="Quick pitch slider 0 to 180 degrees"
          title={`Pitch: ${roundedPitch}° (0°–180°)`}
        />
      </div>

      <div className="raasta-control-divider" />

      <button
        type="button"
        className="raasta-reset-view-btn"
        onClick={onResetView}
        aria-label="Reset map to India overview"
        title="Reset map view, style, pitch, and bearing"
      >
        <CenterTargetIcon className="raasta-icon-sm" />
        <span>India</span>
      </button>
    </div>
  )
}
