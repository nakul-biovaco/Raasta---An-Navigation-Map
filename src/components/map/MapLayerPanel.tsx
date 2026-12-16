import { INDIA_PITCH_LIMITS, SCALE_3D_LIMITS } from '../../config/mapConfig'
import type {
  Dynamic3DSettings,
  LayerToggleState,
  MapLayerCapabilities,
  MapLayerControlDescriptor,
} from '../../types/map'
import { CloseIcon } from '../Icons'

interface MapLayerPanelProps {
  controls: readonly MapLayerControlDescriptor[]
  layers: LayerToggleState
  settings3D: Dynamic3DSettings
  pitch: number
  capabilities: MapLayerCapabilities
  onToggleLayer: (layerId: keyof LayerToggleState) => void
  onUpdate3DSetting: <K extends keyof Dynamic3DSettings>(
    key: K,
    value: Dynamic3DSettings[K],
  ) => void
  onSetPitch: (pitch: number) => void
  onClose: () => void
}

const SCALE_PRESETS = [0, 1, 10, 50, 100] as const
const PITCH_PRESETS = [0, 60, 85, 120, 180] as const

function isToggleableLayerId(
  id: MapLayerControlDescriptor['id'],
): id is keyof LayerToggleState {
  return (
    id === 'buildings3d' ||
    id === 'gardens3d' ||
    id === 'roads3d' ||
    id === 'rivers3d' ||
    id === 'roadLabels' ||
    id === 'placeLabels' ||
    id === 'terrain' ||
    id === 'satellite'
  )
}

function formatScale(value: number): string {
  return Number.isInteger(value) ? `${value}×` : `${value.toFixed(1)}×`
}

