import type * as GeoJSON from 'geojson'
import type { Map as MapLibreMap } from 'maplibre-gl'
import { VECTOR_SOURCE_ID } from '../config/mapLayers'

export type ProceduralEnvKind =
  | 'tree_trunk'
  | 'tree_canopy'
  | 'station_canopy'
  | 'station_building'
  | 'fuel_apron'
  | 'fuel_pillar'
  | 'fuel_dispenser'
  | 'fuel_canopy'
  | 'bridge_parapet'
  | 'bridge_pier'

export interface ProceduralEnvProps {
  height: number
  min_height: number
  kind: ProceduralEnvKind
}

export type ProceduralEnvironmentCollection = GeoJSON.FeatureCollection<
  GeoJSON.Polygon,
  ProceduralEnvProps
>

export const EMPTY_PROCEDURAL_ENVIRONMENT: ProceduralEnvironmentCollection = {
  type: 'FeatureCollection',
  features: [],
}

export interface EnvPolygonZone {
  bbox: {
    minLng: number
    minLat: number
    maxLng: number
    maxLat: number
  }
  ring: [number, number][]
}

export interface EnvRoadSegment {
  x1: number
  y1: number
  x2: number
  y2: number
  cls: string
  isBridge: boolean
}

export interface EnvironmentInputs {
  map: MapLibreMap
  zoom: number
  centerLng: number
  centerLat: number
  sampleBBox: {
    minLng: number
    minLat: number
    maxLng: number
    maxLat: number
  }
  occupiedCells: Set<string>
  roadBlockedCells: Set<string>
  waterExclusionZones: EnvPolygonZone[]
  parkZones: EnvPolygonZone[]
  forestZones: EnvPolygonZone[]
  roadSegments: EnvRoadSegment[]
  railSegments: EnvRoadSegment[]
  poiFeatures: GeoJSON.Feature[]
  cellKey: (lng: number, lat: number) => string
  hashCoord: (lng: number, lat: number, salt?: number) => number
  metersToDegLng: (meters: number, lat: number) => number
  metersToDegLat: (meters: number) => number
  pointInBBox: (
    lng: number,
    lat: number,
    b: { minLng: number; minLat: number; maxLng: number; maxLat: number },
  ) => boolean
  pointInRing: (lng: number, lat: number, ring: [number, number][]) => boolean
  pointInZones: (lng: number, lat: number, zones: EnvPolygonZone[]) => boolean
  createRotatedRectPolygon: (
    centerLng: number,
    centerLat: number,
    widthM: number,
    depthM: number,
    angleRad: number,
  ) => GeoJSON.Polygon
}

const MAX_ENV_FEATURES = 950

function createOctagonCanopyPolygon(
  centerLng: number,
  centerLat: number,
  radiusM: number,
  metersToDegLng: (meters: number, lat: number) => number,
  metersToDegLat: (meters: number) => number,
): GeoJSON.Polygon {
  const ring: [number, number][] = []
  for (let i = 0; i <= 8; i++) {
    const theta = (i / 8) * 2 * Math.PI
    const r = radiusM * (i % 2 === 0 ? 1 : 0.92)
    ring.push([
      centerLng + metersToDegLng(Math.cos(theta) * r, centerLat),
      centerLat + metersToDegLat(Math.sin(theta) * r),
    ])
  }
  return {
    type: 'Polygon',
    coordinates: [ring],
  }
}

function findNearestSegmentAngle(
  lng: number,
  lat: number,
  segments: EnvRoadSegment[],
  maxDistSq = 0.000018,
): { angleRad: number; seg: EnvRoadSegment } | null {
  let bestDist = maxDistSq
  let bestSeg: EnvRoadSegment | null = null

  for (const seg of segments) {
    const mx = (seg.x1 + seg.x2) * 0.5
    const my = (seg.y1 + seg.y2) * 0.5
    const d2 = (mx - lng) * (mx - lng) + (my - lat) * (my - lat)
    if (d2 < bestDist) {
      bestDist = d2
      bestSeg = seg
    }
  }

  if (!bestSeg) return null
  const cosLat = Math.max(0.25, Math.cos((lat * Math.PI) / 180))
  const angleRad = Math.atan2(
    bestSeg.y2 - bestSeg.y1,
    (bestSeg.x2 - bestSeg.x1) * cosLat,
  )
  return { angleRad, seg: bestSeg }
}

