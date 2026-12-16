import { useState } from 'react'
import type { CorridorTrafficResponse } from '@raasta/shared-types'
import type { NavigationMode } from '../../hooks/useVehiclePlayback'
import {
  formatRemainingDuration,
  formatTurnDistance,
} from '../../utils/turnNavigation'
import type {
  ManeuverIconKind,
  TurnGuidanceSnapshot,
} from '../../utils/turnNavigation'
import { ChevronIcon, CloseIcon } from '../Icons'

interface TurnByTurnBannerProps {
  mode: Exclude<NavigationMode, 'idle'>
  guidance: TurnGuidanceSnapshot
  isGpsLocating: boolean
  isRerouting?: boolean
  isVoiceMuted: boolean
  traffic?: CorridorTrafficResponse | null
  onToggleVoice: () => void
  onRepeatVoice: (text: string) => void
  onExitNavigation: () => void
}

function ManeuverGlyph({ kind }: { kind: ManeuverIconKind }) {
  switch (kind) {
    case 'left':
      return (
        <svg viewBox="0 0 24 24" className="raasta-tbt-glyph" aria-hidden="true">
          <path
            d="M16 20V11a3 3 0 0 0-3-3H6m0 0 4-4M6 8l4 4"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.4}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )
    case 'right':
      return (
        <svg viewBox="0 0 24 24" className="raasta-tbt-glyph" aria-hidden="true">
          <path
            d="M8 20V11a3 3 0 0 1 3-3h7m0 0-4-4m4 4-4 4"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.4}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )
    case 'slight_left':
      return (
        <svg viewBox="0 0 24 24" className="raasta-tbt-glyph" aria-hidden="true">
          <path
            d="M15 20v-5.5a3 3 0 0 0-.9-2.1L7.5 6m0 0H12m-4.5 0v4.5"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.4}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )
    case 'slight_right':
      return (
        <svg viewBox="0 0 24 24" className="raasta-tbt-glyph" aria-hidden="true">
          <path
            d="M9 20v-5.5a3 3 0 0 1 .9-2.1L16.5 6m0 0H12m4.5 0v4.5"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.4}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )
    case 'uturn':
      return (
        <svg viewBox="0 0 24 24" className="raasta-tbt-glyph" aria-hidden="true">
          <path
            d="M17 20V9a5 5 0 0 0-10 0v7m0 0-3-3m3 3 3-3"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.4}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )
    case 'arrive':
      return (
        <svg viewBox="0 0 24 24" className="raasta-tbt-glyph" aria-hidden="true">
          <path
            d="M12 21s-6-5.2-6-10a6 6 0 1 1 12 0c0 4.8-6 10-6 10Z"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.2}
          />
          <circle cx="12" cy="11" r="2.2" fill="currentColor" />
        </svg>
      )
    default:
      return (
        <svg viewBox="0 0 24 24" className="raasta-tbt-glyph" aria-hidden="true">
          <path
            d="M12 20V5m0 0-4.5 4.5M12 5l4.5 4.5"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.4}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )
  }
}

