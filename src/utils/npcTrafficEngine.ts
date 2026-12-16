import type {
  CorridorTrafficResponse,
  LngLatCoordinate,
  TrafficCongestionLevel,
} from '@raasta/shared-types'
import type { VehiclePose } from '../components/map/Vehicle3DLayer'
import type { SupportedRouteVehicle } from '../hooks/useRouteCalculation'
import {
  sampleRouteFlyoverElevation,
  type ElevatedSpanInterval,
} from './flyover3DMesh'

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
  heroElevationMeters: number
  heroSlopePitchDeg: number
  analysis: TrafficQueueAnalysis
}

const HIGHWAY_LIVERIES: Array<{
  type: SupportedRouteVehicle
  tint: [number, number, number]
  cruise: number
  label: string
}> = [
  { type: 'car', tint: [0.86, 0.89, 0.92], cruise: 68, label: 'Silver Sedan' },
  { type: 'truck', tint: [0.85, 0.45, 0.12], cruise: 46, label: 'Freight Truck' },
  { type: 'motorcycle', tint: [0.82, 0.16, 0.18], cruise: 64, label: 'Highway Bike' },
  { type: 'car', tint: [0.14, 0.34, 0.62], cruise: 72, label: 'Blue Hatchback' },
  { type: 'car', tint: [0.94, 0.75, 0.18], cruise: 56, label: 'Intercity Cab' },
  { type: 'truck', tint: [0.16, 0.42, 0.56], cruise: 42, label: 'Carrier Truck' },
  { type: 'car', tint: [0.95, 0.96, 0.97], cruise: 74, label: 'White SUV' },
  { type: 'motorcycle', tint: [0.22, 0.25, 0.3], cruise: 54, label: 'Cruiser Bike' },
  { type: 'car', tint: [0.35, 0.4, 0.46], cruise: 64, label: 'Grey Crossover' },
  { type: 'car', tint: [0.76, 0.24, 0.2], cruise: 62, label: 'Crimson Sedan' },
]

const URBAN_LIVERIES: Array<{
  type: SupportedRouteVehicle
  tint: [number, number, number]
  cruise: number
  label: string
}> = [
  { type: 'car', tint: [0.86, 0.89, 0.92], cruise: 44, label: 'Silver Sedan' },
  { type: 'motorcycle', tint: [0.22, 0.25, 0.3], cruise: 38, label: 'Commuter Bike' },
  { type: 'car', tint: [0.94, 0.75, 0.18], cruise: 40, label: 'City Cab' },
  { type: 'truck', tint: [0.85, 0.45, 0.12], cruise: 28, label: 'Delivery Truck' },
  { type: 'car', tint: [0.14, 0.34, 0.62], cruise: 46, label: 'Blue Hatchback' },
  { type: 'bicycle', tint: [0.06, 0.68, 0.62], cruise: 15, label: 'Cyclist' },
  { type: 'motorcycle', tint: [0.82, 0.16, 0.18], cruise: 42, label: 'Sport Bike' },
  { type: 'car', tint: [0.95, 0.96, 0.97], cruise: 48, label: 'White SUV' },
  { type: 'car', tint: [0.35, 0.4, 0.46], cruise: 42, label: 'Grey Crossover' },
  { type: 'bicycle', tint: [0.25, 0.56, 0.86], cruise: 14, label: 'Local Cyclist' },
]

function shortestAngleDiffDeg(a: number, b: number): number {
  return ((b - a + 540) % 360) - 180
}

function slerpAngleDeg(a: number, b: number, t: number): number {
  return (a + shortestAngleDiffDeg(a, b) * t + 360) % 360
}

