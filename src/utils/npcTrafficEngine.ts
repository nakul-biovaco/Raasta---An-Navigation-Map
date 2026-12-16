import type {
  CorridorTrafficResponse,
  LngLatCoordinate,
  TrafficCongestionLevel,
} from '@raasta/shared-types'
import type { VehiclePose } from '../components/map/Vehicle3DLayer'
import type { SupportedRouteVehicle } from '../hooks/useRouteCalculation'

export interface TrafficTrack {
  coords: LngLatCoordinate[]
  cumDistM: number[]
  segBearings: number[]
  totalDistM: number
}

export interface TrafficQueueAnalysis {
  status:
    | 'clear'
    | 'overtaking'
    | 'can_overtake'
    | 'queue_slow'
    | 'stopped_in_traffic'
    | 'hold_lane'
  headline: string
  detail: string
  stoppedVehiclesAhead: number
  nearestAheadMeters: number | null
  nearestAheadSpeedKmh: number | null
  estimatedQueueWaitMin: number | null
}

interface NpcAgent {
  id: number
  vehicleType: SupportedRouteVehicle
  direction: 1 | -1
  alongM: number
  baseCruiseKmh: number
  currentSpeedMps: number
  laneOffsetM: number
  targetLaneOffsetM: number
  rollDeg: number
  brakeIntensity: number
  tintRgb: [number, number, number]
  label: string
  stopPhase: number
}

export interface NpcStepResult {
  heroLaneOffsetM: number
  heroTargetSpeedCapKmh: number | null
  heroForceBrake: boolean
  analysis: TrafficQueueAnalysis
}

const NPC_LIVERIES: Array<{
  type: SupportedRouteVehicle
  tint: [number, number, number]
  cruise: number
  label: string
}> = [
  { type: 'car', tint: [0.84, 0.87, 0.9, 0.99].slice(0, 3) as [number, number, number], cruise: 56, label: 'Silver Sedan' },
  { type: 'truck', tint: [0.85, 0.45, 0.12], cruise: 36, label: 'Cargo Truck' },
  { type: 'motorcycle', tint: [0.82, 0.16, 0.18], cruise: 62, label: 'Sport Bike' },
  { type: 'car', tint: [0.14, 0.34, 0.62], cruise: 64, label: 'Blue Hatchback' },
  { type: 'car', tint: [0.92, 0.72, 0.16], cruise: 50, label: 'City Cab' },
  { type: 'motorcycle', tint: [0.22, 0.25, 0.3], cruise: 48, label: 'Commuter Bike' },
  { type: 'truck', tint: [0.16, 0.42, 0.56], cruise: 34, label: 'Logistics Truck' },
  { type: 'car', tint: [0.95, 0.96, 0.96], cruise: 68, label: 'White SUV' },
  { type: 'bicycle', tint: [0.06, 0.68, 0.62], cruise: 17, label: 'Cyclist' },
  { type: 'car', tint: [0.35, 0.4, 0.46], cruise: 58, label: 'Grey Crossover' },
]

function shortestAngleDiffDeg(a: number, b: number): number {
  return ((b - a + 540) % 360) - 180
}

function slerpAngleDeg(a: number, b: number, t: number): number {
  return (a + shortestAngleDiffDeg(a, b) * t + 360) % 360
}

function sampleTrackPoint(
  track: TrafficTrack,
  alongM: number,
): { lng: number; lat: number; bearingDeg: number } {
  const cum = track.cumDistM
  const clamped = Math.max(0, Math.min(track.totalDistM, alongM))
  let lo = 0
  let hi = cum.length - 2
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (cum[mid]! <= clamped) lo = mid
    else hi = mid - 1
  }
  const segStart = cum[lo]!
  const segEnd = cum[lo + 1]!
  const segLen = Math.max(1e-4, segEnd - segStart)
  const ratio = Math.max(0, Math.min(1, (clamped - segStart) / segLen))
  const p0 = track.coords[lo]!
  const p1 = track.coords[lo + 1]!
  const lng = p0[0] + ratio * (p1[0] - p0[0])
  const lat = p0[1] + ratio * (p1[1] - p0[1])
  let bearing = track.segBearings[lo] ?? 0
  if (ratio > 0.7 && lo + 1 < track.segBearings.length) {
    bearing = slerpAngleDeg(
      bearing,
      track.segBearings[lo + 1]!,
      ((ratio - 0.7) / 0.3) * 0.55,
    )
  }
  return { lng, lat, bearingDeg: bearing }
}

