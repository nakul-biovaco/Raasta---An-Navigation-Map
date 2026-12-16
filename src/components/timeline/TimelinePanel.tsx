import { useState } from 'react'
import type { UseTripTimelineResult } from '../../hooks/useTripTimeline'
import type {
  TripTimelineRecord,
  TripTravelMode,
} from '../../services/tripTimelineDb'

interface TimelinePanelProps {
  timeline: UseTripTimelineResult
  onReplayRoute: (trip: TripTimelineRecord) => void
  onSwitchToRouteTab: () => void
  onCollapseMobileSheet?: () => void
}

const MODE_LABELS: Record<TripTravelMode, string> = {
  live_nav: 'Live Nav',
  live_gps: 'Free GPS',
  road_preview: 'Road Check',
}

const VEHICLE_LABELS: Record<TripTimelineRecord['vehicleType'], string> = {
  car: 'Car',
  motorcycle: 'Motorcycle',
  bicycle: 'Bicycle',
  truck: 'Truck',
}

const PREF_LABELS: Record<TripTimelineRecord['preferenceMode'], string> = {
  fastest: 'Fastest',
  shortest: 'Shortest',
  balanced: 'Balanced',
  scenic: 'Local / Scenic',
}

function formatDurationCompact(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds))
  const hrs = Math.floor(safe / 3600)
  const mins = Math.floor((safe % 3600) / 60)
  const secs = safe % 60
  if (hrs > 0) return `${hrs}h ${mins}m`
  if (mins > 0) return `${mins}m ${secs.toString().padStart(2, '0')}s`
  return `${secs}s`
}

function formatTimestamp(ts: number): string {
  const date = new Date(ts)
  const now = new Date()
  const isToday =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear()
  const timeStr = date.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  })
  if (isToday) return `Today, ${timeStr}`
  return `${date.toLocaleDateString([], {
    day: 'numeric',
    month: 'short',
  })}, ${timeStr}`
}

