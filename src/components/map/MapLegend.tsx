import { useState } from 'react'
import { ChevronIcon, LayersIcon } from '../Icons'

const LEGEND_ITEMS = [
  { label: 'Selected Route', color: '#18a37b', kind: 'line' },
  { label: 'Alternative Route', color: '#64748b', kind: 'line' },
  { label: 'Highways & Arterials', color: '#f3b778', kind: 'line' },
  { label: 'Urban Areas', color: '#e6dfd3', kind: 'swatch' },
  { label: 'Parks & Green Cover', color: '#cfe5be', kind: 'swatch' },
  { label: 'Rivers & Coastline', color: '#9ec7f3', kind: 'swatch' },
] as const

export function MapLegend() {
  const [isOpen, setIsOpen] = useState(false)

  return (
    <section className="raasta-map-legend" aria-label="Map legend">
      <button
        type="button"
        className="raasta-legend-toggle"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
      >
        <span className="raasta-legend-toggle-left">
          <LayersIcon className="raasta-icon-xs" />
          <span>Map Legend</span>
        </span>
        <ChevronIcon className="raasta-icon-xs" rotated={isOpen} />
      </button>

      {isOpen && (
        <ul className="raasta-legend-list">
          {LEGEND_ITEMS.map((item) => (
            <li key={item.label} className="raasta-legend-item">
              <span
                className={`raasta-legend-key ${item.kind === 'line' ? 'is-line' : ''}`}
                style={{ backgroundColor: item.color }}
                aria-hidden="true"
              />
              <span>{item.label}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
