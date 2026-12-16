import type { Map as MapLibreMap } from 'maplibre-gl'
import type { RouteResponse } from '@raasta/shared-types'
import type {
  GeolocationCoordinatesSnapshot,
  GpsSignalQuality,
} from '../types/location'
import {
  buildRouteStepTargets,
  projectPointOntoRoute,
} from '../utils/turnNavigation'
import { haversineDistanceMeters } from './geolocationService'

const METERS_PER_DEG_LAT = 111132.92

export interface KalmanFilterResult {
  accepted: boolean
  snapshot: GeolocationCoordinatesSnapshot
  reason?: string
}

export interface RoadSnapResult {
  snapped: boolean
  latitude: number
  longitude: number
  roadName: string | null
  offsetMeters: number | null
  roadBearingDeg: number | null
}

function metersPerDegLng(latDeg: number): number {
  return Math.max(1000, 111412.84 * Math.cos((latDeg * Math.PI) / 180))
}

export function classifyGpsSignalQuality(
  accuracyMeters: number | null,
): GpsSignalQuality {
  if (accuracyMeters === null || !Number.isFinite(accuracyMeters)) {
    return 'coarse'
  }
  if (accuracyMeters <= 16) return 'high'
  if (accuracyMeters <= 42) return 'good'
  if (accuracyMeters <= 120) return 'moderate'
  return 'coarse'
}

/**
 * 2D Metric ENU Kalman Filter + Outlier Gate for Browser GNSS/Wi-Fi Location.
 * Eliminates multipath jumps, coarse fallback teleports, and stationary desk jitter
 * while deriving true compass heading when hardware heading is unavailable.
 */
export class GpsPrecisionFilter {
  private anchorLat: number | null = null
  private anchorLng: number | null = null
  private xMeters = 0
  private yMeters = 0
  private vxMps = 0
  private vyMps = 0
  private varianceM2 = 400
  private lastSampleTs = 0
  private bestAccuracySeen = Infinity
  private sampleCount = 0
  private smoothedSpeedMps = 0
  private lastValidSpeedTs = 0

  constructor(initialSnapshot?: GeolocationCoordinatesSnapshot | null) {
    if (initialSnapshot) {
      this.seed(initialSnapshot)
    }
  }

  public reset(): void {
    this.anchorLat = null
    this.anchorLng = null
    this.xMeters = 0
    this.yMeters = 0
    this.vxMps = 0
    this.vyMps = 0
    this.varianceM2 = 400
    this.lastSampleTs = 0
    this.bestAccuracySeen = Infinity
    this.sampleCount = 0
    this.smoothedSpeedMps = 0
    this.lastValidSpeedTs = 0
  }

  public seed(snapshot: GeolocationCoordinatesSnapshot): void {
    this.anchorLat = snapshot.latitude
    this.anchorLng = snapshot.longitude
    this.xMeters = 0
    this.yMeters = 0
    this.vxMps = 0
    this.vyMps = 0
    const sigma = Math.max(4, snapshot.rawAccuracy ?? snapshot.accuracy ?? 25)
    this.varianceM2 = sigma * sigma
    this.lastSampleTs = snapshot.timestamp
    this.bestAccuracySeen = snapshot.rawAccuracy ?? snapshot.accuracy ?? Infinity
    this.sampleCount = 1
    this.smoothedSpeedMps =
      typeof snapshot.speed === 'number' &&
      Number.isFinite(snapshot.speed) &&
      snapshot.speed >= 0.45 &&
      snapshot.speed <= 70
        ? snapshot.speed
        : 0
    this.lastValidSpeedTs = snapshot.timestamp
  }

