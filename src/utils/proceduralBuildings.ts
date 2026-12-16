import type * as GeoJSON from 'geojson'
import type { Map as MapLibreMap } from 'maplibre-gl'
import { VECTOR_SOURCE_ID } from '../config/mapLayers'
import {
  EMPTY_PROCEDURAL_ENVIRONMENT,
  generateProceduralEnvironmentFromInputs,
} from './proceduralEnvironment'
import type {
  EnvPolygonZone,
  EnvRoadSegment,
  ProceduralEnvironmentCollection,
} from './proceduralEnvironment'

interface LngLatPoint {
  lng: number
  lat: number
}

interface BBox {
  minLng: number
  minLat: number
  maxLng: number
  maxLat: number
}

interface PolygonZone {
  bbox: BBox
  ring: [number, number][]
}

export interface ProceduralBuildingProps {
  height: number
  min_height: number
  tier: 'podium' | 'midrise' | 'tower' | 'warehouse'
}

export type ProceduralBuildingCollection = GeoJSON.FeatureCollection<
  GeoJSON.Polygon,
  ProceduralBuildingProps
>

export const EMPTY_PROCEDURAL_BUILDINGS: ProceduralBuildingCollection = {
  type: 'FeatureCollection',
  features: [],
}

export interface ProceduralSceneData {
  buildings: ProceduralBuildingCollection
  environment: ProceduralEnvironmentCollection
}

export const EMPTY_PROCEDURAL_SCENE: ProceduralSceneData = {
  buildings: EMPTY_PROCEDURAL_BUILDINGS,
  environment: EMPTY_PROCEDURAL_ENVIRONMENT,
}

const EXCLUDED_ROAD_CLASSES = new Set([
  'motorway',
  'rail',
  'transit',
  'ferry',
  'path',
  'track',
])

const BUILDING_ROAD_CLASSES = new Set([
  'residential',
  'living_street',
  'tertiary',
  'secondary',
  'primary',
  'service',
  'minor',
  'unclassified',
  'trunk',
])

const MAX_PROCEDURAL_FEATURES = 440
const GRID_CELL_DEG = 0.00028 // ~30m spatial hash grid for realistic urban plot density & road buffers

function hashNumber(n: number): number {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b)
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35)
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296
}

function hashCoord(lng: number, lat: number, salt = 0): number {
  const qLng = Math.round(lng * 20000)
  const qLat = Math.round(lat * 20000)
  return hashNumber(qLng * 73856093 ^ qLat * 19349663 ^ salt * 83492791)
}

function cellKey(lng: number, lat: number): string {
  return `${Math.floor(lng / GRID_CELL_DEG)}:${Math.floor(lat / GRID_CELL_DEG)}`
}

function computeRingBBox(ring: [number, number][]): BBox {
  let minLng = Infinity
  let minLat = Infinity
  let maxLng = -Infinity
  let maxLat = -Infinity
  for (const [lng, lat] of ring) {
    if (lng < minLng) minLng = lng
    if (lat < minLat) minLat = lat
    if (lng > maxLng) maxLng = lng
    if (lat > maxLat) maxLat = lat
  }
  return { minLng, minLat, maxLng, maxLat }
}

function pointInBBox(lng: number, lat: number, b: BBox): boolean {
  return lng >= b.minLng && lng <= b.maxLng && lat >= b.minLat && lat <= b.maxLat
}

function pointInRing(
  lng: number,
  lat: number,
  ring: [number, number][],
): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0]
    const yi = ring[i][1]
    const xj = ring[j][0]
    const yj = ring[j][1]
    const intersect =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi
    if (intersect) inside = !inside
  }
  return inside
}

function pointInZones(lng: number, lat: number, zones: PolygonZone[]): boolean {
  for (const zone of zones) {
    if (!pointInBBox(lng, lat, zone.bbox)) continue
    if (pointInRing(lng, lat, zone.ring)) return true
  }
  return false
}

function metersToDegLng(meters: number, lat: number): number {
  const cosLat = Math.max(0.25, Math.cos((lat * Math.PI) / 180))
  return meters / (111320 * cosLat)
}

function metersToDegLat(meters: number): number {
  return meters / 110540
}

