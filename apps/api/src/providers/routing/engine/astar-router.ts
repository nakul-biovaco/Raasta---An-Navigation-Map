import type {
  FlyoverGuidanceEvent,
  LngLatCoordinate,
  RouteInstruction,
  RoutePreferenceMode,
  RoutePreferencesSummary,
  RouteTollInfo,
  RouteWarning,
  VehicleCategory,
} from '@raasta/shared-types'
import {
  analyzeFlyoverSplits,
  type PathTraversalEdge,
} from './flyover-advisor'
import {
  haversineMeters,
  lookupClosestRoadName,
  projectPointOnSegment,
  type BuiltRoadGraph,
  type GraphEdge,
  type RoadNameAnchor,
} from './road-graph-builder'

interface VehicleSpeedProfile {
  maxSpeedKmh: number
  allowControlledExpressway: boolean
  allowTrackPath: boolean
  respectBicycleTag: boolean
  classSpeedKmh: Record<string, number>
}

const REFERENCE_DISTANCE_SPEED_MPS = 60_000 / 3600

const VEHICLE_SPEED_PROFILES: Record<VehicleCategory, VehicleSpeedProfile> = {
  car: {
    maxSpeedKmh: 96,
    allowControlledExpressway: true,
    allowTrackPath: false,
    respectBicycleTag: false,
    classSpeedKmh: {
      motorway: 95,
      motorway_link: 54,
      trunk: 75,
      trunk_link: 46,
      primary: 58,
      primary_link: 40,
      secondary: 46,
      secondary_link: 34,
      tertiary: 35,
      tertiary_link: 28,
      minor: 25,
      unclassified: 28,
      service: 15,
    },
  },
  motorcycle: {
    maxSpeedKmh: 76,
    allowControlledExpressway: false,
    allowTrackPath: false,
    respectBicycleTag: false,
    classSpeedKmh: {
      trunk: 72,
      trunk_link: 44,
      primary: 56,
      primary_link: 40,
      secondary: 45,
      secondary_link: 34,
      tertiary: 36,
      tertiary_link: 30,
      minor: 27,
      unclassified: 30,
      service: 18,
    },
  },
  van: {
    maxSpeedKmh: 86,
    allowControlledExpressway: true,
    allowTrackPath: false,
    respectBicycleTag: false,
    classSpeedKmh: {
      motorway: 85,
      motorway_link: 50,
      trunk: 68,
      trunk_link: 42,
      primary: 54,
      primary_link: 38,
      secondary: 42,
      secondary_link: 32,
      tertiary: 32,
      tertiary_link: 26,
      minor: 22,
      unclassified: 25,
      service: 14,
    },
  },
  truck: {
    maxSpeedKmh: 72,
    allowControlledExpressway: true,
    allowTrackPath: false,
    respectBicycleTag: false,
    classSpeedKmh: {
      motorway: 70,
      motorway_link: 40,
      trunk: 58,
      trunk_link: 36,
      primary: 46,
      primary_link: 32,
      secondary: 34,
      secondary_link: 26,
      tertiary: 24,
      tertiary_link: 20,
      minor: 14,
      unclassified: 18,
      service: 10,
    },
  },
  bus: {
    maxSpeedKmh: 82,
    allowControlledExpressway: true,
    allowTrackPath: false,
    respectBicycleTag: false,
    classSpeedKmh: {
      motorway: 80,
      motorway_link: 46,
      trunk: 64,
      trunk_link: 38,
      primary: 50,
      primary_link: 36,
      secondary: 38,
      secondary_link: 28,
      tertiary: 28,
      tertiary_link: 22,
      minor: 16,
      unclassified: 20,
      service: 11,
    },
  },
  bicycle: {
    maxSpeedKmh: 18,
    allowControlledExpressway: false,
    allowTrackPath: true,
    respectBicycleTag: true,
    classSpeedKmh: {
      trunk: 15,
      trunk_link: 14,
      primary: 16,
      primary_link: 15,
      secondary: 16,
      secondary_link: 16,
      tertiary: 17,
      tertiary_link: 16,
      minor: 17,
      unclassified: 17,
      service: 14,
      track: 14,
      path: 13,
    },
  },
}

const DEFAULT_BIAS_BY_MODE: Record<RoutePreferenceMode, number> = {
  fastest: 100,
  balanced: 55,
  scenic: 35,
  shortest: 0,
}

export function resolveRoutePreferences(input?: {
  mode?: RoutePreferenceMode
  timeVsDistanceBias?: number
  avoidTolls?: boolean
  avoidHighways?: boolean
}): RoutePreferencesSummary {
  const mode: RoutePreferenceMode = input?.mode ?? 'fastest'
  const rawBias =
    typeof input?.timeVsDistanceBias === 'number' &&
    Number.isFinite(input.timeVsDistanceBias)
      ? input.timeVsDistanceBias
      : DEFAULT_BIAS_BY_MODE[mode]
  const timeVsDistanceBias = Math.max(0, Math.min(100, Math.round(rawBias)))

  return {
    mode,
    timeVsDistanceBias,
    avoidTolls: Boolean(input?.avoidTolls),
    avoidHighways: Boolean(input?.avoidHighways),
  }
}