  public process(raw: GeolocationCoordinatesSnapshot): KalmanFilterResult {
    const rawAcc = raw.accuracy ?? 45
    const nowTs =
      Number.isFinite(raw.timestamp) && raw.timestamp > 0
        ? raw.timestamp
        : Date.now()

    if (
      this.anchorLat === null ||
      this.anchorLng === null ||
      this.sampleCount === 0
    ) {
      this.seed({
        ...raw,
        rawAccuracy: raw.accuracy,
      })
      return {
        accepted: true,
        snapshot: {
          ...raw,
          rawAccuracy: raw.accuracy,
          signalQuality: classifyGpsSignalQuality(raw.accuracy),
          isFiltered: false,
        },
      }
    }

    const latScale = METERS_PER_DEG_LAT
    const lngScale = metersPerDegLng(this.anchorLat)
    const measX = (raw.longitude - this.anchorLng) * lngScale
    const measY = (raw.latitude - this.anchorLat) * latScale

    const dtSec = Math.max(0.08, Math.min(60, (nowTs - this.lastSampleTs) / 1000))
    const prevSigma = Math.sqrt(this.varianceM2)

    const jumpMeters = Math.hypot(measX - this.xMeters, measY - this.yMeters)
    const impliedSpeed = jumpMeters / dtSec
    const readingAgeMs = Math.max(0, Date.now() - nowTs)

    // Gate 0: Discard noticeably stale OS-cached readings once a recent fix is established
    if (readingAgeMs > 18000 && this.sampleCount >= 1) {
      return {
        accepted: false,
        snapshot: raw,
        reason: 'Discarded stale OS cached reading',
      }
    }

    // Gate 1: Reject transient coarse Wi-Fi / cell fallback spikes once a tight GPS fix is established
    if (
      this.bestAccuracySeen <= 30 &&
      rawAcc > 200 &&
      dtSec < 18 &&
      jumpMeters > 70
    ) {
      return {
        accepted: false,
        snapshot: raw,
        reason: 'Filtered coarse network spike after high-accuracy GPS lock',
      }
    }

    // Gate 2: Reject physically impossible jumps caused by multipath reflections
    if (
      jumpMeters > Math.max(50, 2.6 * prevSigma) &&
      (rawAcc > Math.max(100, prevSigma * 2.2) ||
        (impliedSpeed > 90 && rawAcc > 25))
    ) {
      return {
        accepted: false,
        snapshot: raw,
        reason: 'Filtered physically implausible GPS teleport',
      }
    }

    // Zero-velocity deadband prevents stationary multipath drift while stopped at traffic signals
    const reportedStationary = raw.speed === null || raw.speed < 0.55
    const insideDeadband =
      reportedStationary &&
      jumpMeters < Math.max(4.0, Math.min(9.5, 0.32 * prevSigma)) &&
      rawAcc >= this.bestAccuracySeen * 0.72

    // Predict step
    const speedEstimate = raw.speed ?? Math.hypot(this.vxMps, this.vyMps)
    const isMoving =
      !insideDeadband &&
      (speedEstimate >= 0.7 || jumpMeters > Math.max(10, rawAcc * 0.42))

    const predDt = isMoving && dtSec <= 4 ? dtSec * 0.45 : 0
    const predX = this.xMeters + this.vxMps * predDt
    const predY = this.yMeters + this.vyMps * predDt

    // Adaptive process noise: ultra-stable when stationary, responsive when driving/riding
    const processQPerSec = insideDeadband
      ? 0.08
      : isMoving
        ? Math.min(18, 2.0 + speedEstimate * 0.55)
        : 0.42
    const predVariance = this.varianceM2 + processQPerSec * processQPerSec * dtSec

    // Update step: weight measurement inversely by variance of reported accuracy
    // Also snap cleanly on a sharp GNSS lock following a coarse cold-start estimate
    const isSharpUpgrade = prevSigma > 45 && rawAcc <= 20
    const measSigma = Math.max(2.5, rawAcc)
    const measVariance = measSigma * measSigma * 0.72
    const rawGain = predVariance / (predVariance + measVariance)
    const gain = isSharpUpgrade
      ? Math.max(0.92, rawGain)
      : insideDeadband
        ? Math.min(0.14, rawGain)
        : Math.max(0.015, Math.min(0.96, rawGain))

    const nextX = predX + gain * (measX - predX)
    const nextY = predY + gain * (measY - predY)
    const nextVariance = Math.max(
      Math.max(6.25, Math.min(rawAcc * rawAcc, 20)),
      (1 - gain) * predVariance,
    )

    const stepX = nextX - this.xMeters
    const stepY = nextY - this.yMeters
    const stepMeters = Math.hypot(stepX, stepY)

    // Smooth kinematic velocity for dead-reckoning & bearing synthesis
    if (insideDeadband) {
      this.vxMps = 0
      this.vyMps = 0
    } else {
      const instVx = dtSec > 0 ? stepX / dtSec : 0
      const instVy = dtSec > 0 ? stepY / dtSec : 0
      const velAlpha = isMoving ? 0.4 : 0.15
      this.vxMps = this.vxMps * (1 - velAlpha) + instVx * velAlpha
      this.vyMps = this.vyMps * (1 - velAlpha) + instVy * velAlpha
    }

    this.xMeters = nextX
    this.yMeters = nextY
    this.varianceM2 = nextVariance
    this.lastSampleTs = Math.max(this.lastSampleTs + 10, nowTs)
    this.sampleCount += 1
    if (rawAcc < this.bestAccuracySeen) {
      this.bestAccuracySeen = rawAcc
    }

    const filteredLat = this.anchorLat + nextY / latScale
    const filteredLng = this.anchorLng + nextX / lngScale
    const filteredAcc =
      raw.accuracy !== null
        ? Math.max(2.5, Math.round(Math.min(rawAcc, Math.sqrt(nextVariance) * 1.02)))
        : null

    let resolvedHeading = raw.heading
    if (resolvedHeading === null && !insideDeadband && stepMeters >= 3.0 && dtSec >= 0.4) {
      const derivedSpeed = stepMeters / dtSec
      if (derivedSpeed >= 0.65) {
        const deg = (Math.atan2(stepX, stepY) * 180) / Math.PI
        resolvedHeading = ((deg % 360) + 360) % 360
      }
    }

    // Precision Speed Fusion: prefer GNSS Doppler `coords.speed` over differentiated dx/dt,
    // gate desktop Wi-Fi jitter & sudden accuracy-upgrade snaps so the speedometer stays rock-solid.
    const hasDopplerSpeed =
      typeof raw.speed === 'number' &&
      Number.isFinite(raw.speed) &&
      raw.speed >= 0 &&
      raw.speed <= 70

    if (insideDeadband) {
      this.smoothedSpeedMps = 0
    } else if (hasDopplerSpeed && raw.speed !== null) {
      const targetMps = raw.speed < 0.45 ? 0 : raw.speed
      const alpha = rawAcc <= 20 ? 0.62 : rawAcc <= 50 ? 0.42 : 0.22
      this.smoothedSpeedMps =
        this.smoothedSpeedMps + (targetMps - this.smoothedSpeedMps) * alpha
      this.lastValidSpeedTs = nowTs
    } else if (
      !isSharpUpgrade &&
      rawAcc <= 45 &&
      dtSec >= 0.8 &&
      stepMeters >= 3.2 &&
      impliedSpeed <= 55
    ) {
      const kalmanSpeed = Math.hypot(this.vxMps, this.vyMps)
      const dispSpeed = stepMeters / dtSec
      const blendedTarget = kalmanSpeed * 0.55 + dispSpeed * 0.45
      const cleanTarget = blendedTarget < 0.5 ? 0 : Math.min(55, blendedTarget)
      this.smoothedSpeedMps =
        this.smoothedSpeedMps * 0.68 + cleanTarget * 0.32
      this.lastValidSpeedTs = nowTs
    } else if (nowTs - this.lastValidSpeedTs > 4500) {
      this.smoothedSpeedMps *= 0.45
    }

    const resolvedSpeed =
      insideDeadband || this.smoothedSpeedMps < 0.45
        ? 0
        : Math.min(68, Number(this.smoothedSpeedMps.toFixed(2)))

    return {
      accepted: true,
      snapshot: {
        latitude: filteredLat,
        longitude: filteredLng,
        accuracy: filteredAcc,
        rawAccuracy: raw.accuracy,
        heading: resolvedHeading,
        speed: resolvedSpeed,
        altitude: raw.altitude,
        altitudeAccuracy: raw.altitudeAccuracy,
        timestamp: raw.timestamp,
        signalQuality: classifyGpsSignalQuality(filteredAcc ?? raw.accuracy),
        isFiltered: true,
      },
    }
  }
}

