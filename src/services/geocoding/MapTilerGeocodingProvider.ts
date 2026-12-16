import {
  GEOCODING_CONFIG,
  GEOCODING_MISSING_KEY_MESSAGE,
} from '../../config/geocoding'
import type { PlaceResult } from '../../types/place'
import { GeocodingServiceError } from './GeocodingProvider'
import type {
  GeocodingProvider,
  PlaceSearchOptions,
} from './GeocodingProvider'

interface MapTilerContextItem {
  id?: string
  text?: string
  country_code?: string
  short_code?: string
}

interface MapTilerFeature {
  id?: string
  text?: string
  place_name?: string
  place_type?: string[]
  center?: [number, number]
  geometry?: {
    type?: string
    coordinates?: [number, number]
  }
  properties?: {
    country_code?: string
    kind?: string
  }
  context?: MapTilerContextItem[]
}

interface MapTilerFeatureCollection {
  type?: string
  features?: MapTilerFeature[]
}

function extractContextFields(context: MapTilerContextItem[] | undefined): {
  city?: string
  state?: string
  postcode?: string
  countryCode?: string
} {
  if (!Array.isArray(context)) {
    return {}
  }

  let city: string | undefined
  let state: string | undefined
  let postcode: string | undefined
  let countryCode: string | undefined

  for (const item of context) {
    const itemId = item.id ?? ''
    if (!postcode && itemId.startsWith('postcode')) {
      postcode = item.text
    } else if (
      !city &&
      (itemId.startsWith('municipality') ||
        itemId.startsWith('place') ||
        itemId.startsWith('county') ||
        itemId.startsWith('subregion'))
    ) {
      city = item.text
    } else if (!state && itemId.startsWith('region')) {
      state = item.text
    } else if (!countryCode && itemId.startsWith('country')) {
      countryCode = item.country_code?.toLowerCase()
    }
  }

  return { city, state, postcode, countryCode }
}

function formatCleanAddress(
  name: string,
  placeName: string | undefined,
  city?: string,
  state?: string,
  postcode?: string,
): string {
  if (placeName && placeName.trim().length > 0) {
    const parts = placeName
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
    if (parts.length > 1 && parts[0].toLowerCase() === name.toLowerCase()) {
      return parts.slice(1).join(', ')
    }
    return placeName.trim()
  }

  const fallbackParts = [city, state, postcode, 'India'].filter(
    (v): v is string => Boolean(v && v.trim()),
  )
  return fallbackParts.join(', ')
}

const CACHE_TTL_MS = 10 * 60 * 1000
const MAX_CACHE_ENTRIES = 160
const REQUEST_TIMEOUT_MS = 6500

interface CachedSearchEntry {
  results: PlaceResult[]
  expiresAt: number
}

const CITY_AREA_TYPES =
  'place,municipality,municipal_district,locality,neighbourhood,county,region,subregion,poi'
const FULL_ADDRESS_TYPES =
  'region,subregion,county,municipality,municipal_district,locality,neighbourhood,place,postal_code,address,road,poi'

function mapHttpStatusToError(status: number): GeocodingServiceError {
  if (status === 401) {
    return new GeocodingServiceError(
      'invalid_api_key',
      'Invalid MapTiler API key. Verify VITE_MAPTILER_API_KEY in .env.local.',
    )
  }
  if (status === 403) {
    return new GeocodingServiceError(
      'forbidden',
      'MapTiler API key is blocked for this domain or missing Geocoding permission.',
    )
  }
  if (status === 429) {
    return new GeocodingServiceError(
      'rate_limited',
      'Geocoding rate limit reached. Please wait a moment before searching again.',
    )
  }
  if (status === 400) {
    return new GeocodingServiceError(
      'bad_request',
      'Search query parameters could not be processed.',
    )
  }
  return new GeocodingServiceError(
    'network_error',
    `Geocoding service returned HTTP ${status}. Please retry shortly.`,
  )
}

export class MapTilerGeocodingProvider implements GeocodingProvider {
  readonly id = 'maptiler'
  readonly displayName = 'MapTiler Geocoding'
  private readonly apiKey: string
  private readonly baseUrl: string
  private readonly cache = new Map<string, CachedSearchEntry>()

  constructor(
    apiKey: string = GEOCODING_CONFIG.apiKey,
    baseUrl: string = GEOCODING_CONFIG.mapTilerBaseUrl,
  ) {
    this.apiKey = apiKey.trim()
    this.baseUrl = baseUrl.replace(/\/+$/, '')
  }

  private buildCacheKey(query: string, options: PlaceSearchOptions = {}): string {
    const country = options.countryCode ?? GEOCODING_CONFIG.countryCode
    const language = options.language ?? GEOCODING_CONFIG.language
    const limit = Math.min(
      10,
      Math.max(1, options.limit ?? GEOCODING_CONFIG.maxResults),
    )
    const prox =
      options.proximity &&
      Number.isFinite(options.proximity.longitude) &&
      Number.isFinite(options.proximity.latitude)
        ? `${options.proximity.latitude.toFixed(2)},${options.proximity.longitude.toFixed(2)}`
        : 'none'
    return `${country}|${language}|${limit}|${prox}|${query.trim().toLowerCase()}`
  }

  public peekCachedPlaces(
    rawQuery: string,
    options: PlaceSearchOptions = {},
  ): PlaceResult[] | null {
    const query = rawQuery.trim()
    if (!query) {
      return []
    }
    const key = this.buildCacheKey(query, options)
    const hit = this.cache.get(key)
    if (!hit) {
      return null
    }
    if (hit.expiresAt < Date.now()) {
      this.cache.delete(key)
      return null
    }
    // Refresh LRU order
    this.cache.delete(key)
    this.cache.set(key, hit)
    return hit.results
  }

