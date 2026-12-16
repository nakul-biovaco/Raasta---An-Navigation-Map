import type { PlaceCoordinates, PlaceResult } from '../../types/place'

export type GeocodingErrorCode =
  | 'missing_api_key'
  | 'invalid_api_key'
  | 'forbidden'
  | 'rate_limited'
  | 'bad_request'
  | 'network_error'
  | 'invalid_response'

export class GeocodingServiceError extends Error {
  readonly code: GeocodingErrorCode

  constructor(code: GeocodingErrorCode, message: string) {
    super(message)
    this.name = 'GeocodingServiceError'
    this.code = code
  }
}

export interface PlaceSearchOptions {
  countryCode?: string
  language?: string
  limit?: number
  proximity?: PlaceCoordinates | null
  signal?: AbortSignal
}

export interface GeocodingProvider {
  readonly id: string
  readonly displayName: string
  readonly isConfigured: boolean
  readonly configurationNotice: string | null
  searchPlaces: (
    query: string,
    options?: PlaceSearchOptions,
  ) => Promise<PlaceResult[]>
}
