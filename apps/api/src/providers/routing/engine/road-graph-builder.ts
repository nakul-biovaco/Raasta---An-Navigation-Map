import type { LngLatCoordinate } from '@raasta/shared-types'
import {
  lngLatToTile,
  tilePixelToLngLat,
  type LoadedTransportTile,
  type TileCoord,
} from './openfreemap-tiles'

const EARTH_RADIUS_METERS = 6_371_008.8

export const BASE_DRIVABLE_CLASSES = new Set([
  'motorway',
  'motorway_link',
  'trunk',
  'trunk_link',
  'primary',
  'primary_link',
  'secondary',
  'secondary_link',
  'tertiary',
  'tertiary_link',
  'minor',
  'unclassified',
  'service',
  'track',
  'path',
])

export interface GraphEdge {
  to: number
  distanceMeters: number
  roadClass: string
  layer: number
  isBridge: boolean
  isTunnel: boolean
  isRamp: boolean
  oneway: number
  isExpressway: boolean
  isToll: boolean
  bicycleRestricted: boolean
  accessRestricted: boolean
  roadName?: string
}

export interface GraphNode {
  id: number
  lng: number
  lat: number
  edges: GraphEdge[]
}

export interface RoadNameAnchor {
  lng: number
  lat: number
  label: string
}

export interface BuiltRoadGraph {
  zoom: number
  nodes: GraphNode[]
  componentIds: Int32Array
  componentSizes: number[]
  roadNameIndex: Map<string, RoadNameAnchor[]>
}

interface RawSegment {
  lng1: number
  lat1: number
  lng2: number
  lat2: number
  roadClass: string
  layer: number
  isBridge: boolean
  isTunnel: boolean
  isRamp: boolean
  oneway: number
  isExpressway: boolean
  isToll: boolean
  bicycleRestricted: boolean
  accessRestricted: boolean
  splits: Array<{ t: number; lng: number; lat: number }> | null
}

export function haversineMeters(
  lng1: number,
  lat1: number,
  lng2: number,
  lat2: number,
): number {
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(a)))
}

export function projectPointOnSegment(
  pLng: number,
  pLat: number,
  aLng: number,
  aLat: number,
  bLng: number,
  bLat: number,
): { t: number; lng: number; lat: number; distanceMeters: number } {
  const cosLat = Math.cos(((pLat + aLat) * 0.5 * Math.PI) / 180)
  const dx = (bLng - aLng) * cosLat
  const dy = bLat - aLat
  const len2 = dx * dx + dy * dy
  if (len2 < 1e-18) {
    return {
      t: 0,
      lng: aLng,
      lat: aLat,
      distanceMeters: haversineMeters(pLng, pLat, aLng, aLat),
    }
  }
  const px = (pLng - aLng) * cosLat
  const py = pLat - aLat
  const t = Math.max(0, Math.min(1, (px * dx + py * dy) / len2))
  const cLng = aLng + t * (bLng - aLng)
  const cLat = aLat + t * (bLat - aLat)
  return {
    t,
    lng: cLng,
    lat: cLat,
    distanceMeters: haversineMeters(pLng, pLat, cLng, cLat),
  }
}

