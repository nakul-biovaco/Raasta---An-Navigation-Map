import type { SharedPlaceResult } from '@raasta/shared-types'

export interface BackendGeocodingSearchOptions {
  countryCode?: string
  language?: string
  limit?: number
  proximity?: [number, number]
}

export interface ServerGeocodingProvider {
  getProviderId(): string
  getDisplayName(): string
  isConfigured(): boolean
  searchPlaces(
    query: string,
    options?: BackendGeocodingSearchOptions,
  ): Promise<SharedPlaceResult[]>
}
