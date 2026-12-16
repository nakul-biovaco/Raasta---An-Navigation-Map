import { ChevronIcon, RaastaLogoMark } from '../Icons'

interface AppHeaderProps {
  isMobileExpanded?: boolean
  onToggleMobileExpand?: () => void
}

export function AppHeader({
  isMobileExpanded = true,
  onToggleMobileExpand,
}: AppHeaderProps) {
  return (
    <header className="raasta-sidebar-header">
      <div className="raasta-brand-identity">
        <RaastaLogoMark className="raasta-brand-logo" />
        <div className="raasta-brand-copy">
          <span className="raasta-brand-name">RaastaAI</span>
          <p className="raasta-brand-tagline">
            India Navigation &amp; Road Routing
          </p>
        </div>
      </div>

      {onToggleMobileExpand && (
        <button
          type="button"
          className="raasta-mobile-sheet-toggle"
          onClick={onToggleMobileExpand}
          aria-expanded={isMobileExpanded}
          aria-label={
            isMobileExpanded
              ? 'Minimize planner panel'
              : 'Expand planner panel'
          }
          title={
            isMobileExpanded
              ? 'Minimize planner panel'
              : 'Expand planner panel'
          }
        >
          <span>{isMobileExpanded ? 'Map' : 'Plan'}</span>
          <ChevronIcon
            className="raasta-icon-sm"
            rotated={isMobileExpanded}
          />
        </button>
      )}
    </header>
  )
}
