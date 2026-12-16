import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MainLayout } from './components/layout/MainLayout'
import { IndiaMap } from './components/map/IndiaMap'
import type { FlyoverGuidanceEvent, RoadsidePoiItem } from '@raasta/shared-types'
import { useCorridorIntelligence } from './hooks/useCorridorIntelligence'
import { useLocationTracking } from './hooks/useLocationTracking'
import { useMapLibreMap } from './hooks/useMapLibreMap'
import { useCorridorOfflineCache } from './hooks/useCorridorOfflineCache'
import { useRouteCalculation } from './hooks/useRouteCalculation'
import { useTripTimeline } from './hooks/useTripTimeline'
import { useVehiclePlayback } from './hooks/useVehiclePlayback'
import { voiceNavigationService } from './services/voiceNavigationService'
import { fetchApiHealth } from './services/api/raastaApi'
import {
  loadPersistedPlannerSession,
  savePersistedPlannerSession,
} from './services/sessionPersistence'
import type { TripTimelineRecord } from './services/tripTimelineDb'
import type { SelectedLocation } from './types/place'
import './App.css'

export function App() {
  const {
    mapRef,
    containerRef,
    controlsMountEl,
    bottomLeftMountEl,
    status,
    errorMessage,
    styleError,
    activeStyleId,
    isStyleSwitching,
    isStyleReady,
    styleRevision,
    viewState,
    actions,
    selectStyle,
    clearStyleError,
    retry,
  } = useMapLibreMap()

  const persistedPlanner = useMemo(() => loadPersistedPlannerSession(), [])

  const [origin, setOrigin] = useState<SelectedLocation | null>(
    () => persistedPlanner?.origin ?? null,
  )
  const [destination, setDestination] = useState<SelectedLocation | null>(
    () => persistedPlanner?.destination ?? null,
  )

  const routeCalc = useRouteCalculation({
    origin,
    destination,
    initialVehicleType: persistedPlanner?.vehicleType,
    initialPreferences: persistedPlanner?.preferences,
    restoreRouteOnMount: Boolean(
      persistedPlanner?.hadActiveRoute &&
        persistedPlanner.origin &&
        persistedPlanner.destination,
    ),
  })

  const locationTracking = useLocationTracking(mapRef, routeCalc.activeRoute)

  const gpsPosition = locationTracking.locationState.position

  // Silently wake cloud backend while user plans locations so route calculation feels instant
  useEffect(() => {
    void fetchApiHealth().catch(() => {
      // Non-fatal: active route/traffic calls surface actionable server diagnostics if offline
    })
  }, [])
  const [isMobileSheetExpanded, setIsMobileSheetExpanded] = useState(true)
  const [focusedFlyoverId, setFocusedFlyoverId] = useState<string | null>(null)

  const handleSyncGpsFollow = useCallback(
    (enabled: boolean) => {
      locationTracking.setFollowMode(enabled, false)
    },
    [locationTracking],
  )

  const playback = useVehiclePlayback({
    mapRef,
    vehicleType: routeCalc.vehicleType,
    activeRoute: routeCalc.activeRoute,
    origin,
    destination,
    gpsPosition,
    isGpsTracking: locationTracking.locationState.isTracking,
    isGpsFollowing: locationTracking.locationState.isFollowing,
    onStartLiveGps: locationTracking.startTracking,
    onStopLiveGps: locationTracking.stopTracking,
    onSetGpsFollowing: handleSyncGpsFollow,
  })

  const { corridorProgress } = useCorridorOfflineCache({
    activeRoute: routeCalc.activeRoute,
    navigationMode: playback.navigationMode,
    ecoMode: playback.ecoMode,
  })

  const corridorIntel = useCorridorIntelligence({
    activeRoute: routeCalc.activeRoute,
    vehicleType: routeCalc.vehicleType,
    origin,
    destination,
    gpsPosition,
    navigationMode: playback.navigationMode,
    progressRatio: playback.progressRatio,
    liveSpeedKmh: playback.liveSpeedKmh,
    isVoiceMuted: playback.isVoiceMuted,
    mapCenter: { lng: viewState.lng, lat: viewState.lat },
  })

  const handleRouteViaPitStop = useCallback(
    async (poi: RoadsidePoiItem) => {
      const fromCoords = gpsPosition
        ? { latitude: gpsPosition.latitude, longitude: gpsPosition.longitude }
        : origin?.coordinates ?? null
      const ok = await routeCalc.routeViaPitStop(
        {
          latitude: poi.latitude,
          longitude: poi.longitude,
          name: poi.name,
          address: poi.address,
        },
        fromCoords,
      )
      if (!ok) return
      corridorIntel.closePoiPanel()
      setIsMobileSheetExpanded(false)
      if (!playback.isVoiceMuted) {
        const distLabel =
          poi.distanceFromCurrentMeters >= 1000
            ? `${(poi.distanceFromCurrentMeters / 1000).toFixed(1)} kilometres`
            : `${Math.max(50, Math.round(poi.distanceFromCurrentMeters / 50) * 50)} metres`
        voiceNavigationService.speak(
          `Route updated via ${poi.name}, ${distLabel} ahead. Starting ride.`,
          { interrupt: true },
        )
      }
      if (playback.navigationMode !== 'live_nav') {
        playback.startLiveNavigation()
      }
    },
    [corridorIntel, gpsPosition, origin, playback, routeCalc],
  )

  const handleRideDirectPoi = useCallback(
    async (poi: RoadsidePoiItem) => {
      const riderOrigin: SelectedLocation = gpsPosition
        ? {
            id: 'gps-direct-origin',
            name: 'My Current Location',
            address: `${gpsPosition.latitude.toFixed(5)}°, ${gpsPosition.longitude.toFixed(5)}°`,
            coordinates: {
              latitude: gpsPosition.latitude,
              longitude: gpsPosition.longitude,
            },
            provider: 'browser-gps',
          }
        : origin ?? {
            id: 'map-center-origin',
            name: 'Current Map Area',
            address: `${viewState.lat.toFixed(4)}°, ${viewState.lng.toFixed(4)}°`,
            coordinates: { latitude: viewState.lat, longitude: viewState.lng },
            provider: 'map-center',
          }

      const nextDest: SelectedLocation = {
        id: poi.id,
        name: poi.name,
        address: poi.address || (poi.category === 'fuel' ? 'Petrol Pump' : 'Hospital'),
        coordinates: { latitude: poi.latitude, longitude: poi.longitude },
        provider: 'raasta-poi',
      }
      setOrigin(riderOrigin)
      setDestination(nextDest)
      const ok = await routeCalc.routeDirectToPoi(riderOrigin, nextDest)
      if (!ok) return
      corridorIntel.closePoiPanel()
      setIsMobileSheetExpanded(false)
      if (!playback.isVoiceMuted) {
        const distLabel =
          poi.distanceFromCurrentMeters >= 1000
            ? `${(poi.distanceFromCurrentMeters / 1000).toFixed(1)} kilometres`
            : `${Math.max(50, Math.round(poi.distanceFromCurrentMeters / 50) * 50)} metres`
        voiceNavigationService.speak(
          `Navigating to ${poi.name}, ${distLabel} away.`,
          { interrupt: true },
        )
      }
      playback.startLiveNavigation()
    },
    [corridorIntel, gpsPosition, origin, playback, routeCalc, viewState.lat, viewState.lng],
  )

  useEffect(() => {
    playback.syncTrafficTelemetry(corridorIntel.traffic)
  }, [corridorIntel.traffic, playback])

  const timeline = useTripTimeline({
    navigationMode: playback.navigationMode,
    isPlayingPreview: playback.isPlaying,
    isGpsTracking: locationTracking.locationState.isTracking,
    gpsPosition,
    liveSpeedKmh: playback.liveSpeedKmh,
    traveledPreviewKm: playback.traveledKm,
    vehicleType: routeCalc.vehicleType,
    preferenceMode: routeCalc.preferences.mode,
    avoidTolls: routeCalc.preferences.avoidTolls,
    avoidHighways: routeCalc.preferences.avoidHighways,
    activeRoute: routeCalc.activeRoute,
    origin,
    destination,
  })

  const handleReplayTimelineRoute = useCallback(
    (trip: TripTimelineRecord) => {
      if (trip.origin) setOrigin(trip.origin)
      if (trip.destination) setDestination(trip.destination)
      routeCalc.setVehicleType(trip.vehicleType)
      routeCalc.selectPreferenceMode(trip.preferenceMode)
      if (trip.avoidTolls !== routeCalc.preferences.avoidTolls) {
        routeCalc.toggleAvoidTolls()
      }
      if (trip.avoidHighways !== routeCalc.preferences.avoidHighways) {
        routeCalc.toggleAvoidHighways()
      }
    },
    [routeCalc],
  )

  // Instant Google-Maps-style off-route recalculation when live GPS leaves the active corridor
  const offRouteStreakRef = useRef(0)
  const lastRerouteAtRef = useRef(0)
  const lastReroutePointRef = useRef<{ lat: number; lng: number; offM: number } | null>(
    null,
  )
  const lastRerouteVoiceAtRef = useRef(0)

  useEffect(() => {
    if (playback.navigationMode !== 'live_nav' || !gpsPosition || !destination) {
      offRouteStreakRef.current = 0
      lastReroutePointRef.current = null
      return
    }

    if (routeCalc.isCalculating) {
      return
    }

    const offM = gpsPosition.offRouteMeters ?? 0
    const rawAcc = gpsPosition.rawAccuracy ?? gpsPosition.accuracy ?? 999

    if (gpsPosition.snapSource === 'route' || offM < 22) {
      offRouteStreakRef.current = 0
      lastReroutePointRef.current = null
      return
    }

    if (rawAcc > 95) {
      return
    }

    offRouteStreakRef.current += 1
    const streak = offRouteStreakRef.current
    const speedMps = gpsPosition.speed ?? 0

    const isStrongImmediateDeparture = offM >= 55 && streak >= 1
    const isConsistentDeparture =
      streak >= 2 &&
      (offM >= 32 || (offM >= 22 && gpsPosition.snapSource === 'road-tile' && speedMps >= 2.0))

    if (!isStrongImmediateDeparture && !isConsistentDeparture) {
      return
    }

    const prevPt = lastReroutePointRef.current
    let movedEnough = true
    if (prevPt) {
      const dLatM = (gpsPosition.latitude - prevPt.lat) * 111132.92
      const dLngM =
        (gpsPosition.longitude - prevPt.lng) *
        111412.84 *
        Math.cos((gpsPosition.latitude * Math.PI) / 180)
      const distFromPrevRerouteM = Math.hypot(dLatM, dLngM)
      movedEnough = distFromPrevRerouteM >= 18 || offM >= prevPt.offM + 25
    }

    const now = Date.now()
    if (movedEnough && now - lastRerouteAtRef.current >= 4200) {
      offRouteStreakRef.current = 0
      lastRerouteAtRef.current = now
      lastReroutePointRef.current = {
        lat: gpsPosition.latitude,
        lng: gpsPosition.longitude,
        offM,
      }
      if (!playback.isVoiceMuted && now - lastRerouteVoiceAtRef.current >= 7000) {
        lastRerouteVoiceAtRef.current = now
        voiceNavigationService.speak(
          'Off route. Recalculating from your current location.',
          { interrupt: true },
        )
      }
      void routeCalc
        .rerouteFromCoordinates(gpsPosition.latitude, gpsPosition.longitude)
        .then((ok) => {
          if (ok && !playback.isVoiceMuted) {
            voiceNavigationService.speak('Route updated.')
          }
        })
    }
  }, [
    destination,
    gpsPosition,
    playback.isVoiceMuted,
    playback.navigationMode,
    routeCalc,
  ])

  const handleStartLiveNavigation = useCallback(() => {
    setIsMobileSheetExpanded(false)
    playback.startLiveNavigation()
  }, [playback])

  const handleStartRoadPreview = useCallback(() => {
    setIsMobileSheetExpanded(false)
    playback.startRoadPreview()
  }, [playback])

  // Persist planner selections, active vehicle type, and route flag across browser refreshes
  useEffect(() => {
    savePersistedPlannerSession({
      origin,
      destination,
      vehicleType: routeCalc.vehicleType,
      preferences: routeCalc.preferences,
      hadActiveRoute: Boolean(routeCalc.route),
    })
  }, [
    destination,
    origin,
    routeCalc.preferences,
    routeCalc.route,
    routeCalc.vehicleType,
  ])

  const gpsProximityLat = gpsPosition?.latitude ?? null
  const gpsProximityLng = gpsPosition?.longitude ?? null
  const gpsProximity = useMemo(
    () =>
      gpsProximityLat !== null && gpsProximityLng !== null
        ? {
            latitude: gpsProximityLat,
            longitude: gpsProximityLng,
          }
        : null,
    [gpsProximityLat, gpsProximityLng],
  )

  const applyGpsPositionAsOrigin = useCallback(
    (latitude: number, longitude: number, accuracy: number | null) => {
      const accuracyLabel =
        accuracy !== null ? ` · ±${Math.round(accuracy)} m` : ''
      setOrigin({
        id: 'gps-current-location',
        name: 'My Current Location',
        address: `Browser GPS (${latitude.toFixed(5)}°, ${longitude.toFixed(5)}°${accuracyLabel})`,
        coordinates: { latitude, longitude },
        provider: 'browser-gps',
      })
    },
    [],
  )

  const handleUseGpsAsOrigin = useCallback(() => {
    if (gpsPosition) {
      applyGpsPositionAsOrigin(
        gpsPosition.latitude,
        gpsPosition.longitude,
        gpsPosition.accuracy,
      )
      return
    }
    locationTracking.requestAndCenterLocation((snapshot) => {
      applyGpsPositionAsOrigin(
        snapshot.latitude,
        snapshot.longitude,
        snapshot.accuracy,
      )
    })
  }, [applyGpsPositionAsOrigin, gpsPosition, locationTracking])

  const handleSwapLocations = useCallback(() => {
    setOrigin(destination)
    setDestination(origin)
  }, [destination, origin])

  const handleInspectFlyover = useCallback(
    (flyover: FlyoverGuidanceEvent) => {
      setFocusedFlyoverId(flyover.id)
      setIsMobileSheetExpanded(false)
      const map = mapRef.current
      if (map) {
        map.easeTo(
          {
            center: flyover.coordinate,
            zoom: Math.max(map.getZoom(), 16.8),
            pitch: Math.max(map.getPitch(), 50),
            duration: 750,
            essential: true,
          },
          { raastaCamera: true },
        )
      }
    },
    [mapRef],
  )

  return (
    <MainLayout
      origin={origin}
      destination={destination}
      gpsProximity={gpsProximity}
      gpsPosition={gpsPosition}
      gpsStatus={locationTracking.locationState.status}
      routeControl={routeCalc}
      navigationMode={playback.navigationMode}
      corridorProgress={corridorProgress}
      traffic={corridorIntel.traffic}
      focusedFlyoverId={focusedFlyoverId}
      onInspectFlyover={handleInspectFlyover}
      timeline={timeline}
      isMobileExpanded={isMobileSheetExpanded}
      onToggleMobileExpand={() => setIsMobileSheetExpanded((prev) => !prev)}
      onCollapseMobileSheet={() => setIsMobileSheetExpanded(false)}
      onStartLiveNavigation={handleStartLiveNavigation}
      onStartRoadPreview={handleStartRoadPreview}
      onReplayTimelineRoute={handleReplayTimelineRoute}
      onSelectOrigin={setOrigin}
      onSelectDestination={setDestination}
      onClearOrigin={() => setOrigin(null)}
      onClearDestination={() => setDestination(null)}
      onSwapLocations={handleSwapLocations}
      onUseGpsAsOrigin={handleUseGpsAsOrigin}
    >
      <IndiaMap
        mapRef={mapRef}
        containerRef={containerRef}
        controlsMountEl={controlsMountEl}
        bottomLeftMountEl={bottomLeftMountEl}
        status={status}
        errorMessage={errorMessage}
        styleError={styleError}
        activeStyleId={activeStyleId}
        isStyleSwitching={isStyleSwitching}
        isStyleReady={isStyleReady}
        styleRevision={styleRevision}
        viewState={viewState}
        actions={actions}
        selectStyle={selectStyle}
        clearStyleError={clearStyleError}
        onRetry={retry}
        locationTracking={locationTracking}
        origin={origin}
        destination={destination}
        routeOptions={routeCalc.routeOptions}
        selectedRouteIndex={routeCalc.selectedRouteIndex}
        onSelectRouteIndex={routeCalc.selectRouteIndex}
        playback={playback}
        onStartLiveNavigation={handleStartLiveNavigation}
        onStartRoadPreview={handleStartRoadPreview}
        vehicleType={routeCalc.vehicleType}
        timeline={timeline}
        corridorProgress={corridorProgress}
        corridorIntel={corridorIntel}
        isRoutingPoi={routeCalc.isCalculating}
        isRerouting={routeCalc.isRerouting}
        focusedFlyoverId={focusedFlyoverId}
        onInspectFlyover={handleInspectFlyover}
        onDismissFocusedFlyover={() => setFocusedFlyoverId(null)}
        onRouteViaPitStop={(poi) => {
          void handleRouteViaPitStop(poi)
        }}
        onRideDirectPoi={(poi) => {
          void handleRideDirectPoi(poi)
        }}
      />
    </MainLayout>
  )
}

export default App