export function selectCorridorTiles(
  origin: LngLatCoordinate,
  destination: LngLatCoordinate,
): { zoom: number; tiles: TileCoord[] } {
  const [oLng, oLat] = origin
  const [dLng, dLat] = destination
  const straightMeters = haversineMeters(oLng, oLat, dLng, dLat)

  let zoom = 9
  if (straightMeters < 22_000) {
    zoom = 14
  } else if (straightMeters < 75_000) {
    zoom = 12
  } else if (straightMeters < 210_000) {
    zoom = 11
  } else if (straightMeters > 1_450_000) {
    zoom = 8
  }

  const computeGridForZoom = (
    z: number,
  ): { tiles: TileCoord[]; rawCount: number } => {
    const oTile = lngLatToTile(oLng, oLat, z)
    const dTile = lngLatToTile(dLng, dLat, z)
    const tileSpan = Math.hypot(dTile.x - oTile.x, dTile.y - oTile.y)
    const pad = z <= 11 ? 2 : 1
    const minX = Math.min(oTile.x, dTile.x) - pad
    const maxX = Math.max(oTile.x, dTile.x) + pad
    const minY = Math.min(oTile.y, dTile.y) - pad
    const maxY = Math.max(oTile.y, dTile.y) + pad

    const boxCount = (maxX - minX + 1) * (maxY - minY + 1)
    const radius = Math.max(3.0, Math.min(5.0, tileSpan * 0.35 + 1.2))
    const dx = dTile.x - oTile.x
    const dy = dTile.y - oTile.y
    const len2 = dx * dx + dy * dy

    const selected: Array<{ tile: TileCoord; dist: number }> = []
    for (let x = minX; x <= maxX; x += 1) {
      for (let y = minY; y <= maxY; y += 1) {
        const t =
          len2 === 0
            ? 0
            : Math.max(
                0,
                Math.min(1, ((x - oTile.x) * dx + (y - oTile.y) * dy) / len2),
              )
        const dist = Math.hypot(x - (oTile.x + t * dx), y - (oTile.y + t * dy))
        if (boxCount <= 64 || dist <= radius) {
          selected.push({ tile: { z, x, y }, dist })
        }
      }
    }
    const maxTiles = process.env.RENDER === 'true' ? 44 : 145
    if (selected.length > maxTiles) {
      selected.sort((a, b) => a.dist - b.dist)
    }
    return {
      tiles: selected.slice(0, maxTiles).map((entry) => entry.tile),
      rawCount: selected.length,
    }
  }

  let gridResult = computeGridForZoom(zoom)
  if (zoom === 9 && gridResult.rawCount > 140) {
    zoom = 8
    gridResult = computeGridForZoom(8)
  }

  return { zoom, tiles: gridResult.tiles }
}

const ARTERIAL_REFINEMENT_CLASSES = new Set([
  'motorway',
  'motorway_link',
  'trunk',
  'trunk_link',
  'primary',
  'primary_link',
  'secondary',
  'secondary_link',
  'tertiary',
  'tertiary_link',
])

function lngLatToFractionalTile(
  lng: number,
  lat: number,
  z: number,
): { tx: number; ty: number; fx: number; fy: number } {
  const n = 2 ** z
  const fx = ((lng + 180) / 360) * n
  const latClamped = Math.max(-85.0511, Math.min(85.0511, lat))
  const latRad = (latClamped * Math.PI) / 180
  const fy = ((1 - Math.asinh(Math.tan(latRad)) / Math.PI) / 2) * n
  return {
    tx: Math.max(0, Math.min(n - 1, Math.floor(fx))),
    ty: Math.max(0, Math.min(n - 1, Math.floor(fy))),
    fx: fx - Math.floor(fx),
    fy: fy - Math.floor(fy),
  }
}

/**
 * Collects minimal high-resolution tile coordinates strictly along already-solved
 * coarse routes (plus 1-tile halos at Origin/Destination) so rendered lines match
 * MapLibre's zoom-14 vector road geometry cleanly.
 */
export function collectRefinementTilesForRoutes(
  routesCoords: LngLatCoordinate[][],
  origin: LngLatCoordinate,
  destination: LngLatCoordinate,
  targetZoom: 12 | 14,
  maxTiles = 260,
): { tiles: TileCoord[]; endpointTileSet: Set<string> } {
  const seen = new Set<string>()
  const tiles: TileCoord[] = []
  const endpointTileSet = new Set<string>()

  const addTile = (x: number, y: number, isEndpoint = false) => {
    const key = `${x}:${y}`
    if (isEndpoint) {
      endpointTileSet.add(key)
    }
    if (!seen.has(key) && tiles.length < maxTiles) {
      seen.add(key)
      tiles.push({ z: targetZoom, x, y })
    }
  }

  for (const ep of [origin, destination]) {
    const t = lngLatToTile(ep[0], ep[1], targetZoom)
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        addTile(t.x + dx, t.y + dy, true)
      }
    }
  }

  const sampleStepM = targetZoom === 14 ? 650 : 2500
  const margin = 0.22

  for (const coords of routesCoords) {
    for (let i = 0; i < coords.length; i += 1) {
      const [lng, lat] = coords[i]!
      const sampPts: Array<[number, number]> = [[lng, lat]]
      if (i < coords.length - 1) {
        const [nLng, nLat] = coords[i + 1]!
        const segM = haversineMeters(lng, lat, nLng, nLat)
        const steps = Math.max(1, Math.ceil(segM / sampleStepM))
        for (let s = 1; s < steps; s += 1) {
          const r = s / steps
          sampPts.push([lng + r * (nLng - lng), lat + r * (nLat - lat)])
        }
      }

      for (const [pLng, pLat] of sampPts) {
        const ft = lngLatToFractionalTile(pLng, pLat, targetZoom)
        addTile(ft.tx, ft.ty)
        // Include neighbor only near tile edge/corner so curved highways stay continuous
        if (ft.fx < margin) addTile(ft.tx - 1, ft.ty)
        if (ft.fx > 1 - margin) addTile(ft.tx + 1, ft.ty)
        if (ft.fy < margin) addTile(ft.tx, ft.ty - 1)
        if (ft.fy > 1 - margin) addTile(ft.tx, ft.ty + 1)
      }
    }
  }

  return { tiles, endpointTileSet }
}

