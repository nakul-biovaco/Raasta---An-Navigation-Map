import { useState } from 'react'
import { createPortal } from 'react-dom'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { RefObject } from 'react'
import type { Map as MapLibreMap } from 'maplibre-gl'
import { useMapLayers } from '../../hooks/useMapLayers'
import { useSatellitePrefetcher } from '../../hooks/useSatellitePrefetcher'
import type { UseLocationTrackingResult } from '../../hooks/useLocationTracking'
import type { MapCameraActions, MapStatus } from '../../hooks/useMapLibreMap'
import type { MapStyleId, MapViewState } from '../../types/map'
import type { SelectedLocation } from '../../types/place'
import {
  AlertIcon,
  CloseIcon,
  FuelPumpIcon,
  HospitalCrossIcon,
  RouteNavIcon,
} from '../Icons'
import { AccuracyCircle } from '../location/AccuracyCircle'
import { LocationMarker } from '../location/LocationMarker'
import { LocationStatus } from '../location/LocationStatus'
import type { SupportedRouteVehicle } from '../../hooks/useRouteCalculation'
import type { UseCorridorIntelligenceResult } from '../../hooks/useCorridorIntelligence'
import type { UseTripTimelineResult } from '../../hooks/useTripTimeline'
import type { UseVehiclePlaybackResult } from '../../hooks/useVehiclePlayback'
import type { CorridorDownloadProgress } from '../../services/corridorOfflineDb'
import type {
  FlyoverGuidanceEvent,
  RoadsidePoiItem,
  RouteResponse,
} from '@raasta/shared-types'
import { FlyoverGuidanceLayer } from './FlyoverGuidanceLayer'
import { LiveNavDock } from './LiveNavDock'
import { LocationMarkers } from './LocationMarkers'
import { RoadsideAssistSheet } from './RoadsideAssistSheet'
import { RoadsidePoiLayer } from './RoadsidePoiLayer'
import { RouteLayer } from './RouteLayer'
import { TimelineTraceLayer } from './TimelineTraceLayer'
import { TrafficCorridorLayer } from './TrafficCorridorLayer'
import { TurnByTurnBanner } from './TurnByTurnBanner'
import { Vehicle3DLayer } from './Vehicle3DLayer'
import { VehiclePlaybackBar } from './VehiclePlaybackBar'
import { SpeedometerHud } from './SpeedometerHud'
import { MapControlsPanel } from './MapControlsPanel'
import { MapLayerPanel } from './MapLayerPanel'
import { MapLegend } from './MapLegend'
import { MapStatus as MapStatusCard } from './MapStatus'
import { MapStyleSelector } from './MapStyleSelector'
import { MapToolbar } from './MapToolbar'
import type { ActiveToolbarPopover } from './MapToolbar'

interface IndiaMapProps {
  mapRef: RefObject<MapLibreMap | null>
  containerRef: RefObject<HTMLDivElement | null>
  controlsMountEl: HTMLDivElement | null
  bottomLeftMountEl: HTMLDivElement | null
  status: MapStatus
  errorMessage: string | null
  styleError: string | null
  activeStyleId: MapStyleId
  isStyleSwitching: boolean
  isStyleReady: boolean
  styleRevision: number
  viewState: MapViewState
  actions: MapCameraActions
  selectStyle: (styleId: MapStyleId) => void
  clearStyleError: () => void
  onRetry: () => void
  locationTracking: UseLocationTrackingResult
  origin: SelectedLocation | null
  destination: SelectedLocation | null
  routeOptions: RouteResponse[]
  selectedRouteIndex: number
  onSelectRouteIndex: (index: number) => void
  playback: UseVehiclePlaybackResult
  onStartLiveNavigation: () => void
  onStartRoadPreview: () => void
  vehicleType: SupportedRouteVehicle
  timeline: UseTripTimelineResult
  corridorProgress: CorridorDownloadProgress
  corridorIntel: UseCorridorIntelligenceResult
  isRoutingPoi: boolean
  isRerouting: boolean
  focusedFlyoverId: string | null
  onInspectFlyover: (flyover: FlyoverGuidanceEvent) => void
  onDismissFocusedFlyover: () => void
  onRouteViaPitStop: (poi: RoadsidePoiItem) => void
  onRideDirectPoi: (poi: RoadsidePoiItem) => void
}