function getEdgeRealDurationSeconds(
  edge: GraphEdge,
  profile: VehicleSpeedProfile,
): number | null {
  if (edge.accessRestricted) return null
  if (!profile.allowControlledExpressway && edge.isExpressway) {
    return null
  }
  if (profile.respectBicycleTag && edge.bicycleRestricted) {
    return null
  }
  if (
    !profile.allowTrackPath &&
    (edge.roadClass === 'track' || edge.roadClass === 'path')
  ) {
    return null
  }

  const speedKmh = profile.classSpeedKmh[edge.roadClass]
  if (!speedKmh || speedKmh <= 0) {
    return null
  }

  const speedMps = (speedKmh * 1000) / 3600
  return edge.distanceMeters / speedMps
}

interface GuideCorridorFilter {
  cellDeg: number
  cells: Set<string>
}

/**
 * Computes weighted A* traversal cost per edge. All multipliers stay >= 1.0
 * so the heuristic `distance * minPossibleCostPerMeter` remains strictly admissible.
 */
function getEdgeTraversalCost(
  graph: BuiltRoadGraph,
  fromId: number,
  edge: GraphEdge,
  realDurationSec: number,
  preferences: RoutePreferencesSummary,
  edgePenalties?: Map<string, number>,
  guideFilter?: GuideCorridorFilter,
): number {
  const timeWeight = preferences.timeVsDistanceBias / 100
  const distCostSec = edge.distanceMeters / REFERENCE_DISTANCE_SPEED_MPS
  const baseCost = timeWeight * realDurationSec + (1 - timeWeight) * distCostSec

  let penaltyMultiplier = 1.0

  if (preferences.avoidTolls && edge.isToll) {
    penaltyMultiplier *= 35.0
  }

  const isExp =
    edge.isExpressway ||
    edge.roadClass === 'motorway' ||
    edge.roadClass === 'motorway_link'
  const isTrunk =
    edge.roadClass === 'trunk' || edge.roadClass === 'trunk_link'

  if (preferences.avoidHighways && (isExp || isTrunk)) {
    penaltyMultiplier *= isExp ? 24.0 : 9.0
  } else if (preferences.mode === 'scenic') {
    if (isExp) {
      penaltyMultiplier *= 14.0
    } else if (isTrunk) {
      penaltyMultiplier *= 6.5
    } else if (
      edge.roadClass === 'primary' ||
      edge.roadClass === 'primary_link'
    ) {
      penaltyMultiplier *= 2.0
    }
  }

  if (edgePenalties && edgePenalties.size > 0) {
    const sharePenalty = edgePenalties.get(`${fromId}->${edge.to}`)
    if (sharePenalty && sharePenalty > 1) {
      penaltyMultiplier *= sharePenalty
    }
  }

  if (guideFilter && edge.to < graph.nodes.length) {
    const targetNode = graph.nodes[edge.to]!
    const gk = `${Math.round(targetNode.lng / guideFilter.cellDeg)}:${Math.round(targetNode.lat / guideFilter.cellDeg)}`
    if (!guideFilter.cells.has(gk)) {
      penaltyMultiplier *= 18.0
    }
  }

  return baseCost * penaltyMultiplier
}

interface HeapItem {
  id: number
  f: number
}

class MinHeap {
  private readonly items: HeapItem[] = []

  get length(): number {
    return this.items.length
  }

  push(item: HeapItem): void {
    this.items.push(item)
    let i = this.items.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (this.items[p]!.f <= this.items[i]!.f) break
      ;[this.items[p], this.items[i]] = [this.items[i]!, this.items[p]!]
      i = p
    }
  }

  pop(): HeapItem | undefined {
    const top = this.items[0]
    const last = this.items.pop()
    if (this.items.length > 0 && last) {
      this.items[0] = last
      let i = 0
      while (true) {
        const l = 2 * i + 1
        const r = 2 * i + 2
        let sm = i
        if (l < this.items.length && this.items[l]!.f < this.items[sm]!.f) sm = l
        if (r < this.items.length && this.items[r]!.f < this.items[sm]!.f) sm = r
        if (sm === i) break
        ;[this.items[i], this.items[sm]] = [this.items[sm]!, this.items[i]!]
        i = sm
      }
    }
    return top
  }
}

export interface SolvedNativeRoute {
  summaryLabel: string
  viaSummary?: string
  coordinates: LngLatCoordinate[]
  distanceMeters: number
  durationSeconds: number
  instructions: RouteInstruction[]
  flyoverAdvisories?: FlyoverGuidanceEvent[]
  tollInfo: RouteTollInfo
  warnings: RouteWarning[]
  appliedPreferences: RoutePreferencesSummary
  internalEdges: Array<[number, number]>
}