/**
 * Strips minor residential streets outside endpoint neighborhoods when refining long corridors
 * so highway curves resolve in sub-second time.
 */
export function filterSingleRefinementTileToArterials(
  tile: LoadedTransportTile,
  endpointTileSet: Set<string>,
  keepLocalStreets: boolean,
): LoadedTransportTile {
  if (keepLocalStreets || endpointTileSet.has(`${tile.x}:${tile.y}`)) {
    return tile
  }
  return {
    ...tile,
    decoded: {
      roadNames: tile.decoded.roadNames,
      roads: tile.decoded.roads.filter((f) => {
        const cls = String(f.properties.class || '')
        if (ARTERIAL_REFINEMENT_CLASSES.has(cls)) return true
        // Keep highway slip lanes, bridges & one-way parallel service roads beside flyovers
        if (Number(f.properties.ramp ?? 0) === 1) return true
        if (String(f.properties.brunnel ?? '') === 'bridge') return true
        return cls === 'service' && Number(f.properties.oneway ?? 0) !== 0
      }),
    },
  }
}

export function filterRefinementTilesToArterials(
  tiles: LoadedTransportTile[],
  endpointTileSet: Set<string>,
  keepLocalStreets: boolean,
): LoadedTransportTile[] {
  if (keepLocalStreets) return tiles
  return tiles.map((tile) =>
    filterSingleRefinementTileToArterials(tile, endpointTileSet, false),
  )
}

function segmentIntersection(
  a: RawSegment,
  b: RawSegment,
): { t: number; u: number; lng: number; lat: number } | null {
  const x1 = a.lng1
  const y1 = a.lat1
  const x2 = a.lng2
  const y2 = a.lat2
  const x3 = b.lng1
  const y3 = b.lat1
  const x4 = b.lng2
  const y4 = b.lat2

  const denom = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
  if (Math.abs(denom) < 1e-15) return null

  const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / denom
  const u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / denom

  if (t > 0.005 && t < 0.995 && u > 0.005 && u < 0.995) {
    return {
      t,
      u,
      lng: x1 + t * (x2 - x1),
      lat: y1 + t * (y2 - y1),
    }
  }
  return null
}

function formatRoadNameLabel(
  props: Record<string, string | number | boolean>,
): string | null {
  const nameRaw =
    typeof props['name:en'] === 'string'
      ? props['name:en'].trim()
      : typeof props.name_en === 'string'
        ? props.name_en.trim()
        : typeof props.name === 'string'
          ? props.name.trim()
          : ''
  const refRaw = typeof props.ref === 'string' ? props.ref.trim() : ''

  if (nameRaw && refRaw && !nameRaw.includes(refRaw)) {
    return `${nameRaw} (${refRaw})`
  }
  return nameRaw || refRaw || null
}

