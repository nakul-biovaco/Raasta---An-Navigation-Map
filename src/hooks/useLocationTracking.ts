import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { Map as MapLibreMap } from 'maplibre-gl'
import type { RouteResponse } from '@raasta/shared-types'
import {
  clearLiveWatch,
  haversineDistanceMeters,
  isGeolocationSupported,
  watchLivePosition,
} from '../services/geolocationService'
import {
  snapPositionToActiveRoute,
  snapPositionToRenderedRoad,
} from '../services/gpsPrecisionFilter'
import {
  clearPersistedGpsSession,
  loadPersistedGpsSession,
  savePersistedGpsSession,
} from '../services/sessionPersistence'
import type {
  GeolocationCoordinatesSnapshot,
  LocationState,
} from '../types/location'
import { useGeolocation } from './useGeolocation'

const DEFAULT_GPS_FOCUS_ZOOM = 16.2
const MIN_FOLLOW_MOVE_METERS = 3.5

export interface UseLocationTrackingResult {
  locationState: LocationState
  requestAndCenterLocation: (
    onLocated?: (snapshot: GeolocationCoordinatesSnapshot) => void,
  ) => void
  recalibrateLocation: () => void
  recenterOnLocation: () => void
  startTracking: () => void
  stopTracking: () => void
  toggleTracking: () => void
  setFollowMode: (enabled: boolean, recenter?: boolean) => void
  toggleFollowMode: () => void
  toggleSnapToRoad: () => void
  clearLocationSession: () => void
}