interface SnappedEndpoint {
  coord: LngLatCoordinate
  uId: number
  vId: number
  uToProjDist: number
  projToVDist: number
  uToVAllowed: boolean
  vToUAllowed: boolean
  edgeTemplate: GraphEdge
  snapDistMeters: number
}

function findSnappedEdge(
  graph: BuiltRoadGraph,
  target: LngLatCoordinate,
  profile: VehicleSpeedProfile,
  allowedComponentIds: Set<number>,
): SnappedEndpoint | null {
  const [tLng, tLat] = target
  const maxSnapMeters = graph.zoom >= 12 ? 3500 : 8000

  let bestSnap: SnappedEndpoint | null = null
  let bestScore = Infinity

  for (const u of graph.nodes) {
    if (!allowedComponentIds.has(graph.componentIds[u.id]!)) continue
    if (Math.abs(u.lng - tLng) > 0.12 || Math.abs(u.lat - tLat) > 0.12) continue

    for (const edge of u.edges) {
      if (getEdgeRealDurationSeconds(edge, profile) === null) continue
      const v = graph.nodes[edge.to]!
      const pr = projectPointOnSegment(tLng, tLat, u.lng, u.lat, v.lng, v.lat)
      if (pr.distanceMeters > maxSnapMeters) continue

      if (pr.distanceMeters < bestScore) {
        bestScore = pr.distanceMeters
        const revEdge = v.edges.find(
          (re) =>
            re.to === u.id &&
            getEdgeRealDurationSeconds(re, profile) !== null,
        )
        bestSnap = {
          coord: [pr.lng, pr.lat],
          uId: u.id,
          vId: v.id,
          uToProjDist: haversineMeters(u.lng, u.lat, pr.lng, pr.lat),
          projToVDist: haversineMeters(pr.lng, pr.lat, v.lng, v.lat),
          uToVAllowed: true,
          vToUAllowed: Boolean(revEdge),
          edgeTemplate: edge,
          snapDistMeters: pr.distanceMeters,
        }
      }
    }
  }

  return bestSnap
}

function bearingDeg(a: LngLatCoordinate, b: LngLatCoordinate): number {
  const y =
    Math.sin(((b[0] - a[0]) * Math.PI) / 180) * Math.cos((b[1] * Math.PI) / 180)
  const x =
    Math.cos((a[1] * Math.PI) / 180) * Math.sin((b[1] * Math.PI) / 180) -
    Math.sin((a[1] * Math.PI) / 180) *
      Math.cos((b[1] * Math.PI) / 180) *
      Math.cos(((b[0] - a[0]) * Math.PI) / 180)
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}

function buildInstructionsFromPath(
  pathNodes: LngLatCoordinate[],
  stepEdges: Array<{
    dist: number
    dur: number
    roadClass: string
    roadName?: string
  }>,
): RouteInstruction[] {
  if (pathNodes.length < 2 || stepEdges.length === 0) return []

  const instructions: RouteInstruction[] = []
  let accDist = 0
  let accDur = 0
  let currentRoad = stepEdges[0]!.roadName

  instructions.push({
    index: 0,
    text: currentRoad ? `Depart on ${currentRoad}` : 'Depart onto road',
    maneuverType: 'depart',
    roadName: currentRoad,
    distanceMeters: 0,
    durationSeconds: 0,
    coordinate: pathNodes[0]!,
  })

  for (let i = 0; i < stepEdges.length; i += 1) {
    const step = stepEdges[i]!
    accDist += step.dist
    accDur += step.dur

    if (i < stepEdges.length - 1) {
      const nextStep = stepEdges[i + 1]!
      const prevPt = pathNodes[i]!
      const curPt = pathNodes[i + 1]!
      const nextPt = pathNodes[i + 2]!

      const b1 = bearingDeg(prevPt, curPt)
      const b2 = bearingDeg(curPt, nextPt)
      const delta = ((b2 - b1 + 540) % 360) - 180

      const roadChanged =
        nextStep.roadName && currentRoad && nextStep.roadName !== currentRoad
      const majorTurn = Math.abs(delta) >= 38 && accDist >= 120

      if (majorTurn || (roadChanged && Math.abs(delta) >= 22 && accDist >= 150)) {
        const lastInst = instructions[instructions.length - 1]
        if (lastInst) {
          lastInst.distanceMeters = Math.round(accDist)
          lastInst.durationSeconds = Math.round(accDur)
        }

        let action = 'Continue'
        if (delta >= 38 && delta <= 135) action = 'Turn right'
        else if (delta <= -38 && delta >= -135) action = 'Turn left'
        else if (delta > 18 && delta < 38) action = 'Keep right'
        else if (delta < -18 && delta > -38) action = 'Keep left'
        else if (Math.abs(delta) > 135) action = 'Make a U-turn'

        const nextLabel = nextStep.roadName || step.roadName
        instructions.push({
          index: instructions.length,
          text: nextLabel ? `${action} onto ${nextLabel}` : action,
          maneuverType: action.toLowerCase().replace(/\s+/g, '_'),
          roadName: nextLabel,
          distanceMeters: 0,
          durationSeconds: 0,
          coordinate: curPt,
        })

        accDist = 0
        accDur = 0
        currentRoad = nextStep.roadName ?? currentRoad
      } else if (!currentRoad && nextStep.roadName) {
        currentRoad = nextStep.roadName
      }
    } else {
      const lastInst = instructions[instructions.length - 1]
      if (lastInst) {
        lastInst.distanceMeters = Math.round(accDist)
        lastInst.durationSeconds = Math.round(accDur)
      }
    }
  }

  instructions.push({
    index: instructions.length,
    text: 'Arrive at destination',
    maneuverType: 'arrive',
    distanceMeters: 0,
    durationSeconds: 0,
    coordinate: pathNodes[pathNodes.length - 1]!,
  })

  return instructions
}

