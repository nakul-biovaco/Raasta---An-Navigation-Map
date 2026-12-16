import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  LatLngCoordinatePayload,
  RoutePreferenceMode,
  RouteResponse,
  VehicleCategory,
} from '@raasta/shared-types'
import { BackendApiError } from '../services/api/apiClient'
import {
  calculateRoadRoute,
  fetchRoutingProviders,
  formatRoutingErrorMessage,
} from '../services/api/raastaApi'
import type { SelectedLocation } from '../types/place'

export type SupportedRouteVehicle = 'car' | 'motorcycle' | 'truck' | 'bicycle'

const DEFAULT_BIAS_FOR_MODE: Record<RoutePreferenceMode, number> = {
  fastest: 100,
  balanced: 55,
  scenic: 35,
  shortest: 0,
}

export interface RoutePreferenceState {
  mode: RoutePreferenceMode
  timeVsDistanceBias: number
  avoidTolls: boolean
  avoidHighways: boolean
}

export interface UseRouteCalculationOptions {
  origin: SelectedLocation | null
  destination: SelectedLocation | null
  initialVehicleType?: SupportedRouteVehicle
  initialPreferences?: RoutePreferenceState
  restoreRouteOnMount?: boolean
}

export interface UseRouteCalculationResult {
  vehicleType: SupportedRouteVehicle
  setVehicleType: (mode: SupportedRouteVehicle) => void
  supportedVehicles: VehicleCategory[]
  activeProviderName: string
  preferences: RoutePreferenceState
  selectPreferenceMode: (mode: RoutePreferenceMode) => void
  setTimeVsDistanceBias: (bias: number) => void
  toggleAvoidTolls: () => void
  toggleAvoidHighways: () => void
  route: RouteResponse | null
  routeOptions: RouteResponse[]
  selectedRouteIndex: number
  selectRouteIndex: (index: number) => void
  activeRoute: RouteResponse | null
  isCalculating: boolean
  isRerouting: boolean
  routeError: string | null
  canCalculate: boolean
  calculateActiveRoute: () => Promise<void>
  rerouteFromCoordinates: (latitude: number, longitude: number) => Promise<boolean>
  routeViaPitStop: (
    pitStop: LatLngCoordinatePayload,
    fromCoords?: { latitude: number; longitude: number } | null,
  ) => Promise<boolean>
  routeDirectToPoi: (
    nextOrigin: SelectedLocation,
    nextDest: SelectedLocation,
  ) => Promise<boolean>
  clearRoute: () => void
  dismissRouteError: () => void
}

function buildLocationPairKey(
  origin: SelectedLocation | null,
  destination: SelectedLocation | null,
): string {
  const oKey = origin
    ? `${origin.id}:${origin.coordinates.latitude.toFixed(6)},${origin.coordinates.longitude.toFixed(6)}`
    : 'none'
  const dKey = destination
    ? `${destination.id}:${destination.coordinates.latitude.toFixed(6)},${destination.coordinates.longitude.toFixed(6)}`
    : 'none'
  return `${oKey}|${dKey}`
}

