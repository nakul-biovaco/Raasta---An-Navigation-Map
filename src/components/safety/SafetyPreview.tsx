import { ShieldIcon } from '../Icons'

const SAFETY_INDICATORS = [
  { label: 'Road Conditions', status: 'Coming Soon' },
  { label: 'Traffic Intelligence', status: 'Coming Soon' },
  { label: 'Hazard Alerts', status: 'Coming Soon' },
] as const

export function SafetyPreview() {
  return (
    <section
      className="raasta-sidebar-card"
      aria-labelledby="raasta-safety-heading"
    >
      <div className="raasta-section-header">
        <div className="raasta-title-with-icon">
          <span className="raasta-card-icon-badge" aria-hidden="true">
            <ShieldIcon className="raasta-icon-sm" />
          </span>
          <h2 id="raasta-safety-heading" className="raasta-section-title">
            Road Safety Intelligence
          </h2>
        </div>
      </div>

      <p className="raasta-section-desc">
        Understand road conditions, hazards and route risks before travelling.
      </p>

      <ul className="raasta-indicator-list">
        {SAFETY_INDICATORS.map((item) => (
          <li key={item.label} className="raasta-indicator-row">
            <span className="raasta-indicator-name">{item.label}</span>
            <span className="raasta-soon-pill">{item.status}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