function extractViaSummary(
  coordinates: LngLatCoordinate[],
  roadNameIndex: Map<string, RoadNameAnchor[]>,
): string | undefined {
  if (coordinates.length < 2) return undefined
  const picked: string[] = []
  const seenKeys = new Set<string>()
  const total = coordinates.length
  const sampleStep = Math.max(1, Math.floor(total / 24))
  const startIdx = Math.min(total - 1, Math.floor(total * 0.1))
  const endIdx = Math.max(startIdx + 1, Math.floor(total * 0.92))

  for (let i = startIdx; i <= endIdx; i += sampleStep) {
    const pt = coordinates[i]!
    const label = lookupClosestRoadName(roadNameIndex, pt[0], pt[1])
    if (!label) continue
    const normKey = label.toLowerCase().replace(/\s+/g, ' ').slice(0, 14)
    if (seenKeys.has(normKey)) continue
    seenKeys.add(normKey)
    picked.push(label)
    if (picked.length >= 2) break
  }

  if (picked.length === 0) return undefined
  return `Via ${picked.join(' • ')}`
}

function solvePreparedAStar(
  graph: BuiltRoadGraph,
  startSnap: SnappedEndpoint,
  goalSnap: SnappedEndpoint,
  vehicleCategory: VehicleCategory,
  profile: VehicleSpeedProfile,
  preferences: RoutePreferencesSummary,
  summaryLabel: string,
  edgePenalties?: Map<string, number>,
  guideFilter?: GuideCorridorFilter,
): SolvedNativeRoute | null {
  const startNodeId = graph.nodes.length
  const goalNodeId = graph.nodes.length + 1
  const totalNodes = graph.nodes.length + 2

  const virtualStartEdges: GraphEdge[] = []
  if (startSnap.uToVAllowed) {
    virtualStartEdges.push({
      ...startSnap.edgeTemplate,
      to: startSnap.vId,
      distanceMeters: Math.max(1, startSnap.projToVDist),
    })
  }
  if (startSnap.vToUAllowed) {
    virtualStartEdges.push({
      ...startSnap.edgeTemplate,
      to: startSnap.uId,
      distanceMeters: Math.max(1, startSnap.uToProjDist),
    })
  }

  const extraEdges = new Map<number, GraphEdge[]>()
  const addExtraEdge = (fromId: number, edge: GraphEdge) => {
    let arr = extraEdges.get(fromId)
    if (!arr) {
      arr = []
      extraEdges.set(fromId, arr)
    }
    arr.push(edge)
  }

  if (goalSnap.uToVAllowed) {
    addExtraEdge(goalSnap.uId, {
      ...goalSnap.edgeTemplate,
      to: goalNodeId,
      distanceMeters: Math.max(1, goalSnap.uToProjDist),
    })
  }
  if (goalSnap.vToUAllowed) {
    addExtraEdge(goalSnap.vId, {
      ...goalSnap.edgeTemplate,
      to: goalNodeId,
      distanceMeters: Math.max(1, goalSnap.projToVDist),
    })
  }

  if (
    startSnap.uId === goalSnap.uId &&
    startSnap.vId === goalSnap.vId &&
    (startSnap.uToProjDist <= goalSnap.uToProjDist
      ? startSnap.uToVAllowed
      : startSnap.vToUAllowed)
  ) {
    const directDist = haversineMeters(
      startSnap.coord[0],
      startSnap.coord[1],
      goalSnap.coord[0],
      goalSnap.coord[1],
    )
    const directSec =
      getEdgeRealDurationSeconds(
        { ...startSnap.edgeTemplate, distanceMeters: directDist },
        profile,
      ) ?? 1
    const hasTolls = startSnap.edgeTemplate.isToll
    const directCoords = [startSnap.coord, goalSnap.coord]
    return {
      summaryLabel,
      viaSummary: extractViaSummary(directCoords, graph.roadNameIndex),
      coordinates: directCoords,
      distanceMeters: Math.round(directDist),
      durationSeconds: Math.max(1, Math.round(directSec)),
      instructions: buildInstructionsFromPath(directCoords, [
        {
          dist: directDist,
          dur: directSec,
          roadClass: startSnap.edgeTemplate.roadClass,
          roadName: lookupClosestRoadName(
            graph.roadNameIndex,
            startSnap.coord[0],
            startSnap.coord[1],
          ),
        },
      ]),
      tollInfo: { hasTolls },
      warnings: buildWarnings(vehicleCategory, preferences, hasTolls),
      appliedPreferences: preferences,
      internalEdges: [],
    }
  }

  const getCoord = (id: number): LngLatCoordinate => {
    if (id === startNodeId) return startSnap.coord
    if (id === goalNodeId) return goalSnap.coord
    const n = graph.nodes[id]!
    return [n.lng, n.lat]
  }

  const maxSpeedMps = (profile.maxSpeedKmh * 1000) / 3600
  const timeWeight = preferences.timeVsDistanceBias / 100
  const minCostPerMeter =
    timeWeight / maxSpeedMps + (1 - timeWeight) / REFERENCE_DISTANCE_SPEED_MPS

  const gCost = new Float64Array(totalNodes).fill(Infinity)
  const distAcc = new Float64Array(totalNodes).fill(0)
  const durAcc = new Float64Array(totalNodes).fill(0)
  const parentNode = new Int32Array(totalNodes).fill(-1)
  const parentEdgeMeta: Array<GraphEdge | null> = new Array(totalNodes).fill(null)
  const closed = new Uint8Array(totalNodes)

  const heap = new MinHeap()
  gCost[startNodeId] = 0
  heap.push({
    id: startNodeId,
    f:
      haversineMeters(
        startSnap.coord[0],
        startSnap.coord[1],
        goalSnap.coord[0],
        goalSnap.coord[1],
      ) * minCostPerMeter,
  })

  let found = false
  while (heap.length > 0) {
    const current = heap.pop()!
    if (current.id === goalNodeId) {
      found = true
      break
    }
    if (closed[current.id]) continue
    closed[current.id] = 1

    const curEdges =
      current.id === startNodeId
        ? virtualStartEdges
        : current.id === goalNodeId
          ? []
          : [
              ...graph.nodes[current.id]!.edges,
              ...(extraEdges.get(current.id) ?? []),
            ]

    for (const edge of curEdges) {
      if (closed[edge.to]) continue
      const realDurationSec = getEdgeRealDurationSeconds(edge, profile)
      if (realDurationSec === null) continue

      const stepCost = getEdgeTraversalCost(
        graph,
        current.id,
        edge,
        realDurationSec,
        preferences,
        edgePenalties,
        guideFilter,
      )
      const tentativeCost = gCost[current.id]! + stepCost
      if (tentativeCost < gCost[edge.to]!) {
        gCost[edge.to] = tentativeCost
        distAcc[edge.to] = distAcc[current.id]! + edge.distanceMeters
        durAcc[edge.to] = durAcc[current.id]! + realDurationSec
        parentNode[edge.to] = current.id
        parentEdgeMeta[edge.to] = edge

        const nextCoord = getCoord(edge.to)
        const h =
          haversineMeters(
            nextCoord[0],
            nextCoord[1],
            goalSnap.coord[0],
            goalSnap.coord[1],
          ) * minCostPerMeter
        heap.push({ id: edge.to, f: tentativeCost + h })
      }
    }
  }

  if (!found) {
    return null
  }

  const revIds: number[] = []
  let cursor = goalNodeId
  while (cursor !== -1) {
    revIds.push(cursor)
    cursor = parentNode[cursor]!
  }
  revIds.reverse()

  if (revIds.length < 2) {
    return null
  }

  const coordinates: LngLatCoordinate[] = []
  const internalEdges: Array<[number, number]> = []
  const pathEdges: PathTraversalEdge[] = []
  const stepEdges: Array<{
    dist: number
    dur: number
    roadClass: string
    roadName?: string
  }> = []
  let hasTolls = false
  let cumDistM = 0

  for (let i = 0; i < revIds.length; i += 1) {
    const id = revIds[i]!
    const pt = getCoord(id)
    coordinates.push(pt)

    if (i > 0) {
      const fromId = revIds[i - 1]!
      const prevPt = coordinates[i - 1]!
      if (fromId < startNodeId && id < startNodeId) {
        internalEdges.push([fromId, id])
      }
      const e = parentEdgeMeta[id]!
      if (e.isToll) hasTolls = true
      const dur = getEdgeRealDurationSeconds(e, profile) ?? 0
      const midLng = (prevPt[0] + pt[0]) * 0.5
      const midLat = (prevPt[1] + pt[1]) * 0.5
      const resolvedRoadName = lookupClosestRoadName(
        graph.roadNameIndex,
        midLng,
        midLat,
      )
      stepEdges.push({
        dist: e.distanceMeters,
        dur,
        roadClass: e.roadClass,
        roadName: resolvedRoadName,
      })
      pathEdges.push({
        fromNodeId: fromId,
        toNodeId: id,
        startCoord: prevPt,
        endCoord: pt,
        startDistM: cumDistM,
        endDistM: cumDistM + e.distanceMeters,
        edge: resolvedRoadName ? { ...e, roadName: resolvedRoadName } : e,
      })
      cumDistM += e.distanceMeters
    }
  }

  const instructions = buildInstructionsFromPath(coordinates, stepEdges)
  const flyoverAdvisories = analyzeFlyoverSplits(
    graph,
    pathEdges,
    instructions,
    vehicleCategory,
  )

  return {
    summaryLabel,
    viaSummary: extractViaSummary(coordinates, graph.roadNameIndex),
    coordinates,
    distanceMeters: Math.round(distAcc[goalNodeId]!),
    durationSeconds: Math.max(1, Math.round(durAcc[goalNodeId]!)),
    instructions,
    flyoverAdvisories,
    tollInfo: { hasTolls },
    warnings: buildWarnings(vehicleCategory, preferences, hasTolls),
    appliedPreferences: preferences,
    internalEdges,
  }
}