  private writeCache(key: string, results: PlaceResult[]): void {
    if (this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey)
      }
    }
    this.cache.set(key, {
      results,
      expiresAt: Date.now() + CACHE_TTL_MS,
    })
  }

  get isConfigured(): boolean {
    return this.apiKey.length > 0
  }

  get configurationNotice(): string | null {
    return this.isConfigured ? null : GEOCODING_MISSING_KEY_MESSAGE
  }

  async searchPlaces(
    rawQuery: string,
    options: PlaceSearchOptions = {},
  ): Promise<PlaceResult[]> {
    const query = rawQuery.trim()
    if (!query) {
      return []
    }

    if (!this.isConfigured) {
      throw new GeocodingServiceError(
        'missing_api_key',
        GEOCODING_MISSING_KEY_MESSAGE,
      )
    }

    const cacheKey = this.buildCacheKey(query, options)
    const cached = this.peekCachedPlaces(query, options)
    if (cached !== null) {
      return cached
    }

    const country = options.countryCode ?? GEOCODING_CONFIG.countryCode
    const language = options.language ?? GEOCODING_CONFIG.language
    const limit = Math.min(
      10,
      Math.max(1, options.limit ?? GEOCODING_CONFIG.maxResults),
    )
    const fetchLimit = Math.min(10, Math.max(limit + 1, 7))
    const hasStreetTokens = /\d|,|\b(rd|road|marg|lane|street|plot|sector)\b/i.test(query)
    const wordCount = query.split(/\s+/).length
    const typesParam =
      hasStreetTokens || wordCount >= 3 || query.length >= 16
        ? FULL_ADDRESS_TYPES
        : CITY_AREA_TYPES

    const params = new URLSearchParams({
      key: this.apiKey,
      autocomplete: 'true',
      fuzzyMatch: 'true',
      country,
      language,
      limit: String(fetchLimit),
      types: typesParam,
    })

    if (
      options.proximity &&
      Number.isFinite(options.proximity.longitude) &&
      Number.isFinite(options.proximity.latitude)
    ) {
      params.set(
        'proximity',
        `${options.proximity.longitude.toFixed(4)},${options.proximity.latitude.toFixed(4)}`,
      )
    }

    const endpoint = `${this.baseUrl}/${encodeURIComponent(query)}.json?${params.toString()}`
    const timeoutController = new AbortController()
    let timedOut = false
    const timerId = globalThis.setTimeout(() => {
      timedOut = true
      timeoutController.abort()
    }, REQUEST_TIMEOUT_MS)

    const onExternalAbort = () => timeoutController.abort()
    if (options.signal) {
      if (options.signal.aborted) {
        globalThis.clearTimeout(timerId)
        throw new DOMException('Aborted', 'AbortError')
      }
      options.signal.addEventListener('abort', onExternalAbort, { once: true })
    }

    let response: Response
    try {
      response = await fetch(endpoint, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
        },
        signal: timeoutController.signal,
      })
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (timedOut) {
          throw new GeocodingServiceError(
            'network_error',
            'Search request timed out. Retrying with faster city search.',
          )
        }
        throw err
      }
      throw new GeocodingServiceError(
        'network_error',
        'Unable to connect to the geocoding service. Check your internet connection.',
      )
    } finally {
      globalThis.clearTimeout(timerId)
      options.signal?.removeEventListener('abort', onExternalAbort)
    }

    if (!response.ok) {
      throw mapHttpStatusToError(response.status)
    }

    let payload: MapTilerFeatureCollection
    try {
      payload = (await response.json()) as MapTilerFeatureCollection
    } catch {
      throw new GeocodingServiceError(
        'invalid_response',
        'Received malformed response from geocoding service.',
      )
    }

    if (!payload || !Array.isArray(payload.features)) {
      return []
    }

    const normalized: PlaceResult[] = []
    const seenKeys = new Set<string>()
    for (let i = 0; i < payload.features.length; i++) {
      if (normalized.length >= limit) {
        break
      }
      const feature = payload.features[i]
      const rawCoords = feature.center ?? feature.geometry?.coordinates
      if (!Array.isArray(rawCoords) || rawCoords.length < 2) {
        continue
      }

      const [longitude, latitude] = rawCoords
      if (
        typeof longitude !== 'number' ||
        typeof latitude !== 'number' ||
        !Number.isFinite(longitude) ||
        !Number.isFinite(latitude) ||
        latitude < -90 ||
        latitude > 90 ||
        longitude < -180 ||
        longitude > 180
      ) {
        continue
      }

      const ctx = extractContextFields(feature.context)
      const featureCountry =
        feature.properties?.country_code?.toLowerCase() ?? ctx.countryCode

      if (country === 'in' && featureCountry && featureCountry !== 'in') {
        continue
      }

      const name =
        feature.text?.trim() ||
        feature.place_name?.split(',')[0]?.trim() ||
        'Selected Location'

      const address = formatCleanAddress(
        name,
        feature.place_name,
        ctx.city,
        ctx.state,
        ctx.postcode,
      )

      const dedupeKey = `${name.toLowerCase()}|${address.toLowerCase()}`
      if (seenKeys.has(dedupeKey)) {
        continue
      }
      seenKeys.add(dedupeKey)

      normalized.push({
        id: feature.id || `maptiler-${i}-${longitude.toFixed(4)}-${latitude.toFixed(4)}`,
        name,
        address,
        latitude,
        longitude,
        countryCode: featureCountry,
        city: ctx.city,
        state: ctx.state,
        postcode: ctx.postcode,
        placeType: feature.place_type?.[0] ?? feature.properties?.kind,
        provider: this.id,
      })
    }

    this.writeCache(cacheKey, normalized)
    return normalized
  }
}
