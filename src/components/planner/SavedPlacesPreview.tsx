import { BriefcaseIcon, HomeIcon, PlusIcon } from '../Icons'

const SAVED_PLACE_PREVIEWS = [
  {
    label: 'Home',
    hint: 'Set home location',
    icon: HomeIcon,
  },
  {
    label: 'Work',
    hint: 'Set work location',
    icon: BriefcaseIcon,
  },
  {
    label: 'Add a place',
    hint: 'Save frequent destination',
    icon: PlusIcon,
  },
] as const

export function SavedPlacesPreview() {
  return (
    <section
      className="raasta-sidebar-card"
      aria-labelledby="raasta-saved-heading"
    >
      <div className="raasta-section-header">
        <h2 id="raasta-saved-heading" className="raasta-section-title">
          Saved Places
        </h2>
        <span className="raasta-preview-pill">Preview</span>
      </div>

      <ul className="raasta-places-list">
        {SAVED_PLACE_PREVIEWS.map(({ label, hint, icon: Icon }) => (
          <li key={label} className="raasta-place-item" aria-disabled="true">
            <span className="raasta-place-icon-wrap" aria-hidden="true">
              <Icon className="raasta-icon-sm" />
            </span>
            <div className="raasta-place-copy">
              <span className="raasta-place-label">{label}</span>
              <span className="raasta-place-hint">{hint}</span>
            </div>
            <span className="raasta-muted-tag">Soon</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
