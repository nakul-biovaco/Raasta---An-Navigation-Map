import { Injectable } from '@nestjs/common'
import type {
  BackendGeocodingStatus,
  SharedPlaceResult,
} from '@raasta/shared-types'
import { GeocodingProviderRegistry } from '../../providers/geocoding/geocoding-provider.registry'

@Injectable()
export class GeocodingService {
  constructor(private readonly registry: GeocodingProviderRegistry) {}

  getStatus(): BackendGeocodingStatus {
    return this.registry.getStatus()
  }

  searchPlaces(query: string, limit?: number): Promise<SharedPlaceResult[]> {
    const provider = this.registry.getPrimaryProvider()
    return provider.searchPlaces(query, {
      countryCode: 'in',
      language: 'en',
      limit,
    })
  }
}