function haversineMeters(a: LngLatCoordinate, b: LngLatCoordinate): number {
  const R = 6_371_008.8
  const dLat = ((b[1] - a[1]) * Math.PI) / 180
  const dLng = ((b[0] - a[0]) * Math.PI) / 180
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a[1] * Math.PI) / 180) *
      Math.cos((b[1] * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)))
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
  roadClass: string
  isDivided: boolean
  isBridge: boolean
  junctionCount: number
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
        speedKmh: 54,
        congestionPct: 14,
        roadClass: 'primary',
        isDivided: false,
        isBridge: false,
        junctionCount: 0,
      },
    ]
  }

  const segLengths = traffic.segments.map((seg) => {
    let d = 0
    for (let i = 1; i < seg.coordinates.length; i += 1) {
      d += haversineMeters(seg.coordinates[i - 1]!, seg.coordinates[i]!)
    }
    return Math.max(20, d)
  })
  const segSum = Math.max(1, segLengths.reduce((acc, v) => acc + v, 0))
  const scale = Math.max(1, totalDistM) / segSum

  const bands: TrafficBand[] = []
  let acc = 0
  for (let i = 0; i < traffic.segments.length; i += 1) {
    const seg = traffic.segments[i]!
    const len = segLengths[i]! * scale
    const endM = i === traffic.segments.length - 1 ? totalDistM : acc + len
    const roadClass = seg.roadClass ?? 'primary'
    const isBridge = seg.isBridge ?? false
    const isDivided =
      seg.isDivided ??
      (roadClass === 'motorway' || roadClass === 'trunk' || isBridge)
    bands.push({
      startM: acc,
      endM,
      level: seg.congestionLevel,
      speedKmh: seg.currentSpeedKmh,
      congestionPct: seg.congestionPercent,
      roadClass,
      isDivided,
      isBridge,
      junctionCount: seg.junctionCount ?? 0,
    })
    acc = endM
  }
  return bands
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

function isHighwayOrBridgeBand(band: TrafficBand): boolean {
  return (
    band.roadClass === 'motorway' ||
    band.roadClass === 'trunk' ||
    band.roadClass === 'motorway_link' ||
    band.roadClass === 'trunk_link' ||
    band.isBridge
  )
}

function pickSpecForLocation(
  idx: number,
  band: TrafficBand,
): (typeof HIGHWAY_LIVERIES)[number] {
  const table = isHighwayOrBridgeBand(band)
    ? HIGHWAY_LIVERIES
    : URBAN_LIVERIES
  return table[idx % table.length]!
}

