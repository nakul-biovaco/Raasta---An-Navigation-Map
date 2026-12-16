import { randomUUID } from 'node:crypto'
import { HttpStatus, Injectable } from '@nestjs/common'
import type {
  RouteRequest,
  RouteResponse,
  RoutingCapabilities,
  VehicleCategory,
} from '@raasta/shared-types'
import {
  NoRouteFoundException,
  UpstreamRoutingException,
} from '../../common/exceptions/domain.exceptions'
import {
  refineRoutesOnHighResGraph,
  solveMultiRoutesOnGraph,
  type SolvedNativeRoute,
} from './engine/astar-router'
import {
  clearSharedTileMemoryCache,
  OpenFreeMapTileStore,
} from './engine/openfreemap-tiles'
import {
  buildRoadGraphStreaming,
  collectRefinementTilesForRoutes,
  filterSingleRefinementTileToArterials,
  haversineMeters,
  selectCorridorTiles,
} from './engine/road-graph-builder'
import { validateRouteCoordinates } from './http-routing-client'
import type { RoutingProvider } from './routing-provider.interface'

const RAASTA_ENGINE_SUPPORTED_VEHICLES: VehicleCategory[] = [
  'car',
  'motorcycle',
  'truck',
  'bus',
  'van',
  'bicycle',
]

function toRouteResponse(
  solved: SolvedNativeRoute,
  generatedAt: string,
): RouteResponse {
  return {
    routeId: `raasta-${randomUUID()}`,
    provider: 'raasta-engine',
    summaryLabel: solved.summaryLabel,
    viaSummary: solved.viaSummary,
    geometry: {
      type: 'LineString',
      coordinates: solved.coordinates,
    },
    distanceMeters: solved.distanceMeters,
    durationSeconds: solved.durationSeconds,
    estimatedArrival: null,
    estimatedArrivalTime: null,
    instructions: solved.instructions,
    segments: [],
    flyoverAdvisories: solved.flyoverAdvisories ?? [],
    tollInfo: solved.tollInfo,
    warnings: solved.warnings,
    metadata: {
      provider: 'raasta-engine',
      source: 'RaastaAI Engine (OpenStreetMap / OpenFreeMap Road Graph)',
      dataSource: 'OpenFreeMap Vector Road Graph (Local Multi-Route A*)',
      confidence: null,
      confidenceScore: null,
      durationIsTrafficAdjusted: false,
      appliedPreferences: solved.appliedPreferences,
      generatedAt,
    },
  }
}

@Injectable()
export class RaastaNativeRoutingProvider implements RoutingProvider {
  private readonly tileStore = new OpenFreeMapTileStore()

  getProviderName(): string {
    return 'raasta-engine'
  }

  /** Built-in graph router runs with zero API keys or paid subscriptions. */
  isConfigured(): boolean {
    return true
  }

  getCapabilities(): RoutingCapabilities {
    return {
      providerId: 'raasta-engine',
      displayName: 'RaastaAI Native Graph Router (OSM Open Data)',
      supportedVehicleCategories: [...RAASTA_ENGINE_SUPPORTED_VEHICLES],
      supportsAlternativeRoutes: true,
      supportsTruckRestrictions: false,
      supportsMotorcycles: true,
      supportsTollEstimation: false,
      supportsLiveTraffic: false,
      maxWaypoints: 2,
    }
  }

  async calculateRoute(request: RouteRequest): Promise<RouteResponse> {
    validateRouteCoordinates(request)

    const waypoints = (request.waypoints ?? []).filter(
      (wp) =>
        Array.isArray(wp.coordinate) &&
        wp.coordinate.length === 2 &&
        Number.isFinite(wp.coordinate[0]) &&
        Number.isFinite(wp.coordinate[1]),
    )

    if (waypoints.length > 0) {
      return this.calculateMultiStopRoute(request, waypoints)
    }

    const originCoord = request.origin.coordinate
    const destCoord = request.destination.coordinate
    const maxRoutes =
      typeof request.alternatives === 'number' && request.alternatives >= 0
        ? Math.min(5, Math.max(1, request.alternatives + 1))
        : 4

    const solvedList = await this.solveSinglePair(
      originCoord,
      destCoord,
      request,
      maxRoutes,
    )

    const nowIso = new Date().toISOString()
    const [primary, ...alternatives] = solvedList
    const primaryResponse = toRouteResponse(primary!, nowIso)
    if (alternatives.length > 0) {
      primaryResponse.alternatives = alternatives.map((alt) =>
        toRouteResponse(alt, nowIso),
      )
    }

    return primaryResponse
  }