function projectPointOnSegmentMeters(
  pLng: number,
  pLat: number,
  aLng: number,
  aLat: number,
  bLng: number,
  bLat: number,
): { lng: number; lat: number; distM: number; bearingDeg: number } {
  const cosLat = Math.max(0.2, Math.cos((pLat * Math.PI) / 180))
  const ax = (aLng - pLng) * METERS_PER_DEG_LAT * cosLat
  const ay = (aLat - pLat) * METERS_PER_DEG_LAT
  const bx = (bLng - pLng) * METERS_PER_DEG_LAT * cosLat
  const by = (bLat - pLat) * METERS_PER_DEG_LAT

  const abx = bx - ax
  const aby = by - ay
  const abLen2 = abx * abx + aby * aby

  let t = 0
  if (abLen2 > 1e-8) {
    t = Math.max(0, Math.min(1, (-ax * abx - ay * aby) / abLen2))
  }

  const snapLng = aLng + t * (bLng - aLng)
  const snapLat = aLat + t * (bLat - aLat)
  const distM = haversineDistanceMeters(pLng, pLat, snapLng, snapLat)
  const deg = (Math.atan2(abx, aby) * 180) / Math.PI
  const bearingDeg = ((deg % 360) + 360) % 360

  return { lng: snapLng, lat: snapLat, distM, bearingDeg }
}