/** Applies lateral lane shift in meters perpendicular to local travel bearing (positive = driver's right). */
export function offsetLatLngByBearing(
  lng: number,
  lat: number,
  bearingDeg: number,
  lateralRightMeters: number,
): [number, number] {
  if (Math.abs(lateralRightMeters) < 0.05) return [lng, lat]
  const perpRad = ((bearingDeg + 90) * Math.PI) / 180
  const mLat = 111132.92
  const mLng = Math.max(1000, 111412.84 * Math.cos((lat * Math.PI) / 180))
  return [
    lng + (Math.sin(perpRad) * lateralRightMeters) / mLng,
    lat + (Math.cos(perpRad) * lateralRightMeters) / mLat,
  ]
}

interface TrafficBand {
  startM: number
  endM: number
  level: TrafficCongestionLevel
  speedKmh: number
  congestionPct: number
}

function buildTrafficBands(
  traffic: CorridorTrafficResponse | null,
  totalDistM: number,
): TrafficBand[] {
  if (!traffic || traffic.segments.length === 0) {
    return [
      {
        startM: 0,
        endM: Math.max(1, totalDistM),
        level: 'free',
        speedKmh: 58,
        congestionPct: 12,
      },
    ]
  }
  const n = traffic.segments.length
  return traffic.segments.map((seg, i) => ({
    startM: (i / n) * totalDistM,
    endM: ((i + 1) / n) * totalDistM,
    level: seg.congestionLevel,
    speedKmh: seg.currentSpeedKmh,
    congestionPct: seg.congestionPercent,
  }))
}

function queryBandAtDistance(
  bands: TrafficBand[],
  alongM: number,
): TrafficBand {
  for (let i = 0; i < bands.length; i += 1) {
    const b = bands[i]!
    if (alongM <= b.endM || i === bands.length - 1) return b
  }
  return bands[0]!
}

/**
 * Stateful simulator for realistic LHT Indian road NPC traffic:
 * - Spawns ambient trucks, cars, motorcycles & cycles along the active route
 * - Couples NPC speed & braking to backend Traffic segments (including queues/stops)
 * - Coordinates safe right-lane overtaking around slower vehicles for both NPCs & Hero
 * - Analyzes stopped-in-traffic queues and safe overtaking windows in real time
 */
export class NpcTrafficSimulator {
  private agents: NpcAgent[] = []
  private routeSignature = ''
  private heroLaneOffsetM = 0
  private overtakeCooldownUntilMs = 0

  reset(): void {
    this.agents = []
    this.routeSignature = ''
    this.heroLaneOffsetM = 0
    this.overtakeCooldownUntilMs = 0
  }

  private seedPool(
    routeKey: string,
    heroAlongM: number,
    totalDistM: number,
  ): void {
    this.routeSignature = routeKey
    this.heroLaneOffsetM = -0.35
    this.agents = []

    const spanStart = Math.max(20, heroAlongM - 80)
    const spanEnd = Math.min(totalDistM - 25, heroAlongM + 820)
    const windowLen = Math.max(180, spanEnd - spanStart)

    const count = 12
    for (let i = 0; i < count; i += 1) {
      const spec = NPC_LIVERIES[i % NPC_LIVERIES.length]!
      const isOncoming = i % 4 === 3
      const frac = (i + 0.35) / count
      const alongM = Math.max(
        15,
        Math.min(totalDistM - 15, spanStart + frac * windowLen),
      )
      const baseLane = isOncoming
        ? 5.0
        : spec.type === 'truck' || spec.type === 'bicycle'
          ? -1.65
          : i % 3 === 0
            ? 0.2
            : -1.1
      this.agents.push({
        id: i + 1,
        vehicleType: spec.type,
        direction: isOncoming ? -1 : 1,
        alongM,
        baseCruiseKmh: spec.cruise,
        currentSpeedMps: (spec.cruise * 0.75) / 3.6,
        laneOffsetM: baseLane,
        targetLaneOffsetM: baseLane,
        rollDeg: 0,
        brakeIntensity: 0.1,
        tintRgb: spec.tint,
        label: spec.label,
        stopPhase: i * 1.37,
      })
    }
  }

