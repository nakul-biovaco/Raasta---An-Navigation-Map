import type {
  FlyoverGuidanceEvent,
  LngLatCoordinate,
  RouteInstruction,
  RouteResponse,
} from '@raasta/shared-types'

export type ManeuverIconKind =
  | 'depart'
  | 'straight'
  | 'slight_left'
  | 'slight_right'
  | 'left'
  | 'right'
  | 'uturn'
  | 'arrive'

export interface RouteStepTarget {
  index: number
  text: string
  roadName?: string
  maneuverKind: ManeuverIconKind
  triggerDistMeters: number
  stepLengthMeters: number
  coordinate: LngLatCoordinate
}

export interface ActiveFlyoverAlert {
  event: FlyoverGuidanceEvent
  distanceAheadMeters: number
  stage: 'early' | 'urgent' | 'on_structure'
}

export interface TurnGuidanceSnapshot {
  currentStep: RouteStepTarget
  nextStep: RouteStepTarget | null
  distanceToManeuverMeters: number
  remainingRouteMeters: number
  remainingSeconds: number
  offRouteMeters: number | null
  hasArrived: boolean
  routeProgressRatio: number
  allSteps: RouteStepTarget[]
  activeFlyover: ActiveFlyoverAlert | null
}

const EARTH_RADIUS_M = 6_371_008.8

function haversineMeters(a: LngLatCoordinate, b: LngLatCoordinate): number {
  const dLat = ((b[1] - a[1]) * Math.PI) / 180
  const dLng = ((b[0] - a[0]) * Math.PI) / 180
  const lat1 = (a[1] * Math.PI) / 180
  const lat2 = (b[1] * Math.PI) / 180
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)))
}

function normalizeManeuverKind(
  maneuverType?: string,
  text?: string,
): ManeuverIconKind {
  const raw = `${maneuverType ?? ''} ${text ?? ''}`.toLowerCase()
  if (raw.includes('arrive') || raw.includes('destination')) return 'arrive'
  if (raw.includes('depart') || raw.includes('head')) return 'depart'
  if (raw.includes('u-turn') || raw.includes('uturn')) return 'uturn'
  if (raw.includes('keep left') || raw.includes('slight left')) {
    return 'slight_left'
  }
  if (raw.includes('keep right') || raw.includes('slight right')) {
    return 'slight_right'
  }
  if (raw.includes('left')) return 'left'
  if (raw.includes('right')) return 'right'
  return 'straight'
}

export interface PolylineProjection {
  alongDistMeters: number
  totalDistMeters: number
  perpOffsetMeters: number
  snappedLng: number
  snappedLat: number
  routeBearingDeg: number
}

/**
 * Projects any (lng, lat) position cleanly onto a route LineString, returning cumulative
 * distance traveled along the route and perpendicular off-route offset in meters.
 */
export function projectPointOntoRoute(
  coords: LngLatCoordinate[],
  lng: number,
  lat: number,
): PolylineProjection {
  if (coords.length < 2) {
    return {
      alongDistMeters: 0,
      totalDistMeters: 0,
      perpOffsetMeters: 0,
      snappedLng: lng,
      snappedLat: lat,
      routeBearingDeg: 0,
    }
  }

  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180))
  const mPerDegLat = 111132.92
  const mPerDegLng = 111412.84 * cosLat

  let totalDist = 0
  let bestOffset = Infinity
  let bestAlong = 0
  let bestLng = lng
  let bestLat = lat
  let bestBearing = 0

  for (let i = 0; i < coords.length - 1; i += 1) {
    const a = coords[i]!
    const b = coords[i + 1]!
    const segDist = haversineMeters(a, b)

    const ax = (a[0] - lng) * mPerDegLng
    const ay = (a[1] - lat) * mPerDegLat
    const bx = (b[0] - lng) * mPerDegLng
    const by = (b[1] - lat) * mPerDegLat

    const abx = bx - ax
    const aby = by - ay
    const abLen2 = abx * abx + aby * aby
    const t =
      abLen2 > 1e-6
        ? Math.max(0, Math.min(1, (-ax * abx - ay * aby) / abLen2))
        : 0

    const px = ax + t * abx
    const py = ay + t * aby
    const offsetM = Math.hypot(px, py)

    if (offsetM < bestOffset) {
      bestOffset = offsetM
      bestAlong = totalDist + t * segDist
      bestLng = a[0] + t * (b[0] - a[0])
      bestLat = a[1] + t * (b[1] - a[1])
      const brgRad = Math.atan2(abx, aby)
      bestBearing = ((brgRad * 180) / Math.PI + 360) % 360
    }
    totalDist += segDist
  }

  return {
    alongDistMeters: bestAlong,
    totalDistMeters: Math.max(1, totalDist),
    perpOffsetMeters: Number.isFinite(bestOffset) ? bestOffset : 0,
    snappedLng: bestLng,
    snappedLat: bestLat,
    routeBearingDeg: bestBearing,
  }
}