export function useRouteCalculation({
  origin,
  destination,
  initialVehicleType,
  initialPreferences,
  restoreRouteOnMount = false,
}: UseRouteCalculationOptions): UseRouteCalculationResult {
  const [vehicleType, setVehicleTypeState] = useState<SupportedRouteVehicle>(
    () => initialVehicleType ?? 'car',
  )
  const [preferences, setPreferences] = useState<RoutePreferenceState>(
    () =>
      initialPreferences ?? {
        mode: 'balanced',
        timeVsDistanceBias: 55,
        avoidTolls: false,
        avoidHighways: false,
      },
  )
  const [supportedVehicles, setSupportedVehicles] = useState<VehicleCategory[]>([
    'car',
    'motorcycle',
    'truck',
    'bicycle',
  ])
  const [activeProviderName, setActiveProviderName] = useState<string>(
    'RaastaAI Native Graph Router (OSM Open Data)',
  )
  const [route, setRoute] = useState<RouteResponse | null>(null)
  const [selectedRouteIndex, setSelectedRouteIndex] = useState<number>(0)
  const [isCalculating, setIsCalculating] = useState(false)
  const [isRerouting, setIsRerouting] = useState(false)
  const [routeError, setRouteError] = useState<string | null>(null)

  const abortControllerRef = useRef<AbortController | null>(null)
  const hasActiveRouteSessionRef = useRef(false)
  const hasTriggeredInitialRestoreRef = useRef(false)
  const activeWaypointsRef = useRef<LatLngCoordinatePayload[]>([])
  const lastLocationKeyRef = useRef<string>(
    buildLocationPairKey(origin, destination),
  )

  useEffect(() => {
    const controller = new AbortController()
    fetchRoutingProviders(controller.signal)
      .then((overview) => {
        const configuredPrimary = overview.providers.find(
          (p) => p.isConfigured && p.isPrimary,
        )
        const configuredFallback = overview.providers.find(
          (p) => p.isConfigured,
        )
        const nominalPrimary = overview.providers.find(
          (p) => p.providerId === overview.primaryProvider,
        )
        const active =
          configuredPrimary ?? configuredFallback ?? nominalPrimary
        if (active) {
          setActiveProviderName(active.capabilities.displayName)
          if (
            Array.isArray(active.capabilities.supportedVehicleCategories) &&
            active.capabilities.supportedVehicleCategories.length > 0
          ) {
            setSupportedVehicles(active.capabilities.supportedVehicleCategories)
          }
        }
      })
      .catch(() => {
        // Keep safe defaults until explicit route request runs.
      })

    return () => {
      controller.abort()
    }
  }, [])

  const locationKey = buildLocationPairKey(origin, destination)

  useEffect(() => {
    if (locationKey === lastLocationKeyRef.current) {
      return
    }
    lastLocationKeyRef.current = locationKey
    hasActiveRouteSessionRef.current = false
    activeWaypointsRef.current = []
    abortControllerRef.current?.abort()
    abortControllerRef.current = null
    setIsCalculating(false)
    setIsRerouting(false)
    setRoute(null)
    setSelectedRouteIndex(0)
    setRouteError(null)
  }, [locationKey])

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort()
    }
  }, [])

  const executeRouteFetch = useCallback(
    async (
      targetOrigin: SelectedLocation,
      targetDestination: SelectedLocation,
      targetVehicle: SupportedRouteVehicle,
      targetPrefs: RoutePreferenceState,
      targetWaypoints?: LatLngCoordinatePayload[],
      fetchOptions?: {
        preserveExistingRouteOnError?: boolean
        alternatives?: number
        isAutoReroute?: boolean
      },
    ): Promise<boolean> => {
      abortControllerRef.current?.abort()
      const controller = new AbortController()
      abortControllerRef.current = controller

      const isAutoReroute = Boolean(fetchOptions?.isAutoReroute)
      setIsCalculating(true)
      if (isAutoReroute) {
        setIsRerouting(true)
      }
      setRouteError(null)

      try {
        const response = await calculateRoadRoute(
          {
            origin: {
              latitude: targetOrigin.coordinates.latitude,
              longitude: targetOrigin.coordinates.longitude,
              name: targetOrigin.name,
              address: targetOrigin.address,
            },
            destination: {
              latitude: targetDestination.coordinates.latitude,
              longitude: targetDestination.coordinates.longitude,
              name: targetDestination.name,
              address: targetDestination.address,
            },
            ...(targetWaypoints && targetWaypoints.length > 0
              ? { waypoints: targetWaypoints }
              : {}),
            ...(typeof fetchOptions?.alternatives === 'number'
              ? { alternatives: fetchOptions.alternatives }
              : {}),
            vehicle: {
              type: targetVehicle,
            },
            preferences: {
              mode: targetPrefs.mode,
              timeVsDistanceBias: targetPrefs.timeVsDistanceBias,
              avoidTolls: targetPrefs.avoidTolls,
              avoidHighways: targetPrefs.avoidHighways,
            },
          },
          controller.signal,
        )

        if (controller.signal.aborted) {
          return false
        }

        hasActiveRouteSessionRef.current = true
        setRoute(response)
        setSelectedRouteIndex(0)
        setRouteError(null)
        return true
      } catch (error) {
        if (
          error instanceof BackendApiError &&
          error.code === 'REQUEST_ABORTED'
        ) {
          return false
        }
        if (!fetchOptions?.preserveExistingRouteOnError) {
          setRoute(null)
          setSelectedRouteIndex(0)
        }
        setRouteError(formatRoutingErrorMessage(error))
        return false
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null
          setIsCalculating(false)
          setIsRerouting(false)
        }
      }
    },
    [],
  )

  useEffect(() => {
    if (
      !restoreRouteOnMount ||
      hasTriggeredInitialRestoreRef.current ||
      !origin ||
      !destination
    ) {
      return
    }
    hasTriggeredInitialRestoreRef.current = true
    hasActiveRouteSessionRef.current = true
    void executeRouteFetch(origin, destination, vehicleType, preferences)
  }, [
    destination,
    executeRouteFetch,
    origin,
    preferences,
    restoreRouteOnMount,
    vehicleType,
  ])

  const preferenceSignature = `${vehicleType}|${preferences.mode}|${preferences.timeVsDistanceBias}|${preferences.avoidTolls}|${preferences.avoidHighways}`
  const lastPreferenceSigRef = useRef(preferenceSignature)

  useEffect(() => {
    if (preferenceSignature === lastPreferenceSigRef.current) {
      return
    }
    lastPreferenceSigRef.current = preferenceSignature

    if (!hasActiveRouteSessionRef.current || !origin || !destination) {
      return
    }

    const timer = window.setTimeout(() => {
      void executeRouteFetch(origin, destination, vehicleType, preferences)
    }, 260)

    return () => {
      window.clearTimeout(timer)
    }
  }, [
    destination,
    executeRouteFetch,
    origin,
    preferenceSignature,
    preferences,
    vehicleType,
  ])

  const setVehicleType = useCallback((mode: SupportedRouteVehicle) => {
    setVehicleTypeState(mode)
  }, [])

  const selectPreferenceMode = useCallback((mode: RoutePreferenceMode) => {
    setPreferences((prev) => ({
      ...prev,
      mode,
      timeVsDistanceBias: DEFAULT_BIAS_FOR_MODE[mode],
      avoidHighways: mode === 'scenic' ? false : prev.avoidHighways,
    }))
  }, [])

  const setTimeVsDistanceBias = useCallback((bias: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(bias)))
    setPreferences((prev) => {
      const autoMode: RoutePreferenceMode =
        prev.mode === 'scenic'
          ? 'scenic'
          : clamped <= 20
            ? 'shortest'
            : clamped >= 80
              ? 'fastest'
              : 'balanced'
      return {
        ...prev,
        mode: autoMode,
        timeVsDistanceBias: clamped,
      }
    })
  }, [])

  const toggleAvoidTolls = useCallback(() => {
    setPreferences((prev) => ({
      ...prev,
      avoidTolls: !prev.avoidTolls,
    }))
  }, [])

  const toggleAvoidHighways = useCallback(() => {
    setPreferences((prev) => ({
      ...prev,
      avoidHighways: !prev.avoidHighways,
    }))
  }, [])

  const routeOptions = useMemo(() => {
    if (!route) return []
    return [route, ...(route.alternatives ?? [])]
  }, [route])

  const selectRouteIndex = useCallback(
    (index: number) => {
      if (index >= 0 && index < routeOptions.length) {
        setSelectedRouteIndex(index)
      }
    },
    [routeOptions.length],
  )

  const activeRoute = routeOptions[selectedRouteIndex] ?? route

  const clearRoute = useCallback(() => {
    hasActiveRouteSessionRef.current = false
    activeWaypointsRef.current = []
    abortControllerRef.current?.abort()
    abortControllerRef.current = null
    setIsCalculating(false)
    setIsRerouting(false)
    setRoute(null)
    setSelectedRouteIndex(0)
    setRouteError(null)
  }, [])

  const dismissRouteError = useCallback(() => {
    setRouteError(null)
  }, [])

  const calculateActiveRoute = useCallback(async () => {
    if (!origin || !destination || isCalculating) {
      return
    }
    activeWaypointsRef.current = []
    hasActiveRouteSessionRef.current = true
    await executeRouteFetch(origin, destination, vehicleType, preferences)
  }, [
    destination,
    executeRouteFetch,
    isCalculating,
    origin,
    preferences,
    vehicleType,
  ])

  const rerouteFromCoordinates = useCallback(
    async (latitude: number, longitude: number): Promise<boolean> => {
      if (!destination || isCalculating) {
        return false
      }
      // Drop any intermediate pit stop once the rider has come within 95m of it
      const remainingWaypoints = activeWaypointsRef.current.filter((wp) => {
        const dLat = ((wp.latitude - latitude) * Math.PI) / 180
        const dLng = ((wp.longitude - longitude) * Math.PI) / 180
        const s =
          Math.sin(dLat / 2) ** 2 +
          Math.cos((latitude * Math.PI) / 180) *
            Math.cos((wp.latitude * Math.PI) / 180) *
            Math.sin(dLng / 2) ** 2
        const distM = 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(s)))
        return distM > 95
      })
      activeWaypointsRef.current = remainingWaypoints
      hasActiveRouteSessionRef.current = true
      return executeRouteFetch(
        {
          id: 'live-gps-reroute',
          name: 'Current GPS Location',
          address: `${latitude.toFixed(5)}°, ${longitude.toFixed(5)}°`,
          coordinates: { latitude, longitude },
          provider: 'browser-gps',
        },
        destination,
        vehicleType,
        preferences,
        remainingWaypoints,
        {
          preserveExistingRouteOnError: true,
          alternatives: 1,
          isAutoReroute: true,
        },
      )
    },
    [destination, executeRouteFetch, isCalculating, preferences, vehicleType],
  )

  const routeViaPitStop = useCallback(
    async (
      pitStop: LatLngCoordinatePayload,
      fromCoords?: { latitude: number; longitude: number } | null,
    ): Promise<boolean> => {
      const effectiveOrigin: SelectedLocation | null = fromCoords
        ? {
            id: 'live-pitstop-origin',
            name: 'Current Position',
            address: `${fromCoords.latitude.toFixed(5)}°, ${fromCoords.longitude.toFixed(5)}°`,
            coordinates: fromCoords,
            provider: 'browser-gps',
          }
        : origin

      if (!effectiveOrigin) {
        return false
      }

      if (!destination) {
        activeWaypointsRef.current = []
        // Free roaming without a final destination: route straight to pit stop
        const directDest: SelectedLocation = {
          id: 'pitstop-dest',
          name: pitStop.name || 'Roadside Stop',
          address: pitStop.address || 'Selected Roadside Stop',
          coordinates: {
            latitude: pitStop.latitude,
            longitude: pitStop.longitude,
          },
          provider: 'raasta-poi',
        }
        hasActiveRouteSessionRef.current = true
        return executeRouteFetch(effectiveOrigin, directDest, vehicleType, preferences)
      }

      activeWaypointsRef.current = [pitStop]
      hasActiveRouteSessionRef.current = true
      return executeRouteFetch(
        effectiveOrigin,
        destination,
        vehicleType,
        preferences,
        [pitStop],
      )
    },
    [destination, executeRouteFetch, origin, preferences, vehicleType],
  )

  const routeDirectToPoi = useCallback(
    async (
      nextOrigin: SelectedLocation,
      nextDest: SelectedLocation,
    ): Promise<boolean> => {
      activeWaypointsRef.current = []
      lastLocationKeyRef.current = buildLocationPairKey(nextOrigin, nextDest)
      hasActiveRouteSessionRef.current = true
      return executeRouteFetch(nextOrigin, nextDest, vehicleType, preferences)
    },
    [executeRouteFetch, preferences, vehicleType],
  )

  return {
    vehicleType,
    setVehicleType,
    supportedVehicles,
    activeProviderName,
    preferences,
    selectPreferenceMode,
    setTimeVsDistanceBias,
    toggleAvoidTolls,
    toggleAvoidHighways,
    route,
    routeOptions,
    selectedRouteIndex,
    selectRouteIndex,
    activeRoute,
    isCalculating,
    isRerouting,
    routeError,
    canCalculate: origin !== null && destination !== null,
    calculateActiveRoute,
    rerouteFromCoordinates,
    routeViaPitStop,
    routeDirectToPoi,
    clearRoute,
    dismissRouteError,
  }
}
