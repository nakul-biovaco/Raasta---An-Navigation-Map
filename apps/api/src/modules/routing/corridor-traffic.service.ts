import { Injectable } from '@nestjs/common'
import type {
  CorridorTrafficRequestPayload,
  CorridorTrafficResponse,
  LngLatCoordinate,
  TrafficCongestionLevel,
  TrafficSegmentTelemetry,
  VehicleCategory,
} from '@raasta/shared-types'
import { haversineMeters } from '../../providers/routing/engine/road-graph-builder'

interface IstTimeFactors {
  rushFactor: number
  periodLabel: string
}

function getCurrentIstFactors(now = new Date()): IstTimeFactors {
  // Convert cleanly to India Standard Time (UTC + 05:30)
  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes()
  const istTotalMinutes = (utcMinutes + 330) % (24 * 60)
  const istHour = istTotalMinutes / 60
  const istDay = new Date(now.getTime() + 330 * 60 * 1000).getUTCDay()
  const isSunday = istDay === 0
  const weekendDamp = isSunday ? 0.68 : 1.0

  if (istHour >= 8.25 && istHour <= 11.25) {
    return {
      rushFactor: 0.44 * weekendDamp,
      periodLabel: isSunday ? 'Sunday morning' : 'Morning commute peak',
    }
  }
  if (istHour > 11.25 && istHour < 17.0) {
    return {
      rushFactor: 0.24 * weekendDamp,
      periodLabel: 'Midday traffic flow',
    }
  }
  if (istHour >= 17.0 && istHour <= 21.25) {
    return {
      rushFactor: 0.56 * weekendDamp,
      periodLabel: isSunday ? 'Sunday evening rush' : 'Evening peak congestion',
    }
  }
  if (istHour > 21.25 && istHour < 23.0) {
    return {
      rushFactor: 0.16,
      periodLabel: 'Late evening traffic',
    }
  }
  return {
    rushFactor: 0.05,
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
  car: 76,
  motorcycle: 66,
  van: 68,
  bus: 56,
  truck: 52,
  bicycle: 22,
}

@Injectable()
export class CorridorTrafficService {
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

  async evaluateCorridorTraffic(
    payload: CorridorTrafficRequestPayload,
  ): Promise<CorridorTrafficResponse> {
    const coords = payload.coordinates
    const vehicleType: VehicleCategory = payload.vehicleType ?? 'car'
    const topFreeFlow = VEHICLE_TOP_FREEFLOW[vehicleType] ?? 68
    const ist = getCurrentIstFactors()
    const tomTomKey = process.env.TOMTOM_API_KEY?.trim() || ''

    // Partition polyline cleanly into <= 38 uniform analysis spans
    const targetSpanCount = Math.min(38, Math.max(4, Math.floor((coords.length - 1) / 3)))
    const chunkSize = Math.max(1, Math.floor((coords.length - 1) / targetSpanCount))

    // Optional real-time TomTom anchor sampling at start, mid, and target quarters
    let tomTomAnchorFactor: number | null = null
    if (tomTomKey && coords.length >= 4) {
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
      if (valid.length > 0) {
        const avgRatio =
          valid.reduce((acc, s) => acc + s.currentSpeed / s.freeFlowSpeed, 0) /
          valid.length
        tomTomAnchorFactor = Math.max(0, Math.min(1, 1 - avgRatio))
      }
    }

    const segments: TrafficSegmentTelemetry[] = []
    let cumMeters = 0
    let weightedCongestionSum = 0
    let totalDistanceMeters = 0
    let totalFreeSeconds = 0
    let totalEstimatedSeconds = 0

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

      const vertexDensityPerKm = (spanCoords.length / Math.max(50, spanDist)) * 1000
      const turnDensityPerKm = (sharpTurns / Math.max(100, spanDist)) * 1000
      // Highway segments have long straight runs with few bends; urban junctions cluster sharp bends
      const isExpresswayLike = vertexDensityPerKm < 12 && turnDensityPerKm < 2.2
      const isUrbanJunctionLike = turnDensityPerKm >= 4.2 || vertexDensityPerKm >= 34

      const spanFreeFlow = isExpresswayLike
        ? topFreeFlow
        : isUrbanJunctionLike
          ? Math.min(topFreeFlow, 38)
          : Math.min(topFreeFlow, 54)

      let baseFriction = ist.rushFactor * (isExpresswayLike ? 0.34 : isUrbanJunctionLike ? 0.92 : 0.62)
      baseFriction += Math.min(0.24, turnDensityPerKm * 0.032)

      // Calibrate with live TomTom flow sample if configured
      if (tomTomAnchorFactor !== null) {
        baseFriction = baseFriction * 0.35 + tomTomAnchorFactor * 0.65
      }

      // Live rider speed probe calibration within ±1100m of current position
      if (
        payload.observedSpeedKmh !== undefined &&
        payload.observedSpeedKmh !== null &&
        payload.currentRouteAlongMeters !== undefined &&
        payload.currentRouteAlongMeters !== null
      ) {
        const distFromRider = Math.abs(spanMidMeters - payload.currentRouteAlongMeters)
        if (distFromRider <= 1100) {
          const riderWeight = 1 - distFromRider / 1100
          const observedSlowdown = Math.max(
            0,
            Math.min(0.9, 1 - payload.observedSpeedKmh / Math.max(18, spanFreeFlow)),
          )
          // Blend live vehicle probe strongly near the 3D vehicle
          baseFriction =
            baseFriction * (1 - riderWeight * 0.65) +
            observedSlowdown * (riderWeight * 0.65)
        }
      }

      const clampedRatio = Math.max(0.03, Math.min(0.88, baseFriction))
      const congestionPercent = Math.round(clampedRatio * 100)
      const level = classifyCongestion(congestionPercent)

      const currentSpeedKmh = Math.max(
        vehicleType === 'bicycle' ? 8 : 11,
        Math.round(spanFreeFlow * (1 - clampedRatio * 0.72)),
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
        ? Math.round((totalDistanceMeters / 1000) / (totalEstimatedSeconds / 3600))
        : Math.round(topFreeFlow * 0.8)
    const avgFreeKmh =
      totalFreeSeconds > 0
        ? Math.round((totalDistanceMeters / 1000) / (totalFreeSeconds / 3600))
        : Math.round(topFreeFlow)

    // Find nearest meaningful slowdown ahead of rider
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
        nextSlowdownNotice = `${
          seg.congestionLevel === 'severe'
            ? 'Severe slowdown'
            : seg.congestionLevel === 'heavy'
              ? 'Heavy queue'
              : 'Moderate traffic'
        } ${label} ahead (~${seg.currentSpeedKmh} km/h)`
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

    return {
      routeId: payload.routeId,
      provider: tomTomKey ? 'tomtom-live' : 'raasta-ist-probe-model',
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
