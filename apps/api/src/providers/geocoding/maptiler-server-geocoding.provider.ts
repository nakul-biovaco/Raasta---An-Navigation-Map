import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { SharedPlaceResult } from '@raasta/shared-types'
import { ProviderNotConfiguredException } from '../../common/exceptions/domain.exceptions'
import type {
  BackendGeocodingSearchOptions,
  ServerGeocodingProvider,
} from './geocoding-provider.interface'

@Injectable()
export class MapTilerServerGeocodingProvider implements ServerGeocodingProvider {
  constructor(private readonly configService: ConfigService) {}

  getProviderId(): string {
    return 'maptiler'
  }

  getDisplayName(): string {
    return 'MapTiler Server Geocoding Proxy'
  }

  isConfigured(): boolean {
    return Boolean(this.configService.get<string>('providers.mapTilerApiKey'))
  }

  async searchPlaces(
    _query: string,
    _options?: BackendGeocodingSearchOptions,
  ): Promise<SharedPlaceResult[]> {
    if (!this.isConfigured()) {
      throw new ProviderNotConfiguredException(
        this.getProviderId(),
        'Server-side MAPTILER_API_KEY is not configured. Step 05 uses the direct frontend geocoder; configure MAPTILER_API_KEY to migrate requests through the backend.',
      )
    }

    throw new ProviderNotConfiguredException(
      this.getProviderId(),
      'Backend-proxied MapTiler search migration unlocks cleanly in an upcoming step without modifying frontend contracts.',
    )
  }
}