function ingestTileIntoSegments(
  tile: LoadedTransportTile,
  nameCellDeg: number,
  rawSegs: RawSegment[],
  roadNameIndex: Map<string, RoadNameAnchor[]>,
): void {
  for (const f of tile.decoded.roadNames) {
    const label = formatRoadNameLabel(f.properties)
    if (!label) continue
    for (const ring of f.lines) {
      if (ring.length === 0) continue
      const midPt = ring[Math.floor(ring.length / 2)]!
      const [lng, lat] = tilePixelToLngLat(
        midPt.x,
        midPt.y,
        tile.x,
        tile.y,
        tile.z,
        f.extent,
      )
      const key = `${Math.floor(lng / nameCellDeg)}:${Math.floor(lat / nameCellDeg)}`
      let list = roadNameIndex.get(key)
      if (!list) {
        list = []
        roadNameIndex.set(key, list)
      }
      list.push({ lng, lat, label })
    }
  }

  for (const f of tile.decoded.roads) {
    const roadClass = String(f.properties.class || '')
    if (!BASE_DRIVABLE_CLASSES.has(roadClass)) continue

    const layer = Number(f.properties.layer ?? 0)
    const brunnel = String(f.properties.brunnel ?? '')
    const isBridge = brunnel === 'bridge' || layer >= 1
    const isTunnel = brunnel === 'tunnel' || layer <= -1
    const isRamp = Number(f.properties.ramp ?? 0) === 1
    const oneway = Number(f.properties.oneway ?? 0)
    const isExpressway =
      roadClass === 'motorway' ||
      roadClass === 'motorway_link' ||
      Number(f.properties.expressway ?? 0) === 1
    const isToll = Number(f.properties.toll ?? 0) === 1
    const bicycleRestricted = String(f.properties.bicycle || '') === 'no'
    const accessProp = String(f.properties.access || '')
    const accessRestricted =
      accessProp === 'no' || accessProp === 'private'

    for (const ring of f.lines) {
      if (ring.length < 2) continue
      let prev: [number, number] | null = null
      for (const pt of ring) {
        const cur = tilePixelToLngLat(
          pt.x,
          pt.y,
          tile.x,
          tile.y,
          tile.z,
          f.extent,
        )
        if (
          prev &&
          (Math.abs(prev[0] - cur[0]) > 1e-7 ||
            Math.abs(prev[1] - cur[1]) > 1e-7)
        ) {
          rawSegs.push({
            lng1: prev[0],
            lat1: prev[1],
            lng2: cur[0],
            lat2: cur[1],
            roadClass,
            layer,
            isBridge,
            isTunnel,
            isRamp,
            oneway,
            isExpressway,
            isToll,
            bicycleRestricted,
            accessRestricted,
            splits: null,
          })
        }
        prev = cur
      }
    }
  }
}

