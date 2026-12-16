import { Injectable } from '@nestjs/common'
import type {
  CorridorTrafficRequestPayload,
  CorridorTrafficResponse,
  LngLatCoordinate,
  TrafficCongestionLevel,
  TrafficSegmentTelemetry,
  VehicleCategory,
} from '@raasta/shared-types'
import {
  lngLatToTile,
  OpenFreeMapTileStore,
  tilePixelToLngLat,
  type TileCoord,
} from '../../providers/routing/engine/openfreemap-tiles'
import { haversineMeters } from '../../providers/routing/engine/road-graph-builder'

interface IstTimeFactors {
  rushFactor: number
  periodLabel: string
}

interface OsmTileRoadSeg {
  midLng: number
  midLat: number
  roadClass: string
  isBridge: boolean
  isDivided: boolean
  laneCount: number
  roadLabel?: string
}

interface CrowdProbeCell {
  avgSpeedKmh: number
  sampleCount: number
  updatedAtMs: number
}

const CROWD_PROBE_TTL_MS = 12 * 60 * 1000
const CROWD_GRID_DEG = 0.0032 // ~350m geographic grid cell

function crowdCellKey(lng: number, lat: number): string {
  return `${Math.round(lat / CROWD_GRID_DEG)}:${Math.round(lng / CROWD_GRID_DEG)}`
}

function getCurrentIstFactors(now = new Date()): IstTimeFactors {
  // India Standard Time (UTC + 05:30)
  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes()
  const istTotalMinutes = (utcMinutes + 330) % (24 * 60)
  const istHour = istTotalMinutes / 60
  const istDay = new Date(now.getTime() + 330 * 60 * 1000).getUTCDay()
  const isSunday = istDay === 0
  const isSaturday = istDay === 6
  const weekendDamp = isSunday ? 0.66 : isSaturday ? 0.88 : 1.0

  if (istHour >= 8.25 && istHour <= 11.25) {
    return {
      rushFactor: 0.45 * weekendDamp,
      periodLabel: isSunday ? 'Sunday morning' : 'Morning commute peak',
    }
  }
  if (istHour > 11.25 && istHour < 16.75) {
    return {
      rushFactor: 0.25 * weekendDamp,
      periodLabel: 'Midday traffic flow',
    }
  }
  if (istHour >= 16.75 && istHour <= 21.35) {
    return {
      rushFactor: 0.58 * weekendDamp,
      periodLabel: isSunday ? 'Sunday evening rush' : 'Evening peak congestion',
    }
  }
  if (istHour > 21.35 && istHour < 23.2) {
    return {
      rushFactor: 0.16,
      periodLabel: 'Late evening traffic',
    }
  }
  return {
    rushFactor: 0.06,
    periodLabel: 'Night free-flow',
  }
}

