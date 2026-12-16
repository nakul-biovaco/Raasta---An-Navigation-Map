import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  LngLatCoordinate,
  RoutePreferenceMode,
  RouteResponse,
} from '@raasta/shared-types'
import {
  clearTripsForDevice,
  deleteTripRecord,
  downsampleTimelinePath,
  getOrCreateDeviceProfile,
  listStoredDevices,
  listTripRecords,
  saveDeviceRecord,
  summarizeTimelineStats,
  updateLocalDeviceLabel,
  upsertTripRecord,
} from '../services/tripTimelineDb'
import type {
  DeviceProfile,
  TimelineSummaryStats,
  TripTimelineRecord,
  TripTravelMode,
} from '../services/tripTimelineDb'
import type { GeolocationCoordinatesSnapshot } from '../types/location'
import type { SelectedLocation } from '../types/place'
import type { SupportedRouteVehicle } from './useRouteCalculation'
import type { NavigationMode } from './useVehiclePlayback'

const ACTIVE_RESUME_LS_KEY = 'raasta_active_trip_resume_v1'

interface ActiveTripRecorder {
  tripId: string
  mode: TripTravelMode
  startedAt: number
  vehicleType: SupportedRouteVehicle
  preferenceMode: RoutePreferenceMode
  corridorSummary: string
  routeLabel: string
  avoidTolls: boolean
  avoidHighways: boolean
  origin: SelectedLocation | null
  destination: SelectedLocation | null
  plannedDistanceMeters: number | null
  plannedPath?: LngLatCoordinate[]
  actualDistanceMeters: number
  maxSpeedKmh: number
  speedSumKmh: number
  speedSamples: number
  accSumMeters: number
  accSamples: number
  bestAccMeters: number | null
  recordedPath: LngLatCoordinate[]
  lastPersistAtMs: number
}

export interface ActiveRecordingBanner {
  tripId: string
  mode: TripTravelMode
  distanceKm: number
  durationSeconds: number
  maxSpeedKmh: number
}

export interface UseTripTimelineOptions {
  navigationMode: NavigationMode
  isPlayingPreview: boolean
  isGpsTracking: boolean
  gpsPosition: GeolocationCoordinatesSnapshot | null
  liveSpeedKmh: number
  traveledPreviewKm: number
  vehicleType: SupportedRouteVehicle
  preferenceMode: RoutePreferenceMode
  avoidTolls: boolean
  avoidHighways: boolean
  activeRoute: RouteResponse | null
  origin: SelectedLocation | null
  destination: SelectedLocation | null
}

export interface UseTripTimelineResult {
  deviceProfile: DeviceProfile
  allDevices: DeviceProfile[]
  selectedDeviceFilter: string
  setSelectedDeviceFilter: (deviceIdOrAll: string) => void
  trips: TripTimelineRecord[]
  stats: TimelineSummaryStats
  isLoading: boolean
  activeRecording: ActiveRecordingBanner | null
  inspectedTrip: TripTimelineRecord | null
  inspectTrip: (trip: TripTimelineRecord | null) => void
  renameDevice: (newLabel: string) => Promise<void>
  deleteTrip: (tripId: string) => Promise<void>
  clearCurrentDeviceHistory: () => Promise<void>
  exportTimelineJson: () => void
  refreshTimeline: () => Promise<void>
}

function haversineMeters(a: LngLatCoordinate, b: LngLatCoordinate): number {
  const R = 6_371_008.8
  const dLat = ((b[1] - a[1]) * Math.PI) / 180
  const dLng = ((b[0] - a[0]) * Math.PI) / 180
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a[1] * Math.PI) / 180) *
      Math.cos((b[1] * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s))
}

