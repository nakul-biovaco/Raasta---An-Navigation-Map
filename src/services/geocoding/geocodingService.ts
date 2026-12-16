import { GEOCODING_CONFIG } from '../../config/geocoding'
import type { PlaceResult } from '../../types/place'
import type {
  GeocodingProvider,
  PlaceSearchOptions,
} from './GeocodingProvider'
import { MapTilerGeocodingProvider } from './MapTilerGeocodingProvider'

// Active provider behind adapter interface — swappable with HERE/Geoapify/backend proxy later.
let activeProvider: GeocodingProvider = new MapTilerGeocodingProvider()

export function getGeocodingProviderStatus(): {
  providerId: string
  displayName: string
  isConfigured: boolean
  configurationNotice: string | null
} {
  return {
    providerId: activeProvider.id,
    displayName: activeProvider.displayName,
    isConfigured: activeProvider.isConfigured,
    configurationNotice: activeProvider.configurationNotice,
  }
}

export function setGeocodingProvider(provider: GeocodingProvider): void {
  activeProvider = provider
}

export function peekCachedIndiaPlaces(
  query: string,
  options: Omit<PlaceSearchOptions, 'countryCode' | 'language'> = {},
): PlaceResult[] | null {
  if (activeProvider instanceof MapTilerGeocodingProvider) {
    return activeProvider.peekCachedPlaces(query, {
      countryCode: GEOCODING_CONFIG.countryCode,
      language: GEOCODING_CONFIG.language,
      limit: options.limit ?? GEOCODING_CONFIG.maxResults,
      proximity: options.proximity,
    })
  }
  return null
}

export async function searchIndiaPlaces(
  query: string,
  options: Omit<PlaceSearchOptions, 'countryCode' | 'language'> = {},
): Promise<PlaceResult[]> {
  return activeProvider.searchPlaces(query, {
    countryCode: GEOCODING_CONFIG.countryCode,
    language: GEOCODING_CONFIG.language,
    limit: options.limit ?? GEOCODING_CONFIG.maxResults,
    proximity: options.proximity,
    signal: options.signal,
  })
}