/**
 * Location-driven Indian road NPC traffic engine:
 * - Maintains a live 380m rolling bubble centered on Hero's actual position
 * - Adapts vehicle classes, speed waves, divider widths & one-way rules to backend OSM + real-time speed segments
 * - Moves Hero & same-deck NPCs smoothly along elevated 3D flyover ramps & bridge decks
 * - Coordinates LHT right-lane overtaking & intersection stop queues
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
    bands: TrafficBand[],
  ): void {
    this.routeSignature = routeKey
    this.heroLaneOffsetM = -0.55
    this.agents = []

    const spanStart = Math.max(12, heroAlongM - 105)
    const spanEnd = Math.min(totalDistM - 12, heroAlongM + 275)
    const windowLen = Math.max(160, spanEnd - spanStart)

    const count = 10
    for (let i = 0; i < count; i += 1) {
      const frac = (i + 0.45) / count
      let alongM = Math.max(
        10,
        Math.min(totalDistM - 10, spanStart + frac * windowLen),
      )
      const isOncoming = i % 4 === 3
      // Keep a strict safety exclusion zone around Hero at seed time so zero NPCs spawn on Hero's bumper
      if (!isOncoming && alongM >= heroAlongM - 30 && alongM <= heroAlongM + 36) {
        alongM = Math.min(totalDistM - 12, heroAlongM + 40 + i * 20)
      }
      const band = queryBandAtDistance(bands, alongM)
      const spec = pickSpecForLocation(i, band)
      const baseLane = isOncoming
        ? band.isDivided
          ? 6.6
          : 3.9
        : spec.type === 'truck' || spec.type === 'bicycle'
          ? -1.65
          : i % 3 === 0
            ? 0.25
            : -1.1
      this.agents.push({
        id: i + 1,
        vehicleType: spec.type,
        direction: isOncoming ? -1 : 1,
        alongM,
        baseCruiseKmh: spec.cruise,
        currentSpeedMps: Math.min(spec.cruise, band.speedKmh) / 3.6,
        laneOffsetM: baseLane,
        targetLaneOffsetM: baseLane,
        rollDeg: 0,
        brakeIntensity: 0.1,
        tintRgb: spec.tint,
        label: spec.label,
        stopPhase: i * 1.47,
      })
    }
  }

  step(params: {
    routeKey: string
    track: TrafficTrack
    traffic: CorridorTrafficResponse | null
    elevatedSpans?: ElevatedSpanInterval[]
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
      elevatedSpans = [],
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

    const bands = buildTrafficBands(traffic, track.totalDistM)

    if (this.routeSignature !== routeKey || this.agents.length === 0) {
      this.seedPool(routeKey, heroAlongM, track.totalDistM, bands)
    }

    const heroBand = queryBandAtDistance(bands, heroAlongM)
    const timeSec = nowMs / 1000

    // Rolling location-centered traffic corridor window around Hero (-115m .. +265m)
    const minVisibleM = Math.max(8, heroAlongM - 115)
    const maxVisibleM = Math.min(track.totalDistM - 8, heroAlongM + 265)

    for (let i = 0; i < this.agents.length; i += 1) {
      const a = this.agents[i]!
      if (a.alongM < minVisibleM - 25 || a.alongM > maxVisibleM + 25) {
        if (a.direction === 1) {
          a.alongM = Math.min(
            maxVisibleM,
            heroAlongM + 115 + ((a.id * 43 + Math.floor(timeSec * 7)) % 145),
          )
        } else {
          a.alongM = Math.min(
            maxVisibleM,
            heroAlongM + 145 + ((a.id * 53 + Math.floor(timeSec * 5)) % 115),
          )
        }
        const respawnBand = queryBandAtDistance(bands, a.alongM)
        const spec = pickSpecForLocation(a.id + Math.floor(a.alongM / 250), respawnBand)
        a.vehicleType = spec.type
        a.baseCruiseKmh = spec.cruise
        a.tintRgb = spec.tint
        a.label = spec.label
        a.currentSpeedMps = Math.min(spec.cruise, respawnBand.speedKmh) / 3.6
      }

      const segBand = queryBandAtDistance(bands, a.alongM)
      const isHighway = isHighwayOrBridgeBand(segBand)

      // Never leave slow bicycles cruising onto highway/flyover sections
      if (isHighway && a.vehicleType === 'bicycle') {
        const rep = HIGHWAY_LIVERIES[a.id % HIGHWAY_LIVERIES.length]!
        a.vehicleType = rep.type
        a.baseCruiseKmh = rep.cruise
        a.tintRgb = rep.tint
        a.label = rep.label
      }

      let desiredKmh = Math.min(
        a.baseCruiseKmh,
        segBand.speedKmh * (a.vehicleType === 'truck' ? 0.74 : 0.98),
      )

      const junctionFactor = segBand.junctionCount >= 2 ? 0.35 : 0
      if (segBand.level === 'severe') {
        const wave = Math.sin(timeSec * 0.72 + a.stopPhase)
        desiredKmh = wave > -0.18 ? 0 : Math.min(12, segBand.speedKmh * 0.65)
      } else if (segBand.level === 'heavy' || (segBand.level === 'moderate' && junctionFactor > 0)) {
        const wave = Math.sin(timeSec * 0.56 + a.stopPhase)
        desiredKmh = wave > 0.32 ? 2 : Math.min(20, segBand.speedKmh * 0.85)
      }

      let blockedAhead = false
      let canNpcPass =
        a.direction === 1 &&
        segBand.level !== 'severe' &&
        a.vehicleType !== 'truck' &&
        a.vehicleType !== 'bicycle'
      let targetLane =
        a.direction === -1
          ? segBand.isDivided
            ? 6.6
            : 3.9
          : a.vehicleType === 'truck' || a.vehicleType === 'bicycle'
            ? -1.65
            : -1.0

      if (a.direction === 1) {
        const sizeGain = Math.max(1, heroSizeScale * 1.15)
        const selfSizeGap = Math.round((a.vehicleType === 'truck' ? 22 : 17) * sizeGain)
        for (let j = 0; j < this.agents.length; j += 1) {
          if (i === j) continue
          const other = this.agents[j]!
          if (other.direction !== 1) continue
          const gap = other.alongM - a.alongM
          const sameLane = Math.abs(other.laneOffsetM - a.laneOffsetM) < 1.65
          if (sameLane && gap >= -6 && gap < selfSizeGap + 18) {
            blockedAhead = true
            const minClearM =
              other.vehicleType === 'truck'
                ? Math.max(selfSizeGap, Math.round(22 * sizeGain))
                : selfSizeGap
            if (gap < minClearM) {
              a.currentSpeedMps = Math.min(a.currentSpeedMps, other.currentSpeedMps * 0.65)
              desiredKmh = 0
            } else if (gap < minClearM + 10) {
              desiredKmh = Math.min(
                desiredKmh,
                other.currentSpeedMps * 3.6 * 0.84,
              )
            }
          }
          if (gap > -6 && gap < 36 && Math.abs(other.laneOffsetM - 1.55) < 1.35) {
            canNpcPass = false
          }
        }
        // Keep clean safety buffer behind & ahead of Hero across all zoom/scale levels
        const heroFrontGap = a.alongM - heroAlongM
        const heroBackGap = heroAlongM - a.alongM
        const heroMinSep = Math.max(19, Math.round(14 * sizeGain))
        if (Math.abs(a.laneOffsetM - this.heroLaneOffsetM) < 1.85) {
          if (heroBackGap >= 0 && heroBackGap < heroMinSep) {
            a.currentSpeedMps = Math.min(a.currentSpeedMps, heroSpeedKmh / 3.6)
            desiredKmh = 0
          } else if (heroFrontGap >= 0 && heroFrontGap < heroMinSep) {
            desiredKmh = Math.max(desiredKmh, heroSpeedKmh + 8)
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

    // --- Monotonic 2-Way Lane Relaxation Sweep: guarantees zero bumper/shadow overlap at any scale ---
    const relaxGain = Math.max(1, heroSizeScale * 1.15)
    const heroClearM = Math.max(21, Math.round(16 * relaxGain))
    const leftSameDir = this.agents.filter((ag) => ag.direction === 1 && ag.laneOffsetM < 0.7)
    const rightSameDir = this.agents.filter((ag) => ag.direction === 1 && ag.laneOffsetM >= 0.7)

    const leftLead = leftSameDir
      .filter((ag) => ag.alongM >= heroAlongM - 3)
      .sort((x, y) => x.alongM - y.alongM)
    let frontCursor = heroAlongM + heroClearM
    for (const ag of leftLead) {
      if (ag.alongM < frontCursor) {
        ag.alongM = Math.min(track.totalDistM - 6, frontCursor)
      }
      frontCursor = ag.alongM + Math.round((ag.vehicleType === 'truck' ? 23 : 18) * relaxGain)
    }

    const leftRear = leftSameDir
      .filter((ag) => ag.alongM < heroAlongM - 3)
      .sort((x, y) => y.alongM - x.alongM)
    let rearCursor = heroAlongM - heroClearM
    for (const ag of leftRear) {
      if (ag.alongM > rearCursor) {
        ag.alongM = Math.max(6, rearCursor)
      }
      rearCursor = ag.alongM - Math.round((ag.vehicleType === 'truck' ? 23 : 18) * relaxGain)
    }

    rightSameDir.sort((x, y) => x.alongM - y.alongM)
    for (let r = 1; r < rightSameDir.length; r += 1) {
      const prevR = rightSameDir[r - 1]!
      const curR = rightSameDir[r]!
      const minGapR = Math.round(18 * relaxGain)
      if (curR.alongM - prevR.alongM < minGapR) {
        curR.alongM = Math.min(track.totalDistM - 6, prevR.alongM + minGapR)
      }
    }

    // --- Hero Overtake, Location Traffic Queue & Flyover Elevation Analysis ---
    let nearestAhead: { npc: NpcAgent; gapM: number } | null = null
    let stoppedOrCrawlingAhead = 0
    let sumQueueKmh = 0
    let rightLaneBusy = false
    let overtakingHeroNpc: NpcAgent | null = null

    for (const a of this.agents) {
      if (a.direction !== 1) continue
      const gap = a.alongM - heroAlongM
      if (gap >= 4 && gap <= 220) {
        const npcKmh = a.currentSpeedMps * 3.6
        if (npcKmh <= 22) {
          stoppedOrCrawlingAhead += 1
          sumQueueKmh += npcKmh
        }
        if (Math.abs(a.laneOffsetM - 1.55) < 1.15 && gap <= 48) {
          rightLaneBusy = true
        }
        if (
          gap <= 90 &&
          Math.abs(a.laneOffsetM - (-0.8)) < 1.65 &&
          (!nearestAhead || gap < nearestAhead.gapM)
        ) {
          nearestAhead = { npc: a, gapM: gap }
        }
      }
      if (
        gap < 0 &&
        gap >= -24 &&
        a.laneOffsetM > 0.8 &&
        a.currentSpeedMps * 3.6 > heroSpeedKmh + 6
      ) {
        overtakingHeroNpc = a
      }
    }

    const upcomingHazardBlock =
      distanceToNextTurnM <= 165 ||
      (distanceToFlyoverSplitM !== null && distanceToFlyoverSplitM <= 200)
    const heavyTrafficBlock =
      heroBand.level === 'severe' || stoppedOrCrawlingAhead >= 3

    let desiredHeroLane = -0.55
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
        detail: `${Math.max(1, stoppedOrCrawlingAhead)} vehicles queued (~${avgQueueKmh} km/h) · Hold left lane, avoid blind overtakes (+~${queueDelayMin} min).`,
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
      nearestAhead.npc.currentSpeedMps * 3.6 <
        Math.max(heroSpeedKmh - 6, heroBand.speedKmh - 5)
    ) {
      const aheadKmh = Math.round(nearestAhead.npc.currentSpeedMps * 3.6)
      const canSafelyOvertake =
        !upcomingHazardBlock &&
        !rightLaneBusy &&
        nowMs >= this.overtakeCooldownUntilMs

      if (canSafelyOvertake) {
        desiredHeroLane = 1.65
        heroTargetSpeedCapKmh = isLiveNav ? null : Math.min(76, aheadKmh + 18)
        analysis = {
          status: isLiveNav ? 'can_overtake' : 'overtaking',
          headline: isLiveNav
            ? `Right Clear · Can Overtake ${nearestAhead.npc.label}`
            : `Overtaking ${nearestAhead.npc.label} on Right`,
          detail: `Ahead at ~${aheadKmh} km/h (${Math.round(nearestAhead.gapM)} m). Passing lane clear.`,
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
              ? 'Turn ahead'
              : 'Right lane occupied'
        analysis = {
          status: 'hold_lane',
          headline: `Hold Lane · ${nearestAhead.npc.label}`,
          detail: `${reason} — match ${aheadKmh} km/h before passing.`,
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
        detail: `Vehicle passing on right (~${Math.round(overtakingHeroNpc.currentSpeedMps * 3.6)} km/h).`,
        stoppedVehiclesAhead: stoppedOrCrawlingAhead,
        nearestAheadMeters: nearestAhead ? Math.round(nearestAhead.gapM) : null,
        nearestAheadSpeedKmh: nearestAhead
          ? Math.round(overtakingHeroNpc.currentSpeedMps * 3.6)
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
        headline: `Traffic Smooth · ${Math.round(heroBand.speedKmh)} km/h`,
        detail: `${heroBand.level === 'moderate' ? 'Moderate city flow' : 'Clear lane ahead'}.`,
        stoppedVehiclesAhead: stoppedOrCrawlingAhead,
        nearestAheadMeters: nearestAhead ? Math.round(nearestAhead.gapM) : null,
        nearestAheadSpeedKmh: nearestAhead
          ? Math.round(nearestAhead.npc.currentSpeedMps * 3.6)
          : null,
        estimatedQueueWaitMin: null,
      }
    }

    this.heroLaneOffsetM +=
      (desiredHeroLane - this.heroLaneOffsetM) * (1 - Math.exp(-3.5 * dtSec))

    const heroElev = sampleRouteFlyoverElevation(elevatedSpans, heroAlongM)

    outNpcPoses.length = 0
    for (const a of this.agents) {
      if (a.alongM < minVisibleM || a.alongM > maxVisibleM) continue
      const npcElev =
        a.direction === 1
          ? sampleRouteFlyoverElevation(elevatedSpans, a.alongM)
          : { elevationMeters: 0, slopePitchDeg: 0 }

      // Keep one-way flyover decks clean of oncoming traffic while hero or ramp spans are active
      if (a.direction === -1 && sampleRouteFlyoverElevation(elevatedSpans, a.alongM).elevationMeters > 0.8) {
        continue
      }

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
        pitchDeg: (a.brakeIntensity > 0.6 ? -1.4 : 0) + npcElev.slopePitchDeg,
        elevationMeters: npcElev.elevationMeters,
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
      heroElevationMeters: heroElev.elevationMeters,
      heroSlopePitchDeg: heroElev.slopePitchDeg,
      analysis,
    }
  }
}
