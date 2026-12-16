import {
  INDIA_INITIAL_VIEW,
  INDIA_OUTLINE_SVG_PATH,
  projectToIndiaPreview,
} from '../../config/mapConfig'
import { DEFAULT_MAP_STYLE_ID } from '../../config/mapStyles'
import type { MapStyleId, MapViewState } from '../../types/map'
import { CenterTargetIcon } from '../Icons'

interface MapStatusProps {
  viewState: MapViewState
  activeStyleId: MapStyleId
  onResetIndia: () => void
}

function formatCoordinate(
  value: number,
  positiveDir: string,
  negativeDir: string,
): string {
  const dir = value >= 0 ? positiveDir : negativeDir
  return `${Math.abs(value).toFixed(2)}°${dir}`
}

export function MapStatus({
  viewState,
  activeStyleId,
  onResetIndia,
}: MapStatusProps) {
  const { x, y, isWithinIndiaBounds } = projectToIndiaPreview(
    viewState.lng,
    viewState.lat,
  )

  const hasMovedFromDefault =
    activeStyleId !== DEFAULT_MAP_STYLE_ID ||
    Math.abs(viewState.lng - INDIA_INITIAL_VIEW.lng) > 0.25 ||
    Math.abs(viewState.lat - INDIA_INITIAL_VIEW.lat) > 0.25 ||
    Math.abs(viewState.zoom - INDIA_INITIAL_VIEW.zoom) > 0.15 ||
    Math.abs(viewState.bearing) > 1 ||
    Math.abs(viewState.pitch) > 1

  return (
    <div
      className="raasta-map-status"
      role="status"
      aria-label="Map viewport coordinates"
    >
      <div className="raasta-india-thumb" aria-hidden="true">
        <svg viewBox="0 0 100 110" className="raasta-india-svg">
          <path d={INDIA_OUTLINE_SVG_PATH} className="raasta-india-shape" />
          <circle
            cx={x}
            cy={y}
            r={isWithinIndiaBounds ? 5.5 : 4.2}
            className="raasta-india-reticle-ring"
          />
          <circle cx={x} cy={y} r={2.6} className="raasta-india-reticle-dot" />
        </svg>
      </div>

      <div className="raasta-status-compact">
        <span className="raasta-status-coords">
          {formatCoordinate(viewState.lat, 'N', 'S')},{' '}
          {formatCoordinate(viewState.lng, 'E', 'W')}
        </span>
        <span className="raasta-status-zoom">z{viewState.zoom.toFixed(1)}</span>

        {hasMovedFromDefault && (
          <button
            type="button"
            className="raasta-status-reset-btn"
            onClick={onResetIndia}
            aria-label="Center map on India overview"
            title="Return to India overview"
          >
            <CenterTargetIcon className="raasta-icon-xs" />
            <span>India</span>
          </button>
        )}
      </div>
    </div>
  )
}