export function solveRouteOnGraph(
  graph: BuiltRoadGraph,
  origin: LngLatCoordinate,
  destination: LngLatCoordinate,
  vehicleCategory: VehicleCategory,
  preferenceInput?: {
    mode?: RoutePreferenceMode
    timeVsDistanceBias?: number
    avoidTolls?: boolean
    avoidHighways?: boolean
  },
): SolvedNativeRoute | null {
  const routes = solveMultiRoutesOnGraph(
    graph,
    origin,
    destination,
    vehicleCategory,
    preferenceInput,
    1,
  )
  return routes[0] ?? null
}

function measureCorridorOverlap(
  aCoords: LngLatCoordinate[],
  bCoords: LngLatCoordinate[],
  cellDeg: number,
): number {
  const cellsB = new Set<string>()
  for (const [lng, lat] of bCoords) {
    cellsB.add(`${Math.round(lng / cellDeg)}:${Math.round(lat / cellDeg)}`)
  }
  let shared = 0
  for (const [lng, lat] of aCoords) {
    if (cellsB.has(`${Math.round(lng / cellDeg)}:${Math.round(lat / cellDeg)}`)) {
      shared += 1
    }
  }
  return shared / Math.max(1, aCoords.length)
}

function getPrimaryModeLabel(pref: RoutePreferencesSummary): string {
  if (pref.mode === 'scenic') return 'Local / Scenic'
  if (pref.mode === 'shortest' || pref.timeVsDistanceBias <= 15) return 'Shortest'
  if (pref.mode === 'balanced') return 'Balanced'
  if (pref.avoidHighways) return 'No Expressways'
  if (pref.avoidTolls) return 'Toll-Free'
  return 'Fastest'
}