function extractRouteMetadata(
  route: RouteResponse | null,
  origin: SelectedLocation | null,
  destination: SelectedLocation | null,
): { corridorSummary: string; routeLabel: string } {
  const segNames =
    route?.segments
      ?.map((s) => s.name)
      .filter((n): n is string => Boolean(n && n.trim())) ?? []
  const instNames =
    route?.instructions
      ?.map((i) => i.roadName)
      .filter((n): n is string => Boolean(n && n.trim())) ?? []
  const uniqueRoads = Array.from(new Set([...segNames, ...instNames]))
  const summary = uniqueRoads.slice(0, 2).join(' · ')

  if (summary) {
    return {
      corridorSummary: `Via ${summary}`,
      routeLabel:
        origin && destination
          ? `${origin.name} → ${destination.name}`
          : summary,
    }
  }

  return {
    corridorSummary:
      origin && destination
        ? `${origin.name} to ${destination.name}`
        : 'Open Road GPS Session',
    routeLabel:
      origin && destination
        ? `${origin.name} → ${destination.name}`
        : 'Live GPS Drive',
  }
}

function serializeActiveRecorder(
  rec: ActiveTripRecorder,
  profile: DeviceProfile,
  status: 'active' | 'completed',
): TripTimelineRecord {
  const now = Date.now()
  const durationSeconds = Math.max(1, Math.round((now - rec.startedAt) / 1000))
  const avgSpeedKmh =
    rec.speedSamples > 0
      ? Math.round(rec.speedSumKmh / rec.speedSamples)
      : rec.actualDistanceMeters > 20
        ? Math.round((rec.actualDistanceMeters / 1000) / (durationSeconds / 3600))
        : 0

  return {
    id: rec.tripId,
    deviceId: profile.deviceId,
    deviceLabel: profile.deviceLabel,
    status,
    mode: rec.mode,
    vehicleType: rec.vehicleType,
    preferenceMode: rec.preferenceMode,
    corridorSummary: rec.corridorSummary,
    routeLabel: rec.routeLabel,
    avoidTolls: rec.avoidTolls,
    avoidHighways: rec.avoidHighways,
    origin: rec.origin,
    destination: rec.destination,
    plannedDistanceMeters: rec.plannedDistanceMeters,
    actualDistanceMeters: Math.round(rec.actualDistanceMeters),
    startedAt: rec.startedAt,
    endedAt: status === 'completed' ? now : null,
    durationSeconds,
    avgSpeedKmh: Math.min(180, Math.max(0, avgSpeedKmh)),
    maxSpeedKmh: Math.round(rec.maxSpeedKmh),
    avgGpsAccuracyMeters:
      rec.accSamples > 0 ? Math.round(rec.accSumMeters / rec.accSamples) : null,
    bestGpsAccuracyMeters:
      rec.bestAccMeters !== null ? Math.round(rec.bestAccMeters) : null,
    recordedPath: rec.recordedPath,
    plannedPath: rec.plannedPath,
  }
}

function readResumeDraft(): ActiveTripRecorder | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(ACTIVE_RESUME_LS_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<ActiveTripRecorder>
    if (
      !parsed.tripId ||
      !parsed.startedAt ||
      Date.now() - parsed.startedAt > 6 * 3600 * 1000
    ) {
      window.localStorage.removeItem(ACTIVE_RESUME_LS_KEY)
      return null
    }
    return parsed as ActiveTripRecorder
  } catch {
    return null
  }
}

function writeResumeDraft(rec: ActiveTripRecorder | null): void {
  if (typeof window === 'undefined') return
  try {
    if (!rec) {
      window.localStorage.removeItem(ACTIVE_RESUME_LS_KEY)
      return
    }
    window.localStorage.setItem(
      ACTIVE_RESUME_LS_KEY,
      JSON.stringify({
        ...rec,
        recordedPath: downsampleTimelinePath(rec.recordedPath, 260),
      }),
    )
  } catch {
    // Ignore storage limits
  }
}