export function TurnByTurnBanner({
  mode,
  guidance,
  isGpsLocating,
  isRerouting = false,
  isVoiceMuted,
  traffic = null,
  onToggleVoice,
  onRepeatVoice,
  onExitNavigation,
}: TurnByTurnBannerProps) {
  const [stepsExpanded, setStepsExpanded] = useState(false)

  const {
    currentStep,
    nextStep,
    distanceToManeuverMeters,
    remainingRouteMeters,
    remainingSeconds,
    offRouteMeters,
    hasArrived,
    allSteps,
    activeFlyover,
  } = guidance

  const isOffRoute =
    mode === 'live_nav' &&
    (isRerouting || (offRouteMeters !== null && offRouteMeters > 45))

  const upcomingList = allSteps.filter((s) => s.index >= currentStep.index).slice(0, 8)

  return (
    <div
      className="raasta-tbt-wrap"
      role="region"
      aria-label="Turn by turn navigation guidance"
    >
      <div className={`raasta-tbt-banner ${isOffRoute ? 'is-offroute' : ''}`}>
        <div className="raasta-tbt-icon-box">
          <ManeuverGlyph kind={currentStep.maneuverKind} />
        </div>

        <button
          type="button"
          className="raasta-tbt-main-btn"
          onClick={() => setStepsExpanded((prev) => !prev)}
          aria-expanded={stepsExpanded}
          title="Tap to view upcoming turn-by-turn steps"
        >
          <div className="raasta-tbt-dist-row">
            <strong className="raasta-tbt-dist">
              {hasArrived
                ? 'Arrived'
                : isRerouting
                  ? 'Rerouting…'
                  : isOffRoute && offRouteMeters !== null
                    ? `${formatTurnDistance(Math.round(offRouteMeters))} off route`
                    : formatTurnDistance(distanceToManeuverMeters)}
            </strong>

            <span className="raasta-tbt-mode-tag">
              {mode === 'live_nav'
                ? isRerouting
                  ? 'AUTO REROUTE'
                  : isGpsLocating
                    ? 'Acquiring GPS…'
                    : 'LIVE'
                : 'ROAD PREVIEW'}
            </span>
          </div>

          <p className="raasta-tbt-instruction">
            {isRerouting
              ? 'Fetching new road route from your current location…'
              : isOffRoute
                ? 'Off route — recalculating from current road'
                : currentStep.text}
          </p>

          <div className="raasta-tbt-meta-row">
            <span>
              {formatRemainingDuration(remainingSeconds)} ·{' '}
              {(remainingRouteMeters / 1000).toFixed(1)} km left
              {traffic ? ` · ${traffic.overallCongestionPercent}% traffic` : ''}
            </span>
            {upcomingList.length > 1 && (
              <span className="raasta-tbt-steps-hint">
                <ChevronIcon className="raasta-icon-xs" rotated={stepsExpanded} />
              </span>
            )}
          </div>
        </button>

        <button
          type="button"
          className={`raasta-tbt-voice-btn ${isVoiceMuted ? 'is-muted' : 'is-speaking'}`}
          onClick={() => {
            if (isVoiceMuted) {
              onToggleVoice()
              onRepeatVoice(
                isRerouting
                  ? 'Off route. Recalculating from your current location.'
                  : isOffRoute
                    ? 'Off route — recalculating from current road'
                    : currentStep.text,
              )
            } else {
              onToggleVoice()
            }
          }}
          aria-pressed={!isVoiceMuted}
          aria-label={isVoiceMuted ? 'Unmute voice guidance' : 'Mute voice guidance'}
          title={isVoiceMuted ? 'Turn voice alerts ON' : 'Voice alerts ON (tap to mute)'}
        >
          {isVoiceMuted ? (
            <svg viewBox="0 0 24 24" className="raasta-icon-sm" aria-hidden="true">
              <path
                d="M11 5 6 9H3v6h3l5 4V5Zm10 4-6 6m0-6 6 6"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" className="raasta-icon-sm" aria-hidden="true">
              <path
                d="M11 5 6 9H3v6h3l5 4V5Zm4.5 3.5a5 5 0 0 1 0 7m3-9.5a8.5 8.5 0 0 1 0 12"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </button>

        <button
          type="button"
          className="raasta-tbt-close-btn"
          onClick={onExitNavigation}
          aria-label={mode === 'live_nav' ? 'Exit navigation' : 'Close preview'}
          title={mode === 'live_nav' ? 'End navigation' : 'Exit road preview'}
        >
          <CloseIcon className="raasta-icon-sm" />
        </button>
      </div>

      {activeFlyover && !hasArrived && !stepsExpanded && (
        <div
          className={`raasta-tbt-flyover-card is-${activeFlyover.event.safetyLevel} is-stage-${activeFlyover.stage}`}
          role="status"
          aria-live="polite"
        >
          <div className="raasta-tbt-flyover-top">
            <span className="raasta-tbt-flyover-badge">
              {activeFlyover.event.action === 'keep_side_road'
                ? `↙ SIDE ROAD · KEEP ${activeFlyover.event.recommendedSide.toUpperCase()}`
                : activeFlyover.event.action === 'keep_surface_road'
                  ? `↗ SURFACE ROAD · KEEP ${activeFlyover.event.recommendedSide.toUpperCase()}`
                  : activeFlyover.event.action === 'take_underpass'
                    ? `⬇ TAKE UNDERPASS · KEEP ${activeFlyover.event.recommendedSide.toUpperCase()}`
                    : `⬆ TAKE FLYOVER · KEEP ${activeFlyover.event.recommendedSide.toUpperCase()}`}
            </span>
            <strong className="raasta-tbt-flyover-dist">
              {activeFlyover.distanceAheadMeters > 0
                ? `${formatTurnDistance(activeFlyover.distanceAheadMeters)} ahead`
                : 'At fork now'}
            </strong>
          </div>

          <strong className="raasta-tbt-flyover-title">
            {activeFlyover.event.headline}
          </strong>

          <div className="raasta-tbt-flyover-lanes">
            <div className="raasta-flyover-chip is-safe">
              <strong>SAFE SIDE:</strong> {activeFlyover.event.safeSideDetail}
            </div>
            <div className="raasta-flyover-chip is-harmful">
              <strong>HARMFUL / AVOID:</strong>{' '}
              {activeFlyover.event.harmfulSideWarning}
            </div>
          </div>

          <p className="raasta-tbt-flyover-poss">
            {activeFlyover.event.possibilityNote}
          </p>
        </div>
      )}

      {nextStep && !hasArrived && !stepsExpanded && (
        <div className="raasta-tbt-then-pill">
          <span className="raasta-tbt-then-label">Then</span>
          <ManeuverGlyph kind={nextStep.maneuverKind} />
          <span className="raasta-tbt-then-text">{nextStep.text}</span>
        </div>
      )}

      {stepsExpanded && upcomingList.length > 0 && (
        <ol className="raasta-tbt-steps-drawer" aria-label="Upcoming turns">
          {upcomingList.map((step) => (
            <li
              key={step.index}
              className={`raasta-tbt-step-item ${
                step.index === currentStep.index ? 'is-current' : ''
              }`}
            >
              <ManeuverGlyph kind={step.maneuverKind} />
              <div className="raasta-tbt-step-copy">
                <span className="raasta-tbt-step-text">{step.text}</span>
                {step.stepLengthMeters > 0 && (
                  <span className="raasta-tbt-step-len">
                    {formatTurnDistance(step.stepLengthMeters)}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
