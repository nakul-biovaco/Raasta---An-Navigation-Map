import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { RoutingProviderStatus } from '@raasta/shared-types'
import { ProviderNotConfiguredException } from '../../common/exceptions/domain.exceptions'
import { GraphHopperRoutingProvider } from './graphhopper-routing.provider'
import { HereRoutingProvider } from './here-routing.provider'
import { RaastaNativeRoutingProvider } from './raasta-native-routing.provider'
import type { RoutingProvider } from './routing-provider.interface'
import { ValhallaRoutingProvider } from './valhalla-routing.provider'

@Injectable()
export class RoutingProviderRegistry {
  private readonly providers = new Map<string, RoutingProvider>()

  constructor(
    private readonly configService: ConfigService,
    raastaNativeProvider: RaastaNativeRoutingProvider,
    hereProvider: HereRoutingProvider,
    graphHopperProvider: GraphHopperRoutingProvider,
    valhallaProvider: ValhallaRoutingProvider,
  ) {
    this.register(raastaNativeProvider)
    this.register(hereProvider)
    this.register(graphHopperProvider)
    this.register(valhallaProvider)
  }

  register(provider: RoutingProvider): void {
    this.providers.set(provider.getProviderName().toLowerCase(), provider)
  }

  getPrimaryProviderId(): string {
    return (
      this.configService.get<string>('providers.routingPrimary') ??
      'raasta-engine'
    ).toLowerCase()
  }

  getFallbackOrder(): string[] {
    return (
      this.configService.get<string[]>('providers.routingFallbackOrder') ?? [
        'raasta-engine',
        'here',
        'graphhopper',
        'valhalla',
      ]
    )
  }

  getProvider(providerName?: string): RoutingProvider {
    const key = (providerName ?? this.getPrimaryProviderId()).toLowerCase()
    const match = this.providers.get(key)
    if (!match) {
      throw new ProviderNotConfiguredException(
        key,
        `Routing provider "${key}" is not registered.`,
      )
    }
    return match
  }

  resolveActiveChain(preferredProvider?: string): RoutingProvider[] {
    const orderedIds = Array.from(
      new Set([
        ...(preferredProvider ? [preferredProvider.toLowerCase()] : []),
        this.getPrimaryProviderId(),
        ...this.getFallbackOrder(),
      ]),
    )

    const chain: RoutingProvider[] = []
    for (const id of orderedIds) {
      const candidate = this.providers.get(id)
      if (candidate) {
        chain.push(candidate)
      }
    }
    return chain
  }

  listProviderStatuses(): RoutingProviderStatus[] {
    const primaryId = this.getPrimaryProviderId()
    return Array.from(this.providers.values()).map((provider) => ({
      providerId: provider.getProviderName(),
      displayName: provider.getCapabilities().displayName,
      isConfigured: provider.isConfigured(),
      isPrimary: provider.getProviderName().toLowerCase() === primaryId,
      capabilities: provider.getCapabilities(),
    }))
  }
}
