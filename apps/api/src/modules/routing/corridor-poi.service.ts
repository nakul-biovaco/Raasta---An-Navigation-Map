import { Injectable } from '@nestjs/common'
import type {
  CorridorPoiRequestPayload,
  CorridorPoiResponse,
  LngLatCoordinate,
  RoadsidePoiCategory,
  RoadsidePoiItem,
  VehicleCategory,
} from '@raasta/shared-types'
import {
  lngLatToTile,
  OpenFreeMapTileStore,
  tilePixelToLngLat,
  type TileCoord,
} from '../../providers/routing/engine/openfreemap-tiles'
import { haversineMeters } from '../../providers/routing/engine/road-graph-builder'

const VEHICLE_CRUISE_SPEED_MPS: Record<VehicleCategory, number> = {
  car: 14.5,
  motorcycle: 13.5,
  truck: 10.5,
  bus: 11.5,
  van: 13.0,
  bicycle: 5.0,
}

interface RawPoiCandidate {
  id: string
  category: RoadsidePoiCategory
  name: string
  brand?: string
  address?: string
  latitude: number
  longitude: number
  source: string
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] }
  properties?: {
    osm_id?: number
    name?: string
    osm_value?: string
    street?: string
    city?: string
    state?: string
  }
}

function projectPointOntoPolyline(
  coords: LngLatCoordinate[],
  lng: number,
  lat: number,
): { alongMeters: number; detourMeters: number } {
  if (coords.length < 2) {
    const pt = coords[0] ?? [lng, lat]
    return {
      alongMeters: 0,
      detourMeters: haversineMeters(lng, lat, pt[0], pt[1]),
    }
  }

  let bestAlong = 0
  let bestDetour = Infinity
  let cumAlong = 0
  const latScale = 111132.92

  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]!
    const b = coords[i]!
    const midLat = ((a[1] + b[1]) * 0.5 * Math.PI) / 180
    const lngScale = Math.max(1000, 111412.84 * Math.cos(midLat))

    const bx = (b[0] - a[0]) * lngScale
    const by = (b[1] - a[1]) * latScale
    const px = (lng - a[0]) * lngScale
    const py = (lat - a[1]) * latScale
    const lenSq = bx * bx + by * by
    const segLen = Math.sqrt(lenSq)

    const t = lenSq > 1e-3 ? Math.max(0, Math.min(1, (px * bx + py * by) / lenSq)) : 0
    const projX = bx * t
    const projY = by * t
    const distM = Math.hypot(px - projX, py - projY)

    if (distM < bestDetour) {
      bestDetour = distM
      bestAlong = cumAlong + segLen * t
    }
    cumAlong += segLen
  }

  return { alongMeters: bestAlong, detourMeters: bestDetour }
}

function inferIndianFuelBrand(name: string): string | undefined {
  if (/indian\s*oil|iocl|xp95|xtragreen/i.test(name)) return 'IndianOil'
  if (/bharat\s*petro|bpcl/i.test(name)) return 'Bharat Petroleum'
  if (/hp|hindustan\s*petro|hpcl/i.test(name)) return 'HPCL'
  if (/reliance|jio[\s-]*bp/i.test(name)) return 'Jio-bp / Reliance'
  if (/nayara|essar/i.test(name)) return 'Nayara Energy'
  if (/shell/i.test(name)) return 'Shell'
  return undefined
}

@Injectable()
export class CorridorPoiService {
  private readonly tileStore = new OpenFreeMapTileStore()

  private collectSearchTiles(
    origin: LngLatCoordinate,
    routeCoords?: LngLatCoordinate[],
  ): TileCoord[] {
    const seen = new Map<string, TileCoord>()
    const addTileWithRing = (lng: number, lat: number, ring: number) => {
      const center = lngLatToTile(lng, lat, 14)
      for (let dx = -ring; dx <= ring; dx++) {
        for (let dy = -ring; dy <= ring; dy++) {
          const x = center.x + dx
          const y = center.y + dy
          const key = `14/${x}/${y}`
          if (!seen.has(key) && seen.size < 45) {
            seen.set(key, { z: 14, x, y })
          }
        }
      }
    }

    // Immediate neighborhood (ring=2 covers ~6km x 6km radius around rider)
    addTileWithRing(origin[0], origin[1], 2)

    if (routeCoords && routeCoords.length >= 2) {
      // Sample evenly ahead along corridor for highway fuel/hospital stops
      const step = Math.max(1, Math.floor(routeCoords.length / 18))
      for (let i = 0; i < routeCoords.length; i += step) {
        const pt = routeCoords[i]!
        addTileWithRing(pt[0], pt[1], 1)
      }
      const last = routeCoords[routeCoords.length - 1]!
      addTileWithRing(last[0], last[1], 1)
    }

    return Array.from(seen.values())
  }

