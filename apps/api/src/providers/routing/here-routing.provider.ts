import { randomUUID } from 'node:crypto'
import { HttpStatus, Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type {
  LngLatCoordinate,
  RouteInstruction,
  RouteRequest,
  RouteResponse,
  RouteWarning,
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
  decodeHereFlexiblePolyline,
  mergeLineStringCoordinates,
} from './polyline-decoder'
import type { RoutingProvider } from './routing-provider.interface'

const HERE_SUPPORTED_VEHICLES: VehicleCategory[] = [
  'car',
  'motorcycle',
  'truck',
  'bus',
  'bicycle',
]

const HERE_DEFAULT_BASE_URL = 'https://router.hereapi.com/v8/routes'

interface HereAction {
  action?: string
  duration?: number
  length?: number
  instruction?: string
  offset?: number
  currentRoad?: {
    name?: Array<{ value?: string }>
  }
}

interface HereNotice {
  title?: string
  code?: string
  severity?: string
}

interface HereSection {
  id?: string
  polyline?: string
  summary?: {
    duration?: number
    length?: number
    baseDuration?: number
  }
  arrival?: {
    time?: string
  }
  actions?: HereAction[]
  notices?: HereNotice[]
}

export interface HereRoutesApiResponse {
  routes?: Array<{
    id?: string
    sections?: HereSection[]
  }>
  notices?: HereNotice[]
}

export function buildHereRouteRequestUrl(
  baseUrl: string,
  apiKey: string,
  request: RouteRequest,
): string {
  const url = new URL(baseUrl || HERE_DEFAULT_BASE_URL)
  const [oLng, oLat] = request.origin.coordinate
  const [dLng, dLat] = request.destination.coordinate

  url.searchParams.set('origin', `${oLat},${oLng}`)
  url.searchParams.set('destination', `${dLat},${dLng}`)
  url.searchParams.set('return', 'polyline,summary,actions,instructions')
  url.searchParams.set('lang', 'en-US')

  switch (request.vehicleCategory) {
    case 'car':
      url.searchParams.set('transportMode', 'car')
      break
    case 'motorcycle':
      // Per HERE Routing v8 docs: two-wheelers use scooter mode with highway access.
      url.searchParams.set('transportMode', 'scooter')
      url.searchParams.set('scooter[allowHighway]', 'true')
      break
    case 'truck':
      url.searchParams.set('transportMode', 'truck')
      break
    case 'bus':
      url.searchParams.set('transportMode', 'bus')
      break
    case 'bicycle':
      url.searchParams.set('transportMode', 'bicycle')
      break
    default:
      throw new UnsupportedVehicleProfileException(
        request.vehicleCategory,
        'here',
        HERE_SUPPORTED_VEHICLES,
      )
  }

  url.searchParams.set('apiKey', apiKey)
  return url.toString()
}

export function normalizeHereRouteResponse(
  payload: HereRoutesApiResponse,
  request: RouteRequest,
): RouteResponse {
  const topNotices = Array.isArray(payload.notices) ? payload.notices : []

  if (!Array.isArray(payload.routes) || payload.routes.length === 0) {
    const noticeMsg = topNotices
      .map((n) => n.title || n.code)
      .filter((msg): msg is string => Boolean(msg && msg.trim()))
      .join('; ')
    throw new NoRouteFoundException(
      'here',
      noticeMsg ||
        'HERE Routing API v8 could not find a road route between the selected origin and destination.',
    )
  }

  const primaryRoute = payload.routes[0]
  const sections = Array.isArray(primaryRoute?.sections)
    ? primaryRoute.sections
    : []

  if (sections.length === 0) {
    throw new UpstreamRoutingException({
      code: 'ROUTING_MALFORMED_RESPONSE',
      message: 'HERE Routing API returned a route without any sections.',
      statusCode: HttpStatus.BAD_GATEWAY,
      provider: 'here',
    })
  }

  const decodedSegments: LngLatCoordinate[][] = []
  const instructions: RouteInstruction[] = []
  const warnings: RouteWarning[] = []
  let totalDistanceMeters = 0
  let totalDurationSeconds = 0
  let durationIsTrafficAdjusted = false
  let estimatedArrival: string | null = null

  for (const notice of topNotices) {
    if (notice.title || notice.code) {
      warnings.push({
        code: notice.code ?? 'HERE_NOTICE',
        severity: mapHereSeverity(notice.severity),
        message: notice.title ?? `Provider notice (${notice.code})`,
      })
    }
  }

  for (const section of sections) {
    if (
      typeof section.polyline !== 'string' ||
      section.polyline.trim().length === 0
    ) {
      throw new UpstreamRoutingException({
        code: 'ROUTING_MALFORMED_RESPONSE',
        message: 'HERE Routing API response is missing route polyline geometry.',
        statusCode: HttpStatus.BAD_GATEWAY,
        provider: 'here',
      })
    }

    let sectionCoords: LngLatCoordinate[]
    try {
      sectionCoords = decodeHereFlexiblePolyline(section.polyline)
    } catch {
      throw new UpstreamRoutingException({
        code: 'ROUTING_MALFORMED_RESPONSE',
        message: 'Failed to decode HERE flexible polyline route geometry.',
        statusCode: HttpStatus.BAD_GATEWAY,
        provider: 'here',
      })
    }

    if (sectionCoords.length < 2) {
      throw new UpstreamRoutingException({
        code: 'ROUTING_MALFORMED_RESPONSE',
        message:
          'HERE Routing API returned insufficient geometry coordinates for a road route.',
        statusCode: HttpStatus.BAD_GATEWAY,
        provider: 'here',
      })
    }

    decodedSegments.push(sectionCoords)

    const summary = section.summary
    if (
      !summary ||
      typeof summary.length !== 'number' ||
      !Number.isFinite(summary.length) ||
      typeof summary.duration !== 'number' ||
      !Number.isFinite(summary.duration)
    ) {
      throw new UpstreamRoutingException({
        code: 'ROUTING_MALFORMED_RESPONSE',
        message:
          'HERE Routing API response is missing valid distance or duration totals.',
        statusCode: HttpStatus.BAD_GATEWAY,
        provider: 'here',
      })
    }

    totalDistanceMeters += Math.round(summary.length)
    totalDurationSeconds += Math.round(summary.duration)
    if (
      typeof summary.baseDuration === 'number' &&
      summary.baseDuration !== summary.duration
    ) {
      durationIsTrafficAdjusted = true
    }

    if (typeof section.arrival?.time === 'string') {
      estimatedArrival = section.arrival.time
    }

    if (Array.isArray(section.actions)) {
      for (const action of section.actions) {
        if (
          typeof action.instruction !== 'string' ||
          action.instruction.trim().length === 0
        ) {
          continue
        }
        const offsetIdx =
          typeof action.offset === 'number' &&
          Number.isInteger(action.offset) &&
          action.offset >= 0 &&
          action.offset < sectionCoords.length
            ? action.offset
            : 0

        const roadName = action.currentRoad?.name?.[0]?.value

        instructions.push({
          index: instructions.length,
          text: action.instruction.trim(),
          maneuverType: action.action,
          roadName,
          distanceMeters:
            typeof action.length === 'number' && Number.isFinite(action.length)
              ? Math.round(action.length)
              : 0,
          durationSeconds:
            typeof action.duration === 'number' &&
            Number.isFinite(action.duration)
              ? Math.round(action.duration)
              : 0,
          coordinate: sectionCoords[offsetIdx]!,
        })
      }
    }

    if (Array.isArray(section.notices)) {
      for (const notice of section.notices) {
        if (notice.title || notice.code) {
          warnings.push({
            code: notice.code ?? 'HERE_SECTION_NOTICE',
            severity: mapHereSeverity(notice.severity),
            message: notice.title ?? `Provider notice (${notice.code})`,
          })
        }
      }
    }
  }

  if (request.vehicleCategory === 'motorcycle') {
    warnings.push({
      code: 'HERE_MOTORCYCLE_SCOOTER_MODE',
      severity: 'info',
      message:
        'Motorcycle route calculated using HERE two-wheeler (scooter) transport profile with highway access enabled.',
    })
  }

  const coordinates = mergeLineStringCoordinates(decodedSegments)
  if (coordinates.length < 2) {
    throw new UpstreamRoutingException({
      code: 'ROUTING_MALFORMED_RESPONSE',
      message: 'Normalized route geometry has fewer than 2 coordinates.',
      statusCode: HttpStatus.BAD_GATEWAY,
      provider: 'here',
    })
  }

  const nowIso = new Date().toISOString()

  return {
    routeId: primaryRoute?.id || `here-${randomUUID()}`,
    provider: 'here',
    geometry: {
      type: 'LineString',
      coordinates,
    },
    distanceMeters: totalDistanceMeters,
    durationSeconds: totalDurationSeconds,
    estimatedArrival,
    estimatedArrivalTime: estimatedArrival,
    instructions,
    segments: [],
    tollInfo: null,
    warnings,
    metadata: {
      provider: 'here',
      source: 'HERE Routing API v8',
      dataSource: 'HERE Routing API v8',
      confidence: null,
      confidenceScore: null,
      durationIsTrafficAdjusted,
      generatedAt: nowIso,
    },
  }
}

function mapHereSeverity(
  severity: string | undefined,
): 'info' | 'warning' | 'critical' {
  if (severity === 'critical') return 'critical'
  if (severity === 'warning') return 'warning'
  return 'info'
}

@Injectable()
export class HereRoutingProvider implements RoutingProvider {
  constructor(private readonly configService: ConfigService) {}

  getProviderName(): string {
    return 'here'
  }

  isConfigured(): boolean {
    return Boolean(this.configService.get<string>('providers.hereApiKey'))
  }

  getCapabilities(): RoutingCapabilities {
    return {
      providerId: 'here',
      displayName: 'HERE Routing API v8',
      supportedVehicleCategories: [...HERE_SUPPORTED_VEHICLES],
      supportsAlternativeRoutes: true,
      supportsTruckRestrictions: true,
      supportsMotorcycles: true,
      supportsTollEstimation: true,
      supportsLiveTraffic: true,
      maxWaypoints: 150,
    }
  }

  async calculateRoute(request: RouteRequest): Promise<RouteResponse> {
    if (!this.isConfigured()) {
      throw new ProviderNotConfiguredException(
        this.getProviderName(),
        'HERE_API_KEY is missing on the backend server. Configure HERE_API_KEY in apps/api/.env to calculate real road routes.',
      )
    }

    if (!HERE_SUPPORTED_VEHICLES.includes(request.vehicleCategory)) {
      throw new UnsupportedVehicleProfileException(
        request.vehicleCategory,
        this.getProviderName(),
        HERE_SUPPORTED_VEHICLES,
      )
    }

    validateRouteCoordinates(request)

    const apiKey = this.configService.get<string>('providers.hereApiKey')!
    const baseUrl =
      this.configService.get<string>('providers.hereBaseUrl') ||
      HERE_DEFAULT_BASE_URL
    const requestUrl = buildHereRouteRequestUrl(baseUrl, apiKey, request)

    const rawResponse = await fetchRoutingJson<HereRoutesApiResponse>({
      provider: this.getProviderName(),
      url: requestUrl,
      method: 'GET',
      timeoutMs: 12_000,
    })

    return normalizeHereRouteResponse(rawResponse, request)
  }
}