function createRotatedRectPolygon(
  centerLng: number,
  centerLat: number,
  widthM: number,
  depthM: number,
  angleRad: number,
): GeoJSON.Polygon {
  const hw = widthM * 0.5
  const hd = depthM * 0.5
  const cos = Math.cos(angleRad)
  const sin = Math.sin(angleRad)

  const localCorners: [number, number][] = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ]

  const ring: [number, number][] = localCorners.map(([lx, ly]) => {
    const rx = lx * cos - ly * sin
    const ry = lx * sin + ly * cos
    return [
      centerLng + metersToDegLng(rx, centerLat),
      centerLat + metersToDegLat(ry),
    ]
  })
  ring.push(ring[0])

  return {
    type: 'Polygon',
    coordinates: [ring],
  }
}

function extractOuterRings(geometry: GeoJSON.Geometry): [number, number][][] {
  if (geometry.type === 'Polygon') {
    const outer = geometry.coordinates[0]
    return outer && outer.length >= 4 ? [outer as [number, number][]] : []
  }
  if (geometry.type === 'MultiPolygon') {
    const rings: [number, number][][] = []
    for (const poly of geometry.coordinates) {
      if (poly[0] && poly[0].length >= 4) {
        rings.push(poly[0] as [number, number][])
      }
    }
    return rings
  }
  return []
}

function extractLines(geometry: GeoJSON.Geometry): [number, number][][] {
  if (geometry.type === 'LineString') {
    return geometry.coordinates.length >= 2
      ? [geometry.coordinates as [number, number][]]
      : []
  }
  if (geometry.type === 'MultiLineString') {
    return geometry.coordinates.filter((line) => line.length >= 2) as [
      number,
      number,
    ][][]
  }
  return []
}

function querySourceLayerSafe(
  map: MapLibreMap,
  sourceLayer: string,
): GeoJSON.Feature[] {
  try {
    if (!map.getSource(VECTOR_SOURCE_ID)) {
      return []
    }
    return map.querySourceFeatures(VECTOR_SOURCE_ID, {
      sourceLayer,
    }) as unknown as GeoJSON.Feature[]
  } catch {
    return []
  }
}

function addMultiTierBuilding(
  features: GeoJSON.Feature<GeoJSON.Polygon, ProceduralBuildingProps>[],
  centerLng: number,
  centerLat: number,
  widthM: number,
  depthM: number,
  angleRad: number,
  seed: number,
  isUrbanHotspot: boolean,
): void {
  if (features.length >= MAX_PROCEDURAL_FEATURES) {
    return
  }

  const tierRoll = hashCoord(centerLng, centerLat, seed + 17)
  const heightVariation = hashCoord(centerLng, centerLat, seed + 53)

  // Selective urban podium + mid/high-rise residential/office complex (18-29m @ 1x)
  if (isUrbanHotspot && tierRoll > 0.78) {
    const podiumH = 7 + Math.round(heightVariation * 4)
    const towerH = podiumH + 9 + Math.round(heightVariation * 11)
    features.push({
      type: 'Feature',
      geometry: createRotatedRectPolygon(
        centerLng,
        centerLat,
        widthM,
        depthM,
        angleRad,
      ),
      properties: {
        height: podiumH,
        min_height: 0,
        tier: 'podium',
      },
    })

    if (features.length < MAX_PROCEDURAL_FEATURES) {
      features.push({
        type: 'Feature',
        geometry: createRotatedRectPolygon(
          centerLng,
          centerLat,
          widthM * 0.68,
          depthM * 0.68,
          angleRad,
        ),
        properties: {
          height: towerH,
          min_height: podiumH,
          tier: 'tower',
        },
      })
    }
    return
  }

  // L-shaped residential / neighborhood complex
  if (isUrbanHotspot && tierRoll < 0.25) {
    const baseH = 8 + Math.round(heightVariation * 7)
    features.push({
      type: 'Feature',
      geometry: createRotatedRectPolygon(
        centerLng,
        centerLat,
        widthM * 1.05,
        depthM * 0.56,
        angleRad,
      ),
      properties: {
        height: baseH,
        min_height: 0,
        tier: 'warehouse',
      },
    })
    if (features.length < MAX_PROCEDURAL_FEATURES) {
      features.push({
        type: 'Feature',
        geometry: createRotatedRectPolygon(
          centerLng,
          centerLat,
          widthM * 0.52,
          depthM * 1.02,
          angleRad,
        ),
        properties: {
          height: baseH + 3,
          min_height: 0,
          tier: 'midrise',
        },
      })
    }
    return
  }

  // Realistic 1-3 floor town houses & shops outside hotspots, 3-5 floor blocks in urban zones
  const heightM = isUrbanHotspot
    ? 8 + Math.round(heightVariation * 9)
    : 5 + Math.round(heightVariation * 5)

  features.push({
    type: 'Feature',
    geometry: createRotatedRectPolygon(
      centerLng,
      centerLat,
      widthM * 0.9,
      depthM * 0.86,
      angleRad,
    ),
    properties: {
      height: heightM,
      min_height: 0,
      tier: tierRoll < 0.35 ? 'warehouse' : 'midrise',
    },
  })
}