export function buildRouteStepTargets(
  route: RouteResponse,
): RouteStepTarget[] {
  const coords = route.geometry.coordinates
  if (coords.length < 2) return []

  const totalProj = projectPointOntoRoute(
    coords,
    coords[coords.length - 1]![0],
    coords[coords.length - 1]![1],
  )
  const totalLen = Math.max(1, totalProj.totalDistMeters)

  const instructions: RouteInstruction[] =
    route.instructions && route.instructions.length > 0
      ? route.instructions
      : [
          {
            index: 0,
            text: route.viaSummary
              ? `Follow ${route.viaSummary}`
              : 'Follow route ahead',
            maneuverType: 'depart',
            distanceMeters: route.distanceMeters,
            durationSeconds: route.durationSeconds,
            coordinate: coords[0]!,
          },
          {
            index: 1,
            text: 'Arrive at destination',
            maneuverType: 'arrive',
            distanceMeters: 0,
            durationSeconds: 0,
            coordinate: coords[coords.length - 1]!,
          },
        ]

  const targets: RouteStepTarget[] = instructions.map((inst, idx) => {
    const proj = projectPointOntoRoute(
      coords,
      inst.coordinate[0],
      inst.coordinate[1],
    )
    return {
      index: idx,
      text: inst.text,
      roadName: inst.roadName,
      maneuverKind: normalizeManeuverKind(inst.maneuverType, inst.text),
      triggerDistMeters:
        idx === instructions.length - 1 &&
        normalizeManeuverKind(inst.maneuverType, inst.text) === 'arrive'
          ? totalLen
          : proj.alongDistMeters,
      stepLengthMeters: inst.distanceMeters,
      coordinate: inst.coordinate,
    }
  })

  // Ensure monotonically non-decreasing trigger distances along corridor
  for (let i = 1; i < targets.length; i += 1) {
    if (targets[i]!.triggerDistMeters < targets[i - 1]!.triggerDistMeters) {
      targets[i]!.triggerDistMeters = targets[i - 1]!.triggerDistMeters
    }
  }

  return targets
}

export function computeTurnGuidanceAtDistance(
  route: RouteResponse,
  steps: RouteStepTarget[],
  alongDistMeters: number,
  totalDistMeters: number,
  offRouteMeters: number | null,
): TurnGuidanceSnapshot | null {
  if (steps.length === 0) return null

  const clampedAlong = Math.max(0, Math.min(totalDistMeters, alongDistMeters))
  const remainingRouteMeters = Math.max(0, totalDistMeters - clampedAlong)
  const ratio = totalDistMeters > 0 ? clampedAlong / totalDistMeters : 0
  const remainingSeconds = Math.max(0, Math.round(route.durationSeconds * (1 - ratio)))

  const hasArrived = remainingRouteMeters <= 35 && (offRouteMeters === null || offRouteMeters <= 60)
  if (hasArrived) {
    const lastStep = steps[steps.length - 1]!
    return {
      currentStep: {
        ...lastStep,
        maneuverKind: 'arrive',
        text: lastStep.maneuverKind === 'arrive' ? lastStep.text : 'Arrive at destination',
      },
      nextStep: null,
      distanceToManeuverMeters: 0,
      remainingRouteMeters: 0,
      remainingSeconds: 0,
      offRouteMeters,
      hasArrived: true,
      routeProgressRatio: 1,
      allSteps: steps,
      activeFlyover: null,
    }
  }

  // Upcoming maneuver is the first step cleanly ahead of current route progression
  let upcomingIdx = steps.findIndex(
    (s, idx) => idx > 0 && s.triggerDistMeters > clampedAlong + 15,
  )
  if (upcomingIdx === -1) {
    upcomingIdx = steps.length - 1
  }

  const currentStep = steps[upcomingIdx]!
  const nextStep = upcomingIdx + 1 < steps.length ? steps[upcomingIdx + 1]! : null
  const distanceToManeuverMeters = Math.max(
    0,
    Math.round(currentStep.triggerDistMeters - clampedAlong),
  )

  // Prior-inform flyover vs side-road split up to 750m before arriving at fork
  let activeFlyover: ActiveFlyoverAlert | null = null
  const advisories = route.flyoverAdvisories ?? []
  for (const ev of advisories) {
    const deltaAhead = ev.entryDistanceMeters - clampedAlong
    if (deltaAhead <= 750 && deltaAhead >= -35) {
      activeFlyover = {
        event: ev,
        distanceAheadMeters: Math.max(0, Math.round(deltaAhead)),
        stage:
          deltaAhead <= 0
            ? 'on_structure'
            : deltaAhead <= 260
              ? 'urgent'
              : 'early',
      }
      break
    }
  }

  return {
    currentStep,
    nextStep,
    distanceToManeuverMeters,
    remainingRouteMeters: Math.round(remainingRouteMeters),
    remainingSeconds,
    offRouteMeters,
    hasArrived: false,
    routeProgressRatio: ratio,
    allSteps: steps,
    activeFlyover,
  }
}

export function formatTurnDistance(meters: number): string {
  if (meters < 1000) {
    const rounded = meters < 100 ? Math.round(meters / 10) * 10 : Math.round(meters / 50) * 50
    return `${Math.max(10, rounded)} m`
  }
  const km = meters / 1000
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`
}

export function formatRemainingDuration(seconds: number): string {
  const mins = Math.max(1, Math.round(seconds / 60))
  if (mins < 60) return `${mins} min`
  const hrs = Math.floor(mins / 60)
  const rem = mins % 60
  return rem > 0 ? `${hrs} hr ${rem} min` : `${hrs} hr`
}
