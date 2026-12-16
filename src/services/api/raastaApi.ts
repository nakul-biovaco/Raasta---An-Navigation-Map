import type {
  ApiHealthStatus,
  ApiReadinessStatus,
  BackendGeocodingStatus,
  BackendMapProviderSummary,
  CalculateRoutePayload,
  CorridorPoiRequestPayload,
  CorridorPoiResponse,
  CorridorTrafficRequestPayload,
  CorridorTrafficResponse,
  RouteResponse,
  RoutingProviderStatus,
  VehicleProfile,
} from '@raasta/shared-types'
import {
  BackendApiError,
  getApiBaseUrl,
  isLocalDevelopmentHost,
  requestBackendApi,
} from './apiClient'

export interface RoutingProviderOverviewResponse {
  primaryProvider: string
  fallbackOrder: string[]
  providers: RoutingProviderStatus[]
}

export function fetchApiHealth(signal?: AbortSignal): Promise<ApiHealthStatus> {
  return requestBackendApi<ApiHealthStatus>('/health', { signal })
}

export function fetchApiReadiness(
  signal?: AbortSignal,
): Promise<ApiReadinessStatus> {
  return requestBackendApi<ApiReadinessStatus>('/health/ready', { signal })
}

export function fetchRoutingProviders(
  signal?: AbortSignal,
): Promise<RoutingProviderOverviewResponse> {
  return requestBackendApi<RoutingProviderOverviewResponse>(
    '/routing/providers',
    { signal },
  )
}

export function fetchVehicleProfiles(
  signal?: AbortSignal,
): Promise<VehicleProfile[]> {
  return requestBackendApi<VehicleProfile[]>('/vehicles/profiles', { signal })
}

export function fetchGeocodingStatus(
  signal?: AbortSignal,
): Promise<BackendGeocodingStatus> {
  return requestBackendApi<BackendGeocodingStatus>('/geocoding/status', {
    signal,
  })
}

export function fetchMapProviders(
  signal?: AbortSignal,
): Promise<BackendMapProviderSummary[]> {
  return requestBackendApi<BackendMapProviderSummary[]>('/maps/providers', {
    signal,
  })
}

export function calculateRoadRoute(
  payload: CalculateRoutePayload,
  signal?: AbortSignal,
): Promise<RouteResponse> {
  return requestBackendApi<RouteResponse>('/routes', {
    method: 'POST',
    body: payload,
    signal,
    timeoutMs: 18000,
  })
}

export function fetchCorridorPois(
  payload: CorridorPoiRequestPayload,
  signal?: AbortSignal,
): Promise<CorridorPoiResponse> {
  return requestBackendApi<CorridorPoiResponse>('/routes/pois', {
    method: 'POST',
    body: payload,
    signal,
    timeoutMs: 12000,
  })
}

export function fetchCorridorTraffic(
  payload: CorridorTrafficRequestPayload,
  signal?: AbortSignal,
): Promise<CorridorTrafficResponse> {
  return requestBackendApi<CorridorTrafficResponse>('/routes/traffic', {
    method: 'POST',
    body: payload,
    signal,
    timeoutMs: 8000,
  })
}

export function formatRoutingErrorMessage(error: unknown): string {
  if (!(error instanceof BackendApiError)) {
    return error instanceof Error
      ? error.message
      : 'Unable to calculate route right now. Please try again.'
  }

  switch (error.code) {
    case 'PROVIDER_NOT_CONFIGURED':
      return 'Routing API credentials are missing on the backend server. Configure HERE_API_KEY in apps/api/.env to calculate live road routes.'
    case 'NO_ROUTE_FOUND':
      return error.message || 'No drivable road route was found between these locations.'
    case 'UNSUPPORTED_VEHICLE_PROFILE':
      return error.message
    case 'INVALID_ROUTE_REQUEST':
    case 'VALIDATION_ERROR':
      return error.validationErrors?.[0] ?? error.message
    case 'ROUTING_RATE_LIMIT':
    case 'RATE_LIMIT_EXCEEDED':
      return error.message || 'Routing rate limit reached. Wait a moment and retry.'
    case 'ROUTING_PROVIDER_TIMEOUT':
    case 'REQUEST_TIMEOUT':
      return 'Route calculation timed out while contacting the routing service. Please try again.'
    case 'BACKEND_UNREACHABLE':
      return isLocalDevelopmentHost()
        ? 'Cannot reach the RaastaAI backend server locally. Start apps/api on port 4000 and retry.'
        : `Cannot reach the RaastaAI routing backend (${getApiBaseUrl()}). Deploy apps/api and set VITE_API_BASE_URL on your frontend host, or deploy full-stack using render.yaml / Dockerfile.`
    case 'ROUTING_PROVIDER_AUTH_ERROR':
      return 'Backend routing credentials were rejected by the provider. Verify server configuration.'
    case 'ROUTING_PROVIDER_UNAVAILABLE':
    case 'ROUTING_MALFORMED_RESPONSE':
      return error.message
    default:
      return error.message || 'Route calculation failed.'
  }
}