/**
 * Solves up to `maxRoutes` genuinely diverse road corridors on the prepared graph:
 * Candidate #1 always satisfies user's exact preference; subsequent passes vary strategy
 * (Fastest, Shortest, Toll-Free, Local/Scenic) and apply corridor sharing penalties so
 * multiple visually distinct routes are offered together.
 */
export function solveMultiRoutesOnGraph(
  graph: BuiltRoadGraph,
  origin: LngLatCoordinate,
  destination: LngLatCoordinate,
  vehicleCategory: VehicleCategory,
  preferenceInput?: {
    mode?: RoutePreferenceMode
    timeVsDistanceBias?: number
    avoidTolls?: boolean
    avoidHighways?: boolean
  },
  maxRoutes = 4,
): SolvedNativeRoute[] {
  const profile = VEHICLE_SPEED_PROFILES[vehicleCategory]
  if (!profile) return []

  let largestSize = 0
  for (const sz of graph.componentSizes) {
    if (sz > largestSize) largestSize = sz
  }
  if (largestSize < 2) return []

  const minMainSize = Math.max(20, Math.floor(largestSize * 0.1))
  const majorComponents = new Set<number>()
  for (let cid = 0; cid < graph.componentSizes.length; cid += 1) {
    if (graph.componentSizes[cid]! >= minMainSize) {
      majorComponents.add(cid)
    }
  }

  const startSnap = findSnappedEdge(graph, origin, profile, majorComponents)
  const goalSnap = findSnappedEdge(graph, destination, profile, majorComponents)
  if (!startSnap || !goalSnap) return []

  const primaryPrefs = resolveRoutePreferences(preferenceInput)
  const primaryRoute = solvePreparedAStar(
    graph,
    startSnap,
    goalSnap,
    vehicleCategory,
    profile,
    primaryPrefs,
    getPrimaryModeLabel(primaryPrefs),
  )

  if (!primaryRoute) return []
  if (maxRoutes <= 1) return [primaryRoute]

  const accepted: SolvedNativeRoute[] = [primaryRoute]
  const cellDeg = graph.zoom >= 14 ? 0.0025 : graph.zoom >= 11 ? 0.012 : 0.035
  const edgePenalties = new Map<string, number>()

  interface AltStrategyCandidate {
    label: string
    prefs: RoutePreferencesSummary
    penalizeFactor: number
    allowLongScenic?: boolean
  }

  const candidates: AltStrategyCandidate[] = [
    ...(primaryPrefs.mode !== 'fastest'
      ? [
          {
            label: 'Fastest',
            prefs: {
              ...primaryPrefs,
              mode: 'fastest' as const,
              timeVsDistanceBias: 100,
            },
            penalizeFactor: 1.0,
          },
        ]
      : []),
    ...(primaryPrefs.mode !== 'shortest'
      ? [
          {
            label: 'Shortest',
            prefs: {
              ...primaryPrefs,
              mode: 'shortest' as const,
              timeVsDistanceBias: 0,
            },
            penalizeFactor: 1.0,
          },
        ]
      : []),
    {
      label: 'Alt Corridor',
      prefs: {
        ...primaryPrefs,
        mode: 'balanced',
        timeVsDistanceBias: 75,
      },
      penalizeFactor: 3.4,
    },
    ...(!primaryPrefs.avoidTolls
      ? [
          {
            label: 'Toll-Free',
            prefs: {
              mode: 'balanced' as const,
              timeVsDistanceBias: 60,
              avoidTolls: true,
              avoidHighways: primaryPrefs.avoidHighways,
            },
            penalizeFactor: 2.6,
          },
        ]
      : []),
    ...(primaryPrefs.mode !== 'scenic'
      ? [
          {
            label: 'Local / Scenic',
            prefs: {
              mode: 'scenic' as const,
              timeVsDistanceBias: 30,
              avoidTolls: primaryPrefs.avoidTolls,
              avoidHighways: primaryPrefs.avoidHighways,
            },
            penalizeFactor: 3.0,
            allowLongScenic: true,
          },
        ]
      : []),
    ...(!primaryPrefs.avoidHighways
      ? [
          {
            label: 'No Expressways',
            prefs: {
              mode: 'balanced' as const,
              timeVsDistanceBias: 50,
              avoidTolls: primaryPrefs.avoidTolls,
              avoidHighways: true,
            },
            penalizeFactor: 4.5,
          },
        ]
      : []),
  ]

  const applyCorridorPenalty = (
    routeEdges: Array<[number, number]>,
    factor: number,
  ) => {
    if (factor <= 1.0 || routeEdges.length < 4) return
    const skip = Math.max(2, Math.floor(routeEdges.length * 0.1))
    const limit = routeEdges.length - skip
    for (let i = skip; i < limit; i += 1) {
      const [u, v] = routeEdges[i]!
      const k1 = `${u}->${v}`
      const k2 = `${v}->${u}`
      edgePenalties.set(k1, Math.min(28, (edgePenalties.get(k1) ?? 1) * factor))
      edgePenalties.set(k2, Math.min(28, (edgePenalties.get(k2) ?? 1) * factor))
    }
  }

  for (const candSpec of candidates) {
    if (accepted.length >= maxRoutes) break

    if (candSpec.penalizeFactor > 1.0) {
      applyCorridorPenalty(
        accepted[accepted.length - 1]!.internalEdges,
        candSpec.penalizeFactor,
      )
    }

    const cand = solvePreparedAStar(
      graph,
      startSnap,
      goalSnap,
      vehicleCategory,
      profile,
      candSpec.prefs,
      candSpec.label,
      edgePenalties,
    )
    if (!cand || cand.coordinates.length < 2) continue

    const maxAllowedRatio = candSpec.allowLongScenic ? 1.55 : 1.42
    if (
      cand.distanceMeters > primaryRoute.distanceMeters * maxAllowedRatio &&
      accepted.length >= 2
    ) {
      continue
    }

    const maxOverlap = accepted.reduce(
      (worst, existing) =>
        Math.max(
          worst,
          measureCorridorOverlap(cand.coordinates, existing.coordinates, cellDeg),
        ),
      0,
    )

    const significantTollWin =
      !cand.tollInfo.hasTolls && accepted.every((r) => r.tollInfo.hasTolls)
    const significantMetricDiff =
      Math.abs(cand.distanceMeters - primaryRoute.distanceMeters) /
        Math.max(1, primaryRoute.distanceMeters) >=
      0.04

    if (
      maxOverlap <= 0.74 ||
      (significantTollWin && maxOverlap <= 0.88) ||
      (significantMetricDiff && maxOverlap <= 0.84)
    ) {
      if (
        cand.summaryLabel === 'Alt Corridor' &&
        cand.distanceMeters < primaryRoute.distanceMeters - 500
      ) {
        cand.summaryLabel = 'Shorter Alt'
      } else if (
        cand.summaryLabel === 'Toll-Free' &&
        cand.tollInfo.hasTolls
      ) {
        cand.summaryLabel = 'Alt Corridor'
      }
      accepted.push(cand)
    }
  }

  if (accepted.length > 2) {
    const [head, ...alts] = accepted
    alts.sort((a, b) => a.durationSeconds - b.durationSeconds)
    return [head!, ...alts]
  }

  return accepted
}