function collectPolygonZones(
  features: GeoJSON.Feature[],
  sampleBBox: BBox,
  into: PolygonZone[],
  allowedClasses?: Set<string>,
): void {
  for (const f of features) {
    if (!f.geometry) continue
    if (allowedClasses) {
      const cls = f.properties?.class as string | undefined
      if (!cls || !allowedClasses.has(cls)) continue
    }
    for (const ring of extractOuterRings(f.geometry)) {
      const bbox = computeRingBBox(ring)
      if (
        bbox.maxLng < sampleBBox.minLng ||
        bbox.minLng > sampleBBox.maxLng ||
        bbox.maxLat < sampleBBox.minLat ||
        bbox.minLat > sampleBBox.maxLat
      ) {
        continue
      }
      into.push({ bbox, ring })
    }
  }
}

export function generateProceduralSceneForViewport(
  map: MapLibreMap,
  options: { generateBuildings?: boolean; generateEnvironment?: boolean } = {},
): ProceduralSceneData {
  const { generateBuildings = true, generateEnvironment = true } = options
  const zoom = map.getZoom()
  if (zoom < 11.5 || !map.getSource(VECTOR_SOURCE_ID)) {
    return EMPTY_PROCEDURAL_SCENE
  }

  const bounds = map.getBounds()
  const viewBBox: BBox = {
    minLng: bounds.getWest(),
    minLat: bounds.getSouth(),
    maxLng: bounds.getEast(),
    maxLat: bounds.getNorth(),
  }

  const center = map.getCenter()
  const maxSpanDeg = zoom >= 14 ? 0.065 : zoom >= 12.5 ? 0.12 : 0.2
  const sampleBBox: BBox = {
    minLng: Math.max(viewBBox.minLng, center.lng - maxSpanDeg),
    maxLng: Math.min(viewBBox.maxLng, center.lng + maxSpanDeg),
    minLat: Math.max(viewBBox.minLat, center.lat - maxSpanDeg),
    maxLat: Math.min(viewBBox.maxLat, center.lat + maxSpanDeg),
  }

  const occupiedCells = new Set<string>()
  const roadBlockedCells = new Set<string>()
  const waterExclusionZones: EnvPolygonZone[] = []
  const parkZones: EnvPolygonZone[] = []
  const forestZones: EnvPolygonZone[] = []
  const exclusionZones: PolygonZone[] = []

  // 1. Index existing mapped OSM buildings so synthesized structures fill only gaps
  let osmCount = 0
  for (const feature of querySourceLayerSafe(map, 'building')) {
    if (!feature.geometry) continue
    for (const ring of extractOuterRings(feature.geometry)) {
      const b = computeRingBBox(ring)
      if (
        b.maxLng < sampleBBox.minLng ||
        b.minLng > sampleBBox.maxLng ||
        b.maxLat < sampleBBox.minLat ||
        b.minLat > sampleBBox.maxLat
      ) {
        continue
      }
      osmCount++
      const cLng = (b.minLng + b.maxLng) * 0.5
      const cLat = (b.minLat + b.maxLat) * 0.5
      occupiedCells.add(cellKey(cLng, cLat))
    }
  }
  const effectiveMaxFeatures =
    osmCount >= 220 ? 480 : MAX_PROCEDURAL_FEATURES

  // 2. Index water, park & woodland zones cleanly
  collectPolygonZones(
    querySourceLayerSafe(map, 'water'),
    sampleBBox,
    waterExclusionZones,
  )
  collectPolygonZones(
    querySourceLayerSafe(map, 'park'),
    sampleBBox,
    parkZones,
  )
  collectPolygonZones(
    querySourceLayerSafe(map, 'landcover'),
    sampleBBox,
    forestZones,
    new Set(['wood', 'forest']),
  )
  exclusionZones.push(...waterExclusionZones, ...parkZones, ...forestZones)

  // 3. Collect urban landuse polygons, POIs & place labels
  const urbanZones: PolygonZone[] = []
  collectPolygonZones(
    querySourceLayerSafe(map, 'landuse'),
    sampleBBox,
    urbanZones,
    new Set(['residential', 'commercial', 'retail', 'industrial']),
  )

  const poiFeatures = querySourceLayerSafe(map, 'poi')
  const placeCenters: LngLatPoint[] = []
  for (const f of querySourceLayerSafe(map, 'place')) {
    if (f.geometry?.type !== 'Point') continue
    const [lng, lat] = f.geometry.coordinates as [number, number]
    if (pointInBBox(lng, lat, sampleBBox)) {
      placeCenters.push({ lng, lat })
    }
  }

  // 4. Mark road & rail corridor cells and gather street/rail/bridge segments
  const roadFeatures = querySourceLayerSafe(map, 'transportation')
  interface CandidateRoadSegment {
    x1: number
    y1: number
    x2: number
    y2: number
    isMajor: boolean
  }
  const candidateSegments: CandidateRoadSegment[] = []
  const allRoadSegments: EnvRoadSegment[] = []
  const railSegments: EnvRoadSegment[] = []

  for (const f of roadFeatures) {
    if (!f.geometry) continue
    const cls = (f.properties?.class as string | undefined) ?? ''
    const isBridge =
      f.properties?.brunnel === 'bridge' || Number(f.properties?.layer ?? 0) > 0
    const isTunnel = f.properties?.brunnel === 'tunnel'
    const isRail = cls === 'rail' || cls === 'transit'

    if (EXCLUDED_ROAD_CLASSES.has(cls) && !isRail) continue

    for (const line of extractLines(f.geometry)) {
      for (let i = 0; i < line.length - 1; i++) {
        const [x1, y1] = line[i]
        const [x2, y2] = line[i + 1]
        if (
          Math.max(x1, x2) < sampleBBox.minLng ||
          Math.min(x1, x2) > sampleBBox.maxLng ||
          Math.max(y1, y2) < sampleBBox.minLat ||
          Math.min(y1, y2) > sampleBBox.maxLat
        ) {
          continue
        }
        const dx = x2 - x1
        const dy = y2 - y1
        const segLenDeg = Math.hypot(dx, dy)
        if (segLenDeg <= 1e-8) continue
        const steps = Math.max(4, Math.min(48, Math.ceil(segLenDeg / 0.00014)))
        const isWideCorridor =
          cls === 'motorway' ||
          cls === 'trunk' ||
          cls === 'primary' ||
          cls === 'secondary' ||
          isRail
        const nx = (-dy / segLenDeg) * 0.00016
        const ny = (dx / segLenDeg) * 0.00016
        for (let s = 0; s <= steps; s++) {
          const t = s / steps
          const px = x1 + dx * t
          const py = y1 + dy * t
          roadBlockedCells.add(cellKey(px, py))
          if (isWideCorridor) {
            roadBlockedCells.add(cellKey(px + nx, py + ny))
            roadBlockedCells.add(cellKey(px - nx, py - ny))
          }
        }
        if (isRail) {
          railSegments.push({ x1, y1, x2, y2, cls, isBridge })
          if (isBridge) {
            allRoadSegments.push({ x1, y1, x2, y2, cls, isBridge: true })
          }
          continue
        }
        if (!isTunnel) {
          allRoadSegments.push({ x1, y1, x2, y2, cls, isBridge })
        }
        if (!isBridge && !isTunnel && BUILDING_ROAD_CLASSES.has(cls)) {
          candidateSegments.push({
            x1,
            y1,
            x2,
            y2,
            isMajor:
              cls === 'primary' || cls === 'secondary' || cls === 'trunk',
          })
        }
      }
    }
  }

  const features: GeoJSON.Feature<GeoJSON.Polygon, ProceduralBuildingProps>[] =
    []

  const distSqToCenter = (lng: number, lat: number): number => {
    const dlng = lng - center.lng
    const dlat = lat - center.lat
    return dlng * dlng + dlat * dlat
  }

  const tryPlaceCandidate = (
    cLng: number,
    cLat: number,
    angleRad: number,
    isUrban: boolean,
    seed: number,
    budgetCap = effectiveMaxFeatures,
  ) => {
    if (
      features.length >= budgetCap ||
      features.length >= effectiveMaxFeatures
    ) {
      return
    }
    if (!pointInBBox(cLng, cLat, sampleBBox)) return

    const key = cellKey(cLng, cLat)
    if (occupiedCells.has(key) || roadBlockedCells.has(key)) return
    if (pointInZones(cLng, cLat, exclusionZones)) return

    occupiedCells.add(key)

    const sizeRand = hashCoord(cLng, cLat, seed + 5)
    const depthRand = hashCoord(cLng, cLat, seed + 11)
    const widthM = isUrban ? 17 + sizeRand * 9 : 13 + sizeRand * 8
    const depthM = isUrban ? 12 + depthRand * 7 : 10 + depthRand * 5
    addMultiTierBuilding(
      features,
      cLng,
      cLat,
      widthM,
      depthM,
      angleRad,
      seed,
      isUrban,
    )
  }

  // 5. Seed crisp 3D urban/village clusters around EVERY mapped town/village center first (sorted by distance to center)
  placeCenters.sort(
    (a, b) =>
      distSqToCenter(a.lng, a.lat) - distSqToCenter(b.lng, b.lat),
  )
  const placeCap = Math.min(effectiveMaxFeatures, 280)
  const ringExtent = placeCenters.length > 14 ? 1 : 2
  const clusterStep = zoom >= 13.5 ? 0.00046 : 0.0006
  for (const pt of placeCenters) {
    if (features.length >= placeCap) break
    for (let gx = -ringExtent; gx <= ringExtent; gx++) {
      for (let gy = -ringExtent; gy <= ringExtent; gy++) {
        if (features.length >= placeCap) break
        const cLng = pt.lng + gx * clusterStep
        const cLat = pt.lat + gy * clusterStep
        if (gx === 0 && gy === 0) {
          tryPlaceCandidate(cLng, cLat, 0, true, 17, placeCap)
        } else if (hashCoord(cLng, cLat, 71) > 0.28) {
          tryPlaceCandidate(cLng, cLat, 0.12 * gx, true, 13, placeCap)
        }
      }
    }
  }

  // 6. Fill mapped urban landuse blocks with structured 3D city grids (balanced across zones nearest viewport center)
  urbanZones.sort((a, b) => {
    const ax = (a.bbox.minLng + a.bbox.maxLng) * 0.5
    const ay = (a.bbox.minLat + a.bbox.maxLat) * 0.5
    const bx = (b.bbox.minLng + b.bbox.maxLng) * 0.5
    const by = (b.bbox.minLat + b.bbox.maxLat) * 0.5
    return distSqToCenter(ax, ay) - distSqToCenter(bx, by)
  })
  const urbanCap = Math.min(effectiveMaxFeatures, features.length + 220)
  for (const zone of urbanZones) {
    if (features.length >= urbanCap) break
    const spanLng = zone.bbox.maxLng - zone.bbox.minLng
    const spanLat = zone.bbox.maxLat - zone.bbox.minLat
    if (spanLng < 0.0005 || spanLat < 0.0005) continue

    const gridStep = Math.max(0.00048, Math.max(spanLng, spanLat) / 5)
    for (
      let lng = zone.bbox.minLng + gridStep * 0.5;
      lng < zone.bbox.maxLng;
      lng += gridStep
    ) {
      for (
        let lat = zone.bbox.minLat + gridStep * 0.5;
        lat < zone.bbox.maxLat;
        lat += gridStep
      ) {
        if (features.length >= urbanCap) break
        if (!pointInRing(lng, lat, zone.ring)) continue
        const jLng = lng + (hashCoord(lng, lat, 31) - 0.5) * 0.00012
        const jLat = lat + (hashCoord(lng, lat, 41) - 0.5) * 0.00012
        const rot = (hashCoord(lng, lat, 47) - 0.5) * 0.25
        tryPlaceCandidate(jLng, jLat, rot, true, 9, urbanCap)
      }
    }
  }

  // 7. Synthesize road-aligned 3D buildings evenly across visible corridors (closest corridors prioritized first)
  candidateSegments.sort((a, b) => {
    const ax = (a.x1 + a.x2) * 0.5
    const ay = (a.y1 + a.y2) * 0.5
    const bx = (b.x1 + b.x2) * 0.5
    const by = (b.y1 + b.y2) * 0.5
    return distSqToCenter(ax, ay) - distSqToCenter(bx, by)
  })
  const roadStride =
    candidateSegments.length > 220
      ? Math.max(1, Math.floor(candidateSegments.length / 220))
      : 1
  const stepDeg = zoom >= 14 ? 0.00038 : 0.0005
  const roadCap = Math.min(effectiveMaxFeatures, features.length + 380)

  const populateSegment = (seg: CandidateRoadSegment) => {
    const dx = seg.x2 - seg.x1
    const dy = seg.y2 - seg.y1
    const midLat = (seg.y1 + seg.y2) * 0.5
    const cosLat = Math.max(0.25, Math.cos((midLat * Math.PI) / 180))
    const dxM = dx * cosLat
    const dyM = dy
    const lenM = Math.hypot(dxM, dyM)
    if (lenM < stepDeg * 0.5) return

    const uxM = dxM / lenM
    const uyM = dyM / lenM
    const angleRad = Math.atan2(dyM, dxM)

    const segLen = Math.hypot(dx, dy)
    const count = Math.min(7, Math.max(1, Math.floor(segLen / stepDeg)))
    for (let k = 1; k <= count; k++) {
      if (features.length >= roadCap) break
      const t = k / (count + 1)
      const baseLng = seg.x1 + dx * t
      const baseLat = seg.y1 + dy * t
      const inUrban = seg.isMajor || pointInZones(baseLng, baseLat, urbanZones)

      const setbackM = seg.isMajor ? 30 : 21
      const offsetLng = metersToDegLng(-uyM * setbackM, baseLat)
      const offsetLat = metersToDegLat(uxM * setbackM)

      const rSide = hashCoord(baseLng, baseLat, 3)
      if (rSide > 0.16) {
        tryPlaceCandidate(
          baseLng + offsetLng,
          baseLat + offsetLat,
          angleRad,
          inUrban,
          1,
          roadCap,
        )
      }
      if (rSide < 0.84) {
        tryPlaceCandidate(
          baseLng - offsetLng,
          baseLat - offsetLat,
          angleRad,
          inUrban,
          2,
          roadCap,
        )
      }
    }
  }

  for (let offset = 0; offset < roadStride; offset++) {
    if (features.length >= roadCap) break
    for (let sIdx = offset; sIdx < candidateSegments.length; sIdx += roadStride) {
      if (features.length >= roadCap) break
      populateSegment(candidateSegments[sIdx])
    }
  }

  // 8. Universal forced fallback for completely unmapped rural / blank locations at zoom >= 12
  if (generateBuildings && features.length < 160 && zoom >= 12) {
    const fallbackGrid = zoom >= 14 ? 0.0022 : 0.0038
    for (
      let lng = sampleBBox.minLng + fallbackGrid * 0.5;
      lng < sampleBBox.maxLng;
      lng += fallbackGrid
    ) {
      for (
        let lat = sampleBBox.minLat + fallbackGrid * 0.5;
        lat < sampleBBox.maxLat;
        lat += fallbackGrid
      ) {
        if (features.length >= effectiveMaxFeatures) break
        const cellRoll = hashCoord(lng, lat, 97)
        if (cellRoll < 0.42) continue
        const jLng = lng + (hashCoord(lng, lat, 101) - 0.5) * fallbackGrid * 0.4
        const jLat = lat + (hashCoord(lng, lat, 103) - 0.5) * fallbackGrid * 0.4
        const rot = (cellRoll - 0.5) * 0.6
        tryPlaceCandidate(jLng, jLat, rot, false, 19, effectiveMaxFeatures)
        if (cellRoll > 0.68) {
          tryPlaceCandidate(
            jLng + metersToDegLng(34, jLat),
            jLat + metersToDegLat(14),
            rot,
            false,
            23,
            effectiveMaxFeatures,
          )
        }
      }
    }
  }

  const buildings: ProceduralBuildingCollection = generateBuildings
    ? { type: 'FeatureCollection', features }
    : EMPTY_PROCEDURAL_BUILDINGS

  const environment: ProceduralEnvironmentCollection = generateEnvironment
    ? generateProceduralEnvironmentFromInputs({
        map,
        zoom,
        centerLng: center.lng,
        centerLat: center.lat,
        sampleBBox,
        occupiedCells,
        roadBlockedCells,
        waterExclusionZones,
        parkZones,
        forestZones,
        roadSegments: allRoadSegments,
        railSegments,
        poiFeatures,
        cellKey,
        hashCoord,
        metersToDegLng,
        metersToDegLat,
        pointInBBox,
        pointInRing,
        pointInZones,
        createRotatedRectPolygon,
      })
    : EMPTY_PROCEDURAL_ENVIRONMENT

  return { buildings, environment }
}

export function generateProceduralBuildingsForViewport(
  map: MapLibreMap,
): ProceduralBuildingCollection {
  return generateProceduralSceneForViewport(map, {
    generateBuildings: true,
    generateEnvironment: false,
  }).buildings
}
