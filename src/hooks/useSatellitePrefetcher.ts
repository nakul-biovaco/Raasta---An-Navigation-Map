import { useEffect, useRef } from 'react'
import { SATELLITE_PROVIDER } from '../config/mapProviders'
import type { NavigationMode } from './useVehiclePlayback'
import { projectPointOntoRoute } from '../utils/turnNavigation'
import type { RouteResponse } from '@raasta/shared-types'

interface UseSatellitePrefetcherOptions {
  enabled: boolean
  ecoMode: boolean
  isCorridorCached: boolean
  navigationMode: NavigationMode
  activeRoute: RouteResponse | null
  progressRatio: number
  centerLng: number
  centerLat: number
  headingDeg: number
  speedKmh: number
  zoom: number
}

function lngLatToTile(lng: number, lat: number, zoom: number): { x: number; y: number } {
  const n = Math.pow(2, zoom)
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat))
  const latRad = (clampedLat * Math.PI) / 180
  const x = Math.floor(((lng + 180) / 360) * n)
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n,
  )
  return {
    x: Math.max(0, Math.min(n - 1, x)),
    y: Math.max(0, Math.min(n - 1, y)),
  }
}

function buildSatelliteTileUrl(z: number, x: number, y: number): string {
  return SATELLITE_PROVIDER.tileUrl
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y))
}

function samplePointAtRouteMeters(
  coords: [number, number][],
  targetMeters: number,
): [number, number] | null {
  if (coords.length < 2) return coords[0] ?? null
  let remaining = Math.max(0, targetMeters)
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]
    const b = coords[i]
    const dLat = (b[1] - a[1]) * 111132.92
    const dLng =
      (b[0] - a[0]) *
      Math.max(1000, 111412.84 * Math.cos((((a[1] + b[1]) * 0.5) * Math.PI) / 180))
    const segLen = Math.hypot(dLng, dLat)
    if (remaining <= segLen && segLen > 0) {
      const t = remaining / segLen
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
    }
    remaining -= segLen
  }
  return coords[coords.length - 1] ?? null
}

/**
 * Proactively warms upcoming high-resolution Satellite tiles ahead of the vehicle
 * so live driving & 3D preview corridors render without gray loading seams.
 */
export function useSatellitePrefetcher({
  enabled,
  ecoMode,
  isCorridorCached,
  navigationMode,
  activeRoute,
  progressRatio,
  centerLng,
  centerLat,
  headingDeg,
  speedKmh,
  zoom,
}: UseSatellitePrefetcherOptions): void {
  const warmedTilesRef = useRef<Set<string>>(new Set())
  const lastRunMsRef = useRef(0)

  useEffect(() => {
    // Low-data optimization: skip speculative horizon pre-downloads whenever the A->B
    // corridor IndexedDB cache already owns the active route, or in idle low-power mode.
    if (!enabled || !SATELLITE_PROVIDER.isConfigured || isCorridorCached) {
      return
    }
    if (ecoMode && navigationMode === 'idle') {
      return
    }

    const nowMs = Date.now()
    const minIntervalMs = ecoMode ? 2400 : navigationMode === 'idle' ? 1600 : 850
    if (nowMs - lastRunMsRef.current < minIntervalMs) {
      return
    }
    lastRunMsRef.current = nowMs

    const targetPoints: Array<[number, number]> = [[centerLng, centerLat]]

    if (activeRoute && activeRoute.geometry.coordinates.length >= 2) {
      const coords = activeRoute.geometry.coordinates
      const currentAlongM =
        navigationMode === 'preview'
          ? progressRatio * activeRoute.distanceMeters
          : projectPointOntoRoute(coords, centerLng, centerLat).alongDistMeters

      const lookAheadOffsets =
        speedKmh > 60
          ? [220, 600, 1150, 1850, 2600]
          : [150, 420, 820, 1350]
      for (const offsetM of lookAheadOffsets) {
        const pt = samplePointAtRouteMeters(coords, currentAlongM + offsetM)
        if (pt) {
          targetPoints.push(pt)
        }
      }
    } else if (speedKmh > 3 || navigationMode !== 'idle') {
      const headingRad = (headingDeg * Math.PI) / 180
      const latScale = 111132.92
      const lngScale = Math.max(1000, 111412.84 * Math.cos((centerLat * Math.PI) / 180))
      for (const offsetM of [250, 750, 1400]) {
        targetPoints.push([
          centerLng + (Math.sin(headingRad) * offsetM) / lngScale,
          centerLat + (Math.cos(headingRad) * offsetM) / latScale,
        ])
      }
    }

    const cappedMaxZ = speedKmh > 35 ? Math.min(17, SATELLITE_PROVIDER.maxzoom) : SATELLITE_PROVIDER.maxzoom
    const primaryZ = Math.max(13, Math.min(cappedMaxZ, Math.round(zoom)))
    const zoomLevels =
      navigationMode === 'idle' ? [primaryZ] : [Math.max(14, primaryZ - 1), primaryZ]

    const queue: string[] = []
    for (const z of zoomLevels) {
      for (let pIdx = 0; pIdx < targetPoints.length; pIdx++) {
        const [lng, lat] = targetPoints[pIdx]
        const tile = lngLatToTile(lng, lat, z)
        // Warm center tile plus 1 lookahead ring on immediate focus point
        const deltas = pIdx === 0 ? [-1, 0, 1] : [0]
        for (const dx of deltas) {
          for (const dy of deltas) {
            const x = tile.x + dx
            const y = tile.y + dy
            const key = `${z}/${y}/${x}`
            if (warmedTilesRef.current.has(key)) continue
            if (warmedTilesRef.current.size > 480) {
              const firstKey = warmedTilesRef.current.values().next().value
              if (firstKey !== undefined) {
                warmedTilesRef.current.delete(firstKey)
              }
            }
            warmedTilesRef.current.add(key)
            queue.push(buildSatelliteTileUrl(z, x, y))
          }
        }
      }
    }

    const batch = queue.slice(0, ecoMode ? 4 : 8)
    for (const url of batch) {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.decoding = 'async'
      img.src = url
    }
  }, [
    activeRoute,
    centerLat,
    centerLng,
    ecoMode,
    enabled,
    headingDeg,
    isCorridorCached,
    navigationMode,
    progressRatio,
    speedKmh,
    zoom,
  ])
}

