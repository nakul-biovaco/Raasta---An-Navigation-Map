import { getMapStyleById } from '../../config/mapStyles'
import type { MapStyleId, MapViewMode, MapViewState } from '../../types/map'

interface MapInfoPanelProps {
  viewState: MapViewState
  activeStyleId: MapStyleId
  viewMode: MapViewMode
}

export function MapInfoPanel({
  viewState,
  activeStyleId,
  viewMode,
}: MapInfoPanelProps) {
  const activeStyle = getMapStyleById(activeStyleId)

  return (
    <section
      className="raasta-map-info-panel"
      aria-label="Map viewport information"
    >
      <div className="raasta-info-header">
        <span className="raasta-info-title">India Base Map</span>
        <span className="raasta-info-style">
          {activeStyle.shortLabel} · {viewMode.toUpperCase()}
        </span>
      </div>
      <div className="raasta-info-metrics">
        <div className="raasta-info-metric">
          <span className="raasta-metric-label">Zoom</span>
          <span className="raasta-metric-value">{viewState.zoom.toFixed(2)}</span>
        </div>
        <div className="raasta-info-metric">
          <span className="raasta-metric-label">Bearing</span>
          <span className="raasta-metric-value">
            {Math.round(viewState.bearing)}°
          </span>
        </div>
        <div className="raasta-info-metric">
          <span className="raasta-metric-label">Pitch</span>
          <span className="raasta-metric-value">
            {Math.round(viewState.pitch)}°
          </span>
        </div>
      </div>
    </section>
  )
}