function bearingDeg(a: LngLatCoordinate, b: LngLatCoordinate): number {
  const lat1 = (a[1] * Math.PI) / 180
  const lat2 = (b[1] * Math.PI) / 180
  const dLng = ((b[0] - a[0]) * Math.PI) / 180
  const y = Math.sin(dLng) * Math.cos(lat2)
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng)
  return (((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360
}

function classifyCongestion(percent: number): TrafficCongestionLevel {
  if (percent >= 72) return 'severe'
  if (percent >= 48) return 'heavy'
  if (percent >= 25) return 'moderate'
  return 'free'
}

const VEHICLE_TOP_FREEFLOW: Record<VehicleCategory, number> = {
  car: 78,
  motorcycle: 68,
  van: 68,
  bus: 56,
  truck: 52,
  bicycle: 22,
}

const CLASS_FREEFLOW_CAP: Record<string, number> = {
  motorway: 86,
  motorway_link: 54,
  trunk: 74,
  trunk_link: 48,
  primary: 54,
  primary_link: 42,
  secondary: 44,
  secondary_link: 36,
  tertiary: 36,
  minor: 28,
  unclassified: 30,
  service: 22,
  living_street: 18,
}

function defaultLanesForClass(cls: string, isDivided: boolean): number {
  if (cls === 'motorway' || cls === 'trunk') return isDivided ? 4 : 2
  if (cls === 'primary') return isDivided ? 3 : 2
  if (cls === 'secondary') return 2
  return 1
}

@Injectable()
export class CorridorTrafficService {
  private readonly tileStore = new OpenFreeMapTileStore()
  private readonly crowdProbes = new Map<string, CrowdProbeCell>()

  private recordCrowdProbe(
    coord: LngLatCoordinate,
    observedSpeedKmh: number,
  ): void {
    const nowMs = Date.now()
    if (this.crowdProbes.size > 4000) {
      for (const [k, cell] of this.crowdProbes.entries()) {
        if (nowMs - cell.updatedAtMs > CROWD_PROBE_TTL_MS) {
          this.crowdProbes.delete(k)
        }
      }
    }
    const key = crowdCellKey(coord[0], coord[1])
    const prev = this.crowdProbes.get(key)
    const clampedSpeed = Math.max(0, Math.min(130, observedSpeedKmh))
    if (prev && nowMs - prev.updatedAtMs <= CROWD_PROBE_TTL_MS) {
      const nextCount = Math.min(25, prev.sampleCount + 1)
      const alpha = 1 / nextCount
      this.crowdProbes.set(key, {
        avgSpeedKmh: prev.avgSpeedKmh * (1 - alpha) + clampedSpeed * alpha,
        sampleCount: nextCount,
        updatedAtMs: nowMs,
      })
    } else {
      this.crowdProbes.set(key, {
        avgSpeedKmh: clampedSpeed,
        sampleCount: 1,
        updatedAtMs: nowMs,
      })
    }
  }

  private sampleCrowdProbe(coord: LngLatCoordinate): CrowdProbeCell | null {
    const nowMs = Date.now()
    const key = crowdCellKey(coord[0], coord[1])
    const hit = this.crowdProbes.get(key)
    if (!hit || nowMs - hit.updatedAtMs > CROWD_PROBE_TTL_MS) return null
    return hit
  }

  private async fetchTomTomSpeedSample(
    pt: LngLatCoordinate,
    apiKey: string,
  ): Promise<{ currentSpeed: number; freeFlowSpeed: number } | null> {
    try {
      const url = `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/10/json?point=${pt[1].toFixed(5)},${pt[0].toFixed(5)}&unit=KMPH&key=${encodeURIComponent(apiKey)}`
      const res = await fetch(url, { signal: AbortSignal.timeout(2200) })
      if (!res.ok) return null
      const json = (await res.json()) as {
        flowSegmentData?: { currentSpeed?: number; freeFlowSpeed?: number }
      }
      const cur = json.flowSegmentData?.currentSpeed
      const free = json.flowSegmentData?.freeFlowSpeed
      if (typeof cur === 'number' && typeof free === 'number' && free > 0) {
        return { currentSpeed: cur, freeFlowSpeed: free }
      }
      return null
    } catch {
      return null
    }
  }

  private async sampleOsmRoadContext(coords: LngLatCoordinate[]): Promise<{
    segments: OsmTileRoadSeg[]
    nodeDegrees: Map<string, number>
  } | null> {
    if (coords.length < 2) return null
    try {
      const tileMap = new Map<string, TileCoord>()
      const stride = Math.max(1, Math.floor(coords.length / 26))
      for (let i = 0; i < coords.length; i += stride) {
        const pt = coords[i]!
        const tc = lngLatToTile(pt[0], pt[1], 14)
        const key = `${tc.z}/${tc.x}/${tc.y}`
        if (!tileMap.has(key)) {
          tileMap.set(key, tc)
        }
        if (tileMap.size >= 24) break
      }

      const tiles = await Promise.race([
        this.tileStore.loadTiles(Array.from(tileMap.values())),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 950)),
      ])
      if (!tiles || tiles.length === 0) return null

      const segments: OsmTileRoadSeg[] = []
      const nodeDegrees = new Map<string, number>()

      for (const tile of tiles) {
        for (const road of tile.decoded.roads) {
          const cls = String(road.properties.class ?? '')
          if (!cls || cls === 'rail' || cls === 'ferry' || cls === 'path') {
            continue
          }
          const isBridge =
            road.properties.brunnel === 'bridge' ||
            Number(road.properties.layer ?? 0) > 0
          const oneway = Number(road.properties.oneway ?? 0)
          const isDivided =
            oneway !== 0 ||
            cls === 'motorway' ||
            cls === 'trunk' ||
            cls === 'motorway_link' ||
            cls === 'trunk_link'
          const laneCount = defaultLanesForClass(cls, isDivided)
          const nameProp = road.properties.name
          const roadLabel =
            typeof nameProp === 'string' && nameProp.trim().length > 0
              ? nameProp.trim()
              : undefined

          for (const line of road.lines) {
            if (line.length < 2) continue
            const p0 = tilePixelToLngLat(
              line[0]!.x,
              line[0]!.y,
              tile.x,
              tile.y,
              tile.z,
              road.extent,
            )
            const pLast = tilePixelToLngLat(
              line[line.length - 1]!.x,
              line[line.length - 1]!.y,
              tile.x,
              tile.y,
              tile.z,
              road.extent,
            )
            const k0 = `${Math.round(p0[0] * 12000)}:${Math.round(p0[1] * 12000)}`
            const k1 = `${Math.round(pLast[0] * 12000)}:${Math.round(pLast[1] * 12000)}`
            nodeDegrees.set(k0, (nodeDegrees.get(k0) ?? 0) + 1)
            nodeDegrees.set(k1, (nodeDegrees.get(k1) ?? 0) + 1)

            const midPt = line[Math.floor(line.length * 0.5)]!
            const [midLng, midLat] = tilePixelToLngLat(
              midPt.x,
              midPt.y,
              tile.x,
              tile.y,
              tile.z,
              road.extent,
            )
            segments.push({
              midLng,
              midLat,
              roadClass: cls,
              isBridge,
              isDivided,
              laneCount,
              roadLabel,
            })
          }
        }
      }

      return { segments, nodeDegrees }
    } catch {
      return null
    }
  }

  private lookupOsmForSpan(
    osmCtx: {
      segments: OsmTileRoadSeg[]
      nodeDegrees: Map<string, number>
    } | null,
    spanCoords: LngLatCoordinate[],
  ): {
    roadClass: string
    laneCount: number
    isDivided: boolean
    isBridge: boolean
    junctionCount: number
    roadLabel?: string
  } | null {
    if (!osmCtx || osmCtx.segments.length === 0 || spanCoords.length < 2) {
      return null
    }
    const mid = spanCoords[Math.floor(spanCoords.length * 0.5)]!
    let best: OsmTileRoadSeg | null = null
    let bestDistSq = 0.000018 // ~450m radius

    for (let i = 0; i < osmCtx.segments.length; i += 1) {
      const s = osmCtx.segments[i]!
      const dSq = (s.midLng - mid[0]) ** 2 + (s.midLat - mid[1]) ** 2
      if (dSq < bestDistSq) {
        bestDistSq = dSq
        best = s
      }
    }

    // Count true OSM cross-street intersections (degree >= 3) along span vertices
    let junctionCount = 0
    const countedCells = new Set<string>()
    const checkStep = Math.max(1, Math.floor(spanCoords.length / 8))
    for (let i = 0; i < spanCoords.length; i += checkStep) {
      const pt = spanCoords[i]!
      const gk = `${Math.round(pt[0] * 12000)}:${Math.round(pt[1] * 12000)}`
      if (countedCells.has(gk)) continue
      countedCells.add(gk)
      const deg = osmCtx.nodeDegrees.get(gk) ?? 0
      if (deg >= 3) {
        junctionCount += 1
      }
    }

    if (!best) return null
    return {
      roadClass: best.roadClass,
      laneCount: best.laneCount,
      isDivided: best.isDivided,
      isBridge: best.isBridge,
      junctionCount,
      roadLabel: best.roadLabel,
    }
  }

  async evaluateCorridorTraffic(
    payload: CorridorTrafficRequestPayload,
  ): Promise<CorridorTrafficResponse> {
    const coords = payload.coordinates
    const vehicleType: VehicleCategory = payload.vehicleType ?? 'car'
    const topFreeFlow = VEHICLE_TOP_FREEFLOW[vehicleType] ?? 68
    const ist = getCurrentIstFactors()
    const tomTomKey = process.env.TOMTOM_API_KEY?.trim() || ''

    // Record real-time observed GPS speed at user's actual current location if moving/stopped
    if (
      payload.observedSpeedKmh !== undefined &&
      payload.observedSpeedKmh !== null &&
      payload.currentRouteAlongMeters !== undefined &&
      payload.currentRouteAlongMeters !== null &&
      coords.length >= 2
    ) {
      let acc = 0
      let probeCoord = coords[0]!
      for (let i = 1; i < coords.length; i++) {
        const d = haversineMeters(
          coords[i - 1]![0],
          coords[i - 1]![1],
          coords[i]![0],
          coords[i]![1],
        )
        acc += d
        if (acc >= payload.currentRouteAlongMeters) {
          probeCoord = coords[i]!
          break
        }
      }
      this.recordCrowdProbe(probeCoord, payload.observedSpeedKmh)
    }

    // Partition polyline cleanly into <= 38 analysis spans
    const targetSpanCount = Math.min(
      38,
      Math.max(4, Math.floor((coords.length - 1) / 3)),
    )
    const chunkSize = Math.max(1, Math.floor((coords.length - 1) / targetSpanCount))

    // Load cached/live OSM vector tiles + optional TomTom flow anchors in parallel
    const [osmContext, tomTomAnchorFactor] = await Promise.all([
      this.sampleOsmRoadContext(coords),
      (async (): Promise<number | null> => {
        if (!tomTomKey || coords.length < 4) return null
        const anchors = [
          coords[Math.floor(coords.length * 0.18)]!,
          coords[Math.floor(coords.length * 0.5)]!,
          coords[Math.floor(coords.length * 0.82)]!,
        ]
        const samples = await Promise.all(
          anchors.map((a) => this.fetchTomTomSpeedSample(a, tomTomKey)),
        )
        const valid = samples.filter(
          (s): s is { currentSpeed: number; freeFlowSpeed: number } => s !== null,
        )
        if (valid.length === 0) return null
        const avgRatio =
          valid.reduce((acc, s) => acc + s.currentSpeed / s.freeFlowSpeed, 0) /
          valid.length
        return Math.max(0, Math.min(1, 1 - avgRatio))
      })(),
    ])

    const segments: TrafficSegmentTelemetry[] = []
    let cumMeters = 0
    let weightedCongestionSum = 0
    let totalDistanceMeters = 0
    let totalFreeSeconds = 0
    let totalEstimatedSeconds = 0
    let crowdHits = 0

    for (let start = 0; start < coords.length - 1; start += chunkSize) {
      const end = Math.min(coords.length - 1, start + chunkSize)
      const spanCoords = coords.slice(start, end + 1)

      let spanDist = 0
      let sharpTurns = 0
      let prevBearing: number | null = null
      for (let i = 1; i < spanCoords.length; i++) {
        const a = spanCoords[i - 1]!
        const b = spanCoords[i]!
        spanDist += haversineMeters(a[0], a[1], b[0], b[1])
        const bDeg = bearingDeg(a, b)
        if (prevBearing !== null) {
          const diff = Math.abs((((bDeg - prevBearing) + 540) % 360) - 180)
          if (diff >= 28) sharpTurns += 1
        }
        prevBearing = bDeg
      }
      if (spanDist < 5) {
        continue
      }

      const spanMidMeters = cumMeters + spanDist * 0.5
      cumMeters += spanDist

      const spanMidCoord = spanCoords[Math.floor(spanCoords.length * 0.5)]!
      const osmInfo = this.lookupOsmForSpan(osmContext, spanCoords)

      const vertexDensityPerKm = (spanCoords.length / Math.max(50, spanDist)) * 1000
      const turnDensityPerKm = (sharpTurns / Math.max(100, spanDist)) * 1000

      const roadClass =
        osmInfo?.roadClass ??
        (vertexDensityPerKm < 12 && turnDensityPerKm < 2.2
          ? 'trunk'
          : turnDensityPerKm >= 4.2 || vertexDensityPerKm >= 34
            ? 'secondary'
            : 'primary')
      const isBridge = osmInfo?.isBridge ?? false
      const isDivided =
        osmInfo?.isDivided ??
        (roadClass === 'motorway' || roadClass === 'trunk')
      const laneCount =
        osmInfo?.laneCount ?? defaultLanesForClass(roadClass, isDivided)
      const junctionCount = osmInfo?.junctionCount ?? 0

      const classCap = CLASS_FREEFLOW_CAP[roadClass] ?? 50
      const spanFreeFlow = Math.min(topFreeFlow, classCap)

      const isExpresswayLike =
        roadClass === 'motorway' || roadClass === 'trunk' || isBridge
      const isUrbanJunctionLike =
        junctionCount >= 2 ||
        roadClass === 'secondary' ||
        roadClass === 'tertiary' ||
        roadClass === 'minor' ||
        roadClass === 'service' ||
        turnDensityPerKm >= 4.0

      // True IST rush-hour load + actual OSM intersection bottleneck weighting
      let baseFriction =
        ist.rushFactor *
        (isExpresswayLike ? 0.34 : isUrbanJunctionLike ? 0.78 : 0.56)
      baseFriction += Math.min(0.18, junctionCount * 0.055)
      baseFriction += Math.min(0.14, turnDensityPerKm * 0.02)

      let crowdCalibrated = tomTomAnchorFactor !== null
      if (tomTomAnchorFactor !== null) {
        baseFriction = baseFriction * 0.32 + tomTomAnchorFactor * 0.68
      }

      // Live crowd GPS speed cells collected from real riders along same coordinates
      const crowdCell = this.sampleCrowdProbe(spanMidCoord)
      if (crowdCell) {
        crowdHits += 1
        crowdCalibrated = true
        const cellSlowdown = Math.max(
          0,
          Math.min(0.92, 1 - crowdCell.avgSpeedKmh / Math.max(16, spanFreeFlow)),
        )
        const trust = Math.min(0.7, 0.35 + crowdCell.sampleCount * 0.08)
        baseFriction = baseFriction * (1 - trust) + cellSlowdown * trust
      }

      // Active vehicle live GPS probe calibration around rider location (±1100m)
      if (
        payload.observedSpeedKmh !== undefined &&
        payload.observedSpeedKmh !== null &&
        payload.currentRouteAlongMeters !== undefined &&
        payload.currentRouteAlongMeters !== null
      ) {
        const distFromRider = Math.abs(
          spanMidMeters - payload.currentRouteAlongMeters,
        )
        if (distFromRider <= 1100) {
          crowdCalibrated = true
          const riderWeight = 1 - distFromRider / 1100
          const observedSlowdown = Math.max(
            0,
            Math.min(0.9, 1 - payload.observedSpeedKmh / Math.max(18, spanFreeFlow)),
          )
          baseFriction =
            baseFriction * (1 - riderWeight * 0.68) +
            observedSlowdown * (riderWeight * 0.68)
        }
      }

      const clampedRatio = Math.max(0.04, Math.min(0.84, baseFriction))
      const congestionPercent = Math.round(clampedRatio * 100)
      const level = classifyCongestion(congestionPercent)

      const currentSpeedKmh = Math.max(
        vehicleType === 'bicycle' ? 9 : 14,
        Math.round(spanFreeFlow * (1 - clampedRatio * 0.56)),
      )

      const freeSec = spanDist / (spanFreeFlow / 3.6)
      const estSec = spanDist / (currentSpeedKmh / 3.6)
      const delaySeconds = Math.max(0, Math.round(estSec - freeSec))

      totalDistanceMeters += spanDist
      totalFreeSeconds += freeSec
      totalEstimatedSeconds += estSec
      weightedCongestionSum += congestionPercent * spanDist

      segments.push({
        startIndex: start,
        endIndex: end,
        coordinates: spanCoords,
        congestionLevel: level,
        congestionPercent,
        freeFlowSpeedKmh: Math.round(spanFreeFlow),
        currentSpeedKmh,
        delaySeconds,
        roadLabel: osmInfo?.roadLabel,
        roadClass,
        laneCount,
        isDivided,
        isBridge,
        junctionCount,
        isRealTimeCrowdCalibrated: crowdCalibrated,
      })
    }

    const overallPercent =
      totalDistanceMeters > 0
        ? Math.round(weightedCongestionSum / totalDistanceMeters)
        : Math.round(ist.rushFactor * 60)
    const overallLevel = classifyCongestion(overallPercent)
    const totalDelaySeconds = Math.max(
      0,
      Math.round(totalEstimatedSeconds - totalFreeSeconds),
    )
    const avgEstKmh =
      totalEstimatedSeconds > 0
        ? Math.round(totalDistanceMeters / 1000 / (totalEstimatedSeconds / 3600))
        : Math.round(topFreeFlow * 0.8)
    const avgFreeKmh =
      totalFreeSeconds > 0
        ? Math.round(totalDistanceMeters / 1000 / (totalFreeSeconds / 3600))
        : Math.round(topFreeFlow)

    const riderAlong = payload.currentRouteAlongMeters ?? 0
    let nextSlowdownNotice: string | null = null
    let runningDist = 0
    for (const seg of segments) {
      const segStart = seg.coordinates[0]!
      const segEnd = seg.coordinates[seg.coordinates.length - 1]!
      const approxLen = Math.max(
        80,
        haversineMeters(segStart[0], segStart[1], segEnd[0], segEnd[1]),
      )
      if (
        runningDist >= riderAlong - 100 &&
        (seg.congestionLevel === 'moderate' ||
          seg.congestionLevel === 'heavy' ||
          seg.congestionLevel === 'severe')
      ) {
        const distAhead = Math.max(100, Math.round(runningDist - riderAlong))
        const label =
          distAhead >= 1000
            ? `${(distAhead / 1000).toFixed(1)} km`
            : `${Math.round(distAhead / 50) * 50} m`
        const roadTag = seg.roadLabel ? ` · ${seg.roadLabel}` : ''
        nextSlowdownNotice = `${
          seg.congestionLevel === 'severe'
            ? 'Severe slowdown'
            : seg.congestionLevel === 'heavy'
              ? 'Heavy queue'
              : 'Moderate traffic'
        } ${label} ahead (~${seg.currentSpeedKmh} km/h)${roadTag}`
        break
      }
      runningDist += approxLen
    }

    const delayMins = Math.round(totalDelaySeconds / 60)
    const levelText =
      overallLevel === 'free'
        ? 'Light'
        : overallLevel === 'moderate'
          ? 'Moderate'
          : overallLevel === 'heavy'
            ? 'Heavy'
            : 'Severe'
    const headline = `${levelText} (${overallPercent}%)${
      delayMins > 0 ? ` · +${delayMins} min delay` : ' · Smooth flow'
    }`

    const provider = tomTomKey
      ? 'tomtom-live'
      : crowdHits > 0
        ? 'raasta-realtime-osm-crowd'
        : 'raasta-osm-ist-live'

    return {
      routeId: payload.routeId,
      provider,
      overallLevel,
      overallCongestionPercent: overallPercent,
      totalDelaySeconds,
      estimatedSpeedKmh: avgEstKmh,
      freeFlowSpeedKmh: avgFreeKmh,
      headline,
      nextSlowdownNotice,
      segments,
      generatedAt: new Date().toISOString(),
    }
  }
}