export function TimelinePanel({
  timeline,
  onReplayRoute,
  onSwitchToRouteTab,
  onCollapseMobileSheet,
}: TimelinePanelProps) {
  const {
    deviceProfile,
    allDevices,
    selectedDeviceFilter,
    setSelectedDeviceFilter,
    trips,
    stats,
    isLoading,
    activeRecording,
    inspectedTrip,
    inspectTrip,
    renameDevice,
    deleteTrip,
    clearCurrentDeviceHistory,
    exportTimelineJson,
  } = timeline

  const [isEditingDevice, setIsEditingDevice] = useState(false)
  const [deviceDraft, setDeviceDraft] = useState(deviceProfile.deviceLabel)

  const handleSaveDeviceName = () => {
    void renameDevice(deviceDraft)
    setIsEditingDevice(false)
  }

  const showingAllDevices = selectedDeviceFilter === 'all'

  return (
    <div className="raasta-timeline-panel" aria-label="Device journey timeline">
      {/* Device identity & storage bar */}
      <section className="raasta-tl-device-card">
        <div className="raasta-tl-device-head">
          <div className="raasta-tl-device-id-wrap">
            <span className="raasta-tl-device-dot" aria-hidden="true" />
            {isEditingDevice ? (
              <div className="raasta-tl-rename-row">
                <input
                  type="text"
                  value={deviceDraft}
                  onChange={(e) => setDeviceDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveDeviceName()
                    if (e.key === 'Escape') setIsEditingDevice(false)
                  }}
                  maxLength={40}
                  className="raasta-tl-rename-input"
                  aria-label="Device name"
                />
                <button
                  type="button"
                  className="raasta-tl-chip-btn is-primary"
                  onClick={handleSaveDeviceName}
                >
                  Save
                </button>
              </div>
            ) : (
              <div>
                <strong className="raasta-tl-device-name">
                  {deviceProfile.deviceLabel}
                </strong>
                <span className="raasta-tl-device-meta">
                  Local DB · ID {deviceProfile.deviceId}
                </span>
              </div>
            )}
          </div>

          {!isEditingDevice && (
            <button
              type="button"
              className="raasta-tl-chip-btn"
              onClick={() => {
                setDeviceDraft(deviceProfile.deviceLabel)
                setIsEditingDevice(true)
              }}
            >
              Rename
            </button>
          )}
        </div>

        <div className="raasta-tl-toolbar-row">
          <div className="raasta-tl-scope-pills" role="group" aria-label="Device filter">
            <button
              type="button"
              className={`raasta-tl-pill ${
                selectedDeviceFilter === deviceProfile.deviceId ? 'is-active' : ''
              }`}
              onClick={() => setSelectedDeviceFilter(deviceProfile.deviceId)}
            >
              This Device
            </button>
            {allDevices.length > 1 && (
              <button
                type="button"
                className={`raasta-tl-pill ${
                  selectedDeviceFilter === 'all' ? 'is-active' : ''
                }`}
                onClick={() => setSelectedDeviceFilter('all')}
              >
                All ({allDevices.length})
              </button>
            )}
          </div>

          <div className="raasta-tl-export-actions">
            {trips.length > 0 && (
              <>
                <button
                  type="button"
                  className="raasta-tl-chip-btn"
                  onClick={exportTimelineJson}
                  title="Export device trip history JSON"
                >
                  Export
                </button>
                <button
                  type="button"
                  className="raasta-tl-chip-btn is-danger"
                  onClick={() => {
                    void clearCurrentDeviceHistory()
                  }}
                  title="Clear trips stored on this device"
                >
                  Clear
                </button>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Active recording banner */}
      {activeRecording && (
        <section className="raasta-tl-recording-banner" aria-live="polite">
          <div className="raasta-tl-rec-left">
            <span className="raasta-tl-rec-pulse" aria-hidden="true" />
            <div>
              <strong>Recording {MODE_LABELS[activeRecording.mode]}</strong>
              <span>
                {activeRecording.distanceKm.toFixed(2)} km ·{' '}
                {formatDurationCompact(activeRecording.durationSeconds)}
                {activeRecording.maxSpeedKmh > 0
                  ? ` · Peak ${activeRecording.maxSpeedKmh} km/h`
                  : ''}
              </span>
            </div>
          </div>
          <span className="raasta-tl-rec-badge">AUTO-SAVE</span>
        </section>
      )}

      {/* Summary metrics */}
      <div className="raasta-tl-stats-row">
        <div className="raasta-tl-stat-box">
          <span className="raasta-tl-stat-val">{stats.totalTrips}</span>
          <span className="raasta-tl-stat-lbl">Trips</span>
        </div>
        <div className="raasta-tl-stat-box">
          <span className="raasta-tl-stat-val">{stats.totalDistanceKm} km</span>
          <span className="raasta-tl-stat-lbl">Recorded</span>
        </div>
        <div className="raasta-tl-stat-box">
          <span className="raasta-tl-stat-val">
            {stats.topSpeedKmh > 0 ? `${stats.topSpeedKmh} km/h` : '--'}
          </span>
          <span className="raasta-tl-stat-lbl">Top Speed</span>
        </div>
      </div>

      {/* Trip Timeline feed */}
      {isLoading ? (
        <div className="raasta-tl-empty">Loading device timeline…</div>
      ) : trips.length === 0 ? (
        <div className="raasta-tl-empty">
          <strong>No trips saved on this device yet</strong>
          <p>
            Start live navigation or enable GPS tracking — RaastaAI automatically
            stores each route, vehicle type, speed, and GPS accuracy in your device’s
            local IndexedDB.
          </p>
          <button
            type="button"
            className="raasta-tl-chip-btn is-primary"
            onClick={onSwitchToRouteTab}
          >
            Plan a Route
          </button>
        </div>
      ) : (
        <ul className="raasta-tl-list">
          {trips.map((trip) => {
            const isInspecting = inspectedTrip?.id === trip.id
            const canShowTrack =
              trip.recordedPath.length >= 2 ||
              (trip.plannedPath !== undefined && trip.plannedPath.length >= 2)
            const canRepeat = trip.origin !== null && trip.destination !== null

            return (
              <li
                key={trip.id}
                className={`raasta-tl-card ${isInspecting ? 'is-inspected' : ''}`}
              >
                <div className="raasta-tl-card-top">
                  <div className="raasta-tl-title-block">
                    <h4 className="raasta-tl-route-name">{trip.routeLabel}</h4>
                    <span className="raasta-tl-time">
                      {formatTimestamp(trip.startedAt)}
                      {showingAllDevices ? ` · ${trip.deviceLabel}` : ''}
                    </span>
                  </div>

                  <span className={`raasta-tl-mode-pill is-${trip.mode}`}>
                    {MODE_LABELS[trip.mode]}
                  </span>
                </div>

                <div className="raasta-tl-badges">
                  <span className="raasta-tl-tag">
                    {VEHICLE_LABELS[trip.vehicleType]}
                  </span>
                  <span className="raasta-tl-tag">
                    {PREF_LABELS[trip.preferenceMode]}
                  </span>
                  {trip.avoidTolls && (
                    <span className="raasta-tl-tag is-toll">Toll-Free</span>
                  )}
                  {trip.avoidHighways && (
                    <span className="raasta-tl-tag">No Hwy</span>
                  )}
                </div>

                <p className="raasta-tl-corridor">{trip.corridorSummary}</p>

                <div className="raasta-tl-metrics">
                  <span>
                    <strong>{(trip.actualDistanceMeters / 1000).toFixed(2)} km</strong>
                    {trip.plannedDistanceMeters
                      ? ` / ${(trip.plannedDistanceMeters / 1000).toFixed(1)} km`
                      : ''}
                  </span>
                  <span>{formatDurationCompact(trip.durationSeconds)}</span>
                  <span>
                    Avg {trip.avgSpeedKmh} · Max {trip.maxSpeedKmh} km/h
                  </span>
                  {trip.avgGpsAccuracyMeters !== null && (
                    <span className="raasta-tl-gps-acc">
                      ±{trip.avgGpsAccuracyMeters} m GPS
                    </span>
                  )}
                </div>

                <div className="raasta-tl-card-actions">
                  {canShowTrack && (
                    <button
                      type="button"
                      className={`raasta-tl-chip-btn ${
                        isInspecting ? 'is-primary' : ''
                      }`}
                      onClick={() => {
                        if (isInspecting) {
                          inspectTrip(null)
                        } else {
                          inspectTrip(trip)
                          onCollapseMobileSheet?.()
                        }
                      }}
                    >
                      {isInspecting ? 'Hide Track' : 'View on Map'}
                    </button>
                  )}

                  {canRepeat && (
                    <button
                      type="button"
                      className="raasta-tl-chip-btn"
                      onClick={() => {
                        inspectTrip(null)
                        onReplayRoute(trip)
                        onSwitchToRouteTab()
                      }}
                    >
                      Repeat Route
                    </button>
                  )}

                  <button
                    type="button"
                    className="raasta-tl-chip-btn is-danger"
                    onClick={() => {
                      void deleteTrip(trip.id)
                    }}
                    aria-label={`Delete ${trip.routeLabel}`}
                  >
                    Delete
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

