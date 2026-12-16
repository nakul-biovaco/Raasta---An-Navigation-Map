import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  CorridorPoiResponse,
  CorridorTrafficResponse,
  RoadsidePoiCategory,
  RoadsidePoiItem,
  RouteResponse,
} from '@raasta/shared-types'
import {
  fetchCorridorPois,
  fetchCorridorTraffic,
  formatRoutingErrorMessage,
} from '../services/api/raastaApi'
import { voiceNavigationService } from '../services/voiceNavigationService'
import type { GeolocationCoordinatesSnapshot } from '../types/location'
import type { SelectedLocation } from '../types/place'
import { projectPointOntoRoute } from '../utils/turnNavigation'
import type { SupportedRouteVehicle } from './useRouteCalculation'
import type { NavigationMode } from './useVehiclePlayback'

interface UseCorridorIntelligenceOptions {
  activeRoute: RouteResponse | null
  vehicleType: SupportedRouteVehicle
  origin: SelectedLocation | null
  destination: SelectedLocation | null
  gpsPosition: GeolocationCoordinatesSnapshot | null
  navigationMode: NavigationMode
  progressRatio: number
  liveSpeedKmh: number
  isVoiceMuted: boolean
  mapCenter: { lng: number; lat: number }
}

export interface UseCorridorIntelligenceResult {
  traffic: CorridorTrafficResponse | null
  isLoadingTraffic: boolean
  activePoiCategory: RoadsidePoiCategory | null
  poiResult: CorridorPoiResponse | null
  selectedPoiId: string | null
  isLoadingPoi: boolean
  poiError: string | null
  searchRoadsidePois: (category: RoadsidePoiCategory) => Promise<void>
  selectPoi: (poi: RoadsidePoiItem | null) => void
  closePoiPanel: () => void
  refreshTrafficNow: () => Promise<void>
}

