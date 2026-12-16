import { getMapStyleById } from '../../config/mapStyles'
import type { GpsStatus } from '../../types/location'
import type { MapStyleId, MapViewMode } from '../../types/map'
import { LayersIcon, PaletteIcon } from '../Icons'
import { LocationButton } from '../location/LocationButton'
import { MapModeToggle } from './MapModeToggle'

export type ActiveToolbarPopover = 'none' | 'styles' | 'layers' | 'location'

interface MapToolbarProps {
  activeStyleId: MapStyleId
  viewMode: MapViewMode
  activeLayerCount: number
  openPopover: ActiveToolbarPopover
  gpsStatus: GpsStatus
  isTracking: boolean
  ecoMode: boolean
  onToggleEcoMode: () => void
  onTogglePopover: (panel: Exclude<ActiveToolbarPopover, 'none'>) => void
  onChangeMode: (mode: MapViewMode) => void
  onLocationClick: () => void
}

export function MapToolbar({
  activeStyleId,
  viewMode,
  activeLayerCount,
  openPopover,
  gpsStatus,
  isTracking,
  ecoMode,
  onToggleEcoMode,
  onTogglePopover,
  onChangeMode,
  onLocationClick,
}: MapToolbarProps) {
  const activeStyle = getMapStyleById(activeStyleId)

  return (
    <div
      className="raasta-map-toolbar"
      role="toolbar"
      aria-label="Map style, layer, location and view tools"
    >
      <button
        type="button"
        className={`raasta-toolbar-btn is-live ${openPopover === 'styles' ? 'is-active' : ''}`}
        onClick={() => onTogglePopover('styles')}
        aria-expanded={openPopover === 'styles'}
        aria-label="Map style selector"
        title={`Map Style: ${activeStyle.label}`}
      >
        <PaletteIcon className="raasta-icon-sm" />
        <span className="raasta-toolbar-label">{activeStyle.shortLabel}</span>
      </button>

      <button
        type="button"
        className={`raasta-toolbar-btn is-live ${openPopover === 'layers' ? 'is-active' : ''}`}
        onClick={() => onTogglePopover('layers')}
        aria-expanded={openPopover === 'layers'}
        aria-label="Map layers panel"
        title="Toggle 3D buildings, terrain, and labels"
      >
        <LayersIcon className="raasta-icon-sm" />
        <span className="raasta-toolbar-label">Layers</span>
        <span className="raasta-toolbar-count">{activeLayerCount}</span>
      </button>

      <MapModeToggle viewMode={viewMode} onChangeMode={onChangeMode} />

      <button
        type="button"
        className={`raasta-toolbar-btn is-live ${ecoMode ? 'is-eco-on' : ''}`}
        onClick={onToggleEcoMode}
        aria-pressed={ecoMode}
        aria-label={ecoMode ? 'Low battery and low data mode enabled' : 'Enable eco low power mode'}
        title={
          ecoMode
            ? 'Eco Power & Data Saver ON (~29 FPS animated, 0 FPS idle, cached corridor)'
            : 'Full refresh rate mode (tap to enable Eco Power Saver)'
        }
      >
        <svg viewBox="0 0 24 24" className="raasta-icon-sm" aria-hidden="true">
          <path
            d="M19 5c-7 0-12 4-12 11 0 1.4.4 2.7 1 3.8M19 5c0 7-4 12-11 12M7 19c1.5-2.5 4.2-4.8 8-6.5"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <span className="raasta-toolbar-label">Eco</span>
      </button>

      <LocationButton
        gpsStatus={gpsStatus}
        isTracking={isTracking}
        isOpen={openPopover === 'location'}
        onClick={onLocationClick}
      />
    </div>
  )
}