export function generateProceduralEnvironmentFromInputs(
  input: EnvironmentInputs,
): ProceduralEnvironmentCollection {
  if (input.zoom < 11.5 || !input.map.getSource(VECTOR_SOURCE_ID)) {
    return EMPTY_PROCEDURAL_ENVIRONMENT
  }

  const features: GeoJSON.Feature<GeoJSON.Polygon, ProceduralEnvProps>[] = []
  const envOccupiedCells = new Set<string>()

  const distSqCenter = (lng: number, lat: number) =>
    (lng - input.centerLng) * (lng - input.centerLng) +
    (lat - input.centerLat) * (lat - input.centerLat)

  const canPlaceAsset = (lng: number, lat: number, allowRoad = false) => {
    if (!input.pointInBBox(lng, lat, input.sampleBBox)) return false
    const key = input.cellKey(lng, lat)
    if (envOccupiedCells.has(key) || input.occupiedCells.has(key)) return false
    if (!allowRoad && input.roadBlockedCells.has(key)) return false
    if (input.pointInZones(lng, lat, input.waterExclusionZones)) return false
    return true
  }

  // 1. Real 3D Petrol Pumps / Fuel Stations from OSM `poi` vector data (`class/subclass === 'fuel'`)
  for (const poi of input.poiFeatures) {
    if (features.length >= MAX_ENV_FEATURES) break
    if (poi.geometry?.type !== 'Point') continue
    const cls = String(poi.properties?.class ?? '').toLowerCase()
    const sub = String(poi.properties?.subclass ?? '').toLowerCase()
    if (cls !== 'fuel' && sub !== 'fuel') continue

    const [lng, lat] = poi.geometry.coordinates as [number, number]
    if (!canPlaceAsset(lng, lat, false)) continue

    const nearest = findNearestSegmentAngle(lng, lat, input.roadSegments, 0.000025)
    const angle = nearest?.angleRad ?? 0
    envOccupiedCells.add(input.cellKey(lng, lat))

    // Concrete forecourt pad + canopy roof + 4 pillars + 2 fuel dispenser islands
    features.push({
      type: 'Feature',
      geometry: input.createRotatedRectPolygon(lng, lat, 20, 14, angle),
      properties: { min_height: 0, height: 0.4, kind: 'fuel_apron' },
    })

    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const pillarOffsets: [number, number][] = [
      [-6.5, -4],
      [6.5, -4],
      [-6.5, 4],
      [6.5, 4],
    ]
    for (const [lx, ly] of pillarOffsets) {
      if (features.length >= MAX_ENV_FEATURES) break
      const pLng =
        lng + input.metersToDegLng(lx * cos - ly * sin, lat)
      const pLat = lat + input.metersToDegLat(lx * sin + ly * cos)
      features.push({
        type: 'Feature',
        geometry: input.createRotatedRectPolygon(pLng, pLat, 0.9, 0.9, angle),
        properties: { min_height: 0.4, height: 4.5, kind: 'fuel_pillar' },
      })
    }

    for (const dx of [-3.2, 3.2]) {
      if (features.length >= MAX_ENV_FEATURES) break
      const dLng = lng + input.metersToDegLng(dx * cos, lat)
      const dLat = lat + input.metersToDegLat(dx * sin)
      features.push({
        type: 'Feature',
        geometry: input.createRotatedRectPolygon(dLng, dLat, 1.4, 2.8, angle),
        properties: { min_height: 0.4, height: 2.1, kind: 'fuel_dispenser' },
      })
    }

    if (features.length < MAX_ENV_FEATURES) {
      features.push({
        type: 'Feature',
        geometry: input.createRotatedRectPolygon(lng, lat, 18, 11.5, angle),
        properties: { min_height: 4.4, height: 5.7, kind: 'fuel_canopy' },
      })
    }
  }

  // 2. Real 3D Railway Stations (`class === 'rail' | 'railway'` or `subclass === 'station' | 'halt'`)
  for (const poi of input.poiFeatures) {
    if (features.length >= MAX_ENV_FEATURES) break
    if (poi.geometry?.type !== 'Point') continue
    const cls = String(poi.properties?.class ?? '').toLowerCase()
    const sub = String(poi.properties?.subclass ?? '').toLowerCase()
    const isRailStation =
      cls === 'rail' ||
      cls === 'railway' ||
      sub === 'station' ||
      sub === 'halt' ||
      sub === 'subway'
    if (!isRailStation) continue

    const [lng, lat] = poi.geometry.coordinates as [number, number]
    if (!input.pointInBBox(lng, lat, input.sampleBBox)) continue
    if (input.pointInZones(lng, lat, input.waterExclusionZones)) continue

    const nearestRail = findNearestSegmentAngle(lng, lat, input.railSegments, 0.00004)
    const angle = nearestRail?.angleRad ?? 0
    const nx = -Math.sin(angle)
    const ny = Math.cos(angle)

    // Place main concourse cleanly offset 14m beside track axis so tracks remain unobstructed
    const stationLng = lng + input.metersToDegLng(nx * 14, lat)
    const stationLat = lat + input.metersToDegLat(ny * 14)
    envOccupiedCells.add(input.cellKey(stationLng, stationLat))

    features.push({
      type: 'Feature',
      geometry: input.createRotatedRectPolygon(
        stationLng,
        stationLat,
        28,
        12,
        angle,
      ),
      properties: { min_height: 0, height: 8.5, kind: 'station_building' },
    })

    // Platform roof sheds beside track edges (7.5m each side)
    for (const side of [-7.5, 7.5]) {
      if (features.length >= MAX_ENV_FEATURES) break
      const cLng = lng + input.metersToDegLng(nx * side, lat)
      const cLat = lat + input.metersToDegLat(ny * side)
      features.push({
        type: 'Feature',
        geometry: input.createRotatedRectPolygon(cLng, cLat, 34, 4.5, angle),
        properties: { min_height: 3.4, height: 5.0, kind: 'station_canopy' },
      })
    }
  }

  // 3. Real 3D Bridge Parapets & Support Piers along mapped bridges (road centerline kept 100% clear)
  if (input.zoom >= 12.5) {
    const bridgeSegs = input.roadSegments.filter((s) => s.isBridge)
    for (let i = 0; i < bridgeSegs.length && features.length < MAX_ENV_FEATURES - 120; i++) {
      const seg = bridgeSegs[i]
      const midLng = (seg.x1 + seg.x2) * 0.5
      const midLat = (seg.y1 + seg.y2) * 0.5
      if (!input.pointInBBox(midLng, midLat, input.sampleBBox)) continue

      const cosLat = Math.max(0.25, Math.cos((midLat * Math.PI) / 180))
      const dxM = (seg.x2 - seg.x1) * cosLat * 111320
      const dyM = (seg.y2 - seg.y1) * 110540
      const lenM = Math.hypot(dxM, dyM)
      if (lenM < 12) continue

      const angle = Math.atan2(dyM, dxM)
      const nx = -dyM / lenM
      const ny = dxM / lenM
      const parapetOffsetM = seg.cls === 'rail' ? 4.8 : 7.5

      for (const side of [-parapetOffsetM, parapetOffsetM]) {
        if (features.length >= MAX_ENV_FEATURES - 80) break
        const wLng = midLng + input.metersToDegLng(nx * side, midLat)
        const wLat = midLat + input.metersToDegLat(ny * side)
        features.push({
          type: 'Feature',
          geometry: input.createRotatedRectPolygon(
            wLng,
            wLat,
            Math.min(lenM, 95),
            0.9,
            angle,
          ),
          properties: { min_height: 1.8, height: 3.4, kind: 'bridge_parapet' },
        })
        features.push({
          type: 'Feature',
          geometry: input.createRotatedRectPolygon(wLng, wLat, 1.8, 1.8, angle),
          properties: { min_height: 0, height: 1.9, kind: 'bridge_pier' },
        })
      }
    }
  }

  // 4. Realistic 3D Trees (trunk + octagonal foliage canopy) inside Parks, Forests & wide avenues
  const treeBudget = MAX_ENV_FEATURES - 60
  const treeCells = new Set<string>()

  const addTreeAt = (lng: number, lat: number, scaleBias = 1) => {
    if (features.length >= treeBudget) return false
    if (!input.pointInBBox(lng, lat, input.sampleBBox)) return false
    const key = input.cellKey(lng, lat)
    if (
      treeCells.has(key) ||
      input.roadBlockedCells.has(key) ||
      input.occupiedCells.has(key) ||
      envOccupiedCells.has(key)
    ) {
      return false
    }
    if (input.pointInZones(lng, lat, input.waterExclusionZones)) return false

    treeCells.add(key)
    const r = input.hashCoord(lng, lat, 131)
    const trunkH = 2.4 + r * 1.4
    const crownRadius = (3.4 + r * 2.2) * scaleBias
    const crownH = trunkH + (4.2 + r * 3.4) * scaleBias

    features.push({
      type: 'Feature',
      geometry: input.createRotatedRectPolygon(lng, lat, 1.2, 1.2, r * 1.5),
      properties: { min_height: 0, height: trunkH, kind: 'tree_trunk' },
    })
    features.push({
      type: 'Feature',
      geometry: createOctagonCanopyPolygon(
        lng,
        lat,
        crownRadius,
        input.metersToDegLng,
        input.metersToDegLat,
      ),
      properties: {
        min_height: trunkH * 0.85,
        height: crownH,
        kind: 'tree_canopy',
      },
    })
    return true
  }

  // Place groves inside parks & forests nearest viewport center
  const foliageZones = [...input.parkZones, ...input.forestZones].sort((a, b) => {
    const ax = (a.bbox.minLng + a.bbox.maxLng) * 0.5
    const ay = (a.bbox.minLat + a.bbox.maxLat) * 0.5
    const bx = (b.bbox.minLng + b.bbox.maxLng) * 0.5
    const by = (b.bbox.minLat + b.bbox.maxLat) * 0.5
    return distSqCenter(ax, ay) - distSqCenter(bx, by)
  })

  for (const zone of foliageZones) {
    if (features.length >= treeBudget) break
    const spanLng = zone.bbox.maxLng - zone.bbox.minLng
    const spanLat = zone.bbox.maxLat - zone.bbox.minLat
    if (spanLng < 0.00035 || spanLat < 0.00035) continue

    const step = Math.max(0.00048, Math.max(spanLng, spanLat) / 5)
    for (let lng = zone.bbox.minLng + step * 0.5; lng < zone.bbox.maxLng; lng += step) {
      for (let lat = zone.bbox.minLat + step * 0.5; lat < zone.bbox.maxLat; lat += step) {
        if (features.length >= treeBudget) break
        if (!input.pointInRing(lng, lat, zone.ring)) continue
        if (input.hashCoord(lng, lat, 137) > 0.28) {
          addTreeAt(
            lng + (input.hashCoord(lng, lat, 149) - 0.5) * 0.00015,
            lat + (input.hashCoord(lng, lat, 151) - 0.5) * 0.00015,
            1.05,
          )
        }
      }
    }
  }

  // Place roadside boulevard trees evenly outside highway carriageways
  const majorRoads = input.roadSegments
    .filter(
      (s) =>
        !s.isBridge &&
        (s.cls === 'primary' || s.cls === 'secondary' || s.cls === 'trunk'),
    )
    .sort((a, b) => {
      const ax = (a.x1 + a.x2) * 0.5
      const ay = (a.y1 + a.y2) * 0.5
      const bx = (b.x1 + b.x2) * 0.5
      const by = (b.y1 + b.y2) * 0.5
      return distSqCenter(ax, ay) - distSqCenter(bx, by)
    })

  const stride =
    majorRoads.length > 90 ? Math.max(1, Math.floor(majorRoads.length / 90)) : 1
  for (let i = 0; i < majorRoads.length && features.length < treeBudget; i += stride) {
    const seg = majorRoads[i]
    const dx = seg.x2 - seg.x1
    const dy = seg.y2 - seg.y1
    const midLat = (seg.y1 + seg.y2) * 0.5
    const cosLat = Math.max(0.25, Math.cos((midLat * Math.PI) / 180))
    const lenM = Math.hypot(dx * cosLat * 111320, dy * 110540)
    if (lenM < 40) continue

    const ux = (dx * cosLat * 111320) / lenM
    const uy = (dy * 110540) / lenM
    const tLng = seg.x1 + dx * 0.5
    const tLat = seg.y1 + dy * 0.5

    const treeSetback = 18
    if (input.hashCoord(tLng, tLat, 163) > 0.35) {
      addTreeAt(
        tLng + input.metersToDegLng(-uy * treeSetback, tLat),
        tLat + input.metersToDegLat(ux * treeSetback),
        0.92,
      )
    }
  }

  return {
    type: 'FeatureCollection',
    features,
  }
}