function buildGuideCorridorFilter(
  coords: LngLatCoordinate[],
  targetZoom: number,
): GuideCorridorFilter {
  const cellDeg = targetZoom >= 14 ? 0.015 : 0.04
  const cells = new Set<string>()
  const addWithHalo = (lng: number, lat: number) => {
    const cx = Math.round(lng / cellDeg)
    const cy = Math.round(lat / cellDeg)
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        cells.add(`${cx + dx}:${cy + dy}`)
      }
    }
  }

  for (let i = 0; i < coords.length; i += 1) {
    const [lng, lat] = coords[i]!
    addWithHalo(lng, lat)
    if (i < coords.length - 1) {
      const [nLng, nLat] = coords[i + 1]!
      const steps = Math.max(
        1,
        Math.ceil(haversineMeters(lng, lat, nLng, nLat) / 1000),
      )
      for (let s = 1; s < steps; s += 1) {
        const r = s / steps
        addWithHalo(lng + r * (nLng - lng), lat + r * (nLat - lat))
      }
    }
  }

  return { cellDeg, cells }
}

/**
 * Refines coarse corridors (z=9 / z=11 / z=12) onto high-resolution z=14 or z=12 road geometry
 * while preserving each corridor's distinct route alignment via a spatial guide tube.
 */
