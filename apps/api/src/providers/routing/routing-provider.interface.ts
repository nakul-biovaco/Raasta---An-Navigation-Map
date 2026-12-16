import type {
  RouteRequest,
  RouteResponse,
  RoutingCapabilities,
} from '@raasta/shared-types'

export interface RoutingProvider {
  getProviderName(): string
  isConfigured(): boolean
  getCapabilities(): RoutingCapabilities
  calculateRoute(request: RouteRequest): Promise<RouteResponse>
}