  private async calculateMultiStopRoute(
    request: RouteRequest,
    waypoints: NonNullable<RouteRequest['waypoints']>,
  ): Promise<RouteResponse> {
    const stops = [
      request.origin,
      ...waypoints,
      request.destination,
    ]
    const mergedCoords: [number, number][] = []
    const mergedInstructions: RouteResponse['instructions'] = []
    const mergedFlyovers: NonNullable<RouteResponse['flyoverAdvisories']> = []
    const viaParts: string[] = []
    let totalDist = 0
    let totalDuration = 0
    let lastSolved: SolvedNativeRoute | null = null

    for (let legIdx = 0; legIdx < stops.length - 1; legIdx++) {
      const from = stops[legIdx]!
      const to = stops[legIdx + 1]!
      const legSolved = (
        await this.solveSinglePair(from.coordinate, to.coordinate, request, 1)
      )[0]!
      lastSolved = legSolved
      for (const adv of legSolved.flyoverAdvisories ?? []) {
        mergedFlyovers.push({
          ...adv,
          id: `leg${legIdx}-${adv.id}`,
          entryDistanceMeters: Math.round(totalDist + adv.entryDistanceMeters),
        })
      }
      totalDist += legSolved.distanceMeters
      totalDuration += legSolved.durationSeconds
      if (legSolved.viaSummary) {
        viaParts.push(legSolved.viaSummary)
      }

      for (let i = 0; i < legSolved.coordinates.length; i++) {
        const pt = legSolved.coordinates[i]!
        const tail = mergedCoords[mergedCoords.length - 1]
        if (!tail || tail[0] !== pt[0] || tail[1] !== pt[1]) {
          mergedCoords.push(pt)
        }
      }

      const instOffset = mergedInstructions.length
      for (let j = 0; j < legSolved.instructions.length; j++) {
        const step = legSolved.instructions[j]!
        const isWaypointStop =
          legIdx < stops.length - 2 &&
          j === legSolved.instructions.length - 1
        mergedInstructions.push({
          ...step,
          index: instOffset + j,
          text: isWaypointStop
            ? `Pit Stop: Arrive at ${to.name || 'Roadside Stop'}`
            : step.text,
        })
      }
    }

    const combined: SolvedNativeRoute = {
      coordinates: mergedCoords,
      distanceMeters: totalDist,
      durationSeconds: totalDuration,
      instructions: mergedInstructions,
      flyoverAdvisories: mergedFlyovers,
      summaryLabel: 'Via Pit Stop',
      viaSummary: Array.from(new Set(viaParts)).slice(0, 2).join(' · ') || 'Pit Stop Route',
      appliedPreferences: lastSolved!.appliedPreferences,
      tollInfo: lastSolved!.tollInfo,
      internalEdges: [],
      warnings: [],
    }

    return toRouteResponse(combined, new Date().toISOString())
  }

  private async solveSinglePair(
    originCoord: [number, number],
    destCoord: [number, number],
    request: RouteRequest,
    maxRoutes: number,
  ): Promise<SolvedNativeRoute[]> {
    const { zoom, tiles: tileCoords } = selectCorridorTiles(
      originCoord,
      destCoord,
    )

    const batchSize = process.env.RENDER === 'true' ? 6 : 10
    let solvedList: SolvedNativeRoute[]
    {
      let graph
      try {
        graph = await buildRoadGraphStreaming(
          zoom,
          tileCoords,
          (batch) => this.tileStore.loadTiles(batch),
          { batchSize },
        )
      } catch (error) {
        throw new UpstreamRoutingException({
          code: 'ROUTING_PROVIDER_UNAVAILABLE',
          message:
            error instanceof Error
              ? `Open road geometry tiles unavailable: ${error.message}`
              : 'Unable to load open road geometry tiles right now.',
          statusCode: HttpStatus.SERVICE_UNAVAILABLE,
          provider: this.getProviderName(),
        })
      }

      if (!graph) {
        throw new NoRouteFoundException(
          this.getProviderName(),
          'No mapped road network tiles exist near the selected locations.',
        )
      }

      solvedList = solveMultiRoutesOnGraph(
        graph,
        originCoord,
        destCoord,
        request.vehicleCategory,
        {
          mode: request.preferenceMode,
          timeVsDistanceBias: request.timeVsDistanceBias,
          avoidTolls: request.avoidTolls,
          avoidHighways: request.avoidHighways,
        },
        maxRoutes,
      )
    }

    if (solvedList.length === 0 || solvedList[0]!.coordinates.length < 2) {
      throw new NoRouteFoundException(
        this.getProviderName(),
        `No connected drivable road route found for "${request.vehicleCategory}" between the selected coordinates.`,
      )
    }

    // Stage 2: Refine coarse corridors onto exact OpenFreeMap z14/z12 road geometry
    // On low-RAM Render 512MB containers, skip secondary dense refinement graph to stay well under the cgroup memory limit
    const skipStage2ForMemory = process.env.RENDER === 'true'
    if (zoom < 14 && !skipStage2ForMemory) {
      try {
        const straightMeters = haversineMeters(
          originCoord[0],
          originCoord[1],
          destCoord[0],
          destCoord[1],
        )
        const targetZoom: 12 | 14 = straightMeters <= 95_000 ? 14 : 12
        const maxRefineTiles =
          process.env.RENDER === 'true'
            ? 18
            : targetZoom === 14
              ? 44
              : 44
        const { tiles: refineCoords, endpointTileSet } =
          collectRefinementTilesForRoutes(
            solvedList.map((r) => r.coordinates),
            originCoord,
            destCoord,
            targetZoom,
            maxRefineTiles,
          )
        const refinedGraph = await buildRoadGraphStreaming(
          targetZoom,
          refineCoords,
          (batch) => this.tileStore.loadTiles(batch),
          {
            batchSize,
            transformTile: (tile) =>
              filterSingleRefinementTileToArterials(
                tile,
                endpointTileSet,
                straightMeters <= 12_000,
              ),
          },
        )
        if (refinedGraph) {
          solvedList = refineRoutesOnHighResGraph(
            refinedGraph,
            solvedList,
            originCoord,
            destCoord,
            request.vehicleCategory,
          )
        }
      } catch {
        // Keep verified coarse routes cleanly if high-resolution tile refinement hits transient CDN error.
      }
    }

    if (process.env.RENDER === 'true' || process.env.NODE_ENV === 'production') {
      clearSharedTileMemoryCache()
    }

    return solvedList
  }
}
