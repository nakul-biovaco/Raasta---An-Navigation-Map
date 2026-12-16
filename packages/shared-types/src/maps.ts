export interface SharedPlaceResult {
  id: string
  name: string
  address: string
  latitude: number
  longitude: number
  countryCode?: string
  city?: string
  state?: string
  postcode?: string
  placeType?: string
  provider: string
}

export interface BackendGeocodingStatus {
  providerId: string
  displayName: string
  isConfigured: boolean
  migrationMode: 'client_direct_step05' | 'backend_ready'
}

export interface BackendMapProviderSummary {
  id: string
  label: string
  kind: 'vector_style' | 'raster_satellite' | 'raster_dem'
  isConfigured: boolean
}