function finalizeSegmentsToRoadGraph(
  zoom: number,
  rawSegs: RawSegment[],
  roadNameIndex: Map<string, RoadNameAnchor[]>,
): BuiltRoadGraph {
  // Planar intersection + T-junction splitting on matching ground layers (bridges overpasses stay isolated mid-span)
  if (zoom >= 11 && rawSegs.length > 0) {
    const cellDeg = zoom >= 14 ? 0.0015 : 0.004
    const grid = new Map<number, number[]>()

    for (let idx = 0; idx < rawSegs.length; idx += 1) {
      const s = rawSegs[idx]!
      const xMin = Math.floor(Math.min(s.lng1, s.lng2) / cellDeg)
      const xMax = Math.floor(Math.max(s.lng1, s.lng2) / cellDeg)
      const yMin = Math.floor(Math.min(s.lat1, s.lat2) / cellDeg)
      const yMax = Math.floor(Math.max(s.lat1, s.lat2) / cellDeg)
      for (let cx = xMin; cx <= xMax; cx += 1) {
        for (let cy = yMin; cy <= yMax; cy += 1) {
          const key = (cx + 2_000_000) * 4_000_000 + (cy + 2_000_000)
          let bucket = grid.get(key)
          if (!bucket) {
            bucket = []
            grid.set(key, bucket)
          }
          bucket.push(idx)
        }
      }
    }

    const tJunctionTolM = zoom >= 14 ? 8 : 20
    const segStride = rawSegs.length
    const seenPairs = new Set<number>()
    for (let i = 0; i < rawSegs.length; i += 1) {
      const a = rawSegs[i]!
      const xMin = Math.floor(Math.min(a.lng1, a.lng2) / cellDeg)
      const xMax = Math.floor(Math.max(a.lng1, a.lng2) / cellDeg)
      const yMin = Math.floor(Math.min(a.lat1, a.lat2) / cellDeg)
      const yMax = Math.floor(Math.max(a.lat1, a.lat2) / cellDeg)

      for (let cx = xMin; cx <= xMax; cx += 1) {
        for (let cy = yMin; cy <= yMax; cy += 1) {
          const candidates = grid.get(
            (cx + 2_000_000) * 4_000_000 + (cy + 2_000_000),
          )
          if (!candidates) continue
          for (const j of candidates) {
            if (j <= i) continue
            const b = rawSegs[j]!
            if (b.layer !== a.layer) continue

            if (
              Math.max(a.lng1, a.lng2) + 0.00025 < Math.min(b.lng1, b.lng2) ||
              Math.min(a.lng1, a.lng2) - 0.00025 > Math.max(b.lng1, b.lng2) ||
              Math.max(a.lat1, a.lat2) + 0.00025 < Math.min(b.lat1, b.lat2) ||
              Math.min(a.lat1, a.lat2) - 0.00025 > Math.max(b.lat1, b.lat2)
            ) {
              continue
            }

            const pairKey = i * segStride + j
            if (seenPairs.has(pairKey)) continue
            seenPairs.add(pairKey)

            const ix = segmentIntersection(a, b)
            if (ix) {
              ;(a.splits ??= []).push({ t: ix.t, lng: ix.lng, lat: ix.lat })
              ;(b.splits ??= []).push({ t: ix.u, lng: ix.lng, lat: ix.lat })
            } else {
              for (const [epLng, epLat] of [
                [a.lng1, a.lat1],
                [a.lng2, a.lat2],
              ] as const) {
                const pr = projectPointOnSegment(
                  epLng,
                  epLat,
                  b.lng1,
                  b.lat1,
                  b.lng2,
                  b.lat2,
                )
                if (pr.t > 0.02 && pr.t < 0.98 && pr.distanceMeters <= tJunctionTolM) {
                  ;(b.splits ??= []).push({ t: pr.t, lng: epLng, lat: epLat })
                }
              }
              for (const [epLng, epLat] of [
                [b.lng1, b.lat1],
                [b.lng2, b.lat2],
              ] as const) {
                const pr = projectPointOnSegment(
                  epLng,
                  epLat,
                  a.lng1,
                  a.lat1,
                  a.lng2,
                  a.lat2,
                )
                if (pr.t > 0.02 && pr.t < 0.98 && pr.distanceMeters <= tJunctionTolM) {
                  ;(a.splits ??= []).push({ t: pr.t, lng: epLng, lat: epLat })
                }
              }
            }
          }
        }
      }
    }
    seenPairs.clear()
    grid.clear()
  }

  // Unified coordinate quantization stitches bridge/tunnel transition vertices & tile borders cleanly
  const snapDeg =
    zoom >= 14 ? 0.000045 : zoom >= 12 ? 0.00018 : zoom >= 11 ? 0.00028 : 0.0012
  const nodeMap = new Map<number, GraphNode>()
  const nodes: GraphNode[] = []

  const getOrCreateNode = (lng: number, lat: number): GraphNode => {
    const qx = Math.round(lng / snapDeg)
    const qy = Math.round(lat / snapDeg)
    const key = (qx + 8_000_000) * 16_000_000 + (qy + 8_000_000)
    let node = nodeMap.get(key)
    if (!node) {
      node = { id: nodes.length, lng, lat, edges: [] }
      nodeMap.set(key, node)
      nodes.push(node)
    }
    return node
  }

  for (const s of rawSegs) {
    const pts: Array<[number, number]> = [[s.lng1, s.lat1]]
    if (s.splits && s.splits.length > 0) {
      s.splits.sort((u, v) => u.t - v.t)
      for (const sp of s.splits) {
        pts.push([sp.lng, sp.lat])
      }
    }
    pts.push([s.lng2, s.lat2])

    for (let k = 0; k < pts.length - 1; k += 1) {
      const [lngA, latA] = pts[k]!
      const [lngB, latB] = pts[k + 1]!
      const u = getOrCreateNode(lngA, latA)
      const v = getOrCreateNode(lngB, latB)
      if (u === v) continue

      const distanceMeters = haversineMeters(u.lng, u.lat, v.lng, v.lat)
      const sharedEdgeProps = {
        distanceMeters,
        roadClass: s.roadClass,
        layer: s.layer,
        isBridge: s.isBridge,
        isTunnel: s.isTunnel,
        isRamp: s.isRamp,
        oneway: s.oneway,
        isExpressway: s.isExpressway,
        isToll: s.isToll,
        bicycleRestricted: s.bicycleRestricted,
        accessRestricted: s.accessRestricted,
      }

      if (s.oneway !== -1) {
        u.edges.push({ to: v.id, ...sharedEdgeProps })
      }
      if (s.oneway !== 1) {
        v.edges.push({ to: u.id, ...sharedEdgeProps })
      }
    }
  }
  rawSegs.length = 0
  nodeMap.clear()

  // Flat Int32Array Union-Find computes connected components without allocating per-node adjacency arrays
  const nodeCount = nodes.length
  const parent = new Int32Array(nodeCount)
  const ufSize = new Int32Array(nodeCount)
  const hasEdge = new Uint8Array(nodeCount)
  for (let i = 0; i < nodeCount; i += 1) {
    parent[i] = i
    ufSize[i] = 1
  }

  const findRoot = (x: number): number => {
    let cur = x
    while (parent[cur]! !== cur) {
      const p = parent[cur]!
      parent[cur] = parent[p]!
      cur = p
    }
    return cur
  }

  for (let uId = 0; uId < nodeCount; uId += 1) {
    const edges = nodes[uId]!.edges
    for (let eIdx = 0; eIdx < edges.length; eIdx += 1) {
      const vId = edges[eIdx]!.to
      hasEdge[uId] = 1
      hasEdge[vId] = 1
      let ru = findRoot(uId)
      let rv = findRoot(vId)
      if (ru !== rv) {
        if (ufSize[ru]! < ufSize[rv]!) {
          const tmp = ru
          ru = rv
          rv = tmp
        }
        parent[rv] = ru
        ufSize[ru] = ufSize[ru]! + ufSize[rv]!
      }
    }
  }

  const componentIds = new Int32Array(nodeCount).fill(-1)
  const rootToCid = new Int32Array(nodeCount).fill(-1)
  const componentSizes: number[] = []
  for (let i = 0; i < nodeCount; i += 1) {
    if (hasEdge[i] === 0) continue
    const root = findRoot(i)
    let cid = rootToCid[root]!
    if (cid === -1) {
      cid = componentSizes.length
      rootToCid[root] = cid
      componentSizes.push(ufSize[root]!)
    }
    componentIds[i] = cid
  }

  return {
    zoom,
    nodes,
    componentIds,
    componentSizes,
    roadNameIndex,
  }
}

