import type {
  FlyoverGuidanceEvent,
  LngLatCoordinate,
  RouteInstruction,
  SideLaneChoice,
  VehicleCategory,
} from '@raasta/shared-types'
import {
  lookupClosestRoadName,
  type BuiltRoadGraph,
  type GraphEdge,
} from './road-graph-builder'

export interface PathTraversalEdge {
  fromNodeId: number
  toNodeId: number
  startCoord: LngLatCoordinate
  endCoord: LngLatCoordinate
  startDistM: number
  endDistM: number
  edge: GraphEdge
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

function signedAngleDeltaDeg(baseDeg: number, otherDeg: number): number {
  return ((otherDeg - baseDeg + 540) % 360) - 180
}

/** Traces an alternate sibling edge forward up to 4 hops (~260m) to inspect whether it climbs a bridge or stays below. */
function inspectAlternateBranch(
  graph: BuiltRoadGraph,
  startNodeId: number,
  firstEdge: GraphEdge,
): {
  leadsToBridge: boolean
  leadsToTunnel: boolean
  isGroundSlip: boolean
  branchCoords: LngLatCoordinate[]
} {
  if (firstEdge.to >= graph.nodes.length) {
    return {
      leadsToBridge: firstEdge.isBridge,
      leadsToTunnel: firstEdge.isTunnel,
      isGroundSlip: !firstEdge.isBridge && !firstEdge.isTunnel,
      branchCoords: [],
    }
  }

  const startNode = graph.nodes[startNodeId]
  const firstNode = graph.nodes[firstEdge.to]!
  const branchCoords: LngLatCoordinate[] = startNode
    ? [[startNode.lng, startNode.lat], [firstNode.lng, firstNode.lat]]
    : [[firstNode.lng, firstNode.lat]]

  let leadsToBridge = firstEdge.isBridge
  let leadsToTunnel = firstEdge.isTunnel
  let curId = firstEdge.to
  let curBearing = startNode
    ? bearingDeg([startNode.lng, startNode.lat], [firstNode.lng, firstNode.lat])
    : 0
  let totalBranchM = firstEdge.distanceMeters
  const visited = new Set<number>([startNodeId, firstEdge.to])

  for (let hop = 0; hop < 4 && totalBranchM < 240; hop += 1) {
    const node = graph.nodes[curId]
    if (!node) break
    let bestNext: { edge: GraphEdge; coord: LngLatCoordinate; brg: number; score: number } | null = null
    for (const candidate of node.edges) {
      if (visited.has(candidate.to) || candidate.to >= graph.nodes.length) continue
      const nextNode = graph.nodes[candidate.to]!
      const nextCoord: LngLatCoordinate = [nextNode.lng, nextNode.lat]
      const brg = bearingDeg([node.lng, node.lat], nextCoord)
      const turnDiff = Math.abs(signedAngleDeltaDeg(curBearing, brg))
      if (turnDiff > 55) continue
      // Prefer bridge/ramp continuation when tracing an elevated fork
      const bridgeBonus = candidate.isBridge || candidate.isRamp ? 40 : 0
      const score = 100 - turnDiff + bridgeBonus
      if (!bestNext || score > bestNext.score) {
        bestNext = { edge: candidate, coord: nextCoord, brg, score }
      }
    }
    if (!bestNext) break
    visited.add(bestNext.edge.to)
    branchCoords.push(bestNext.coord)
    totalBranchM += bestNext.edge.distanceMeters
    if (bestNext.edge.isBridge) leadsToBridge = true
    if (bestNext.edge.isTunnel) leadsToTunnel = true
    curId = bestNext.edge.to
    curBearing = bestNext.brg
  }

  return {
    leadsToBridge,
    leadsToTunnel,
    isGroundSlip: !leadsToBridge && !leadsToTunnel,
    branchCoords,
  }
}

function findNextTurnDistMeters(
  instructions: RouteInstruction[],
  afterDistM: number,
  fallbackCoords: LngLatCoordinate[],
): number | null {
  // Approximate step offset by matching instruction coordinates or remaining gap
  if (instructions.length <= 2) return null
  let acc = 0
  for (let i = 0; i < instructions.length - 1; i += 1) {
    const inst = instructions[i]!
    const stepNextDist = acc + (inst.distanceMeters || 0)
    if (stepNextDist > afterDistM + 30 && inst.maneuverType && inst.maneuverType !== 'depart') {
      const ahead = stepNextDist - afterDistM
      if (ahead <= 1600) return Math.round(ahead)
      break
    }
    acc = stepNextDist
  }
  void fallbackCoords
  return null
}

function sideTitle(side: SideLaneChoice): string {
  if (side === 'left') return 'Left'
  if (side === 'right') return 'Right'
  return 'Center'
}

/**
 * Inspects graph edge elevation/bridge/ramp attributes along with branching forks
 * to advise riders strictly BEFORE reaching a flyover or ground side-road split:
 * - Whether to climb the flyover OR stay on the ground side/slip road
 * - Which side is safe vs harmful/wrong (no-U-turn traps, divider gore cuts)
 */
export function analyzeFlyoverSplits(
  graph: BuiltRoadGraph,
  pathEdges: PathTraversalEdge[],
  instructions: RouteInstruction[],
  vehicleCategory: VehicleCategory,
): FlyoverGuidanceEvent[] {
  if (pathEdges.length === 0) return []

  const events: FlyoverGuidanceEvent[] = []
  const nodeLimit = graph.nodes.length

  // 1. Identify elevated flyovers & tunnels actually traversed along our route
  let idx = 0
  while (idx < pathEdges.length) {
    const cur = pathEdges[idx]!
    if (!cur.edge.isBridge && !cur.edge.isTunnel) {
      idx += 1
      continue
    }

    const isTunnel = cur.edge.isTunnel && !cur.edge.isBridge
    const spanStartIdx = idx
    let spanEndIdx = idx
    let spanDistM = cur.edge.distanceMeters
    const spanCoords: LngLatCoordinate[] = [cur.startCoord, cur.endCoord]

    // Merge consecutive bridge/tunnel edges separated by short expansion gaps <= 25m
    let probe = idx + 1
    while (probe < pathEdges.length) {
      const nxt = pathEdges[probe]!
      const matchesKind = isTunnel ? nxt.edge.isTunnel : nxt.edge.isBridge
      if (matchesKind) {
        for (let f = spanEndIdx + 1; f <= probe; f += 1) {
          spanCoords.push(pathEdges[f]!.endCoord)
          spanDistM += pathEdges[f]!.edge.distanceMeters
        }
        spanEndIdx = probe
        probe += 1
        continue
      }
      if (nxt.edge.distanceMeters <= 25 && probe + 1 < pathEdges.length) {
        const after = pathEdges[probe + 1]!
        if (isTunnel ? after.edge.isTunnel : after.edge.isBridge) {
          probe += 1
          continue
        }
      }
      break
    }

    idx = spanEndIdx + 1

    // Skip short culverts/cross-drains (< 45m) so only genuine flyovers/ROBs/underpasses alert
    if (spanDistM < 45) {
      continue
    }

    const entryStep = pathEdges[spanStartIdx]!
    const entryCoord = entryStep.startCoord
    const entryBearing = bearingDeg(entryStep.startCoord, entryStep.endCoord)

    // Inspect upstream ramp/fork within 140m before bridge start for diverging ground slip roads
    let recommendedSide: SideLaneChoice = 'right'
    let avoidSide: SideLaneChoice = 'left'
    let avoidBranchCoords: LngLatCoordinate[] | undefined
    let hasExplicitSlipSplit = false

    for (
      let look = spanStartIdx;
      look >= Math.max(0, spanStartIdx - 4);
      look -= 1
    ) {
      const candStep = pathEdges[look]!
      if (entryStep.startDistM - candStep.startDistM > 140) break
      if (candStep.fromNodeId >= nodeLimit) continue
      const uNode = graph.nodes[candStep.fromNodeId]
      if (!uNode) continue

      const chosenBrg = bearingDeg(candStep.startCoord, candStep.endCoord)
      for (const altEdge of uNode.edges) {
        if (altEdge.to === candStep.toNodeId || altEdge.to >= nodeLimit) continue
        const altNode = graph.nodes[altEdge.to]!
        const altBrg = bearingDeg([uNode.lng, uNode.lat], [altNode.lng, altNode.lat])
        const delta = signedAngleDeltaDeg(chosenBrg, altBrg)
        if (Math.abs(delta) > 70) continue

        const branchInfo = inspectAlternateBranch(graph, uNode.id, altEdge)
        if (branchInfo.isGroundSlip) {
          hasExplicitSlipSplit = true
          // If ground slip splits LEFT of our flyover ramp -> Flyover is SAFE RIGHT, Slip is LEFT
          if (delta <= -1.5) {
            recommendedSide = 'right'
            avoidSide = 'left'
          } else {
            recommendedSide = 'left'
            avoidSide = 'right'
          }
          avoidBranchCoords = branchInfo.branchCoords
          break
        }
      }
      if (hasExplicitSlipSplit) break
    }

    const roadLabel =
      entryStep.edge.roadName ||
      lookupClosestRoadName(graph.roadNameIndex, entryCoord[0], entryCoord[1])
    const structureName = isTunnel ? 'Underpass' : 'Flyover'
    const recLabel = sideTitle(recommendedSide)
    const avoidLabel = sideTitle(avoidSide)
    const spanRounded = Math.round(spanDistM)

    const vehicleSafetySuffix =
      vehicleCategory === 'bicycle'
        ? ' Watch fast-merging motor traffic along bridge shoulder.'
        : vehicleCategory === 'motorcycle'
          ? ' Hold steady middle-right lane; guard against sudden side-merges at divider nose.'
          : ''

    events.push({
      id: `flyover-${isTunnel ? 'up' : 'ov'}-${Math.round(entryStep.startDistM)}`,
      action: isTunnel ? 'take_underpass' : 'take_flyover',
      entryDistanceMeters: Math.round(entryStep.startDistM),
      spanMeters: spanRounded,
      coordinate: entryCoord,
      spanCoordinates: spanCoords,
      avoidBranchCoordinates: avoidBranchCoords,
      roadName: roadLabel,
      recommendedSide,
      avoidSide,
      headline: roadLabel
        ? `Take ${structureName} · Keep ${recLabel} (${roadLabel})`
        : `Take ${structureName} · Keep ${recLabel}`,
      safeSideDetail: `Safe lane: ${recLabel} / inner ${structureName.toLowerCase()} lanes (${spanRounded} m deck). Keeps clear of surface signals and market cross-traffic.${vehicleSafetySuffix}`,
      harmfulSideWarning: hasExplicitSlipSplit
        ? `Harmful / Avoid: ${avoidLabel} ground slip lane exits below — late swerving across divider gore is high-risk.`
        : `Caution on ${avoidLabel} edge: Watch for slow slip-road exits and avoid late cutting near ramp nose.`,
      possibilityNote: hasExplicitSlipSplit
        ? `Other possibility: ${avoidLabel} service road loops below with intersections; staying on the ${structureName.toLowerCase()} saves time cleanly.`
        : `Direct ${structureName.toLowerCase()} alignment; no ground diversion required.`,
      safetyLevel: hasExplicitSlipSplit ? 'caution' : 'advisory',
    })
    void entryBearing
  }

  // 2. Identify critical ground-side / slip-road bypass forks beside flyovers/underpasses we MUST NOT climb
  let lastBypassDistM = -999
  for (let i = 0; i < pathEdges.length; i += 1) {
    const step = pathEdges[i]!
    if (step.edge.isBridge || step.edge.isTunnel) continue
    if (step.startDistM - lastBypassDistM < 240) continue
    if (step.fromNodeId >= nodeLimit) continue

    const uNode = graph.nodes[step.fromNodeId]
    if (!uNode || uNode.edges.length < 2) continue

    const chosenBrg = bearingDeg(step.startCoord, step.endCoord)

    for (const altEdge of uNode.edges) {
      if (altEdge.to === step.toNodeId || altEdge.to >= nodeLimit) continue
      const altNode = graph.nodes[altEdge.to]!
      const altBrg = bearingDeg([uNode.lng, uNode.lat], [altNode.lng, altNode.lat])
      const deltaFromChosen = signedAngleDeltaDeg(chosenBrg, altBrg)
      // Must be a forward diverging fork, not a perpendicular cross-street or opposite lane
      if (Math.abs(deltaFromChosen) > 62) continue

      const branchInfo = inspectAlternateBranch(graph, uNode.id, altEdge)
      if (!branchInfo.leadsToBridge && !branchInfo.leadsToTunnel) continue

      const isUnderpassFork = branchInfo.leadsToTunnel && !branchInfo.leadsToBridge
      // Relative position of OUR ground slip road vs the flyover ramp:
      // deltaFromChosen > 0 => flyover branch sits RIGHT of our path => we keep LEFT!
      const recommendedSide: SideLaneChoice =
        deltaFromChosen >= -1 ? 'left' : 'right'
      const avoidSide: SideLaneChoice =
        recommendedSide === 'left' ? 'right' : 'left'
      const recLabel = sideTitle(recommendedSide)
      const avoidLabel = sideTitle(avoidSide)

      // Collect next ~220m of our ground side-road corridor for crisp map highlighting
      const slipCoords: LngLatCoordinate[] = [step.startCoord, step.endCoord]
      let slipLen = step.edge.distanceMeters
      for (let j = i + 1; j < pathEdges.length && slipLen < 240; j += 1) {
        const s = pathEdges[j]!
        if (s.edge.isBridge || s.edge.isTunnel) break
        slipCoords.push(s.endCoord)
        slipLen += s.edge.distanceMeters
      }

      const roadLabel =
        step.edge.roadName ||
        lookupClosestRoadName(graph.roadNameIndex, step.startCoord[0], step.startCoord[1])
      const nextTurnDist = findNextTurnDistMeters(
        instructions,
        step.startDistM,
        slipCoords,
      )
      const forkTitle = isUnderpassFork ? 'Underpass' : 'Flyover'

      lastBypassDistM = step.startDistM
      events.push({
        id: `side-${isUnderpassFork ? 'surf' : 'slip'}-${Math.round(step.startDistM)}`,
        action: isUnderpassFork ? 'keep_surface_road' : 'keep_side_road',
        entryDistanceMeters: Math.round(step.startDistM),
        spanMeters: Math.round(slipLen),
        coordinate: step.startCoord,
        spanCoordinates: slipCoords,
        avoidBranchCoordinates: branchInfo.branchCoords,
        roadName: roadLabel,
        recommendedSide,
        avoidSide,
        headline: roadLabel
          ? `Side Road Below ${forkTitle} · Keep ${recLabel}`
          : `Skip ${forkTitle} · Keep ${recLabel} Side Road`,
        safeSideDetail: `Safe lane: ${recLabel} lower ground road.${nextTurnDist ? ` Your upcoming turn (~${nextTurnDist} m) is accessed strictly from this lower side.` : ' Required to stay connected to surface exits.'}`,
        harmfulSideWarning: `DANGER / AVOID ${avoidLabel} ${forkTitle} Ramp: One-way elevated deck misses your exit — reversing or cutting late across the divider gore is highly dangerous.`,
        possibilityNote:
          vehicleCategory === 'bicycle' || vehicleCategory === 'motorcycle'
            ? `Safe option: Ground ${recLabel.toLowerCase()} road avoids high-speed ${forkTitle.toLowerCase()} merges and keeps 2-wheeler exits open.`
            : `If taken by mistake, ${avoidLabel.toLowerCase()} ${forkTitle.toLowerCase()} forces riding to its far end before any U-turn.`,
        safetyLevel: 'critical_split',
      })
      break
    }
  }

  // Sort strictly along route distance & drop overlapping duplicates within 120m
  events.sort((a, b) => a.entryDistanceMeters - b.entryDistanceMeters)
  const deduped: FlyoverGuidanceEvent[] = []
  for (const ev of events) {
    const prev = deduped[deduped.length - 1]
    if (
      prev &&
      Math.abs(ev.entryDistanceMeters - prev.entryDistanceMeters) < 120 &&
      prev.action === ev.action
    ) {
      continue
    }
    deduped.push(ev)
  }

  return deduped
}
