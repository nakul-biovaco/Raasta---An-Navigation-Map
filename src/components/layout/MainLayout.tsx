import type { ReactNode } from 'react'
import type {
  CorridorTrafficResponse,
  FlyoverGuidanceEvent,
} from '@raasta/shared-types'
import type { UseRouteCalculationResult } from '../../hooks/useRouteCalculation'
import type { UseTripTimelineResult } from '../../hooks/useTripTimeline'
import type { NavigationMode } from '../../hooks/useVehiclePlayback'
import type { CorridorDownloadProgress } from '../../services/corridorOfflineDb'
import type { TripTimelineRecord } from '../../services/tripTimelineDb'
import type {
  GeolocationCoordinatesSnapshot,
  GpsStatus,
} from '../../types/location'
import type { PlaceCoordinates, SelectedLocation } from '../../types/place'
import { AppSidebar } from './AppSidebar'

interface MainLayoutProps {
  children: ReactNode
  origin: SelectedLocation | null
  destination: SelectedLocation | null
  gpsProximity: PlaceCoordinates | null
  gpsPosition: GeolocationCoordinatesSnapshot | null
  gpsStatus: GpsStatus
  routeControl: UseRouteCalculationResult
  navigationMode: NavigationMode
  corridorProgress: CorridorDownloadProgress
  traffic: CorridorTrafficResponse | null
  focusedFlyoverId?: string | null
  onInspectFlyover?: (flyover: FlyoverGuidanceEvent) => void
  timeline: UseTripTimelineResult
  isMobileExpanded: boolean
  onToggleMobileExpand: () => void
  onCollapseMobileSheet: () => void
  onStartLiveNavigation: () => void
  onStartRoadPreview: () => void
  onReplayTimelineRoute: (trip: TripTimelineRecord) => void
  onSelectOrigin: (location: SelectedLocation) => void
  onSelectDestination: (location: SelectedLocation) => void
  onClearOrigin: () => void
  onClearDestination: () => void
  onSwapLocations: () => void
  onUseGpsAsOrigin: () => void
}

export function MainLayout({
  children,
  origin,
  destination,
  gpsProximity,
  gpsPosition,
  gpsStatus,
  routeControl,
  navigationMode,
  corridorProgress,
  traffic,
  focusedFlyoverId = null,
  onInspectFlyover,
  timeline,
  isMobileExpanded,
  onToggleMobileExpand,
  onCollapseMobileSheet,
  onStartLiveNavigation,
  onStartRoadPreview,
  onReplayTimelineRoute,
  onSelectOrigin,
  onSelectDestination,
  onClearOrigin,
  onClearDestination,
  onSwapLocations,
  onUseGpsAsOrigin,
}: MainLayoutProps) {
  return (
    <div className="raasta-main-layout">
      <AppSidebar
        origin={origin}
        destination={destination}
        gpsProximity={gpsProximity}
        gpsPosition={gpsPosition}
        gpsStatus={gpsStatus}
        routeControl={routeControl}
        navigationMode={navigationMode}
        corridorProgress={corridorProgress}
        traffic={traffic}
        focusedFlyoverId={focusedFlyoverId}
        onInspectFlyover={onInspectFlyover}
        timeline={timeline}
        isMobileExpanded={isMobileExpanded}
        onToggleMobileExpand={onToggleMobileExpand}
        onCollapseMobileSheet={onCollapseMobileSheet}
        onStartLiveNavigation={onStartLiveNavigation}
        onStartRoadPreview={onStartRoadPreview}
        onReplayTimelineRoute={onReplayTimelineRoute}
        onSelectOrigin={onSelectOrigin}
        onSelectDestination={onSelectDestination}
        onClearOrigin={onClearOrigin}
        onClearDestination={onClearDestination}
        onSwapLocations={onSwapLocations}
        onUseGpsAsOrigin={onUseGpsAsOrigin}
      />
      <main className="raasta-map-pane" aria-label="Interactive map area">
        {children}
      </main>
    </div>
  )
}
