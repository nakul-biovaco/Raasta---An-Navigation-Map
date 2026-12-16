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
import {
  decodeEncodedPolyline,
  mergeLineStringCoordinates,
} from './polyline-decoder'
import type { RoutingProvider } from './routing-provider.interface'

const VALHALLA_SUPPORTED_VEHICLES: VehicleCategory[] = [
  'car',
  'motorcycle',
  'truck',
  'bus',
  'bicycle',
]

interface ValhallaManeuver {
  instruction?: string
  street_names?: string[]
  length?: number
  time?: number
  begin_shape_index?: number
}

interface ValhallaLeg {
  shape?: string
  maneuvers?: ValhallaManeuver[]
}

export interface ValhallaApiResponse {
  id?: string
  trip?: {
    summary?: {
      length?: number
      time?: number
    }
    legs?: ValhallaLeg[]
  }
  error?: string
}

export function mapVehicleToValhallaCosting(
  category: VehicleCategory,
): string {
  switch (category) {
    case 'car':
      return 'auto'
    case 'motorcycle':
      return 'motorcycle'
    case 'truck':
      return 'truck'
    case 'bus':
      return 'bus'
    case 'bicycle':
      return 'bicycle'
    default:
      throw new UnsupportedVehicleProfileException(
        category,
        'valhalla',
        VALHALLA_SUPPORTED_VEHICLES,
      )
  }
}

export function normalizeValhallaRouteResponse(
  payload: ValhallaApiResponse,
): RouteResponse {
  const trip = payload.trip
  const legs = Array.isArray(trip?.legs) ? trip.legs : []

  if (!trip || legs.length === 0) {
    throw new NoRouteFoundException(
      'valhalla',
      payload.error ||
        'Valhalla could not find a drivable road route between the selected locations.',
    )
  }

  const summary = trip.summary
  if (
    !summary ||
    typeof summary.length !== 'number' ||
    !Number.isFinite(summary.length) ||
    typeof summary.time !== 'number' ||
    !Number.isFinite(summary.time)
  ) {
    throw new UpstreamRoutingException({
      code: 'ROUTING_MALFORMED_RESPONSE',
      message: 'Valhalla response is missing valid trip summary metrics.',
      statusCode: HttpStatus.BAD_GATEWAY,
      provider: 'valhalla',
    })
  }

  const decodedLegs: LngLatCoordinate[][] = []
  const instructions: RouteInstruction[] = []

  for (const leg of legs) {
    if (typeof leg.shape !== 'string' || leg.shape.trim().length === 0) {
      throw new UpstreamRoutingException({
        code: 'ROUTING_MALFORMED_RESPONSE',
        message: 'Valhalla route leg is missing encoded polyline6 shape.',
        statusCode: HttpStatus.BAD_GATEWAY,
        provider: 'valhalla',
      })
    }

    let legCoords: LngLatCoordinate[]
    try {
      legCoords = decodeEncodedPolyline(leg.shape, 6)
    } catch {
      throw new UpstreamRoutingException({
        code: 'ROUTING_MALFORMED_RESPONSE',
        message: 'Failed to decode Valhalla polyline6 route geometry.',
        statusCode: HttpStatus.BAD_GATEWAY,
        provider: 'valhalla',
      })
    }

    if (legCoords.length < 2) {
      throw new UpstreamRoutingException({
        code: 'ROUTING_MALFORMED_RESPONSE',
        message: 'Valhalla returned insufficient geometry coordinates.',
        statusCode: HttpStatus.BAD_GATEWAY,
        provider: 'valhalla',
      })
    }

    decodedLegs.push(legCoords)

    if (Array.isArray(leg.maneuvers)) {
      for (const maneuver of leg.maneuvers) {
        if (
          typeof maneuver.instruction !== 'string' ||
          maneuver.instruction.trim().length === 0
        ) {
          continue
        }
        const shapeIdx =
          typeof maneuver.begin_shape_index === 'number' &&
          Number.isInteger(maneuver.begin_shape_index) &&
          maneuver.begin_shape_index >= 0 &&
          maneuver.begin_shape_index < legCoords.length
            ? maneuver.begin_shape_index
            : 0

        instructions.push({
          index: instructions.length,
          text: maneuver.instruction.trim(),
          roadName: maneuver.street_names?.[0],
          distanceMeters:
            typeof maneuver.length === 'number' &&
            Number.isFinite(maneuver.length)
              ? Math.round(maneuver.length * 1000)
              : 0,
          durationSeconds:
            typeof maneuver.time === 'number' && Number.isFinite(maneuver.time)
              ? Math.round(maneuver.time)
              : 0,
          coordinate: legCoords[shapeIdx]!,
        })
      }
    }
  }

  const coordinates = mergeLineStringCoordinates(decodedLegs)
  const nowIso = new Date().toISOString()

  return {
    routeId: payload.id || `valhalla-${randomUUID()}`,
    provider: 'valhalla',
    geometry: {
      type: 'LineString',
      coordinates,
    },
    // Valhalla returns summary.length in kilometers when units="kilometers".
    distanceMeters: Math.round(summary.length * 1000),
    durationSeconds: Math.round(summary.time),
    estimatedArrival: null,
    estimatedArrivalTime: null,
    instructions,
    segments: [],
    tollInfo: null,
    warnings: [],
    metadata: {
      provider: 'valhalla',
      source: 'Valhalla Routing Engine',
      dataSource: 'Valhalla Routing Engine',
      confidence: null,
      confidenceScore: null,
      durationIsTrafficAdjusted: false,
      generatedAt: nowIso,
    },
  }
}

@Injectable()
export class ValhallaRoutingProvider implements RoutingProvider {
  constructor(private readonly configService: ConfigService) {}

  getProviderName(): string {
    return 'valhalla'
  }

  isConfigured(): boolean {
    return Boolean(this.configService.get<string>('providers.valhallaBaseUrl'))
  }

  getCapabilities(): RoutingCapabilities {
    return {
      providerId: 'valhalla',
      displayName: 'Valhalla Routing Engine',
      supportedVehicleCategories: [...VALHALLA_SUPPORTED_VEHICLES],
      supportsAlternativeRoutes: true,
      supportsTruckRestrictions: true,
      supportsMotorcycles: true,
      supportsTollEstimation: true,
      supportsLiveTraffic: false,
      maxWaypoints: 50,
    }
  }

  async calculateRoute(request: RouteRequest): Promise<RouteResponse> {
    if (!this.isConfigured()) {
      throw new ProviderNotConfiguredException(
        this.getProviderName(),
        'VALHALLA_BASE_URL is missing on the backend server. Configure a self-hosted Valhalla endpoint to use Valhalla routing.',
      )
    }

    const costing = mapVehicleToValhallaCosting(request.vehicleCategory)
    validateRouteCoordinates(request)

    const baseUrl = this.configService
      .get<string>('providers.valhallaBaseUrl')!
      .replace(/\/+$/, '')

    const [oLng, oLat] = request.origin.coordinate
    const [dLng, dLat] = request.destination.coordinate

    const rawResponse = await fetchRoutingJson<ValhallaApiResponse>({
      provider: this.getProviderName(),
      url: `${baseUrl}/route`,
      method: 'POST',
      body: {
        locations: [
          { lon: oLng, lat: oLat },
          { lon: dLng, lat: dLat },
        ],
        costing,
        units: 'kilometers',
        language: 'en-US',
      },
      timeoutMs: 12_000,
    })

    return normalizeValhallaRouteResponse(rawResponse)
  }
}