  step(params: {
    routeKey: string
    track: TrafficTrack
    traffic: CorridorTrafficResponse | null
    heroAlongM: number
    heroSpeedKmh: number
    heroSizeScale: number
    isMoving: boolean
    isLiveNav: boolean
    distanceToNextTurnM: number
    distanceToFlyoverSplitM: number | null
    dtSec: number
    nowMs: number
    outNpcPoses: VehiclePose[]
  }): NpcStepResult {
    const {
      routeKey,
      track,
      traffic,
      heroAlongM,
      heroSpeedKmh,
      heroSizeScale,
      isMoving,
      isLiveNav,
      distanceToNextTurnM,
      distanceToFlyoverSplitM,
      dtSec,
      nowMs,
      outNpcPoses,
    } = params

    if (this.routeSignature !== routeKey || this.agents.length === 0) {
      this.seedPool(routeKey, heroAlongM, track.totalDistM)
    }

    const bands = buildTrafficBands(traffic, track.totalDistM)
    const heroBand = queryBandAtDistance(bands, heroAlongM)
    const timeSec = nowMs / 1000

    // Recycle out-of-window NPCs smoothly around active view corridor (-140m .. +880m)
    const minVisibleM = Math.max(10, heroAlongM - 150)
    const maxVisibleM = Math.min(track.totalDistM - 10, heroAlongM + 860)

    for (let i = 0; i < this.agents.length; i += 1) {
      const a = this.agents[i]!
      if (a.alongM < minVisibleM - 40 || a.alongM > maxVisibleM + 40) {
        if (a.direction === 1) {
          a.alongM = Math.min(
            maxVisibleM,
            heroAlongM + 260 + ((a.id * 97) % 520),
          )
        } else {
          a.alongM = Math.min(
            maxVisibleM,
            heroAlongM + 380 + ((a.id * 83) % 420),
          )
        }
      }

      const segBand = queryBandAtDistance(bands, a.alongM)

      // Compute authentic segment + stop-wave speed
      let desiredKmh = Math.min(
        a.baseCruiseKmh,
        segBand.speedKmh * (a.vehicleType === 'truck' ? 0.72 : 0.96),
      )

      if (segBand.level === 'severe') {
        const wave = Math.sin(timeSec * 0.72 + a.stopPhase)
        desiredKmh = wave > -0.15 ? 0 : Math.min(14, segBand.speedKmh * 0.7)
      } else if (segBand.level === 'heavy') {
        const wave = Math.sin(timeSec * 0.55 + a.stopPhase)
        desiredKmh = wave > 0.35 ? 3 : Math.min(20, segBand.speedKmh * 0.85)
      }

      // Check car-following spacing against slower same-direction vehicles immediately ahead
      let blockedAhead = false
      let canNpcPass = a.direction === 1 && segBand.level !== 'severe' && a.vehicleType !== 'truck' && a.vehicleType !== 'bicycle'
      let targetLane =
        a.direction === -1
          ? 5.0
          : a.vehicleType === 'truck' || a.vehicleType === 'bicycle'
            ? -1.65
            : -1.0

      if (a.direction === 1) {
        for (let j = 0; j < this.agents.length; j += 1) {
          if (i === j) continue
          const other = this.agents[j]!
          if (other.direction !== 1) continue
          const gap = other.alongM - a.alongM
          if (gap > 0 && gap < 34) {
            const sameLane = Math.abs(other.laneOffsetM - a.laneOffsetM) < 1.35
            if (sameLane && gap < 22) {
              blockedAhead = true
              desiredKmh = Math.min(desiredKmh, other.currentSpeedMps * 3.6 * 0.88)
            }
            if (Math.abs(other.laneOffsetM - 1.55) < 1.25) {
              canNpcPass = false
            }
          }
        }
        // Keep safe following buffer behind/near Hero so scaled shadows never overlap
        const heroGap = heroAlongM - a.alongM
        const safeSep = Math.max(13, 9.5 * heroSizeScale)
        if (Math.abs(heroGap) < safeSep + 4 && Math.abs(a.laneOffsetM - this.heroLaneOffsetM) < 1.5) {
          if (heroGap > 0) {
            desiredKmh =
              heroGap < safeSep * 0.88
                ? 0
                : Math.min(desiredKmh, heroSpeedKmh * 0.55)
          }
        }
        if (blockedAhead && canNpcPass && desiredKmh < a.baseCruiseKmh * 0.8) {
          targetLane = 1.55
          desiredKmh = Math.min(a.baseCruiseKmh, segBand.speedKmh * 1.05)
        }
      }

      a.targetLaneOffsetM = targetLane
      const prevSpeedMps = a.currentSpeedMps
      const targetSpeedMps = desiredKmh / 3.6
      a.currentSpeedMps +=
        (targetSpeedMps - a.currentSpeedMps) * (1 - Math.exp(-3.4 * dtSec))
      if (a.currentSpeedMps < 0.25 && targetSpeedMps < 0.3) {
        a.currentSpeedMps = 0
      }

      const accel = (a.currentSpeedMps - prevSpeedMps) / Math.max(0.01, dtSec)
      a.brakeIntensity =
        a.currentSpeedMps < 0.8
          ? 0.96
          : accel < -0.55 || blockedAhead
            ? 0.88
            : 0.1

      a.laneOffsetM +=
        (a.targetLaneOffsetM - a.laneOffsetM) * (1 - Math.exp(-4.2 * dtSec))
      a.rollDeg =
        a.vehicleType === 'motorcycle' || a.vehicleType === 'bicycle'
          ? Math.max(-14, Math.min(14, (a.targetLaneOffsetM - a.laneOffsetM) * 4))
          : Math.max(-2.5, Math.min(2.5, (a.targetLaneOffsetM - a.laneOffsetM) * 0.9))

      const stepM = a.currentSpeedMps * dtSec * a.direction
      a.alongM = Math.max(5, Math.min(track.totalDistM - 5, a.alongM + stepM))
    }

    // --- Hero Overtake, Traffic Queue & Real-Time Stop Analysis ---
    let nearestAhead: { npc: NpcAgent; gapM: number } | null = null
    let stoppedOrCrawlingAhead = 0
    let sumQueueKmh = 0
    let rightLaneBusy = false
    let overtakingHeroNpc: NpcAgent | null = null

    for (const a of this.agents) {
      if (a.direction !== 1) continue
      const gap = a.alongM - heroAlongM
      if (gap >= 4 && gap <= 260) {
        const npcKmh = a.currentSpeedMps * 3.6
        if (npcKmh <= 22) {
          stoppedOrCrawlingAhead += 1
          sumQueueKmh += npcKmh
        }
        if (Math.abs(a.laneOffsetM - 1.55) < 1.15 && gap <= 48) {
          rightLaneBusy = true
        }
        if (
          gap <= 95 &&
          Math.abs(a.laneOffsetM - (-0.8)) < 1.65 &&
          (!nearestAhead || gap < nearestAhead.gapM)
        ) {
          nearestAhead = { npc: a, gapM: gap }
        }
      }
      if (gap < 0 && gap >= -24 && a.laneOffsetM > 0.8 && a.currentSpeedMps * 3.6 > heroSpeedKmh + 6) {
        overtakingHeroNpc = a
      }
    }

    const upcomingHazardBlock =
      distanceToNextTurnM <= 165 ||
      (distanceToFlyoverSplitM !== null && distanceToFlyoverSplitM <= 200)
    const heavyTrafficBlock =
      heroBand.level === 'severe' || stoppedOrCrawlingAhead >= 3

    let desiredHeroLane = -0.55 // Left-Hand Traffic natural lane center
    let heroTargetSpeedCapKmh: number | null = null
    let heroForceBrake = false

    let analysis: TrafficQueueAnalysis

    const isHeroStoppedInTraffic =
      (heroSpeedKmh <= 5 &&
        (heroBand.level === 'heavy' ||
          heroBand.level === 'severe' ||
          heroBand.level === 'moderate') &&
        stoppedOrCrawlingAhead >= 1) ||
      (heroBand.level === 'severe' && stoppedOrCrawlingAhead >= 2)

    if (isHeroStoppedInTraffic || heavyTrafficBlock) {
      const avgQueueKmh =
        stoppedOrCrawlingAhead > 0
          ? Math.round(sumQueueKmh / stoppedOrCrawlingAhead)
          : Math.round(heroBand.speedKmh)
      const queueDelayMin = Math.max(
        1,
        Math.round((heroBand.congestionPct / 100) * 8),
      )
      const safeLeadSep = Math.max(15, 11 * heroSizeScale)
      heroTargetSpeedCapKmh =
        stoppedOrCrawlingAhead > 0 && nearestAhead && nearestAhead.gapM < safeLeadSep
          ? 0
          : stoppedOrCrawlingAhead > 0 && nearestAhead && nearestAhead.gapM < 34
            ? Math.max(0, Math.round(nearestAhead.npc.currentSpeedMps * 3.6 * 0.92))
            : Math.round(heroBand.speedKmh)
      heroForceBrake = heroTargetSpeedCapKmh < 16 || heroSpeedKmh < 4
      desiredHeroLane = -0.65

      analysis = {
        status: heroSpeedKmh < 6 || avgQueueKmh < 8 ? 'stopped_in_traffic' : 'queue_slow',
        headline:
          heroSpeedKmh < 6 || avgQueueKmh < 8
            ? `Traffic Halt Ahead (${heroBand.congestionPct}%)`
            : `Slow Traffic Queue (${heroBand.congestionPct}%)`,
        detail: `${Math.max(1, stoppedOrCrawlingAhead)} vehicles queued ahead (~${avgQueueKmh} km/h) · Hold left lane, avoid blind divider overtakes (+~${queueDelayMin} min delay).`,
        stoppedVehiclesAhead: Math.max(1, stoppedOrCrawlingAhead),
        nearestAheadMeters: nearestAhead ? Math.round(nearestAhead.gapM) : null,
        nearestAheadSpeedKmh: nearestAhead
          ? Math.round(nearestAhead.npc.currentSpeedMps * 3.6)
          : avgQueueKmh,
        estimatedQueueWaitMin: queueDelayMin,
      }
    } else if (
      nearestAhead &&
      nearestAhead.gapM <= 64 &&
      nearestAhead.npc.currentSpeedMps * 3.6 < Math.max(heroSpeedKmh - 6, heroBand.speedKmh - 5)
    ) {
      const aheadKmh = Math.round(nearestAhead.npc.currentSpeedMps * 3.6)
      const canSafelyOvertake = !upcomingHazardBlock && !rightLaneBusy && nowMs >= this.overtakeCooldownUntilMs

      if (canSafelyOvertake) {
        desiredHeroLane = 1.65 // Smooth Indian LHT right-lane overtake!
        heroTargetSpeedCapKmh = isLiveNav ? null : Math.min(76, aheadKmh + 18)
        analysis = {
          status: isLiveNav ? 'can_overtake' : 'overtaking',
          headline: isLiveNav
            ? `Clear Right Lane · Can Overtake ${nearestAhead.npc.label}`
            : `Overtaking ${nearestAhead.npc.label} on Right`,
          detail: `Ahead vehicle at ~${aheadKmh} km/h (${Math.round(nearestAhead.gapM)} m). Right passing lane clear with no imminent turn/flyover fork.`,
          stoppedVehiclesAhead: stoppedOrCrawlingAhead,
          nearestAheadMeters: Math.round(nearestAhead.gapM),
          nearestAheadSpeedKmh: aheadKmh,
          estimatedQueueWaitMin: null,
        }
      } else {
        desiredHeroLane = -0.75
        heroTargetSpeedCapKmh = Math.max(12, aheadKmh)
        heroForceBrake = nearestAhead.gapM < 28
        const reason =
          distanceToFlyoverSplitM !== null && distanceToFlyoverSplitM <= 200
            ? 'Flyover split ahead'
            : distanceToNextTurnM <= 165
              ? 'Upcoming turn'
              : 'Traffic in passing lane'
        analysis = {
          status: 'hold_lane',
          headline: `Hold Lane · Slower ${nearestAhead.npc.label}`,
          detail: `${reason} — match ${aheadKmh} km/h and wait before overtaking.`,
          stoppedVehiclesAhead: stoppedOrCrawlingAhead,
          nearestAheadMeters: Math.round(nearestAhead.gapM),
          nearestAheadSpeedKmh: aheadKmh,
          estimatedQueueWaitMin: null,
        }
      }
    } else if (overtakingHeroNpc) {
      desiredHeroLane = -0.85
      analysis = {
        status: 'hold_lane',
        headline: `Watch Right · ${overtakingHeroNpc.label} Passing`,
        detail: `Faster vehicle passing on right lane (~${Math.round(overtakingHeroNpc.currentSpeedMps * 3.6)} km/h).`,
        stoppedVehiclesAhead: stoppedOrCrawlingAhead,
        nearestAheadMeters: nearestAhead ? Math.round(nearestAhead.gapM) : null,
        nearestAheadSpeedKmh: nearestAhead
          ? Math.round(nearestAhead.npc.currentSpeedMps * 3.6)
          : null,
        estimatedQueueWaitMin: null,
      }
    } else {
      desiredHeroLane = -0.55
      if (this.heroLaneOffsetM > 0.6) {
        this.overtakeCooldownUntilMs = nowMs + 1800
      }
      analysis = {
        status: 'clear',
        headline: `Road Flow Smooth · ${Math.round(heroBand.speedKmh)} km/h`,
        detail: `${heroBand.level === 'moderate' ? 'Moderate corridor flow' : 'Clear lane ahead'} with normal spacing.`,
        stoppedVehiclesAhead: stoppedOrCrawlingAhead,
        nearestAheadMeters: nearestAhead ? Math.round(nearestAhead.gapM) : null,
        nearestAheadSpeedKmh: nearestAhead
          ? Math.round(nearestAhead.npc.currentSpeedMps * 3.6)
          : null,
        estimatedQueueWaitMin: null,
      }
    }

    // Smooth lateral lane transition for Hero (LHT lane keeping & overtaking arc)
    this.heroLaneOffsetM +=
      (desiredHeroLane - this.heroLaneOffsetM) * (1 - Math.exp(-3.5 * dtSec))

    // Emit GPU pose snapshots for all NPC vehicles inside visible corridor
    outNpcPoses.length = 0
    for (const a of this.agents) {
      if (a.alongM < minVisibleM || a.alongM > maxVisibleM) continue
      const sample = sampleTrackPoint(track, a.alongM)
      const [lng, lat] = offsetLatLngByBearing(
        sample.lng,
        sample.lat,
        sample.bearingDeg,
        a.laneOffsetM,
      )
      const visualBearing =
        a.direction === 1 ? sample.bearingDeg : (sample.bearingDeg + 180) % 360
      outNpcPoses.push({
        visible: true,
        longitude: lng,
        latitude: lat,
        bearingDeg: visualBearing,
        rollDeg: a.rollDeg,
        pitchDeg: a.brakeIntensity > 0.6 ? -1.4 : 0,
        brakeIntensity: a.brakeIntensity,
        speedKmh: Math.round(a.currentSpeedMps * 3.6),
        sizeScale: Math.max(0.85, heroSizeScale * 0.92),
        vehicleType: a.vehicleType,
        isMoving: isMoving || a.currentSpeedMps > 0.4,
        tintRgb: a.tintRgb,
      })
    }

    return {
      heroLaneOffsetM: this.heroLaneOffsetM,
      heroTargetSpeedCapKmh,
      heroForceBrake,
      analysis,
    }
  }
}