/**
 * Matches a Kalman-filtered GPS position to the nearest drivable road centerline
 * rendered in the active OpenFreeMap vector tile layers. Only snaps within bounded
 * GPS accuracy tolerance so off-road users are never pulled onto distant roads.
 */
export function snapPositionToRenderedRoad(
  map: MapLibreMap | null,
  lng: number,
  lat: number,
  accuracyMeters: number | null,
): RoadSnapResult {
  const noSnap: RoadSnapResult = {
    snapped: false,
    latitude: lat,
    longitude: lng,
    roadName: null,
    offsetMeters: null,
    roadBearingDeg: null,
  }

  if (!map || map.getZoom() < 12.8) {
    return noSnap
  }

  let roadLayerIds: string[] = []
  try {
    const layers = map.getStyle()?.layers ?? []
    roadLayerIds = layers
      .filter((layer) => {
        if (layer.type !== 'line') return false
        if (layer.id.startsWith('raasta-')) return false
        const srcLayer =
          'source-layer' in layer && typeof layer['source-layer'] === 'string'
            ? layer['source-layer']
            : ''
        const combined = `${layer.id} ${srcLayer}`.toLowerCase()
        if (
          combined.includes('rail') ||
          combined.includes('ferry') ||
          combined.includes('admin') ||
          combined.includes('boundary') ||
          combined.includes('aeroway') ||
          combined.includes('water') ||
          combined.includes('building')
        ) {
          return false
        }
        return (
          srcLayer === 'transportation' ||
          combined.includes('road') ||
          combined.includes('highway') ||
          combined.includes('street') ||
          combined.includes('bridge') ||
          combined.includes('motorway')
        )
      })
      .map((l) => l.id)
  } catch {
    return noSnap
  }

  if (roadLayerIds.length === 0) {
    return noSnap
  }

  try {
    const px = map.project([lng, lat])
    const box: [[number, number], [number, number]] = [
      [px.x - 30, px.y - 30],
      [px.x + 30, px.y + 30],
    ]
    const features = map.queryRenderedFeatures(box, { layers: roadLayerIds })
    if (!features || features.length === 0) {
      return noSnap
    }

    const maxSnapDistM = Math.min(36, Math.max(15, (accuracyMeters ?? 25) * 1.15))
    let bestSnap: RoadSnapResult | null = null

    for (const feat of features) {
      const props = (feat.properties ?? {}) as Record<string, unknown>
      const roadClass =
        typeof props.class === 'string' ? props.class.toLowerCase() : ''
      if (
        roadClass === 'rail' ||
        roadClass === 'ferry' ||
        roadClass === 'transit'
      ) {
        continue
      }

      const lines: number[][][] =
        feat.geometry.type === 'LineString'
          ? [feat.geometry.coordinates]
          : feat.geometry.type === 'MultiLineString'
            ? feat.geometry.coordinates
            : []

      const roadNameRaw =
        (typeof props['name:en'] === 'string' && props['name:en']) ||
        (typeof props.name === 'string' && props.name) ||
        (typeof props.ref === 'string' && props.ref) ||
        null

      for (const line of lines) {
        for (let i = 0; i < line.length - 1; i += 1) {
          const a = line[i]!
          const b = line[i + 1]!
          if (a.length < 2 || b.length < 2) continue
          const proj = projectPointOnSegmentMeters(
            lng,
            lat,
            a[0]!,
            a[1]!,
            b[0]!,
            b[1]!,
          )
          if (
            proj.distM <= maxSnapDistM &&
            (!bestSnap ||
              (bestSnap.offsetMeters !== null &&
                proj.distM < bestSnap.offsetMeters))
          ) {
            bestSnap = {
              snapped: true,
              latitude: proj.lat,
              longitude: proj.lng,
              roadName: roadNameRaw,
              offsetMeters: proj.distM,
              roadBearingDeg: proj.bearingDeg,
            }
          }
        }
      }
    }

    return bestSnap ?? noSnap
  } catch {
    return noSnap
  }
}