export function refineRoutesOnHighResGraph(
  refinedGraph: BuiltRoadGraph,
  coarseRoutes: SolvedNativeRoute[],
  origin: LngLatCoordinate,
  destination: LngLatCoordinate,
  vehicleCategory: VehicleCategory,
): SolvedNativeRoute[] {
  const profile = VEHICLE_SPEED_PROFILES[vehicleCategory]
  if (!profile || coarseRoutes.length === 0) return coarseRoutes

  let largestSize = 0
  for (const sz of refinedGraph.componentSizes) {
    if (sz > largestSize) largestSize = sz
  }
  if (largestSize < 2) return coarseRoutes

  const minMainSize = Math.max(20, Math.floor(largestSize * 0.1))
  const majorComponents = new Set<number>()
  for (let cid = 0; cid < refinedGraph.componentSizes.length; cid += 1) {
    if (refinedGraph.componentSizes[cid]! >= minMainSize) {
      majorComponents.add(cid)
    }
  }

  const startSnap = findSnappedEdge(refinedGraph, origin, profile, majorComponents)
  const goalSnap = findSnappedEdge(refinedGraph, destination, profile, majorComponents)
  if (!startSnap || !goalSnap) return coarseRoutes

  return coarseRoutes.map((coarse) => {
    const guideFilter = buildGuideCorridorFilter(
      coarse.coordinates,
      refinedGraph.zoom,
    )
    const refined = solvePreparedAStar(
      refinedGraph,
      startSnap,
      goalSnap,
      vehicleCategory,
      profile,
      coarse.appliedPreferences,
      coarse.summaryLabel,
      undefined,
      guideFilter,
    )
    if (
      refined &&
      refined.coordinates.length >= 2 &&
      refined.distanceMeters <= coarse.distanceMeters * 1.38
    ) {
      if (refined.summaryLabel === 'Toll-Free' && refined.tollInfo.hasTolls) {
        refined.summaryLabel = 'Alt Corridor'
      }
      return refined
    }
    return coarse
  })
}

function buildWarnings(
  vehicleCategory: VehicleCategory,
  preferences: RoutePreferencesSummary,
  hasTolls: boolean,
): RouteWarning[] {
  const warnings: RouteWarning[] = []
  if (vehicleCategory === 'motorcycle') {
    warnings.push({
      code: 'RAASTA_MOTORCYCLE_HIGHWAY_FILTER',
      severity: 'info',
      message:
        'Motorcycle route avoids controlled-access expressways restricted for two-wheelers.',
    })
  } else if (vehicleCategory === 'bicycle') {
    warnings.push({
      code: 'RAASTA_BICYCLE_MODE',
      severity: 'info',
      message:
        'Bicycle route avoids restricted motorways/expressways and estimates travel at ~16 km/h cycling pace.',
    })
  }

  if (preferences.avoidTolls) {
    warnings.push({
      code: hasTolls ? 'TOLL_PARTIAL_BYPASS' : 'TOLL_ROADS_AVOIDED',
      severity: hasTolls ? 'warning' : 'info',
      message: hasTolls
        ? 'Avoided tolls where possible, though a tolled road segment could not be completely bypassed.'
        : 'Toll-tagged road segments bypassed according to your preference.',
    })
  }

  if (preferences.avoidHighways) {
    warnings.push({
      code: 'HIGHWAYS_AVOIDED',
      severity: 'info',
      message:
        'Expressways and national trunk highways avoided in favor of secondary/arterial roads.',
    })
  } else if (preferences.mode === 'scenic') {
    warnings.push({
      code: 'SCENIC_LOCAL_BIAS',
      severity: 'info',
      message:
        'Prioritizing regional and local corridors over high-speed expressways.',
    })
  } else if (
    preferences.mode === 'shortest' ||
    preferences.timeVsDistanceBias <= 15
  ) {
    warnings.push({
      code: 'SHORTEST_DISTANCE_MODE',
      severity: 'info',
      message: 'Optimizing for minimum road distance over expressway speed.',
    })
  }

  return warnings
}