export function MapLayerPanel({
  controls,
  layers,
  settings3D,
  pitch,
  capabilities,
  onToggleLayer,
  onUpdate3DSetting,
  onSetPitch,
  onClose,
}: MapLayerPanelProps) {
  const roundedPitch = Math.round(pitch)

  return (
    <section
      className="raasta-map-popover raasta-studio-popover"
      aria-label="Map layers and 3D controls"
    >
      <div className="raasta-popover-header">
        <div>
          <h3 className="raasta-popover-title">3D Studio &amp; Map Layers</h3>
          <p className="raasta-popover-subtitle">
            Dynamic 0×–100× scale &amp; 0°–180° pitch
          </p>
        </div>
        <button
          type="button"
          className="raasta-popover-close"
          onClick={onClose}
          aria-label="Close map layers panel"
        >
          <CloseIcon className="raasta-icon-xs" />
        </button>
      </div>

      {/* Live 0°–180° Camera Pitch Controller */}
      <div className="raasta-studio-slider-card">
        <div className="raasta-slider-header">
          <span className="raasta-slider-label">Camera Pitch</span>
          <span className="raasta-slider-value">{roundedPitch}°</span>
        </div>
        <input
          type="range"
          className="raasta-range-slider"
          min={INDIA_PITCH_LIMITS.minPitch}
          max={INDIA_PITCH_LIMITS.maxPitch}
          step={1}
          value={roundedPitch}
          onChange={(e) => onSetPitch(Number(e.target.value))}
          aria-label="Dynamic camera pitch 0 to 180 degrees"
        />
        <div className="raasta-preset-row">
          {PITCH_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className={`raasta-exag-btn ${
                Math.abs(roundedPitch - preset) <= 2 ? 'is-active' : ''
              }`}
              onClick={() => onSetPitch(preset)}
            >
              {preset}°
            </button>
          ))}
        </div>
      </div>

      <ul className="raasta-layer-list">
        {controls.map((control) => {
          const layerKey = isToggleableLayerId(control.id) ? control.id : null
          const isChecked = layerKey ? layers[layerKey] : false
          const isDisabled = !control.isAvailable || !layerKey

          return (
            <li key={control.id} className="raasta-layer-item">
              <div className="raasta-layer-row">
                <div className="raasta-layer-copy">
                  <span className="raasta-layer-name">{control.label}</span>
                  <span className="raasta-layer-desc">{control.description}</span>
                </div>

                {layerKey && control.isAvailable ? (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isChecked}
                    aria-label={`Toggle ${control.label}`}
                    className={`raasta-switch ${isChecked ? 'is-on' : ''}`}
                    disabled={isDisabled}
                    onClick={() => onToggleLayer(layerKey)}
                  >
                    <span className="raasta-switch-thumb" />
                  </button>
                ) : (
                  <span className="raasta-muted-tag">
                    {control.isComingSoon ? 'Soon' : 'Unavailable'}
                  </span>
                )}
              </div>

              {control.id === 'buildings3d' && control.isAvailable && (
                <div className="raasta-terrain-subpanel">
                  <div className="raasta-slider-header">
                    <span className="raasta-terrain-status">Building Height</span>
                    <span className="raasta-slider-value">
                      {formatScale(settings3D.buildingScale)}
                    </span>
                  </div>
                  <input
                    type="range"
                    className="raasta-range-slider"
                    min={SCALE_3D_LIMITS.minScale}
                    max={SCALE_3D_LIMITS.maxScale}
                    step={0.5}
                    value={settings3D.buildingScale}
                    onChange={(e) =>
                      onUpdate3DSetting('buildingScale', Number(e.target.value))
                    }
                    aria-label="3D buildings scale 0x to 100x"
                  />
                  <div className="raasta-preset-row">
                    {SCALE_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        className={`raasta-exag-btn ${
                          Math.abs(settings3D.buildingScale - preset) < 0.25
                            ? 'is-active'
                            : ''
                        }`}
                        onClick={() =>
                          onUpdate3DSetting('buildingScale', preset)
                        }
                      >
                        {preset}×
                      </button>
                    ))}
                  </div>
                  <div className="raasta-slider-header">
                    <span className="raasta-terrain-status">Visibility</span>
                    <span className="raasta-slider-value">
                      {Math.round(settings3D.buildingOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    className="raasta-range-slider"
                    min={0.1}
                    max={1}
                    step={0.05}
                    value={settings3D.buildingOpacity}
                    onChange={(e) =>
                      onUpdate3DSetting(
                        'buildingOpacity',
                        Number(e.target.value),
                      )
                    }
                    aria-label="3D buildings visibility opacity"
                  />
                </div>
              )}

              {control.id === 'terrain' &&
                layers.terrain &&
                control.isAvailable && (
                  <div className="raasta-terrain-subpanel">
                    <div className="raasta-slider-header">
                      <span
                        className="raasta-terrain-status"
                        data-terrain-status={capabilities.terrainStatus}
                      >
                        {capabilities.terrainStatus === 'loading'
                          ? 'Loading DEM tiles…'
                          : 'Mountain Scale'}
                      </span>
                      <span className="raasta-slider-value">
                        {formatScale(settings3D.terrainExaggeration)}
                      </span>
                    </div>
                    <input
                      type="range"
                      className="raasta-range-slider"
                      min={SCALE_3D_LIMITS.minScale}
                      max={SCALE_3D_LIMITS.maxScale}
                      step={0.5}
                      value={settings3D.terrainExaggeration}
                      onChange={(e) =>
                        onUpdate3DSetting(
                          'terrainExaggeration',
                          Number(e.target.value),
                        )
                      }
                      aria-label="Terrain exaggeration 0x to 100x"
                    />
                    <div
                      className="raasta-preset-row"
                      role="group"
                      aria-label="Terrain exaggeration presets"
                    >
                      {SCALE_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          className={`raasta-exag-btn ${
                            Math.abs(settings3D.terrainExaggeration - preset) <
                            0.25
                              ? 'is-active'
                              : ''
                          }`}
                          onClick={() =>
                            onUpdate3DSetting('terrainExaggeration', preset)
                          }
                        >
                          {preset}×
                        </button>
                      ))}
                    </div>
                  </div>
                )}

              {control.id === 'gardens3d' &&
                layers.gardens3d &&
                control.isAvailable && (
                  <div className="raasta-terrain-subpanel">
                    <div className="raasta-slider-header">
                      <span className="raasta-terrain-status">
                        Canopy &amp; Garden Scale
                      </span>
                      <span className="raasta-slider-value">
                        {formatScale(settings3D.environmentScale)}
                      </span>
                    </div>
                    <input
                      type="range"
                      className="raasta-range-slider"
                      min={SCALE_3D_LIMITS.minScale}
                      max={SCALE_3D_LIMITS.maxScale}
                      step={0.5}
                      value={settings3D.environmentScale}
                      onChange={(e) =>
                        onUpdate3DSetting(
                          'environmentScale',
                          Number(e.target.value),
                        )
                      }
                      aria-label="3D gardens canopy scale 0x to 100x"
                    />
                  </div>
                )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
