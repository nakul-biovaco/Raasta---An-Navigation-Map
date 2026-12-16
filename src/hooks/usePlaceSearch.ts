import { useCallback, useEffect, useRef, useState } from 'react'
import { GEOCODING_CONFIG } from '../config/geocoding'
import { GeocodingServiceError } from '../services/geocoding/GeocodingProvider'
import {
  getGeocodingProviderStatus,
  peekCachedIndiaPlaces,
  searchIndiaPlaces,
} from '../services/geocoding/geocodingService'
import type { PlaceCoordinates, PlaceResult } from '../types/place'

export interface UsePlaceSearchOptions {
  query: string
  active: boolean
  proximity?: PlaceCoordinates | null
}

export interface UsePlaceSearchResult {
  results: PlaceResult[]
  isLoading: boolean
  error: string | null
  hasSearched: boolean
  isConfigured: boolean
  configurationNotice: string | null
  clearResults: () => void
}

export function usePlaceSearch({
  query,
  active,
  proximity,
}: UsePlaceSearchOptions): UsePlaceSearchResult {
  const providerStatus = getGeocodingProviderStatus()
  const [searchState, setSearchState] = useState<{
    queryKey: string
    results: PlaceResult[]
    error: string | null
  }>({
    queryKey: '',
    results: [],
    error: null,
  })
  const [pendingKey, setPendingKey] = useState<string | null>(null)

  const requestSeqRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)

  const trimmed = query.trim()
  const proxLng = proximity?.longitude ?? null
  const proxLat = proximity?.latitude ?? null
  const proxKey =
    proxLng !== null && proxLat !== null
      ? `${proxLng.toFixed(3)},${proxLat.toFixed(3)}`
      : ''
  const requestKey = `${trimmed.toLowerCase()}|${proxKey}`
  const canSearch =
    active &&
    trimmed.length >= GEOCODING_CONFIG.minQueryLength &&
    providerStatus.isConfigured

  const clearResults = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    requestSeqRef.current += 1
    setPendingKey(null)
    setSearchState({ queryKey: '', results: [], error: null })
  }, [])

  useEffect(() => {
    if (!canSearch) {
      abortRef.current?.abort()
      abortRef.current = null
      return
    }

    const stableProximity =
      proxLat !== null && proxLng !== null
        ? { latitude: proxLat, longitude: proxLng }
        : null

    const cachedHits = peekCachedIndiaPlaces(trimmed, {
      proximity: stableProximity,
    })
    if (cachedHits !== null) {
      const seq = ++requestSeqRef.current
      const immediateTimer = window.setTimeout(() => {
        if (seq !== requestSeqRef.current) return
        setSearchState({
          queryKey: requestKey,
          results: cachedHits,
          error: null,
        })
        setPendingKey(null)
      }, 0)
      return () => {
        window.clearTimeout(immediateTimer)
      }
    }

    const timerId = window.setTimeout(() => {
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      const seq = ++requestSeqRef.current

      setPendingKey(requestKey)

      void searchIndiaPlaces(trimmed, {
        proximity: stableProximity,
        signal: controller.signal,
      })
        .then((places) => {
          if (seq !== requestSeqRef.current) {
            return
          }
          setSearchState({
            queryKey: requestKey,
            results: places,
            error: null,
          })
          setPendingKey(null)
        })
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === 'AbortError') {
            return
          }
          if (seq !== requestSeqRef.current) {
            return
          }
          const message =
            err instanceof GeocodingServiceError || err instanceof Error
              ? err.message
              : 'Unable to complete place search right now.'
          setSearchState({
            queryKey: requestKey,
            results: [],
            error: message,
          })
          setPendingKey(null)
        })
    }, GEOCODING_CONFIG.debounceMs)

    return () => {
      window.clearTimeout(timerId)
    }
  }, [canSearch, proxLat, proxLng, requestKey, trimmed])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  if (!active || trimmed.length < GEOCODING_CONFIG.minQueryLength) {
    return {
      results: [],
      isLoading: false,
      error: null,
      hasSearched: false,
      isConfigured: providerStatus.isConfigured,
      configurationNotice: providerStatus.configurationNotice,
      clearResults,
    }
  }

  if (!providerStatus.isConfigured) {
    return {
      results: [],
      isLoading: false,
      error: providerStatus.configurationNotice,
      hasSearched: false,
      isConfigured: false,
      configurationNotice: providerStatus.configurationNotice,
      clearResults,
    }
  }

  const isCurrentResolved = searchState.queryKey === requestKey
  return {
    results: isCurrentResolved ? searchState.results : [],
    isLoading: pendingKey === requestKey,
    error: isCurrentResolved ? searchState.error : null,
    hasSearched: isCurrentResolved,
    isConfigured: true,
    configurationNotice: null,
    clearResults,
  }
}
