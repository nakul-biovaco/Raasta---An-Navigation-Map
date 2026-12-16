import { MAP_STYLES } from '../../config/mapStyles'
import type { MapStyleId } from '../../types/map'
import { CheckIcon, CloseIcon } from '../Icons'

interface MapStyleSelectorProps {
  activeStyleId: MapStyleId
  isStyleSwitching: boolean
  onSelectStyle: (styleId: MapStyleId) => void
  onClose: () => void
}

export function MapStyleSelector({
  activeStyleId,
  isStyleSwitching,
  onSelectStyle,
  onClose,
}: MapStyleSelectorProps) {
  return (
    <section
      className="raasta-map-popover"
      aria-label="Map style selector"
    >
      <div className="raasta-popover-header">
        <div>
          <h3 className="raasta-popover-title">Map Appearance</h3>
          <p className="raasta-popover-subtitle">
            {isStyleSwitching
              ? 'Loading style resources…'
              : 'Select base cartography'}
          </p>
        </div>
        <button
          type="button"
          className="raasta-popover-close"
          onClick={onClose}
          aria-label="Close map style selector"
        >
          <CloseIcon className="raasta-icon-xs" />
        </button>
      </div>

      <div className="raasta-style-list" role="radiogroup" aria-label="Map styles">
        {MAP_STYLES.map((style) => {
          const isSelected = activeStyleId === style.id
          return (
            <button
              key={style.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              disabled={!style.isAvailable}
              className={`raasta-style-option ${isSelected ? 'is-selected' : ''} ${
                !style.isAvailable ? 'is-unavailable' : ''
              }`}
              onClick={() => onSelectStyle(style.id)}
              title={style.unavailableReason ?? style.description}
            >
              <span
                className={`raasta-style-swatch swatch-${style.id}`}
                aria-hidden="true"
              />
              <span className="raasta-style-copy">
                <span className="raasta-style-name">{style.label}</span>
                <span className="raasta-style-desc">
                  {style.isAvailable
                    ? style.description
                    : style.unavailableReason ?? style.description}
                </span>
              </span>
              {isSelected ? (
                <span className="raasta-style-check" aria-hidden="true">
                  <CheckIcon className="raasta-icon-xs" />
                </span>
              ) : !style.isAvailable ? (
                <span className="raasta-muted-tag">Unavailable</span>
              ) : null}
            </button>
          )
        })}
      </div>
    </section>
  )
}