export function buildRoadGraphFromTiles(
  zoom: number,
  tiles: LoadedTransportTile[],
): BuiltRoadGraph {
  const rawSegs: RawSegment[] = []
  const roadNameIndex = new Map<string, RoadNameAnchor[]>()
  const nameCellDeg = 0.01

  for (let tIdx = 0; tIdx < tiles.length; tIdx += 1) {
    const tile = tiles[tIdx]
    if (!tile) continue
    ingestTileIntoSegments(tile, nameCellDeg, rawSegs, roadNameIndex)
    tiles[tIdx] = undefined as unknown as LoadedTransportTile
  }
  tiles.length = 0

  return finalizeSegmentsToRoadGraph(zoom, rawSegs, roadNameIndex)
}

export async function buildRoadGraphStreaming(
  zoom: number,
  tileCoords: TileCoord[],
  loadTileBatch: (coords: TileCoord[]) => Promise<LoadedTransportTile[]>,
  options?: {
    batchSize?: number
    transformTile?: (tile: LoadedTransportTile) => LoadedTransportTile
  },
): Promise<BuiltRoadGraph | null> {
  const rawSegs: RawSegment[] = []
  const roadNameIndex = new Map<string, RoadNameAnchor[]>()
  const nameCellDeg = 0.01
  const batchSize = Math.max(1, options?.batchSize ?? 8)
  let totalLoaded = 0

  for (let start = 0; start < tileCoords.length; start += batchSize) {
    const slice = tileCoords.slice(start, start + batchSize)
    const batch = await loadTileBatch(slice)
    totalLoaded += batch.length
    for (let i = 0; i < batch.length; i += 1) {
      let tile = batch[i]
      if (!tile) continue
      if (options?.transformTile) {
        tile = options.transformTile(tile)
      }
      ingestTileIntoSegments(tile, nameCellDeg, rawSegs, roadNameIndex)
      batch[i] = undefined as unknown as LoadedTransportTile
    }
    batch.length = 0
  }

  if (totalLoaded === 0) {
    return null
  }

  return finalizeSegmentsToRoadGraph(zoom, rawSegs, roadNameIndex)
}

export function lookupClosestRoadName(
  roadNameIndex: Map<string, RoadNameAnchor[]>,
  lng: number,
  lat: number,
): string | undefined {
  const cellDeg = 0.01
  const cx = Math.floor(lng / cellDeg)
  const cy = Math.floor(lat / cellDeg)
  let bestLabel: string | undefined
  let bestDist = 450

  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      const list = roadNameIndex.get(`${cx + dx}:${cy + dy}`)
      if (!list) continue
      for (const item of list) {
        const d = haversineMeters(lng, lat, item.lng, item.lat)
        if (d < bestDist) {
          bestDist = d
          bestLabel = item.label
        }
      }
    }
  }

  return bestLabel
}