export function useLocationTracking(
  mapRef: RefObject<MapLibreMap | null>,
  activeRoute: RouteResponse | null = null,
): UseLocationTrackingResult {
  const initialPersisted = useMemo(() => loadPersistedGpsSession(), [])

  const {
    status,
    position,
    error,
    lastUpdatedAt,
    permissionState,
    isCalibrating,
    requestCurrentLocation,
    applyReading,
    applyError,
    clearReading,
    setStatus,
    refreshPermissionState,
  } = useGeolocation(
    initialPersisted?.isActive && initialPersisted.position
      ? {
          status: initialPersisted.isTracking ? 'tracking' : 'connected',
          position: initialPersisted.position,
          lastUpdatedAt: initialPersisted.updatedAt,
        }
      : undefined,
  )

  const [isTracking, setIsTracking] = useState(
    () => Boolean(initialPersisted?.isActive && initialPersisted.isTracking),
  )
  const [isFollowing, setIsFollowing] = useState(
    () =>
      Boolean(
        initialPersisted?.isActive &&
          initialPersisted.isTracking &&
          initialPersisted.isFollowing,
      ),
  )
  const [snapToRoad, setSnapToRoad] = useState(
    () => initialPersisted?.snapToRoad ?? true,
  )
  const [isSessionActive, setIsSessionActive] = useState(
    () => Boolean(initialPersisted?.isActive),
  )

  const watchIdRef = useRef<number | null>(null)
  const isTrackingRef = useRef(
    Boolean(initialPersisted?.isActive && initialPersisted.isTracking),
  )
  const isFollowingRef = useRef(
    Boolean(
      initialPersisted?.isActive &&
        initialPersisted.isTracking &&
        initialPersisted.isFollowing,
    ),
  )
  const snapToRoadRef = useRef(initialPersisted?.snapToRoad ?? true)
  const activeRouteRef = useRef<RouteResponse | null>(activeRoute)
  const lastCameraTargetRef = useRef<{ lng: number; lat: number } | null>(null)
  const hasRestoredOnMountRef = useRef(false)

  useEffect(() => {
    activeRouteRef.current = activeRoute
  }, [activeRoute])

  useEffect(() => {
    isFollowingRef.current = isFollowing
  }, [isFollowing])

  useEffect(() => {
    snapToRoadRef.current = snapToRoad
  }, [snapToRoad])

  const transformWithRoadSnap = useCallback(
    (
      filtered: GeolocationCoordinatesSnapshot,
    ): GeolocationCoordinatesSnapshot => {
      const currentRoute = activeRouteRef.current

      if (!snapToRoadRef.current) {
        const routeCheck = currentRoute
          ? snapPositionToActiveRoute(
              currentRoute,
              filtered.longitude,
              filtered.latitude,
              filtered.accuracy,
              filtered.heading,
              filtered.speed,
            )
          : null
        return {
          ...filtered,
          roadName: null,
          snapOffsetMeters: null,
          snapSource: 'gnss',
          routeAlongMeters: routeCheck ? routeCheck.alongDistMeters : null,
          offRouteMeters: routeCheck ? routeCheck.perpOffsetMeters : null,
        }
      }

      // 1. Highest priority: fuse GPS with active route corridor when compatible
      if (currentRoute) {
        const routeSnap = snapPositionToActiveRoute(
          currentRoute,
          filtered.longitude,
          filtered.latitude,
          filtered.accuracy,
          filtered.heading,
          filtered.speed,
        )
        if (routeSnap.snapped) {
          let resolvedHeading = filtered.heading
          if (routeSnap.routeBearingDeg !== null) {
            if (filtered.heading === null) {
              resolvedHeading =
                (filtered.speed ?? 0) >= 0.65 ? routeSnap.routeBearingDeg : null
            } else {
              const diff = Math.abs(
                ((routeSnap.routeBearingDeg - filtered.heading + 540) % 360) - 180,
              )
              if (diff <= 65) {
                resolvedHeading = routeSnap.routeBearingDeg
              }
            }
          }

          return {
            ...filtered,
            latitude: routeSnap.latitude,
            longitude: routeSnap.longitude,
            heading: resolvedHeading,
            roadName:
              routeSnap.roadName ??
              snapPositionToRenderedRoad(
                mapRef.current,
                routeSnap.longitude,
                routeSnap.latitude,
                filtered.accuracy,
              ).roadName,
            snapOffsetMeters: routeSnap.perpOffsetMeters,
            snapSource: 'route',
            routeAlongMeters: routeSnap.alongDistMeters,
            offRouteMeters: routeSnap.perpOffsetMeters,
          }
        }

        // User is off-route -> fall back cleanly to side-street rendered vector road snap
        const tileSnap = snapPositionToRenderedRoad(
          mapRef.current,
          filtered.longitude,
          filtered.latitude,
          filtered.accuracy,
        )
        if (tileSnap.snapped) {
          return {
            ...filtered,
            latitude: tileSnap.latitude,
            longitude: tileSnap.longitude,
            heading:
              filtered.heading !== null
                ? filtered.heading
                : (filtered.speed ?? 0) >= 0.7
                  ? tileSnap.roadBearingDeg
                  : null,
            roadName: tileSnap.roadName,
            snapOffsetMeters: tileSnap.offsetMeters,
            snapSource: 'road-tile',
            routeAlongMeters: routeSnap.alongDistMeters,
            offRouteMeters: routeSnap.perpOffsetMeters,
          }
        }

        return {
          ...filtered,
          roadName: null,
          snapOffsetMeters: null,
          snapSource: 'gnss',
          routeAlongMeters: routeSnap.alongDistMeters,
          offRouteMeters: routeSnap.perpOffsetMeters,
        }
      }

      // 2. Free roam: snap gently to rendered street centerlines
      const tileSnap = snapPositionToRenderedRoad(
        mapRef.current,
        filtered.longitude,
        filtered.latitude,
        filtered.accuracy,
      )
      if (!tileSnap.snapped) {
        return {
          ...filtered,
          roadName: null,
          snapOffsetMeters: null,
          snapSource: 'gnss',
          routeAlongMeters: null,
          offRouteMeters: null,
        }
      }
      return {
        ...filtered,
        latitude: tileSnap.latitude,
        longitude: tileSnap.longitude,
        heading:
          filtered.heading !== null
            ? filtered.heading
            : (filtered.speed ?? 0) >= 0.7
              ? tileSnap.roadBearingDeg
              : null,
        roadName: tileSnap.roadName,
        snapOffsetMeters: tileSnap.offsetMeters,
        snapSource: 'road-tile',
        routeAlongMeters: null,
        offRouteMeters: null,
      }
    },
    [mapRef],
  )

  // Persist active location session so refreshing browser preserves location & tracking state
  useEffect(() => {
    if (!isSessionActive) {
      return
    }
    if (status === 'connected' || status === 'tracking' || position) {
      savePersistedGpsSession({
        isActive: true,
        isTracking,
        isFollowing,
        snapToRoad,
        position,
        updatedAt: lastUpdatedAt,
      })
    }
  }, [
    isFollowing,
    isSessionActive,
    isTracking,
    lastUpdatedAt,
    position,
    snapToRoad,
    status,
  ])

  const centerCameraOnPosition = useCallback(
    (snapshot: GeolocationCoordinatesSnapshot, immediate = false) => {
      const map = mapRef.current
      if (!map) {
        return
      }

      const targetZoom = Math.max(map.getZoom(), DEFAULT_GPS_FOCUS_ZOOM)
      lastCameraTargetRef.current = {
        lng: snapshot.longitude,
        lat: snapshot.latitude,
      }

      if (immediate) {
        map.easeTo(
          {
            center: [snapshot.longitude, snapshot.latitude],
            zoom: targetZoom,
            duration: 550,
            essential: true,
          },
          { raastaCamera: true },
        )
      } else {
        map.flyTo(
          {
            center: [snapshot.longitude, snapshot.latitude],
            zoom: targetZoom,
            duration: 750,
            essential: true,
          },
          { raastaCamera: true },
        )
      }
    },
    [mapRef],
  )

  // Pause follow-mode gracefully when the user manually pans the map.
  useEffect(() => {
    const map = mapRef.current
    if (!map) {
      return
    }

    const handleUserDragStart = (event: {
      originalEvent?: unknown
      raastaCamera?: boolean
    }) => {
      if (event.raastaCamera || !event.originalEvent) {
        return
      }
      if (isFollowingRef.current) {
        isFollowingRef.current = false
        setIsFollowing(false)
      }
    }

    map.on('dragstart', handleUserDragStart)
    return () => {
      map.off('dragstart', handleUserDragStart)
    }
  }, [mapRef, status])

  const attachLiveWatch = useCallback(
    (recenterOnFirstFix: boolean) => {
      if (!isGeolocationSupported()) {
        applyError({
          code: 'unsupported',
          message: 'Geolocation is not supported by this browser.',
        })
        return
      }
      if (watchIdRef.current !== null) {
        return
      }

      isTrackingRef.current = true
      setIsTracking(true)
      setIsSessionActive(true)

      void refreshPermissionState().then((perm) => {
        if (!isTrackingRef.current) return
        if (perm === 'prompt') {
          setStatus('permission_required')
        }
      })
      setStatus((prev) => (position ? 'tracking' : prev === 'waiting' ? 'locating' : 'tracking'))

      const id = watchLivePosition(
        (rawSnapshot) => {
          if (!isTrackingRef.current) {
            return
          }
          const accepted = applyReading(
            rawSnapshot,
            'tracking',
            transformWithRoadSnap,
          )
          if (!accepted || (!isFollowingRef.current && !recenterOnFirstFix)) {
            return
          }

          const prevTarget = lastCameraTargetRef.current
          const movedMeters = prevTarget
            ? haversineDistanceMeters(
                prevTarget.lng,
                prevTarget.lat,
                accepted.longitude,
                accepted.latitude,
              )
            : Infinity

          if (recenterOnFirstFix && !prevTarget && accepted) {
            centerCameraOnPosition(accepted, true)
          } else if (
            isFollowingRef.current &&
            !prevTarget &&
            movedMeters >= MIN_FOLLOW_MOVE_METERS
          ) {
            centerCameraOnPosition(accepted, true)
          } else if (movedMeters >= 2000 && isFollowingRef.current) {
            // Instant leap only for large initial jump; fine motion is smoothed at 60 FPS by useVehiclePlayback
            centerCameraOnPosition(accepted, true)
          }
        },
        (geoError) => {
          if (
            geoError.code === 'permission_denied' ||
            geoError.code === 'unsupported'
          ) {
            if (watchIdRef.current !== null) {
              clearLiveWatch(watchIdRef.current)
              watchIdRef.current = null
            }
            isTrackingRef.current = false
            setIsTracking(false)
            setIsFollowing(false)
          }
          applyError(geoError)
        },
      )

      if (id !== null) {
        watchIdRef.current = id
      } else {
        isTrackingRef.current = false
        setIsTracking(false)
        setIsFollowing(false)
      }
    },
    [
      applyError,
      applyReading,
      centerCameraOnPosition,
      position,
      refreshPermissionState,
      setStatus,
      transformWithRoadSnap,
    ],
  )

  // Resume active location/tracking cleanly after a page refresh (only if user opted in previously)
  useEffect(() => {
    if (hasRestoredOnMountRef.current || !initialPersisted?.isActive) {
      return
    }
    hasRestoredOnMountRef.current = true

    if (initialPersisted.isTracking) {
      attachLiveWatch(false)
      return
    }

    // Refresh active GPS fix quietly without disrupting map camera
    requestCurrentLocation(undefined, undefined, transformWithRoadSnap)
  }, [
    attachLiveWatch,
    initialPersisted,
    requestCurrentLocation,
    transformWithRoadSnap,
  ])

  const stopTracking = useCallback(() => {
    if (watchIdRef.current !== null) {
      clearLiveWatch(watchIdRef.current)
      watchIdRef.current = null
    }
    isTrackingRef.current = false
    setIsTracking(false)
    setStatus((prev) => {
      if (prev === 'tracking' || prev === 'locating') {
        return position ? 'connected' : 'waiting'
      }
      return prev
    })
  }, [position, setStatus])

  const clearLocationSession = useCallback(() => {
    if (watchIdRef.current !== null) {
      clearLiveWatch(watchIdRef.current)
      watchIdRef.current = null
    }
    isTrackingRef.current = false
    isFollowingRef.current = false
    setIsTracking(false)
    setIsFollowing(false)
    setIsSessionActive(false)
    clearReading()
    clearPersistedGpsSession()
  }, [clearReading])

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null) {
        clearLiveWatch(watchIdRef.current)
        watchIdRef.current = null
      }
      isTrackingRef.current = false
    }
  }, [])

  const requestAndCenterLocation = useCallback(
    (onLocated?: (snapshot: GeolocationCoordinatesSnapshot) => void) => {
      setIsSessionActive(true)
      requestCurrentLocation(
        (snapshot, isUpgrade) => {
          centerCameraOnPosition(snapshot, isUpgrade)
          onLocated?.(snapshot)
        },
        undefined,
        transformWithRoadSnap,
      )
    },
    [centerCameraOnPosition, requestCurrentLocation, transformWithRoadSnap],
  )

  const recalibrateLocation = useCallback(() => {
    requestAndCenterLocation()
  }, [requestAndCenterLocation])

  const recenterOnLocation = useCallback(() => {
    if (position) {
      centerCameraOnPosition(position, false)
      return
    }
    requestAndCenterLocation()
  }, [centerCameraOnPosition, position, requestAndCenterLocation])

  const startTracking = useCallback(() => {
    isFollowingRef.current = true
    setIsFollowing(true)
    attachLiveWatch(true)
  }, [attachLiveWatch])

  const toggleTracking = useCallback(() => {
    if (isTrackingRef.current) {
      stopTracking()
    } else {
      startTracking()
    }
  }, [startTracking, stopTracking])

  const setFollowMode = useCallback(
    (enabled: boolean, recenter = true) => {
      isFollowingRef.current = enabled
      setIsFollowing(enabled)
      if (enabled && recenter && position) {
        centerCameraOnPosition(position, true)
      }
    },
    [centerCameraOnPosition, position],
  )

  const toggleFollowMode = useCallback(() => {
    setFollowMode(!isFollowingRef.current)
  }, [setFollowMode])

  const toggleSnapToRoad = useCallback(() => {
    const next = !snapToRoadRef.current
    snapToRoadRef.current = next
    setSnapToRoad(next)
  }, [])

  return {
    locationState: {
      status,
      position,
      error,
      isTracking,
      isFollowing,
      snapToRoad,
      isCalibrating,
      lastUpdatedAt,
      permissionState,
    },
    requestAndCenterLocation,
    recalibrateLocation,
    recenterOnLocation,
    startTracking,
    stopTracking,
    toggleTracking,
    setFollowMode,
    toggleFollowMode,
    toggleSnapToRoad,
    clearLocationSession,
  }
}
