import { Injectable } from '@nestjs/common'
import type {
  RouteRequest,
  RouteResponse,
  RoutingProviderStatus,
} from '@raasta/shared-types'
import { UnsupportedVehicleProfileException } from '../../common/exceptions/domain.exceptions'
import { validateRouteCoordinates } from '../../providers/routing/http-routing-client'
import { RoutingProviderRegistry } from '../../providers/routing/routing-provider.registry'

@Injectable()
export class RoutingService {
  constructor(private readonly registry: RoutingProviderRegistry) {}

  getProviderOverview(): {
    primaryProvider: string
    fallbackOrder: string[]
    providers: RoutingProviderStatus[]
  } {
    return {
      primaryProvider: this.registry.getPrimaryProviderId(),
      fallbackOrder: this.registry.getFallbackOrder(),
      providers: this.registry.listProviderStatuses(),
    }
  }

  async calculateRoute(request: RouteRequest): Promise<RouteResponse> {
    validateRouteCoordinates(request)

    if (request.preferredProvider) {
      const explicitProvider = this.registry.getProvider(
        request.preferredProvider,
      )
      return explicitProvider.calculateRoute(request)
    }

    const chain = this.registry.resolveActiveChain()
    const configuredProviders = chain.filter((provider) =>
      provider.isConfigured(),
    )

    if (configuredProviders.length === 0) {
      const primary = chain[0]
      const anySupportsVehicle = chain.some((provider) =>
        provider
          .getCapabilities()
          .supportedVehicleCategories.includes(request.vehicleCategory),
      )

      if (!anySupportsVehicle && primary) {
        throw new UnsupportedVehicleProfileException(
          request.vehicleCategory,
          primary.getProviderName(),
          primary.getCapabilities().supportedVehicleCategories,
        )
      }

      return primary.calculateRoute(request)
    }

    const compatibleConfigured = configuredProviders.find((provider) =>
      provider
        .getCapabilities()
        .supportedVehicleCategories.includes(request.vehicleCategory),
    )

    if (!compatibleConfigured) {
      const primaryConfigured = configuredProviders[0]!
      throw new UnsupportedVehicleProfileException(
        request.vehicleCategory,
        primaryConfigured.getProviderName(),
        primaryConfigured.getCapabilities().supportedVehicleCategories,
      )
    }

    return compatibleConfigured.calculateRoute(request)
  }
}
