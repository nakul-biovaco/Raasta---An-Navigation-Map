import { useId } from 'react'

interface RealisticSpeedGaugeProps {
  speedKmh: number
  isSim?: boolean
  size?: 'hud' | 'dock'
  accuracyMeters?: number | null
}

const CX = 80
const CY = 66
const ARC_R = 54
const DIAL_START_DEG = 152
const DIAL_SWEEP_DEG = 236

function polarPoint(cx: number, cy: number, radius: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180
  return {
    x: cx + radius * Math.cos(rad),
    y: cy + radius * Math.sin(rad),
  }
}

function buildArcPath(
  cx: number,
  cy: number,
  radius: number,
  startDeg: number,
  endDeg: number,
): string {
  const start = polarPoint(cx, cy, radius, startDeg)
  const end = polarPoint(cx, cy, radius, endDeg)
  const sweep = endDeg - startDeg
  const largeArcFlag = sweep > 180 ? 1 : 0
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius} ${radius} 0 ${largeArcFlag} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`
}

const BASE_ARC_PATH = buildArcPath(
  CX,
  CY,
  ARC_R,
  DIAL_START_DEG,
  DIAL_START_DEG + DIAL_SWEEP_DEG,
)
const WARN_ARC_PATH = buildArcPath(
  CX,
  CY,
  ARC_R,
  DIAL_START_DEG + (100 / 140) * DIAL_SWEEP_DEG,
  DIAL_START_DEG + DIAL_SWEEP_DEG,
)
const ARC_LENGTH = 2 * Math.PI * ARC_R * (DIAL_SWEEP_DEG / 360)

const TICKS = Array.from({ length: 29 }, (_, idx) => {
  const value = idx * 5
  const ratio = value / 140
  const angle = DIAL_START_DEG + ratio * DIAL_SWEEP_DEG
  const isMajor = value % 20 === 0
  const isMedium = !isMajor && value % 10 === 0
  const outerR = 60
  const innerR = isMajor ? 49 : isMedium ? 53 : 56
  const outer = polarPoint(CX, CY, outerR, angle)
  const inner = polarPoint(CX, CY, innerR, angle)
  const labelPt = isMajor ? polarPoint(CX, CY, 38.5, angle) : null
  return {
    value,
    isMajor,
    isMedium,
    isHigh: value >= 100,
    x1: outer.x,
    y1: outer.y,
    x2: inner.x,
    y2: inner.y,
    labelX: labelPt?.x ?? 0,
    labelY: labelPt?.y ?? 0,
  }
})

export function RealisticSpeedGauge({
  speedKmh,
  isSim = false,
  size = 'hud',
  accuracyMeters = null,
}: RealisticSpeedGaugeProps) {
  const gradId = useId()
  const maxDialKmh = speedKmh > 135 ? 160 : 140
  const safeSpeed = Math.max(0, Math.min(maxDialKmh, speedKmh))
  const ratio = safeSpeed / maxDialKmh
  const needleRotateDeg = DIAL_START_DEG + ratio * DIAL_SWEEP_DEG - 270
  const dashOffset = ARC_LENGTH * (1 - Math.min(1, safeSpeed / 140))

  const isFast = safeSpeed >= 100
  const toneClass = isFast ? 'is-fast' : isSim ? 'is-sim' : 'is-live'

  return (
    <div
      className={`raasta-gauge-shell raasta-gauge-${size} ${toneClass}`}
      aria-label={`Speed ${Math.round(speedKmh)} kilometres per hour`}
    >
      <svg viewBox="0 0 160 156" className="raasta-gauge-svg" aria-hidden="true">
        <defs>
          <radialGradient id={gradId} cx="50%" cy="38%" r="62%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="72%" stopColor="#f5f9f7" />
            <stop offset="100%" stopColor="#e6efe9" />
          </radialGradient>
        </defs>

        {/* Outer metallic bezel & recessed face */}
        <circle cx={CX} cy={CY} r="66" className="raasta-gauge-bezel" />
        <circle cx={CX} cy={CY} r="63" fill={`url(#${gradId})`} />

        {/* Subtle warning zone band (100-140 km/h) */}
        <path d={WARN_ARC_PATH} className="raasta-gauge-warn-band" />

        {/* Track arc & live illuminated fill arc */}
        <path d={BASE_ARC_PATH} className="raasta-gauge-track" />
        <path
          d={BASE_ARC_PATH}
          className={`raasta-gauge-fill ${toneClass}`}
          strokeDasharray={ARC_LENGTH}
          strokeDashoffset={dashOffset}
        />

        {/* Tick marks + major numerals */}
        {TICKS.map((tick) => (
          <g key={tick.value}>
            <line
              x1={tick.x1}
              y1={tick.y1}
              x2={tick.x2}
              y2={tick.y2}
              className={`raasta-gauge-tick ${
                tick.isMajor
                  ? 'is-major'
                  : tick.isMedium
                    ? 'is-medium'
                    : 'is-minor'
              } ${tick.isHigh ? 'is-high' : ''}`}
            />
            {tick.isMajor && (
              <text
                x={tick.labelX}
                y={tick.labelY}
                textAnchor="middle"
                dominantBaseline="central"
                className={`raasta-gauge-num ${tick.isHigh ? 'is-high' : ''}`}
              >
                {maxDialKmh === 160 && tick.value === 140 ? '160' : tick.value}
              </text>
            )}
          </g>
        ))}

        {/* Pivoting forward-only needle anchored cleanly at hub (0,0) so it never touches lower readout */}
        <g transform={`translate(${CX}, ${CY})`}>
          <g
            className="raasta-gauge-needle-group"
            style={{ transform: `rotate(${needleRotateDeg.toFixed(1)}deg)` }}
          >
            <polygon
              points="-1.3,-11 1.3,-11 0.5,-46 -0.5,-46"
              className={`raasta-gauge-needle ${toneClass}`}
            />
          </g>
          <circle cx="0" cy="0" r="4" className="raasta-gauge-hub" />
          <circle cx="0" cy="0" r="1.6" className="raasta-gauge-hub-core" />
        </g>
      </svg>

      {/* Dedicated recessed lower digital LCD readout cleanly below hub */}
      <div className="raasta-gauge-digital">
        <span className="raasta-gauge-speed-value">{Math.round(speedKmh)}</span>
        <span className="raasta-gauge-speed-unit">km/h</span>
        {accuracyMeters !== null && accuracyMeters !== undefined && (
          <span className="raasta-gauge-acc">±{Math.round(accuracyMeters)}m</span>
        )}
      </div>
    </div>
  )
}