export interface RouteSnapResult {
  snapped: boolean
  latitude: number
  longitude: number
  routeBearingDeg: number | null
  alongDistMeters: number
  perpOffsetMeters: number
  roadName: string | null
}

/**
 * High-precision map-matching against the active navigation route corridor.
 * Constrains lateral GPS scatter onto the exact drivable lane when heading and
 * distance remain compatible with the corridor, and cleanly unlocks on true detours.
 */
export function snapPositionToActiveRoute(
  route: RouteResponse | null,
  lng: number,
  lat: number,
  accuracyMeters: number | null,
  gpsHeadingDeg: number | null,
  gpsSpeedMps: number | null,
): RouteSnapResult {
  const noRouteSnap: RouteSnapResult = {
    snapped: false,
    latitude: lat,
    longitude: lng,
    routeBearingDeg: null,
    alongDistMeters: 0,
    perpOffsetMeters: 0,
    roadName: null,
  }

  if (!route || route.geometry.coordinates.length < 2) {
    return noRouteSnap
  }

  const proj = projectPointOntoRoute(route.geometry.coordinates, lng, lat)
  const snapRadiusM = Math.min(36, Math.max(15, (accuracyMeters ?? 25) * 1.1))

  if (proj.perpOffsetMeters > snapRadiusM) {
    return {
      ...noRouteSnap,
      alongDistMeters: proj.alongDistMeters,
      perpOffsetMeters: proj.perpOffsetMeters,
    }
  }

  // Heading guard: unlock from old corridor promptly when turning onto a side street or reversing
  if (
    gpsHeadingDeg !== null &&
    gpsSpeedMps !== null &&
    gpsSpeedMps >= 1.4
  ) {
    const angleDiff = Math.abs(
      ((proj.routeBearingDeg - gpsHeadingDeg + 540) % 360) - 180,
    )
    if (angleDiff > 68) {
      return {
        ...noRouteSnap,
        alongDistMeters: proj.alongDistMeters,
        perpOffsetMeters: proj.perpOffsetMeters,
      }
    }
  }

  const steps = buildRouteStepTargets(route)
  let matchedRoadName: string | null = null
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const st = steps[i]!
    if (st.triggerDistMeters <= proj.alongDistMeters + 15 && st.roadName) {
      matchedRoadName = st.roadName
      break
    }
  }

  return {
    snapped: true,
    latitude: proj.snappedLat,
    longitude: proj.snappedLng,
    routeBearingDeg: proj.routeBearingDeg,
    alongDistMeters: proj.alongDistMeters,
    perpOffsetMeters: proj.perpOffsetMeters,
    roadName: matchedRoadName,
  }
}