export function IndiaMap({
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
  onRetry,
  locationTracking,
  origin,
  destination,
  routeOptions,
  selectedRouteIndex,
  onSelectRouteIndex,
  playback,
  onStartLiveNavigation,
  onStartRoadPreview,
  vehicleType,
  timeline,
  corridorProgress,
  corridorIntel,
  isRoutingPoi,
  isRerouting,
  focusedFlyoverId,
  onInspectFlyover,
  onDismissFocusedFlyover,
  onRouteViaPitStop,
  onRideDirectPoi,
}: IndiaMapProps) {
  const [openPopover, setOpenPopover] = useState<ActiveToolbarPopover>('none')

  const {
    viewMode,
    layers,
    settings3D,
    capabilities,
    layerControls,
    activeLayerCount,
    setViewMode,
    toggleLayer,
    update3DSetting,
    handleStyleSelect,
    handleResetView,
  } = useMapLayers({
    mapRef,
    isStyleReady,
    styleRevision,
    activeStyleId,
    viewState,
    actions,
    selectStyle,
  })

  const {
    locationState,
    requestAndCenterLocation,
    recalibrateLocation,
    recenterOnLocation,
    toggleTracking,
    setFollowMode,
    toggleFollowMode,
    toggleSnapToRoad,
    clearLocationSession,
  } = locationTracking

  const handleTogglePopover = (panel: Exclude<ActiveToolbarPopover, 'none'>) => {
    setOpenPopover((prev) => (prev === panel ? 'none' : panel))
  }

  const handleLocationButtonClick = () => {
    const isOpening = openPopover !== 'location'
    setOpenPopover((prev) => (prev === 'location' ? 'none' : 'location'))
    if (isOpening) {
      requestAndCenterLocation()
    }
  }

  const handleResetAll = () => {
    setFollowMode(false)
    handleResetView()
  }

  const isNavigatingLive = playback.navigationMode === 'live_nav'
  const isPreviewingRoad = playback.navigationMode === 'preview'
  const isIdleWithRoute = playback.navigationMode === 'idle' && playback.hasRoute
  const activeRoute = routeOptions[selectedRouteIndex] ?? null
  const hasSatelliteVisual = activeStyleId === 'satellite' || layers.satellite

  useSatellitePrefetcher({
    enabled: hasSatelliteVisual,
    ecoMode: playback.ecoMode,
    isCorridorCached:
      corridorProgress.status === 'ready' ||
      corridorProgress.status === 'downloading',
    navigationMode: playback.navigationMode,
    activeRoute,
    progressRatio: playback.progressRatio,
    centerLng:
      locationState.position?.longitude ?? viewState.lng,
    centerLat:
      locationState.position?.latitude ?? viewState.lat,
    headingDeg: playback.liveHeadingDeg,
    speedKmh: playback.liveSpeedKmh,
    zoom: viewState.zoom,
  })
  const hasTbtBanner =
    playback.turnGuidance !== null && playback.navigationMode !== 'idle'
  const hasBottomDock =
    isNavigatingLive ||
    isPreviewingRoad ||
    isIdleWithRoute ||
    (playback.showSpeedometer && playback.hasVehicle)
  const hasSpeedoDock =
    playback.showSpeedometer && playback.hasVehicle && !isNavigatingLive && !isPreviewingRoad

  return (
    <div
      className={`raasta-map-stage ${isNavigatingLive ? 'is-live-nav' : ''} ${
        isPreviewingRoad ? 'has-playback-dock' : ''
      } ${hasTbtBanner ? 'has-tbt-banner' : ''} ${
        hasBottomDock ? 'has-mobile-dock' : ''
      } ${isIdleWithRoute ? 'has-idle-dock' : ''} ${
        hasSpeedoDock ? 'has-speedo-dock' : ''
      }`}
    >
      <div
        ref={containerRef}
        className="raasta-map-canvas"
        aria-label="Interactive map of India"
      />

      <AccuracyCircle
        mapRef={mapRef}
        isStyleReady={isStyleReady}
        styleRevision={styleRevision}
        activeStyleId={activeStyleId}
        position={locationState.position}
      />

      <LocationMarker
        mapRef={mapRef}
        styleRevision={styleRevision}
        position={locationState.position}
        bearing={viewState.bearing}
        hidden={playback.isLiveGpsMotion}
      />

      <LocationMarkers
        mapRef={mapRef}
        styleRevision={styleRevision}
        origin={origin}
        destination={destination}
      />

      <div className="raasta-map-top-overlay">
        <MapStatusCard
          viewState={viewState}
          activeStyleId={activeStyleId}
          onResetIndia={handleResetAll}
        />

        <div className="raasta-toolbar-anchor">
          <MapToolbar
            activeStyleId={activeStyleId}
            viewMode={viewMode}
            activeLayerCount={activeLayerCount}
            openPopover={openPopover}
            gpsStatus={locationState.status}
            isTracking={locationState.isTracking}
            ecoMode={playback.ecoMode}
            onToggleEcoMode={playback.toggleEcoMode}
            onTogglePopover={handleTogglePopover}
            onChangeMode={setViewMode}
            onLocationClick={handleLocationButtonClick}
          />

          {openPopover === 'styles' && (
            <MapStyleSelector
              activeStyleId={activeStyleId}
              isStyleSwitching={isStyleSwitching}
              onSelectStyle={handleStyleSelect}
              onClose={() => setOpenPopover('none')}
            />
          )}

          {openPopover === 'layers' && (
            <MapLayerPanel
              controls={layerControls}
              layers={layers}
              settings3D={settings3D}
              pitch={viewState.pitch}
              capabilities={capabilities}
              onToggleLayer={toggleLayer}
              onUpdate3DSetting={update3DSetting}
              onSetPitch={actions.setImmediatePitch}
              onClose={() => setOpenPopover('none')}
            />
          )}

          {openPopover === 'location' && (
            <LocationStatus
              locationState={locationState}
              onLocateNow={requestAndCenterLocation}
              onRecenter={recenterOnLocation}
              onRecalibrate={recalibrateLocation}
              onToggleTracking={toggleTracking}
              onToggleFollow={toggleFollowMode}
              onToggleSnapToRoad={toggleSnapToRoad}
              onClearLocation={clearLocationSession}
              onClose={() => setOpenPopover('none')}
            />
          )}
        </div>
      </div>

      {(status === 'loading' || isStyleSwitching) && (
        <div className="raasta-loading-pill" role="status" aria-live="polite">
          <span className="raasta-loading-spinner" aria-hidden="true" />
          <span>
            {isStyleSwitching ? 'Applying map style…' : 'Loading India map…'}
          </span>
        </div>
      )}

      {styleError && status === 'ready' && (
        <div className="raasta-style-toast" role="alert">
          <span>{styleError}</span>
          <button
            type="button"
            className="raasta-toast-close"
            onClick={clearStyleError}
            aria-label="Dismiss map notice"
          >
            <CloseIcon className="raasta-icon-xs" />
          </button>
        </div>
      )}

      {status === 'error' && (
        <div className="raasta-error-backdrop" role="alert">
          <div className="raasta-error-card">
            <div className="raasta-error-icon-wrap">
              <AlertIcon className="raasta-error-icon" />
            </div>
            <h2 className="raasta-error-title">Map unavailable right now</h2>
            <p className="raasta-error-message">
              {errorMessage ??
                'Could not initialize the OpenFreeMap Liberty layer. Please check your connection or WebGL support.'}
            </p>
            <button
              type="button"
              className="raasta-retry-btn"
              onClick={onRetry}
            >
              Retry loading map
            </button>
          </div>
        </div>
      )}

      {bottomLeftMountEl &&
        createPortal(
          <div className="raasta-bottom-left-stack">
            <MapLegend />
          </div>,
          bottomLeftMountEl,
        )}

      <RouteLayer
        mapRef={mapRef}
        isStyleReady={isStyleReady}
        styleRevision={styleRevision}
        routes={routeOptions}
        selectedRouteIndex={selectedRouteIndex}
        originCoord={
          origin
            ? [origin.coordinates.longitude, origin.coordinates.latitude]
            : null
        }
        destCoord={
          destination
            ? [
                destination.coordinates.longitude,
                destination.coordinates.latitude,
              ]
            : null
        }
        disableAutoFitBounds={isNavigatingLive || isPreviewingRoad}
        onSelectRouteIndex={onSelectRouteIndex}
      />

      <FlyoverGuidanceLayer
        mapRef={mapRef}
        isStyleReady={isStyleReady}
        styleRevision={styleRevision}
        advisories={
          (routeOptions[selectedRouteIndex] ?? routeOptions[0])
            ?.flyoverAdvisories ?? []
        }
        focusedFlyoverId={focusedFlyoverId}
        onSelectFlyover={onInspectFlyover}
      />

      <TrafficCorridorLayer
        mapRef={mapRef}
        isStyleReady={isStyleReady}
        styleRevision={styleRevision}
        traffic={corridorIntel.traffic}
        enabled={layers.traffic}
        is3DMode={viewMode === '3d'}
        isVehicleMoving={playback.isPlaying || playback.isLiveGpsMotion}
      />

      <RoadsidePoiLayer
        mapRef={mapRef}
        isStyleReady={isStyleReady}
        styleRevision={styleRevision}
        pois={corridorIntel.poiResult?.items ?? []}
        selectedPoiId={corridorIntel.selectedPoiId}
        onSelectPoi={corridorIntel.selectPoi}
      />

      <Vehicle3DLayer
        mapRef={mapRef}
        isStyleReady={isStyleReady}
        styleRevision={styleRevision}
        poseRef={playback.poseRef}
        npcPosesRef={playback.npcPosesRef}
        activeRoute={activeRoute}
      />

      {!isNavigatingLive &&
        !isPreviewingRoad &&
        focusedFlyoverId &&
        (() => {
          const activeRoute = routeOptions[selectedRouteIndex] ?? routeOptions[0]
          const ev = activeRoute?.flyoverAdvisories?.find(
            (f) => f.id === focusedFlyoverId,
          )
          if (!ev) return null
          const isSkip =
            ev.action === 'keep_side_road' || ev.action === 'keep_surface_road'
          return (
            <section
              className={`raasta-flyover-inspect-card ${isSkip ? 'is-skip' : 'is-deck'}`}
              aria-label="Flyover split inspection"
            >
              <header className="raasta-fi-head">
                <span className="raasta-fi-badge">
                  {ev.action === 'keep_side_road'
                    ? `Side Road · Keep ${ev.recommendedSide.toUpperCase()}`
                    : ev.action === 'keep_surface_road'
                      ? `Surface Lane · Keep ${ev.recommendedSide.toUpperCase()}`
                      : ev.action === 'take_underpass'
                        ? `Underpass · Keep ${ev.recommendedSide.toUpperCase()}`
                        : `Flyover · Keep ${ev.recommendedSide.toUpperCase()}`}
                </span>
                <button
                  type="button"
                  className="raasta-poi-close"
                  onClick={onDismissFocusedFlyover}
                  aria-label="Close flyover inspection"
                >
                  <CloseIcon className="raasta-icon-xs" />
                </button>
              </header>
              <strong>{ev.headline}</strong>
              <p className="raasta-fi-safe">
                <strong>Safe:</strong> {ev.safeSideDetail.replace(/^Safe lane:\s*/i, '')}
              </p>
              <p className="raasta-fi-avoid">
                <strong>Avoid:</strong>{' '}
                {ev.harmfulSideWarning.replace(/^Harmful\s*\/\s*Avoid:\s*/i, '')}
              </p>
            </section>
          )
        })()}

      {!isNavigatingLive && !isPreviewingRoad && (
        <div
          className="raasta-poi-quickbar"
          role="group"
          aria-label="Find nearby roadside petrol pumps or hospitals"
        >
          <button
            type="button"
            className={`raasta-poi-quickbtn is-fuel ${
              corridorIntel.activePoiCategory === 'fuel' ? 'is-active' : ''
            }`}
            onClick={() => {
              if (corridorIntel.activePoiCategory === 'fuel') {
                corridorIntel.closePoiPanel()
              } else {
                void corridorIntel.searchRoadsidePois('fuel')
              }
            }}
          >
            <FuelPumpIcon className="raasta-icon-xs" />
            <span>Petrol</span>
          </button>

          <button
            type="button"
            className={`raasta-poi-quickbtn is-hosp ${
              corridorIntel.activePoiCategory === 'hospital' ? 'is-active' : ''
            }`}
            onClick={() => {
              if (corridorIntel.activePoiCategory === 'hospital') {
                corridorIntel.closePoiPanel()
              } else {
                void corridorIntel.searchRoadsidePois('hospital')
              }
            }}
          >
            <HospitalCrossIcon className="raasta-icon-xs" />
            <span>Hospital</span>
          </button>
        </div>
      )}

      {corridorIntel.activePoiCategory && (
        <RoadsideAssistSheet
          category={corridorIntel.activePoiCategory}
          poiResult={corridorIntel.poiResult}
          selectedPoiId={corridorIntel.selectedPoiId}
          isLoading={corridorIntel.isLoadingPoi}
          error={corridorIntel.poiError}
          hasActiveDestination={destination !== null}
          isRouting={isRoutingPoi}
          isUnderTbt={isNavigatingLive || isPreviewingRoad}
          onSelectPoi={corridorIntel.selectPoi}
          onRouteViaStop={onRouteViaPitStop}
          onRideDirect={onRideDirectPoi}
          onClose={corridorIntel.closePoiPanel}
        />
      )}

      <TimelineTraceLayer
        mapRef={mapRef}
        isStyleReady={isStyleReady}
        styleRevision={styleRevision}
        inspectedTrip={timeline.inspectedTrip}
      />

      {timeline.inspectedTrip && (
        <div
          className="raasta-tl-map-banner"
          role="status"
          aria-live="polite"
        >
          <span>
            Timeline Track · <strong>{timeline.inspectedTrip.routeLabel}</strong> (
            {(timeline.inspectedTrip.actualDistanceMeters / 1000).toFixed(2)} km)
          </span>
          <button
            type="button"
            className="raasta-tl-chip-btn"
            onClick={() => timeline.inspectTrip(null)}
          >
            Hide
          </button>
        </div>
      )}

      {hasTbtBanner && playback.turnGuidance && playback.navigationMode !== 'idle' && (
        <TurnByTurnBanner
          mode={playback.navigationMode}
          guidance={playback.turnGuidance}
          isGpsLocating={
            locationState.status === 'locating' ||
            locationState.status === 'permission_required'
          }
          isRerouting={isRerouting}
          isVoiceMuted={playback.isVoiceMuted}
          traffic={corridorIntel.traffic}
          onToggleVoice={playback.toggleVoiceMute}
          onRepeatVoice={playback.repeatVoiceInstruction}
          onExitNavigation={
            isNavigatingLive
              ? playback.stopLiveNavigation
              : playback.stopRoadPreview
          }
        />
      )}

      {playback.showSpeedometer && playback.hasVehicle && !isNavigatingLive && (
        <SpeedometerHud
          vehicleType={vehicleType}
          speedKmh={playback.liveSpeedKmh}
          maxSpeedKmh={playback.maxSpeedKmh}
          headingDeg={playback.liveHeadingDeg}
          isLiveGps={playback.isLiveGpsMotion}
          isPlayingSim={playback.isPlaying}
          isFollowing={playback.isFollowingVehicle}
          autoRotateMap={playback.autoRotateMap}
          sizeScale={playback.sizeScale}
          roadName={playback.activeRoadName}
          accuracyMeters={playback.gpsAccuracyMeters}
          snapSource={playback.gpsSnapSource}
          traffic={corridorIntel.traffic}
          queueAnalysis={playback.trafficQueueAnalysis}
          onToggleFollow={playback.toggleFollowVehicle}
          onRecenter={playback.recenterVehicle}
          onToggleAutoRotate={playback.toggleAutoRotateMap}
          onCycleSize={playback.cycleVehicleSize}
        />
      )}

      {isNavigatingLive && playback.turnGuidance && (
        <LiveNavDock
          vehicleType={vehicleType}
          speedKmh={playback.liveSpeedKmh}
          maxSpeedKmh={playback.maxSpeedKmh}
          headingDeg={playback.liveHeadingDeg}
          remainingMeters={playback.turnGuidance.remainingRouteMeters}
          remainingSeconds={playback.turnGuidance.remainingSeconds}
          isFollowing={playback.isFollowingVehicle}
          autoRotateMap={playback.autoRotateMap}
          sizeScale={playback.sizeScale}
          roadName={playback.activeRoadName}
          isGpsConnected={
            locationState.status === 'connected' ||
            locationState.status === 'tracking'
          }
          accuracyMeters={playback.gpsAccuracyMeters}
          snapSource={playback.gpsSnapSource}
          traffic={corridorIntel.traffic}
          queueAnalysis={playback.trafficQueueAnalysis}
          activePoiCategory={corridorIntel.activePoiCategory}
          onFindPoi={(cat) => {
            if (corridorIntel.activePoiCategory === cat) {
              corridorIntel.closePoiPanel()
            } else {
              void corridorIntel.searchRoadsidePois(cat)
            }
          }}
          onToggleFollow={playback.toggleFollowVehicle}
          onRecenter={playback.recenterVehicle}
          onToggleAutoRotate={playback.toggleAutoRotateMap}
          onCycleSize={playback.cycleVehicleSize}
          onEndNavigation={playback.stopLiveNavigation}
        />
      )}

      {isIdleWithRoute && (
        <div
          className="raasta-idle-nav-actions"
          role="group"
          aria-label="Start navigation or inspect road"
        >
          <button
            type="button"
            className="raasta-idle-start-btn"
            onClick={onStartLiveNavigation}
          >
            <RouteNavIcon className="raasta-icon-sm" />
            <span>Start</span>
          </button>

          <button
            type="button"
            className="raasta-idle-preview-btn"
            onClick={onStartRoadPreview}
          >
            <span>Preview Road</span>
          </button>
        </div>
      )}

      {isPreviewingRoad && playback.hasRoute && (
        <VehiclePlaybackBar
          vehicleType={vehicleType}
          isPlaying={playback.isPlaying}
          speedMultiplier={playback.speedMultiplier}
          sizeScale={playback.sizeScale}
          progressRatio={playback.progressRatio}
          traveledKm={playback.traveledKm}
          totalKm={playback.totalKm}
          speedKmh={playback.liveSpeedKmh}
          isFollowingVehicle={playback.isFollowingVehicle}
          autoRotateMap={playback.autoRotateMap}
          isSoundMuted={playback.isEngineSoundMuted}
          activePoiCategory={corridorIntel.activePoiCategory}
          onFindPoi={(cat) => {
            if (corridorIntel.activePoiCategory === cat) {
              corridorIntel.closePoiPanel()
            } else {
              void corridorIntel.searchRoadsidePois(cat)
            }
          }}
          onTogglePlay={playback.togglePlay}
          onResetToStart={playback.resetToStart}
          onScrubRatio={playback.scrubToRatio}
          onCycleSpeed={playback.cycleSpeed}
          onCycleSize={playback.cycleVehicleSize}
          onToggleFollow={playback.toggleFollowVehicle}
          onRecenter={playback.recenterVehicle}
          onToggleAutoRotate={playback.toggleAutoRotateMap}
          onToggleSound={playback.toggleEngineSoundMute}
          onExitPreview={playback.stopRoadPreview}
        />
      )}

      {controlsMountEl &&
        createPortal(
          <MapControlsPanel
            viewState={viewState}
            actions={actions}
            onResetView={handleResetAll}
          />,
          controlsMountEl,
        )}
    </div>
  )
}
