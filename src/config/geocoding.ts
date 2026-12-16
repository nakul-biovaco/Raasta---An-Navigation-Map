export interface GeocodingConfig {
  providerId: 'maptiler'
  mapTilerBaseUrl: string
  apiKey: string
  countryCode: string
  language: string
  debounceMs: number
  minQueryLength: number
  maxResults: number
}

const rawKey = import.meta.env.VITE_MAPTILER_API_KEY?.trim() ?? ''
const isPlaceholderKey = rawKey === 'your_api_key_here' || rawKey === ''

export const GEOCODING_CONFIG: GeocodingConfig = {
  providerId: 'maptiler',
  mapTilerBaseUrl: 'https://api.maptiler.com/geocoding',
  apiKey: isPlaceholderKey ? '' : rawKey,
  countryCode: 'in',
  language: 'en',
  debounceMs: 130,
  minQueryLength: 2,
  maxResults: 6,
}

export const GEOCODING_MISSING_KEY_MESSAGE =
  'Geocoding API key is missing. Add VITE_MAPTILER_API_KEY in .env.local (restricted to allowed domains & Geocoding API) and restart Vite.'