export function useCorridorIntelligence({
  activeRoute,
  vehicleType,
  origin,
  destination,
  gpsPosition,
  navigationMode,
  progressRatio,
  liveSpeedKmh,
  isVoiceMuted,
  mapCenter,
}: UseCorridorIntelligenceOptions): UseCorridorIntelligenceResult {
  const [traffic, setTraffic] = useState<CorridorTrafficResponse | null>(null)
  const [isLoadingTraffic, setIsLoadingTraffic] = useState(false)

  const [activePoiCategory, setActivePoiCategory] =
    useState<RoadsidePoiCategory | null>(null)
  const [poiResult, setPoiResult] = useState<CorridorPoiResponse | null>(null)
  const [selectedPoiId, setSelectedPoiId] = useState<string | null>(null)
  const [isLoadingPoi, setIsLoadingPoi] = useState(false)
  const [poiError, setPoiError] = useState<string | null>(null)

  const trafficAbortRef = useRef<AbortController | null>(null)
  const poiAbortRef = useRef<AbortController | null>(null)
  const liveTelemetryRef = useRef({
    gpsSpeedKmh: gpsPosition?.speed !== null && gpsPosition?.speed !== undefined ? gpsPosition.speed * 3.6 : null,
    liveSpeedKmh,
    alongM: 0,
  })

  useEffect(() => {
    let alongM = 0
    if (activeRoute) {
      if (navigationMode === 'preview') {
        alongM = progressRatio * activeRoute.distanceMeters
      } else if (gpsPosition) {
        alongM = projectPointOntoRoute(
          activeRoute.geometry.coordinates,
          gpsPosition.longitude,
          gpsPosition.latitude,
        ).alongDistMeters
      }
    }
    liveTelemetryRef.current = {
      gpsSpeedKmh:
        gpsPosition?.speed !== null && gpsPosition?.speed !== undefined
          ? gpsPosition.speed * 3.6
          : null,
      liveSpeedKmh,
      alongM,
    }
  }, [activeRoute, gpsPosition, liveSpeedKmh, navigationMode, progressRatio])

  const loadTraffic = useCallback(
    async (route: RouteResponse, vType: SupportedRouteVehicle) => {
      if (route.geometry.coordinates.length < 2) return
      trafficAbortRef.current?.abort()
      const controller = new AbortController()
      trafficAbortRef.current = controller
      setIsLoadingTraffic(true)

      try {
        const probe = liveTelemetryRef.current
        const observedSpeed =
          navigationMode === 'live_nav'
            ? (probe.gpsSpeedKmh ?? probe.liveSpeedKmh)
            : navigationMode === 'preview'
              ? probe.liveSpeedKmh
              : null

        const res = await fetchCorridorTraffic(
          {
            routeId: route.routeId,
            coordinates: route.geometry.coordinates,
            vehicleType: vType,
            observedSpeedKmh:
              observedSpeed !== null && observedSpeed >= 0 ? observedSpeed : null,
            currentRouteAlongMeters: probe.alongM,
          },
          controller.signal,
        )
        if (!controller.signal.aborted) {
          setTraffic(res)
        }
      } catch {
        // Non-fatal: keep previous telemetry if transient API hiccup occurs
      } finally {
        if (trafficAbortRef.current === controller) {
          setIsLoadingTraffic(false)
        }
      }
    },
    [navigationMode],
  )

  // Initial traffic assessment when route resolves + real-time 18s location-coupled updates while moving
  useEffect(() => {
    if (!activeRoute) {
      trafficAbortRef.current?.abort()
      const t = window.setTimeout(() => setTraffic(null), 0)
      return () => window.clearTimeout(t)
    }

    const initTimer = window.setTimeout(() => {
      void loadTraffic(activeRoute, vehicleType)
    }, 60)

    if (navigationMode === 'idle') {
      return () => window.clearTimeout(initTimer)
    }

    const intervalId = window.setInterval(() => {
      void loadTraffic(activeRoute, vehicleType)
    }, 18000)

    return () => {
      window.clearTimeout(initTimer)
      window.clearInterval(intervalId)
    }
  }, [activeRoute, loadTraffic, navigationMode, vehicleType])

  // Real-time location threshold trigger: recalibrate backend traffic as rider covers >= 650m sectors
  const lastProbeSectorRef = useRef<{ routeId: string; sector: number }>({
    routeId: '',
    sector: -1,
  })
  useEffect(() => {
    if (!activeRoute || navigationMode === 'idle') {
      return
    }
    const alongM =
      navigationMode === 'preview'
        ? progressRatio * activeRoute.distanceMeters
        : liveTelemetryRef.current.alongM
    const sector = Math.floor(alongM / 650)
    if (
      lastProbeSectorRef.current.routeId === activeRoute.routeId &&
      lastProbeSectorRef.current.sector === sector
    ) {
      return
    }
    lastProbeSectorRef.current = { routeId: activeRoute.routeId, sector }
    if (sector > 0) {
      void loadTraffic(activeRoute, vehicleType)
    }
  }, [activeRoute, loadTraffic, navigationMode, progressRatio, vehicleType])

  const searchRoadsidePois = useCallback(
    async (category: RoadsidePoiCategory) => {
      poiAbortRef.current?.abort()
      const controller = new AbortController()
      poiAbortRef.current = controller

      setActivePoiCategory(category)
      setIsLoadingPoi(true)
      setPoiError(null)
      setSelectedPoiId(null)

      const refOrigin = gpsPosition
        ? {
            latitude: gpsPosition.latitude,
            longitude: gpsPosition.longitude,
            name: 'Current Rider Position',
          }
        : origin
          ? {
              latitude: origin.coordinates.latitude,
              longitude: origin.coordinates.longitude,
              name: origin.name,
            }
          : {
              latitude: mapCenter.lat,
              longitude: mapCenter.lng,
              name: 'Map Center',
            }

      const alongM = liveTelemetryRef.current.alongM

      try {
        const res = await fetchCorridorPois(
          {
            origin: refOrigin,
            destination: destination
              ? {
                  latitude: destination.coordinates.latitude,
                  longitude: destination.coordinates.longitude,
                  name: destination.name,
                }
              : undefined,
            routeCoordinates: activeRoute?.geometry.coordinates,
            category,
            vehicleType,
            currentRouteAlongMeters: alongM,
          },
          controller.signal,
        )

        if (controller.signal.aborted) return

        setPoiResult(res)
        const best = res.nearestAhead ?? res.nearestOverall
        if (best) {
          setSelectedPoiId(best.id)
          if (!isVoiceMuted) {
            const distPhrase =
              best.distanceFromCurrentMeters >= 1000
                ? `${(best.distanceFromCurrentMeters / 1000).toFixed(1)} kilometres`
                : `${Math.max(50, Math.round(best.distanceFromCurrentMeters / 50) * 50)} metres`
            const kindLabel = category === 'fuel' ? 'petrol pump' : 'hospital'
            voiceNavigationService.speak(
              `Nearest ${kindLabel} is ${best.name}, ${distPhrase} ${best.isAheadOnRoute ? 'ahead' : 'nearby'}.`,
              { interrupt: true },
            )
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setPoiError(formatRoutingErrorMessage(err))
          setPoiResult(null)
        }
      } finally {
        if (poiAbortRef.current === controller) {
          setIsLoadingPoi(false)
        }
      }
    },
    [
      activeRoute,
      destination,
      gpsPosition,
      isVoiceMuted,
      mapCenter.lat,
      mapCenter.lng,
      origin,
      vehicleType,
    ],
  )

  const selectPoi = useCallback((poi: RoadsidePoiItem | null) => {
    setSelectedPoiId(poi?.id ?? null)
  }, [])

  const closePoiPanel = useCallback(() => {
    poiAbortRef.current?.abort()
    setActivePoiCategory(null)
    setPoiResult(null)
    setSelectedPoiId(null)
    setPoiError(null)
  }, [])

  const refreshTrafficNow = useCallback(async () => {
    if (activeRoute) {
      await loadTraffic(activeRoute, vehicleType)
    }
  }, [activeRoute, loadTraffic, vehicleType])

  useEffect(() => {
    return () => {
      trafficAbortRef.current?.abort()
      poiAbortRef.current?.abort()
    }
  }, [])

  return {
    traffic,
    isLoadingTraffic,
    activePoiCategory,
    poiResult,
    selectedPoiId,
    isLoadingPoi,
    poiError,
    searchRoadsidePois,
    selectPoi,
    closePoiPanel,
    refreshTrafficNow,
  }
}
