import type { MapViewMode } from '../../types/map'

interface MapModeToggleProps {
  viewMode: MapViewMode
  onChangeMode: (mode: MapViewMode) => void
}

export function MapModeToggle({
  viewMode,
  onChangeMode,
}: MapModeToggleProps) {
  return (
    <div
      className="raasta-mode-toggle"
      role="group"
      aria-label="Map view dimension"
    >
      <button
        type="button"
        className={`raasta-mode-btn ${viewMode === '2d' ? 'is-active' : ''}`}
        onClick={() => onChangeMode('2d')}
        aria-pressed={viewMode === '2d'}
        title="Switch to 2D flat navigation view (0° pitch, North up)"
      >
        2D
      </button>
      <button
        type="button"
        className={`raasta-mode-btn ${viewMode === '3d' ? 'is-active' : ''}`}
        onClick={() => onChangeMode('3d')}
        aria-pressed={viewMode === '3d'}
        title="Switch to 3D perspective view (55° pitch, 3D buildings)"
      >
        3D
      </button>
    </div>
  )
}
