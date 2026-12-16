import { randomUUID } from 'node:crypto'
import { HttpStatus, Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type {
  LngLatCoordinate,
  RouteInstruction,
  RouteRequest,
  RouteResponse,
  RoutingCapabilities,
  VehicleCategory,
} from '@raasta/shared-types'
import {
  NoRouteFoundException,
  ProviderNotConfiguredException,
  UnsupportedVehicleProfileException,
  UpstreamRoutingException,
} from '../../common/exceptions/domain.exceptions'
import {
  fetchRoutingJson,
  validateRouteCoordinates,
} from './http-routing-client'
import { decodeEncodedPolyline } from './polyline-decoder'
import type { RoutingProvider } from './routing-provider.interface'

/**
 * Standard GraphHopper hosted profiles guarantee Car and Bicycle only;
 * motorcycle/truck/bus require specialized commercial plans and must never
 * silently downgrade to Car.
 */
const GRAPHHOPPER_SUPPORTED_VEHICLES: VehicleCategory[] = ['car', 'bicycle']
const GRAPHHOPPER_DEFAULT_BASE_URL = 'https://graphhopper.com/api/1'

interface GraphHopperInstruction {
  text?: string
  street_name?: string
  distance?: number
  time?: number
  interval?: [number, number]
}

interface GraphHopperPath {
  distance?: number
  time?: number
  points_encoded?: boolean
  points?:
    | string
    | {
        type?: string
        coordinates?: LngLatCoordinate[]
      }
  instructions?: GraphHopperInstruction[]
}

export interface GraphHopperApiResponse {
  paths?: GraphHopperPath[]
  message?: string
}

export function buildGraphHopperRouteUrl(
  baseUrl: string,
  apiKey: string,
  request: RouteRequest,
): string {
  const normalizedBase = (baseUrl || GRAPHHOPPER_DEFAULT_BASE_URL).replace(
    /\/+$/,
    '',
  )
  const url = new URL(`${normalizedBase}/route`)
  const [oLng, oLat] = request.origin.coordinate
  const [dLng, dLat] = request.destination.coordinate

  url.searchParams.append('point', `${oLat},${oLng}`)
  url.searchParams.append('point', `${dLat},${dLng}`)
  url.searchParams.set(
    'profile',
    request.vehicleCategory === 'bicycle' ? 'bike' : 'car',
  )
  url.searchParams.set('points_encoded', 'false')
  url.searchParams.set('instructions', 'true')
  url.searchParams.set('locale', 'en')
  url.searchParams.set('key', apiKey)
  return url.toString()
}

export function normalizeGraphHopperRouteResponse(
  payload: GraphHopperApiResponse,
): RouteResponse {
  if (!Array.isArray(payload.paths) || payload.paths.length === 0) {
    throw new NoRouteFoundException(
      'graphhopper',
      payload.message ||
        'GraphHopper could not find a road route between the selected locations.',
    )
  }

  const primary = payload.paths[0]!
  let coordinates: LngLatCoordinate[] = []

  if (typeof primary.points === 'string') {
    try {
      coordinates = decodeEncodedPolyline(primary.points, 5)
    } catch {
      throw new UpstreamRoutingException({
        code: 'ROUTING_MALFORMED_RESPONSE',
        message: 'Failed to decode GraphHopper polyline geometry.',
        statusCode: HttpStatus.BAD_GATEWAY,
        provider: 'graphhopper',
      })
    }
  } else if (
    primary.points &&
    Array.isArray(primary.points.coordinates) &&
    primary.points.coordinates.length >= 2
  ) {
    coordinates = primary.points.coordinates.map((pt) => [pt[0], pt[1]])
  } else {
    throw new UpstreamRoutingException({
      code: 'ROUTING_MALFORMED_RESPONSE',
      message: 'GraphHopper response did not contain valid LineString geometry.',
      statusCode: HttpStatus.BAD_GATEWAY,
      provider: 'graphhopper',
    })
  }

  if (
    coordinates.length < 2 ||
    typeof primary.distance !== 'number' ||
    !Number.isFinite(primary.distance) ||
    typeof primary.time !== 'number' ||
    !Number.isFinite(primary.time)
  ) {
    throw new UpstreamRoutingException({
      code: 'ROUTING_MALFORMED_RESPONSE',
      message: 'GraphHopper response is missing valid distance, duration, or coordinates.',
      statusCode: HttpStatus.BAD_GATEWAY,
      provider: 'graphhopper',
    })
  }

  const instructions: RouteInstruction[] = []
  if (Array.isArray(primary.instructions)) {
    for (const item of primary.instructions) {
      if (typeof item.text !== 'string' || item.text.trim().length === 0) {
        continue
      }
      const startIdx =
        Array.isArray(item.interval) &&
        typeof item.interval[0] === 'number' &&
        item.interval[0] >= 0 &&
        item.interval[0] < coordinates.length
          ? item.interval[0]
          : 0

      instructions.push({
        index: instructions.length,
        text: item.text.trim(),
        roadName: item.street_name?.trim() || undefined,
        distanceMeters:
          typeof item.distance === 'number' && Number.isFinite(item.distance)
            ? Math.round(item.distance)
            : 0,
        durationSeconds:
          typeof item.time === 'number' && Number.isFinite(item.time)
            ? Math.round(item.time / 1000)
            : 0,
        coordinate: coordinates[startIdx]!,
      })
    }
  }

  const nowIso = new Date().toISOString()

  return {
    routeId: `gh-${randomUUID()}`,
    provider: 'graphhopper',
    geometry: {
      type: 'LineString',
      coordinates,
    },
    distanceMeters: Math.round(primary.distance),
    durationSeconds: Math.round(primary.time / 1000),
    estimatedArrival: null,
    estimatedArrivalTime: null,
    instructions,
    segments: [],
    tollInfo: null,
    warnings: [],
    metadata: {
      provider: 'graphhopper',
      source: 'GraphHopper Directions API',
      dataSource: 'GraphHopper Directions API',
      confidence: null,
      confidenceScore: null,
      durationIsTrafficAdjusted: false,
      generatedAt: nowIso,
    },
  }
}

@Injectable()
export class GraphHopperRoutingProvider implements RoutingProvider {
  constructor(private readonly configService: ConfigService) {}

  getProviderName(): string {
    return 'graphhopper'
  }

  isConfigured(): boolean {
    return Boolean(
      this.configService.get<string>('providers.graphHopperApiKey'),
    )
  }

  getCapabilities(): RoutingCapabilities {
    return {
      providerId: 'graphhopper',
      displayName: 'GraphHopper Directions API',
      supportedVehicleCategories: [...GRAPHHOPPER_SUPPORTED_VEHICLES],
      supportsAlternativeRoutes: true,
      supportsTruckRestrictions: false,
      supportsMotorcycles: false,
      supportsTollEstimation: false,
      supportsLiveTraffic: false,
      maxWaypoints: 50,
    }
  }

  async calculateRoute(request: RouteRequest): Promise<RouteResponse> {
    if (!this.isConfigured()) {
      throw new ProviderNotConfiguredException(
        this.getProviderName(),
        'GRAPHHOPPER_API_KEY is missing on the backend server. Configure GRAPHHOPPER_API_KEY in apps/api/.env to use GraphHopper routing.',
      )
    }

    if (!GRAPHHOPPER_SUPPORTED_VEHICLES.includes(request.vehicleCategory)) {
      throw new UnsupportedVehicleProfileException(
        request.vehicleCategory,
        this.getProviderName(),
        GRAPHHOPPER_SUPPORTED_VEHICLES,
      )
    }

    validateRouteCoordinates(request)

    const apiKey =
      this.configService.get<string>('providers.graphHopperApiKey')!
    const baseUrl =
      this.configService.get<string>('providers.graphHopperBaseUrl') ||
      GRAPHHOPPER_DEFAULT_BASE_URL
    const requestUrl = buildGraphHopperRouteUrl(baseUrl, apiKey, request)

    const rawResponse = await fetchRoutingJson<GraphHopperApiResponse>({
      provider: this.getProviderName(),
      url: requestUrl,
      method: 'GET',
      timeoutMs: 12_000,
    })

    return normalizeGraphHopperRouteResponse(rawResponse)
  }
}