  private async queryPhotonNamedPois(
    origin: LngLatCoordinate,
    category: RoadsidePoiCategory,
    routeCoords?: LngLatCoordinate[],
  ): Promise<RawPoiCandidate[]> {
    // Center bounding box cleanly around origin + next 25km of route
    let minLng = origin[0] - 0.14
    let maxLng = origin[0] + 0.14
    let minLat = origin[1] - 0.14
    let maxLat = origin[1] + 0.14

    if (routeCoords && routeCoords.length >= 2) {
      const sampleCount = Math.min(routeCoords.length, Math.max(10, Math.floor(routeCoords.length * 0.45)))
      for (let i = 0; i < sampleCount; i++) {
        const [lng, lat] = routeCoords[i]!
        minLng = Math.min(minLng, lng - 0.06)
        maxLng = Math.max(maxLng, lng + 0.06)
        minLat = Math.min(minLat, lat - 0.06)
        maxLat = Math.max(maxLat, lat + 0.06)
      }
    }

    const bbox = `${minLng.toFixed(4)},${minLat.toFixed(4)},${maxLng.toFixed(4)},${maxLat.toFixed(4)}`
    const queries =
      category === 'fuel' ? ['petrol', 'IndianOil', 'HP petrol'] : ['hospital']

    const responses = await Promise.allSettled(
      queries.map(async (q) => {
        const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&bbox=${bbox}&lat=${origin[1].toFixed(4)}&lon=${origin[0].toFixed(4)}&limit=10&lang=en`
        const res = await fetch(url, {
          headers: { 'User-Agent': 'RaastaAI-India/0.7' },
          signal: AbortSignal.timeout(2200),
        })
        if (!res.ok) return []
        const json = (await res.json()) as { features?: PhotonFeature[] }
        return json.features ?? []
      }),
    )

    const results: RawPoiCandidate[] = []
    for (const outcome of responses) {
      if (outcome.status !== 'fulfilled') continue
      for (const feat of outcome.value) {
        const coords = feat.geometry?.coordinates
        if (!coords || coords.length < 2) continue
        const p = feat.properties
        const osmVal = (p?.osm_value ?? '').toLowerCase()
        const rawName = (p?.name ?? '').trim()
        if (category === 'fuel') {
          const looksFuel =
            osmVal === 'fuel' ||
            /petrol|diesel|fuel|indian\s*oil|bharat\s*petro|hindustan\s*petro|hp\b|reliance|nayara|shell|cng/i.test(
              rawName,
            )
          if (!looksFuel) continue
        } else {
          const looksHospital =
            osmVal === 'hospital' ||
            osmVal === 'clinic' ||
            osmVal === 'doctors' ||
            /hospital|medical|clinic|health|nursing|trauma/i.test(rawName)
          if (!looksHospital) continue
        }

        const displayName =
          rawName || (category === 'fuel' ? 'Petrol Pump' : 'Hospital / Medical Centre')
        const addr = [p?.street, p?.city, p?.state]
          .filter((v): v is string => Boolean(v && v.trim()))
          .join(', ')

        results.push({
          id: `photon-${category}-${p?.osm_id ?? `${coords[0].toFixed(4)}-${coords[1].toFixed(4)}`}`,
          category,
          name: displayName,
          brand: category === 'fuel' ? inferIndianFuelBrand(displayName) : undefined,
          address: addr || undefined,
          latitude: coords[1],
          longitude: coords[0],
          source: 'OSM Photon Search',
        })
      }
    }

    return results
  }

  async findCorridorPois(
    payload: CorridorPoiRequestPayload,
  ): Promise<CorridorPoiResponse> {
    const originCoord: LngLatCoordinate = [
      payload.origin.longitude,
      payload.origin.latitude,
    ]
    const routeCoords =
      payload.routeCoordinates && payload.routeCoordinates.length >= 2
        ? payload.routeCoordinates
        : undefined
    const vehicleType: VehicleCategory = payload.vehicleType ?? 'car'
    const speedMps = VEHICLE_CRUISE_SPEED_MPS[vehicleType] ?? 13.5

    const tilesToScan = this.collectSearchTiles(originCoord, routeCoords)

    const [mvtTiles, photonHits] = await Promise.all([
      this.tileStore.loadPoiTiles(tilesToScan).catch(() => []),
      this.queryPhotonNamedPois(originCoord, payload.category, routeCoords),
    ])

    const candidates: RawPoiCandidate[] = []

    for (const tile of mvtTiles) {
      for (const feat of tile.pois) {
        const cls = String(feat.properties.class ?? '').toLowerCase()
        const sub = String(feat.properties.subclass ?? '').toLowerCase()
        const isFuel = cls === 'fuel' || sub === 'fuel'
        const isHospital =
          cls === 'hospital' ||
          sub === 'hospital' ||
          sub === 'clinic' ||
          sub === 'doctors'

        if (payload.category === 'fuel' && !isFuel) continue
        if (payload.category === 'hospital' && !isHospital) continue

        const [lng, lat] = tilePixelToLngLat(
          feat.point.x,
          feat.point.y,
          tile.x,
          tile.y,
          tile.z,
          feat.extent,
        )
        const rawName = String(
          feat.properties['name:en'] ?? feat.properties.name ?? '',
        ).trim()
        const defaultName =
          payload.category === 'fuel'
            ? 'Petrol Pump (OSM)'
            : sub === 'clinic'
              ? 'Medical Clinic (OSM)'
              : 'Hospital (OSM)'

        const displayName = rawName || defaultName
        const alreadyNearby = candidates.some(
          (c) =>
            haversineMeters(c.longitude, c.latitude, lng, lat) <= 95 &&
            (c.name === displayName ||
              c.name.endsWith('(OSM)') ||
              displayName.endsWith('(OSM)')),
        )
        if (alreadyNearby) continue

        candidates.push({
          id: `ofm-${payload.category}-${tile.x}-${tile.y}-${feat.id}-${lng.toFixed(4)}`,
          category: payload.category,
          name: displayName,
          brand:
            payload.category === 'fuel' && rawName
              ? inferIndianFuelBrand(rawName)
              : undefined,
          latitude: lat,
          longitude: lng,
          source: 'OpenFreeMap OSM POI',
        })
      }
    }

    // Deduplicate named Photon results against OpenFreeMap points (~140m merge, preferring named records)
    for (const pHit of photonHits) {
      const existingIdx = candidates.findIndex(
        (c) =>
          haversineMeters(c.longitude, c.latitude, pHit.longitude, pHit.latitude) <=
          140,
      )
      if (existingIdx >= 0) {
        const existing = candidates[existingIdx]!
        if (
          existing.name.endsWith('(OSM)') ||
          pHit.name.length > existing.name.length
        ) {
          candidates[existingIdx] = {
            ...existing,
            name: pHit.name,
            brand: pHit.brand ?? existing.brand,
            address: pHit.address ?? existing.address,
            source: 'OpenFreeMap + OSM Photon',
          }
        }
      } else {
        candidates.push(pHit)
      }
    }

    // Also compute current rider progress along route if active route exists
    const riderAlongMeters =
      payload.currentRouteAlongMeters ??
      (routeCoords
        ? projectPointOntoPolyline(routeCoords, originCoord[0], originCoord[1])
            .alongMeters
        : 0)

    const enriched: RoadsidePoiItem[] = []
    for (const c of candidates) {
      const directDist = haversineMeters(
        originCoord[0],
        originCoord[1],
        c.longitude,
        c.latitude,
      )
      // Exclude far outliers beyond 45km if riding or 22km free roaming
      const maxSearchRadiusM = routeCoords ? 45000 : 22000
      if (directDist > maxSearchRadiusM) continue

      let alongAheadM: number | null = null
      let detourM: number | null = null
      let isAheadOnRoute = true
      let effectiveRoadDistM = Math.round(directDist * 1.18)

      if (routeCoords) {
        const proj = projectPointOntoPolyline(routeCoords, c.longitude, c.latitude)
        const deltaAlong = proj.alongMeters - riderAlongMeters
        detourM = Math.round(proj.detourMeters)
        isAheadOnRoute = deltaAlong >= -120 && detourM <= 2500
        if (deltaAlong >= -120) {
          alongAheadM = Math.max(0, Math.round(deltaAlong))
          effectiveRoadDistM = alongAheadM + detourM
        } else {
          effectiveRoadDistM = Math.round(directDist * 1.2)
        }
      }

      const etaMinutes = Math.max(1, Math.round(effectiveRoadDistM / speedMps / 60))

      enriched.push({
        id: c.id,
        category: c.category,
        name: c.name,
        brand: c.brand,
        address: c.address,
        latitude: Number(c.latitude.toFixed(6)),
        longitude: Number(c.longitude.toFixed(6)),
        distanceFromCurrentMeters: effectiveRoadDistM,
        distanceAlongRouteMeters: alongAheadM,
        detourMeters: detourM,
        etaMinutes,
        isAheadOnRoute,
        source: c.source,
      })
    }

    enriched.sort((a, b) => {
      if (a.isAheadOnRoute !== b.isAheadOnRoute) {
        return a.isAheadOnRoute ? -1 : 1
      }
      return a.distanceFromCurrentMeters - b.distanceFromCurrentMeters
    })

    const topItems = enriched.slice(0, 12)
    const nearestAhead = topItems.find((item) => item.isAheadOnRoute) ?? null
    const nearestOverall = topItems[0] ?? null

    return {
      category: payload.category,
      items: topItems,
      nearestAhead,
      nearestOverall,
      sourceSummary:
        'OpenStreetMap POI tiles (OpenFreeMap) + Photon Nominatim index',
      generatedAt: new Date().toISOString(),
    }
  }
}
