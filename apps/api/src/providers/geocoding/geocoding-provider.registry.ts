import { Injectable } from '@nestjs/common'
import type { BackendGeocodingStatus } from '@raasta/shared-types'
import { MapTilerServerGeocodingProvider } from './maptiler-server-geocoding.provider'
import type { ServerGeocodingProvider } from './geocoding-provider.interface'

@Injectable()
export class GeocodingProviderRegistry {
  private readonly primaryProvider: ServerGeocodingProvider

  constructor(mapTilerServerProvider: MapTilerServerGeocodingProvider) {
    this.primaryProvider = mapTilerServerProvider
  }

  getPrimaryProvider(): ServerGeocodingProvider {
    return this.primaryProvider
  }

  getStatus(): BackendGeocodingStatus {
    const isConfigured = this.primaryProvider.isConfigured()
    return {
      providerId: this.primaryProvider.getProviderId(),
      displayName: this.primaryProvider.getDisplayName(),
      isConfigured,
      migrationMode: isConfigured ? 'backend_ready' : 'client_direct_step05',
    }
  }
}
