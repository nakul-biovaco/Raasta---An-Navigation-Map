import { useState } from 'react'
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
import { BookmarkIcon, RouteNavIcon } from '../Icons'
import { RoutePlanner } from '../planner/RoutePlanner'
import { SavedPlacesPanel } from '../planner/SavedPlacesPanel'
import { TimelinePanel } from '../timeline/TimelinePanel'
import { AppHeader } from './AppHeader'

interface AppSidebarProps {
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

type SidebarTab = 'directions' | 'saved' | 'timeline'

export function AppSidebar({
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
}: AppSidebarProps) {
  const [activeTab, setActiveTab] = useState<SidebarTab>('directions')

  return (
    <aside
      className={`raasta-sidebar ${isMobileExpanded ? 'is-expanded' : 'is-minimized'}`}
      aria-label="RaastaAI navigation workspace"
    >
      <AppHeader
        isMobileExpanded={isMobileExpanded}
        onToggleMobileExpand={onToggleMobileExpand}
      />

      <div className="raasta-sidebar-tabs" role="tablist" aria-label="Workspace mode">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'directions'}
          className={`raasta-tab-btn ${activeTab === 'directions' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('directions')}
        >
          <RouteNavIcon className="raasta-icon-sm" />
          <span>Directions</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'saved'}
          className={`raasta-tab-btn ${activeTab === 'saved' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('saved')}
        >
          <BookmarkIcon className="raasta-icon-sm" />
          <span>Saved Places</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'timeline'}
          className={`raasta-tab-btn ${activeTab === 'timeline' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('timeline')}
        >
          <svg viewBox="0 0 24 24" className="raasta-icon-sm" aria-hidden="true">
            <circle
              cx="12"
              cy="12"
              r="9"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.9}
            />
            <path
              d="M12 7v5l3.2 2"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.9}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span>Timeline</span>
          {timeline.activeRecording ? (
            <span className="raasta-tab-rec-dot" aria-label="Recording live trip" />
          ) : timeline.trips.length > 0 ? (
            <span className="raasta-tab-count">{timeline.trips.length}</span>
          ) : null}
        </button>
      </div>

      <div className="raasta-sidebar-scroll">
        {activeTab === 'directions' ? (
          <RoutePlanner
            origin={origin}
            destination={destination}
            gpsProximity={gpsProximity}
            gpsStatus={gpsStatus}
            routeControl={routeControl}
            navigationMode={navigationMode}
            corridorProgress={corridorProgress}
            traffic={traffic}
            focusedFlyoverId={focusedFlyoverId}
            onInspectFlyover={onInspectFlyover}
            onStartLiveNavigation={onStartLiveNavigation}
            onStartRoadPreview={onStartRoadPreview}
            onSelectOrigin={onSelectOrigin}
            onSelectDestination={onSelectDestination}
            onClearOrigin={onClearOrigin}
            onClearDestination={onClearDestination}
            onSwapLocations={onSwapLocations}
            onUseGpsAsOrigin={onUseGpsAsOrigin}
          />
        ) : activeTab === 'saved' ? (
          <SavedPlacesPanel
            origin={origin}
            destination={destination}
            gpsPosition={gpsPosition}
            onSelectOrigin={onSelectOrigin}
            onSelectDestination={onSelectDestination}
            onSwitchToRouteTab={() => setActiveTab('directions')}
          />
        ) : (
          <TimelinePanel
            timeline={timeline}
            onReplayRoute={onReplayTimelineRoute}
            onSwitchToRouteTab={() => setActiveTab('directions')}
            onCollapseMobileSheet={onCollapseMobileSheet}
          />
        )}
      </div>
    </aside>
  )
}