export function useTripTimeline({
  navigationMode,
  isPlayingPreview,
  isGpsTracking,
  gpsPosition,
  liveSpeedKmh,
  traveledPreviewKm,
  vehicleType,
  preferenceMode,
  avoidTolls,
  avoidHighways,
  activeRoute,
  origin,
  destination,
}: UseTripTimelineOptions): UseTripTimelineResult {
  const [deviceProfile, setDeviceProfile] = useState<DeviceProfile>(() =>
    getOrCreateDeviceProfile(),
  )
  const [allDevices, setAllDevices] = useState<DeviceProfile[]>(() => [
    getOrCreateDeviceProfile(),
  ])
  const [selectedDeviceFilter, setSelectedDeviceFilter] = useState<string>(
    () => getOrCreateDeviceProfile().deviceId,
  )
  const [trips, setTrips] = useState<TripTimelineRecord[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [activeRecording, setActiveRecording] =
    useState<ActiveRecordingBanner | null>(null)
  const [inspectedTrip, setInspectedTrip] = useState<TripTimelineRecord | null>(
    null,
  )

  const activeRecorderRef = useRef<ActiveTripRecorder | null>(null)
  const deviceProfileRef = useRef<DeviceProfile>(deviceProfile)

  useEffect(() => {
    deviceProfileRef.current = deviceProfile
  }, [deviceProfile])

  const refreshTimeline = useCallback(async () => {
    const profile = getOrCreateDeviceProfile()
    await saveDeviceRecord(profile)
    const [devices, loadedTrips] = await Promise.all([
      listStoredDevices(),
      listTripRecords(selectedDeviceFilter),
    ])
    setAllDevices(devices)
    setTrips(loadedTrips)
    setIsLoading(false)
  }, [selectedDeviceFilter])

  useEffect(() => {
    let cancelled = false
    const profile = getOrCreateDeviceProfile()
    void saveDeviceRecord(profile).then(() =>
      Promise.all([
        listStoredDevices(),
        listTripRecords(selectedDeviceFilter),
      ]).then(([devices, loadedTrips]) => {
        if (cancelled) return
        setAllDevices(devices)
        setTrips(loadedTrips)
        setIsLoading(false)
      }),
    )
    return () => {
      cancelled = true
    }
  }, [selectedDeviceFilter])

  const targetMode: TripTravelMode | null =
    navigationMode === 'live_nav'
      ? 'live_nav'
      : navigationMode === 'preview' && isPlayingPreview
        ? 'road_preview'
        : isGpsTracking && navigationMode === 'idle'
          ? 'live_gps'
          : null

  const scheduleBannerSync = useCallback((banner: ActiveRecordingBanner | null) => {
    window.setTimeout(() => {
      setActiveRecording(banner)
    }, 0)
  }, [])

  // Manage recording session start/stop transitions
  useEffect(() => {
    const existing = activeRecorderRef.current

    if (!targetMode) {
      if (existing) {
        activeRecorderRef.current = null
        writeResumeDraft(null)
        scheduleBannerSync(null)

        const elapsedSec = Math.round((Date.now() - existing.startedAt) / 1000)
        // Commit trip if meaningful movement OR >= 4s duration
        if (elapsedSec >= 4 || existing.actualDistanceMeters >= 15) {
          const finalRecord = serializeActiveRecorder(
            existing,
            deviceProfileRef.current,
            'completed',
          )
          void upsertTripRecord(finalRecord).then(() => {
            void refreshTimeline()
          })
        }
      }
      return
    }

    if (existing && existing.mode === targetMode) {
      return
    }

    // Finalize previous mode if transitioning seamlessly (e.g., idle GPS -> live_nav)
    if (existing && existing.mode !== targetMode) {
      const elapsedSec = Math.round((Date.now() - existing.startedAt) / 1000)
      if (elapsedSec >= 4 || existing.actualDistanceMeters >= 15) {
        const prevCompleted = serializeActiveRecorder(
          existing,
          deviceProfileRef.current,
          'completed',
        )
        void upsertTripRecord(prevCompleted)
      }
      activeRecorderRef.current = null
      writeResumeDraft(null)
    }

    // Check if restoring a mid-trip refresh for live_nav / live_gps
    const resumed = targetMode !== 'road_preview' ? readResumeDraft() : null
    if (resumed && resumed.mode === targetMode) {
      activeRecorderRef.current = resumed
      scheduleBannerSync({
        tripId: resumed.tripId,
        mode: resumed.mode,
        distanceKm: Number((resumed.actualDistanceMeters / 1000).toFixed(2)),
        durationSeconds: Math.round((Date.now() - resumed.startedAt) / 1000),
        maxSpeedKmh: Math.round(resumed.maxSpeedKmh),
      })
      return
    }

    const meta = extractRouteMetadata(activeRoute, origin, destination)
    const now = Date.now()
    const fresh: ActiveTripRecorder = {
      tripId: `trip-${now}-${Math.random().toString(36).slice(2, 6)}`,
      mode: targetMode,
      startedAt: now,
      vehicleType,
      preferenceMode,
      corridorSummary: meta.corridorSummary,
      routeLabel: meta.routeLabel,
      avoidTolls,
      avoidHighways,
      origin,
      destination,
      plannedDistanceMeters: activeRoute?.distanceMeters ?? null,
      plannedPath: activeRoute
        ? downsampleTimelinePath(activeRoute.geometry.coordinates, 360)
        : undefined,
      actualDistanceMeters: 0,
      maxSpeedKmh: 0,
      speedSumKmh: 0,
      speedSamples: 0,
      accSumMeters: 0,
      accSamples: 0,
      bestAccMeters: null,
      recordedPath:
        gpsPosition && targetMode !== 'road_preview'
          ? [[gpsPosition.longitude, gpsPosition.latitude]]
          : origin
            ? [[origin.coordinates.longitude, origin.coordinates.latitude]]
            : [],
      lastPersistAtMs: now,
    }
    activeRecorderRef.current = fresh
    if (targetMode !== 'road_preview') {
      writeResumeDraft(fresh)
    }
    scheduleBannerSync({
      tripId: fresh.tripId,
      mode: fresh.mode,
      distanceKm: 0,
      durationSeconds: 0,
      maxSpeedKmh: 0,
    })
  }, [
    activeRoute,
    avoidHighways,
    avoidTolls,
    destination,
    gpsPosition,
    origin,
    preferenceMode,
    refreshTimeline,
    scheduleBannerSync,
    targetMode,
    vehicleType,
  ])

  // Record incoming live GPS readings OR simulated road-preview coverage cleanly
  useEffect(() => {
    const rec = activeRecorderRef.current
    if (!rec || !targetMode) return

    if (rec.mode === 'road_preview') {
      const nextMeters = Math.max(rec.actualDistanceMeters, traveledPreviewKm * 1000)
      rec.actualDistanceMeters = nextMeters
      if (liveSpeedKmh > 0) {
        rec.speedSumKmh += liveSpeedKmh
        rec.speedSamples += 1
        rec.maxSpeedKmh = Math.max(rec.maxSpeedKmh, liveSpeedKmh)
      }
      scheduleBannerSync({
        tripId: rec.tripId,
        mode: rec.mode,
        distanceKm: Number((rec.actualDistanceMeters / 1000).toFixed(2)),
        durationSeconds: Math.max(0, Math.round((Date.now() - rec.startedAt) / 1000)),
        maxSpeedKmh: Math.round(rec.maxSpeedKmh),
      })
      return
    }

    if (!gpsPosition) return

    const pt: LngLatCoordinate = [gpsPosition.longitude, gpsPosition.latitude]
    const lastPt = rec.recordedPath[rec.recordedPath.length - 1]
    if (!lastPt) {
      rec.recordedPath.push(pt)
    } else {
      const segM = haversineMeters(lastPt, pt)
      // Require genuine >= 8m advance (and <= 2km jump guard) to accrue real distance
      if (segM >= 8 && segM <= 2000) {
        rec.actualDistanceMeters += segM
        rec.recordedPath.push(pt)
        if (rec.recordedPath.length > 750) {
          rec.recordedPath = downsampleTimelinePath(rec.recordedPath, 500)
        }
      }
    }

    const currentKmh =
      liveSpeedKmh > 0
        ? liveSpeedKmh
        : gpsPosition.speed !== null && gpsPosition.speed >= 0.45
          ? gpsPosition.speed * 3.6
          : 0

    if (currentKmh > 0) {
      rec.speedSumKmh += currentKmh
      rec.speedSamples += 1
      rec.maxSpeedKmh = Math.max(rec.maxSpeedKmh, currentKmh)
    }

    if (gpsPosition.accuracy !== null && Number.isFinite(gpsPosition.accuracy)) {
      rec.accSumMeters += gpsPosition.accuracy
      rec.accSamples += 1
      rec.bestAccMeters =
        rec.bestAccMeters === null
          ? gpsPosition.accuracy
          : Math.min(rec.bestAccMeters, gpsPosition.accuracy)
    }

    const now = Date.now()
    if (now - rec.lastPersistAtMs >= 4500) {
      rec.lastPersistAtMs = now
      writeResumeDraft(rec)
      const checkpoint = serializeActiveRecorder(rec, deviceProfileRef.current, 'active')
      void upsertTripRecord(checkpoint)
    }

    scheduleBannerSync({
      tripId: rec.tripId,
      mode: rec.mode,
      distanceKm: Number((rec.actualDistanceMeters / 1000).toFixed(2)),
      durationSeconds: Math.max(0, Math.round((now - rec.startedAt) / 1000)),
      maxSpeedKmh: Math.round(rec.maxSpeedKmh),
    })
  }, [
    gpsPosition,
    liveSpeedKmh,
    scheduleBannerSync,
    targetMode,
    traveledPreviewKm,
  ])

  const renameDevice = useCallback(
    async (newLabel: string) => {
      const updated = updateLocalDeviceLabel(newLabel)
      setDeviceProfile(updated)
      await saveDeviceRecord(updated)
      await refreshTimeline()
    },
    [refreshTimeline],
  )

  const deleteTrip = useCallback(
    async (tripId: string) => {
      await deleteTripRecord(tripId)
      setInspectedTrip((prev) => (prev?.id === tripId ? null : prev))
      await refreshTimeline()
    },
    [refreshTimeline],
  )

  const clearCurrentDeviceHistory = useCallback(async () => {
    const targetDevice =
      selectedDeviceFilter === 'all' ? deviceProfile.deviceId : selectedDeviceFilter
    await clearTripsForDevice(targetDevice)
    setInspectedTrip(null)
    await refreshTimeline()
  }, [deviceProfile.deviceId, refreshTimeline, selectedDeviceFilter])

  const exportTimelineJson = useCallback(() => {
    if (typeof window === 'undefined') return
    const payload = {
      exportedAt: new Date().toISOString(),
      device: deviceProfile,
      totalTrips: trips.length,
      trips,
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    })
    const url = window.URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `raasta-timeline-${deviceProfile.deviceId}.json`
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.URL.revokeObjectURL(url)
  }, [deviceProfile, trips])

  const stats = summarizeTimelineStats(trips)

  return {
    deviceProfile,
    allDevices,
    selectedDeviceFilter,
    setSelectedDeviceFilter,
    trips,
    stats,
    isLoading,
    activeRecording,
    inspectedTrip,
    inspectTrip: setInspectedTrip,
    renameDevice,
    deleteTrip,
    clearCurrentDeviceHistory,
    exportTimelineJson,
    refreshTimeline,
  }
}
