import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { Map as MapLibreMap } from 'maplibre-gl'
import type { LngLatCoordinate, RouteResponse } from '@raasta/shared-types'
import type { VehiclePose } from '../components/map/Vehicle3DLayer'
import type {
  GeolocationCoordinatesSnapshot,
  GpsSignalQuality,
  GpsSnapSource,
} from '../types/location'
import type { SelectedLocation } from '../types/place'
import {
  buildRouteStepTargets,
  computeTurnGuidanceAtDistance,
  projectPointOntoRoute,
} from '../utils/turnNavigation'
import type { CorridorTrafficResponse } from '@raasta/shared-types'
import {
  extractElevatedFlyoverSpans,
} from '../utils/flyover3DMesh'
import {
  NpcTrafficSimulator,
  offsetLatLngByBearing,
  type TrafficQueueAnalysis,
} from '../utils/npcTrafficEngine'
import type { TurnGuidanceSnapshot } from '../utils/turnNavigation'
import { vehicleAudioEngine } from '../services/vehicleAudioEngine'
import {
  TurnAnnouncementTracker,
  voiceNavigationService,
} from '../services/voiceNavigationService'
import type { SupportedRouteVehicle } from './useRouteCalculation'

export type NavigationMode = 'idle' | 'live_nav' | 'preview'
export type PlaybackSpeedMultiplier = 0.25 | 0.5 | 0.75 | 1 | 2 | 4
export type VehicleSizePreset = 0.85 | 1.2 | 1.65 | 2.2

export interface UseVehiclePlaybackOptions {
  mapRef: RefObject<MapLibreMap | null>
  vehicleType: SupportedRouteVehicle
  activeRoute: RouteResponse | null
  origin: SelectedLocation | null
  destination: SelectedLocation | null
  gpsPosition: GeolocationCoordinatesSnapshot | null
  isGpsTracking: boolean
  isGpsFollowing: boolean
  onStartLiveGps: () => void
  onStopLiveGps: () => void
  onSetGpsFollowing: (enabled: boolean) => void
}

export interface UseVehiclePlaybackResult {
  poseRef: RefObject<VehiclePose>
  npcPosesRef: RefObject<VehiclePose[]>
  trafficQueueAnalysis: TrafficQueueAnalysis | null
  syncTrafficTelemetry: (traffic: CorridorTrafficResponse | null) => void
  navigationMode: NavigationMode
  turnGuidance: TurnGuidanceSnapshot | null
  isEngineSoundMuted: boolean
  isVoiceMuted: boolean
  hasRoute: boolean
  hasVehicle: boolean
  showSpeedometer: boolean
  isPlaying: boolean
  isLiveGpsMotion: boolean
  speedMultiplier: PlaybackSpeedMultiplier
  sizeScale: VehicleSizePreset
  progressRatio: number
  traveledKm: number
  totalKm: number
  liveSpeedKmh: number
  maxSpeedKmh: number
  liveHeadingDeg: number
  gpsAccuracyMeters: number | null
  gpsSnapSource: GpsSnapSource | null
  gpsSignalQuality: GpsSignalQuality | null
  isFollowingVehicle: boolean
  autoRotateMap: boolean
  ecoMode: boolean
  activeRoadName: string | null
  startLiveNavigation: () => void
  stopLiveNavigation: () => void
  startRoadPreview: () => void
  stopRoadPreview: () => void
  togglePlay: () => void
  resetToStart: () => void
  scrubToRatio: (ratio: number) => void
  cycleSpeed: () => void
  cycleVehicleSize: () => void
  toggleFollowVehicle: () => void
  recenterVehicle: () => void
  toggleAutoRotateMap: () => void
  toggleEcoMode: () => void
  toggleEngineSoundMute: () => void
  toggleVoiceMute: () => void
  repeatVoiceInstruction: (instructionText: string) => void
}

interface RouteTrack {
  coords: LngLatCoordinate[]
  cumDistM: number[]
  segBearings: number[]
  totalDistM: number
}

const VEHICLE_CRUISE_KMH: Record<SupportedRouteVehicle, number> = {
  car: 72,
  motorcycle: 62,
  truck: 50,
  bicycle: 22,
}

const SIZE_PRESETS: VehicleSizePreset[] = [0.85, 1.2, 1.65, 2.2]
const SPEED_OPTIONS: PlaybackSpeedMultiplier[] = [0.25, 0.5, 0.75, 1, 2, 4]

function haversineMeters(a: LngLatCoordinate, b: LngLatCoordinate): number {
  const R = 6_371_008.8
  const dLat = ((b[1] - a[1]) * Math.PI) / 180
  const dLng = ((b[0] - a[0]) * Math.PI) / 180
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a[1] * Math.PI) / 180) *
      Math.cos((b[1] * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)))
}

function computeBearingDeg(a: LngLatCoordinate, b: LngLatCoordinate): number {
  const y =
    Math.sin(((b[0] - a[0]) * Math.PI) / 180) * Math.cos((b[1] * Math.PI) / 180)
  const x =
    Math.cos((a[1] * Math.PI) / 180) * Math.sin((b[1] * Math.PI) / 180) -
    Math.sin((a[1] * Math.PI) / 180) *
      Math.cos((b[1] * Math.PI) / 180) *
      Math.cos(((b[0] - a[0]) * Math.PI) / 180)
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}

function shortestAngleDiffDeg(currentDeg: number, targetDeg: number): number {
  return ((targetDeg - currentDeg + 540) % 360) - 180
}

function slerpAngleDeg(currentDeg: number, targetDeg: number, t: number): number {
  const diff = shortestAngleDiffDeg(currentDeg, targetDeg)
  return (currentDeg + diff * t + 360) % 360
}

function buildRouteTrack(coords: LngLatCoordinate[]): RouteTrack | null {
  if (coords.length < 2) return null
  const cumDistM: number[] = [0]
  const segBearings: number[] = []
  let acc = 0

  for (let i = 0; i < coords.length - 1; i += 1) {
    const a = coords[i]!
    const b = coords[i + 1]!
    const d = haversineMeters(a, b)
    acc += d
    cumDistM.push(acc)
    segBearings.push(d > 0.2 ? computeBearingDeg(a, b) : (segBearings[i - 1] ?? 0))
  }

  return {
    coords,
    cumDistM,
    segBearings,
    totalDistM: Math.max(1, acc),
  }
}

function sampleTrackAtDistance(
  track: RouteTrack,
  distanceM: number,
): { lng: number; lat: number; bearingDeg: number } {
  const clamped = Math.max(0, Math.min(track.totalDistM, distanceM))
  const cum = track.cumDistM

  let lo = 0
  let hi = cum.length - 2
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (cum[mid]! <= clamped) lo = mid
    else hi = mid - 1
  }

  const segStart = cum[lo]!
  const segEnd = cum[lo + 1]!
  const segLen = segEnd - segStart
  const ratio = segLen > 1e-4 ? (clamped - segStart) / segLen : 0

  const p0 = track.coords[lo]!
  const p1 = track.coords[lo + 1]!
  const lng = p0[0] + ratio * (p1[0] - p0[0])
  const lat = p0[1] + ratio * (p1[1] - p0[1])

  let bearing = track.segBearings[lo] ?? 0
  if (ratio > 0.72 && lo + 1 < track.segBearings.length) {
    const blend = (ratio - 0.72) / 0.28
    bearing = slerpAngleDeg(bearing, track.segBearings[lo + 1]!, blend * 0.55)
  }

  return { lng, lat, bearingDeg: bearing }
}

function computeCornerRollDeg(
  turnRateDegPerSec: number,
  vehicleType: SupportedRouteVehicle,
  speedKmh: number,
): number {
  if (speedKmh < 3) return 0
  const maxRoll =
    vehicleType === 'motorcycle'
      ? 20
      : vehicleType === 'bicycle'
        ? 15
        : vehicleType === 'car'
          ? 3.2
          : 1.8
  return Math.max(-maxRoll, Math.min(maxRoll, turnRateDegPerSec * 0.35))
}

function computeNavLeadCenter(
  lng: number,
  lat: number,
  bearingDeg: number,
  pitchDeg: number,
  zoom: number,
): [number, number] {
  if (pitchDeg < 25) return [lng, lat]
  const zoomScale = Math.pow(2, Math.max(-2, Math.min(3, 16 - zoom)))
  const leadMeters = Math.min(180, Math.max(0, (pitchDeg - 22) * 1.15 * zoomScale))
  const rad = (bearingDeg * Math.PI) / 180
  const dLat = (Math.cos(rad) * leadMeters) / 111132.92
  const dLng =
    (Math.sin(rad) * leadMeters) /
    Math.max(1000, 111412.84 * Math.cos((lat * Math.PI) / 180))
  return [lng + dLng, lat + dLat]
}

function sampleWeightedLookAheadBearing(
  track: RouteTrack,
  distanceM: number,
  fallbackBearing: number,
): number {
  const near = sampleTrackAtDistance(
    track,
    Math.min(track.totalDistM, distanceM + 24),
  )
  const far = sampleTrackAtDistance(
    track,
    Math.min(track.totalDistM, distanceM + 75),
  )
  return slerpAngleDeg(
    slerpAngleDeg(fallbackBearing, near.bearingDeg, 0.72),
    far.bearingDeg,
    0.35,
  )
}

export function useVehiclePlayback({
  mapRef,
  vehicleType,
  activeRoute,
  origin,
  destination,
  gpsPosition,
  isGpsTracking,
  isGpsFollowing,
  onStartLiveGps,
  onStopLiveGps,
  onSetGpsFollowing,
}: UseVehiclePlaybackOptions): UseVehiclePlaybackResult {
  const track = useMemo(() => {
    if (!activeRoute) return null
    return buildRouteTrack(activeRoute.geometry.coordinates)
  }, [activeRoute])

  const stepTargets = useMemo(() => {
    if (!activeRoute) return []
    return buildRouteStepTargets(activeRoute)
  }, [activeRoute])

  const elevatedSpans = useMemo(
    () => extractElevatedFlyoverSpans(activeRoute),
    [activeRoute],
  )

  const [desiredNavMode, setDesiredNavMode] = useState<NavigationMode>('idle')
  const navigationMode: NavigationMode =
    track !== null ? desiredNavMode : 'idle'

  const [playbackState, setPlaybackState] = useState<{
    track: RouteTrack | null
    isPlaying: boolean
    progressRatio: number
  }>({
    track: null,
    isPlaying: false,
    progressRatio: 0,
  })
  const isPlaying =
    navigationMode === 'preview' && track !== null && playbackState.track === track
      ? playbackState.isPlaying
      : false
  const progressRatio =
    navigationMode === 'preview' && track !== null && playbackState.track === track
      ? playbackState.progressRatio
      : 0

  const [speedMultiplier, setSpeedMultiplier] =
    useState<PlaybackSpeedMultiplier>(0.25)
  const [sizeScale, setSizeScale] = useState<VehicleSizePreset>(1.2)
  const [localFollow, setLocalFollow] = useState(false)
  const [autoRotateMap, setAutoRotateMap] = useState(true)
  const [ecoMode, setEcoMode] = useState(true)
  const ecoModeRef = useRef(true)
  const [isEngineSoundMuted, setIsEngineSoundMuted] = useState(false)
  const [isVoiceMuted, setIsVoiceMuted] = useState(false)
  const voiceTrackerRef = useRef(new TurnAnnouncementTracker())
  const flyoverVoiceSpokenRef = useRef<Set<string>>(new Set())
  const flyoverSessionKeyRef = useRef<string>('')
  const [hudTelemetry, setHudTelemetry] = useState<{
    speedKmh: number
    headingDeg: number
    maxSpeedKmh: number
  }>({
    speedKmh: 0,
    headingDeg: 0,
    maxSpeedKmh: 0,
  })

  const isFollowingVehicle =
    navigationMode === 'live_nav'
      ? localFollow || isGpsFollowing
      : navigationMode === 'preview'
        ? localFollow
        : isGpsTracking && isGpsFollowing
  const isLiveGpsMotion =
    navigationMode !== 'preview' &&
    gpsPosition !== null &&
    (navigationMode === 'live_nav' || isGpsTracking || !track)

  const prevTrackRef = useRef<RouteTrack | null>(null)
  const progressRatioRef = useRef(0)
  const speedRef = useRef<PlaybackSpeedMultiplier>(0.25)
  const sizeScaleRef = useRef<VehicleSizePreset>(1.2)
  const followRef = useRef(isFollowingVehicle)
  const autoRotateRef = useRef(true)
  const navModeRef = useRef<NavigationMode>('idle')
  const smoothBearingRef = useRef<number | null>(null)
  const smoothCamBearingRef = useRef<number | null>(null)
  const smoothCamCenterRef = useRef<{ lng: number; lat: number } | null>(null)
  const smoothRollRef = useRef(0)
  const smoothPitchRef = useRef(0)
  const brakeGlowRef = useRef(0.1)
  const queueThrottleRef = useRef(1)
  const lastPhysSpeedKmhRef = useRef(0)
  const easeUntilRef = useRef(0)
  const userZoomingUntilRef = useRef(0)
  const userChosenZoomRef = useRef<number | null>(null)

  const gpsVisualRef = useRef<{
    lng: number
    lat: number
    bearingDeg: number
    speedMps: number
    targetLng: number
    targetLat: number
    targetBearingDeg: number
    targetSpeedMps: number
    targetTimestamp: number
  } | null>(null)

  const poseRef = useRef<VehiclePose>({
    visible: false,
    longitude: 78.9629,
    latitude: 22.5937,
    bearingDeg: 0,
    rollDeg: 0,
    speedKmh: 0,
    sizeScale: 1.2,
    vehicleType,
    isMoving: false,
  })
  const trafficRef = useRef<CorridorTrafficResponse | null>(null)
  const npcPosesRef = useRef<VehiclePose[]>([])
  const npcSimRef = useRef(new NpcTrafficSimulator())
  const latestQueueAnalysisRef = useRef<TrafficQueueAnalysis | null>(null)
  const [trafficQueueAnalysis, setTrafficQueueAnalysis] =
    useState<TrafficQueueAnalysis | null>(null)
  const heroRouteKeyRef = useRef<string>('none')
  const heroLaneOffsetRef = useRef<number>(0)
  const turnDistRef = useRef<{
    turnM: number | null
    flyoverM: number | null
    routeAlongRatio: number
  }>({
    turnM: null,
    flyoverM: null,
    routeAlongRatio: 0,
  })

  const syncTrafficTelemetry = useCallback(
    (nextTraffic: CorridorTrafficResponse | null) => {
      trafficRef.current = nextTraffic
    },
    [],
  )

  useEffect(() => {
    heroRouteKeyRef.current = activeRoute?.routeId ?? 'none'
  }, [activeRoute])

  useEffect(() => {
    speedRef.current = speedMultiplier
  }, [speedMultiplier])

  useEffect(() => {
    sizeScaleRef.current = sizeScale
    poseRef.current.sizeScale = sizeScale
    mapRef.current?.triggerRepaint()
  }, [mapRef, sizeScale])

  useEffect(() => {
    followRef.current = isFollowingVehicle
  }, [isFollowingVehicle])

  useEffect(() => {
    autoRotateRef.current = autoRotateMap
  }, [autoRotateMap])

  useEffect(() => {
    navModeRef.current = navigationMode
  }, [navigationMode])

  useEffect(() => {
    ecoModeRef.current = ecoMode
  }, [ecoMode])

  // Keep latest GPS target updated cleanly
  useEffect(() => {
    if (!gpsPosition) {
      gpsVisualRef.current = null
      return
    }
    const speedMps = gpsPosition.speed ?? 0
    const nextBearing =
      gpsPosition.heading ??
      (gpsVisualRef.current
        ? haversineMeters(
            [gpsVisualRef.current.targetLng, gpsVisualRef.current.targetLat],
            [gpsPosition.longitude, gpsPosition.latitude],
          ) >= 2.5
          ? computeBearingDeg(
              [gpsVisualRef.current.targetLng, gpsVisualRef.current.targetLat],
              [gpsPosition.longitude, gpsPosition.latitude],
            )
          : gpsVisualRef.current.targetBearingDeg
        : 0)

    if (!gpsVisualRef.current) {
      gpsVisualRef.current = {
        lng: gpsPosition.longitude,
        lat: gpsPosition.latitude,
        bearingDeg: nextBearing,
        speedMps,
        targetLng: gpsPosition.longitude,
        targetLat: gpsPosition.latitude,
        targetBearingDeg: nextBearing,
        targetSpeedMps: speedMps,
        targetTimestamp: performance.now(),
      }
      return
    }

    gpsVisualRef.current.targetLng = gpsPosition.longitude
    gpsVisualRef.current.targetLat = gpsPosition.latitude
    gpsVisualRef.current.targetBearingDeg = nextBearing
    gpsVisualRef.current.targetSpeedMps = speedMps
    gpsVisualRef.current.targetTimestamp = performance.now()
  }, [gpsPosition])

  // Stationary / non-animating synchronization
  useEffect(() => {
    if (prevTrackRef.current !== track) {
      prevTrackRef.current = track
      progressRatioRef.current = 0
    }

    if (isPlaying || isLiveGpsMotion) {
      return
    }

    if (track) {
      const sample = sampleTrackAtDistance(
        track,
        progressRatioRef.current * track.totalDistM,
      )
      smoothBearingRef.current = sample.bearingDeg
      poseRef.current = {
        visible: true,
        longitude: sample.lng,
        latitude: sample.lat,
        bearingDeg: sample.bearingDeg,
        rollDeg: 0,
        speedKmh: 0,
        sizeScale: sizeScaleRef.current,
        vehicleType,
        isMoving: false,
      }
      mapRef.current?.triggerRepaint()
      return
    }

    if (origin) {
      const originPt: LngLatCoordinate = [
        origin.coordinates.longitude,
        origin.coordinates.latitude,
      ]
      const initialBearing = destination
        ? computeBearingDeg(originPt, [
            destination.coordinates.longitude,
            destination.coordinates.latitude,
          ])
        : 0
      smoothBearingRef.current = initialBearing
      poseRef.current = {
        visible: true,
        longitude: originPt[0],
        latitude: originPt[1],
        bearingDeg: initialBearing,
        rollDeg: 0,
        speedKmh: 0,
        sizeScale: sizeScaleRef.current,
        vehicleType,
        isMoving: false,
      }
      mapRef.current?.triggerRepaint()
      return
    }

    poseRef.current = {
      ...poseRef.current,
      visible: false,
      rollDeg: 0,
      speedKmh: 0,
      sizeScale: sizeScaleRef.current,
      vehicleType,
      isMoving: false,
    }
    mapRef.current?.triggerRepaint()
  }, [
    destination,
    isLiveGpsMotion,
    isPlaying,
    mapRef,
    origin,
    track,
    vehicleType,
  ])

  // Release Follow & Heading-Up rotation only on genuine drag/rotate,
  // while keeping Follow Lock active and butter-smooth through pinch/scroll/button zoom.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const handleUserGesture = (event: {
      originalEvent?: unknown
      raastaCamera?: boolean
    }) => {
      if (event.raastaCamera || !event.originalEvent) {
        return
      }
      if (followRef.current) {
        followRef.current = false
        easeUntilRef.current = 0
        setLocalFollow(false)
        onSetGpsFollowing(false)
      }
    }
    const handleUserZoomActive = (event: {
      originalEvent?: unknown
      raastaCamera?: boolean
    }) => {
      if (event.raastaCamera || performance.now() < easeUntilRef.current) {
        return
      }
      if (navModeRef.current === 'idle' && !followRef.current) {
        return
      }
      userZoomingUntilRef.current = performance.now() + 280
      userChosenZoomRef.current = map.getZoom()
    }
    const handleUserZoomEnd = (event: {
      originalEvent?: unknown
      raastaCamera?: boolean
    }) => {
      if (event.raastaCamera || performance.now() < easeUntilRef.current) {
        return
      }
      if (navModeRef.current === 'idle' && !followRef.current) {
        return
      }
      userChosenZoomRef.current = map.getZoom()
      userZoomingUntilRef.current = performance.now() + 40
    }
    map.on('dragstart', handleUserGesture)
    map.on('rotatestart', handleUserGesture)
    map.on('zoomstart', handleUserZoomActive)
    map.on('zoom', handleUserZoomActive)
    map.on('zoomend', handleUserZoomEnd)
    return () => {
      map.off('dragstart', handleUserGesture)
      map.off('rotatestart', handleUserGesture)
      map.off('zoomstart', handleUserZoomActive)
      map.off('zoom', handleUserZoomActive)
      map.off('zoomend', handleUserZoomEnd)
    }
  }, [mapRef, onSetGpsFollowing])

  // 1) Low-Battery Power-Paced Live GPS Vehicle Glide + Sleep-When-Parked
  useEffect(() => {
    if (!isLiveGpsMotion || !gpsPosition) {
      return
    }

    let rafId = 0
    let lastTimeMs = performance.now()
    let lastFramePaintMs = lastTimeMs - 40
    let lastHudSyncMs = lastTimeMs - 100
    let idleSettledFrames = 0
    const npcSim = npcSimRef.current
    const npcBuf = npcPosesRef.current

    const tickGps = (nowMs: number) => {
      const g = gpsVisualRef.current
      if (!g) return

      // Eco low-power pacing: cap redraw frequency cleanly at ~29 FPS while active
      if (ecoModeRef.current && nowMs - lastFramePaintMs < 33) {
        rafId = window.requestAnimationFrame(tickGps)
        return
      }
      lastFramePaintMs = nowMs

      const dtSec = Math.min(0.1, Math.max(0.004, (nowMs - lastTimeMs) / 1000))
      lastTimeMs = nowMs

      // When genuinely moving (> 1.1 m/s) between 1Hz GPS updates, softly bridge motion along matched route/heading (capped <= 0.55s)
      const ageSec = Math.min(0.55, Math.max(0, (nowMs - g.targetTimestamp) / 1000))
      let aimLng = g.targetLng
      let aimLat = g.targetLat
      let aimBearing = g.targetBearingDeg
      if (g.targetSpeedMps >= 1.1 && ageSec > 0.04) {
        const leadM = Math.min(12, g.targetSpeedMps * ageSec * 0.65)
        if (
          gpsPosition.snapSource === 'route' &&
          track &&
          gpsPosition.routeAlongMeters != null
        ) {
          const alongSample = sampleTrackAtDistance(
            track,
            Math.min(track.totalDistM, gpsPosition.routeAlongMeters + leadM),
          )
          aimLng = alongSample.lng
          aimLat = alongSample.lat
          aimBearing = alongSample.bearingDeg
        } else {
          const headingRad = (g.targetBearingDeg * Math.PI) / 180
          const latScale = 111132.92
          const lngScale = Math.max(
            1000,
            111412.84 * Math.cos((g.targetLat * Math.PI) / 180),
          )
          aimLng += (Math.sin(headingRad) * leadM) / lngScale
          aimLat += (Math.cos(headingRad) * leadM) / latScale
        }
      }

      const posAlpha = 1 - Math.exp(-5.8 * dtSec)
      const nextLng = g.lng + (aimLng - g.lng) * posAlpha
      const nextLat = g.lat + (aimLat - g.lat) * posAlpha
      const stepDist = haversineMeters([g.lng, g.lat], [nextLng, nextLat])

      const speedAlpha = 1 - Math.exp(-5.2 * dtSec)
      g.speedMps = g.speedMps + (g.targetSpeedMps - g.speedMps) * speedAlpha
      // Instrument speedometer reports purely filtered GNSS/Doppler velocity, never visual catch-up snap dx/dt
      const rawKmh = g.speedMps * 3.6
      const displayKmh = rawKmh < 1.5 ? 0 : Math.min(180, rawKmh)

      const prevBearing = g.bearingDeg
      const nextBearing = slerpAngleDeg(
        prevBearing,
        aimBearing,
        1 - Math.exp(-6.8 * dtSec),
      )
      const turnRate =
        dtSec > 0 ? shortestAngleDiffDeg(prevBearing, nextBearing) / dtSec : 0
      const targetRoll = computeCornerRollDeg(turnRate, vehicleType, displayKmh)
      smoothRollRef.current +=
        (targetRoll - smoothRollRef.current) * (1 - Math.exp(-7 * dtSec))

      const accelKmhS = (displayKmh - lastPhysSpeedKmhRef.current) / dtSec
      lastPhysSpeedKmhRef.current = displayKmh
      const targetPitch =
        displayKmh < 1.2
          ? -0.35
          : Math.max(-2.4, Math.min(1.6, accelKmhS * 0.08))
      smoothPitchRef.current +=
        (targetPitch - smoothPitchRef.current) * (1 - Math.exp(-6.5 * dtSec))
      const targetBrake =
        displayKmh < 1.2 ? 0.72 : accelKmhS < -3.0 ? 0.96 : Math.abs(turnRate) > 32 ? 0.52 : 0.1
      brakeGlowRef.current +=
        (targetBrake - brakeGlowRef.current) * (1 - Math.exp(-8 * dtSec))

      g.lng = nextLng
      g.lat = nextLat
      g.bearingDeg = nextBearing
      smoothBearingRef.current = nextBearing

      let heroElevM = 0
      let heroSlopeDeg = 0
      if (track && navModeRef.current === 'live_nav') {
        const heroAlongM =
          gpsPosition.routeAlongMeters ??
          turnDistRef.current.routeAlongRatio * track.totalDistM
        const npcRes = npcSim.step({
          routeKey: heroRouteKeyRef.current,
          track,
          traffic: trafficRef.current,
          elevatedSpans,
          heroAlongM,
          heroSpeedKmh: displayKmh,
          heroSizeScale: sizeScaleRef.current,
          isMoving: displayKmh > 1.2 || stepDist > 0.04,
          isLiveNav: true,
          distanceToNextTurnM: turnDistRef.current.turnM ?? 9999,
          distanceToFlyoverSplitM: turnDistRef.current.flyoverM,
          dtSec,
          nowMs,
          outNpcPoses: npcBuf,
        })
        latestQueueAnalysisRef.current = npcRes.analysis
        heroElevM = npcRes.heroElevationMeters
        heroSlopeDeg = npcRes.heroSlopePitchDeg
      } else if (npcBuf.length > 0) {
        npcBuf.length = 0
        latestQueueAnalysisRef.current = null
      }

      poseRef.current = {
        visible: true,
        longitude: nextLng,
        latitude: nextLat,
        bearingDeg: nextBearing,
        rollDeg: smoothRollRef.current,
        pitchDeg: smoothPitchRef.current + heroSlopeDeg,
        elevationMeters: heroElevM,
        brakeIntensity: brakeGlowRef.current,
        speedKmh: displayKmh,
        sizeScale: sizeScaleRef.current,
        vehicleType,
        isMoving: displayKmh > 1.2 || stepDist > 0.04,
      }

      const map = mapRef.current
      if (map) {
        const isUserZoomingNow = nowMs < userZoomingUntilRef.current
        if (followRef.current && nowMs >= easeUntilRef.current && !isUserZoomingNow) {
          const curCamBearing = smoothCamBearingRef.current ?? map.getBearing()
          const nextCamBearing = autoRotateRef.current
            ? slerpAngleDeg(
                curCamBearing,
                displayKmh >= 1.5 || isGpsTracking ? nextBearing : curCamBearing,
                1 - Math.exp(-3.8 * dtSec),
              )
            : curCamBearing
          smoothCamBearingRef.current = nextCamBearing
          const [leadLng, leadLat] = computeNavLeadCenter(
            nextLng,
            nextLat,
            autoRotateRef.current ? nextCamBearing : nextBearing,
            map.getPitch(),
            map.getZoom(),
          )
          const camPos = smoothCamCenterRef.current ?? { lng: leadLng, lat: leadLat }
          const camAlpha = 1 - Math.exp(-9.0 * dtSec)
          camPos.lng += (leadLng - camPos.lng) * camAlpha
          camPos.lat += (leadLat - camPos.lat) * camAlpha
          smoothCamCenterRef.current = camPos
          map.jumpTo(
            {
              center: [camPos.lng, camPos.lat],
              bearing: nextCamBearing,
            },
            { raastaCamera: true },
          )
        } else if (followRef.current) {
          smoothCamBearingRef.current = map.getBearing()
          const c = map.getCenter()
          smoothCamCenterRef.current = { lng: c.lng, lat: c.lat }
        }
        map.triggerRepaint()
      }

      if (nowMs - lastHudSyncMs >= 180) {
        lastHudSyncMs = nowMs
        const roundedKmh = Math.round(displayKmh)
        const roundedBearing = Math.round(nextBearing)
        setHudTelemetry((prev) => ({
          speedKmh: roundedKmh,
          headingDeg: roundedBearing,
          maxSpeedKmh: Math.max(prev.maxSpeedKmh, roundedKmh),
        }))
        const nextQa = latestQueueAnalysisRef.current
        setTrafficQueueAnalysis((prev) => {
          if (
            prev?.status === nextQa?.status &&
            prev?.headline === nextQa?.headline &&
            prev?.stoppedVehiclesAhead === nextQa?.stoppedVehiclesAhead &&
            prev?.nearestAheadMeters === nextQa?.nearestAheadMeters
          ) {
            return prev
          }
          return nextQa
        })
      }

      // True zero-idle-power sleep: stop continuous RAF GPU redraws once parked/stationary
      const bearingDelta = Math.abs(shortestAngleDiffDeg(nextBearing, aimBearing))
      const isAtRest =
        displayKmh === 0 &&
        g.targetSpeedMps < 0.8 &&
        stepDist < 0.015 &&
        bearingDelta < 0.35 &&
        nowMs >= easeUntilRef.current &&
        !(track && navModeRef.current === 'live_nav' && npcBuf.length > 0)
      if (isAtRest) {
        idleSettledFrames += 1
        if (idleSettledFrames >= 5) {
          poseRef.current.isMoving = false
          return
        }
      } else {
        idleSettledFrames = 0
      }

      rafId = window.requestAnimationFrame(tickGps)
    }

    rafId = window.requestAnimationFrame(tickGps)
    return () => {
      window.cancelAnimationFrame(rafId)
      poseRef.current.isMoving = false
      npcSim.reset()
      npcBuf.length = 0
    }
  }, [elevatedSpans, gpsPosition, isGpsTracking, isLiveGpsMotion, isPlaying, mapRef, track, vehicleType])

  // 2) Power-Paced Route Playback Loop + Heading-Up Camera + Speedometer Telemetry
  useEffect(() => {
    if (!isPlaying || !track) {
      return
    }

    let rafId = 0
    let lastTimeMs = performance.now()
    let lastFramePaintMs = lastTimeMs - 40
    let lastHudSyncMs = lastTimeMs - 100

    const baseRealSpeedMps = Math.min(240, Math.max(36, track.totalDistM / 95))
    const displayBaseKmh = VEHICLE_CRUISE_KMH[vehicleType]
    const npcSim = npcSimRef.current
    const npcBuf = npcPosesRef.current

    const tick = (nowMs: number) => {
      if (ecoModeRef.current && nowMs - lastFramePaintMs < 33 && progressRatioRef.current < 0.995) {
        rafId = window.requestAnimationFrame(tick)
        return
      }
      lastFramePaintMs = nowMs
      const dtSec = Math.min(0.1, Math.max(0.004, (nowMs - lastTimeMs) / 1000))
      lastTimeMs = nowMs

      const curAlongM = progressRatioRef.current * track.totalDistM
      const npcRes = npcSim.step({
        routeKey: heroRouteKeyRef.current,
        track,
        traffic: trafficRef.current,
        elevatedSpans,
        heroAlongM: curAlongM,
        heroSpeedKmh:
          lastPhysSpeedKmhRef.current > 0
            ? lastPhysSpeedKmhRef.current
            : displayBaseKmh,
        heroSizeScale: sizeScaleRef.current,
        isMoving: lastPhysSpeedKmhRef.current > 1.5,
        isLiveNav: false,
        distanceToNextTurnM: turnDistRef.current.turnM ?? 9999,
        distanceToFlyoverSplitM: turnDistRef.current.flyoverM,
        dtSec,
        nowMs,
        outNpcPoses: npcBuf,
      })
      latestQueueAnalysisRef.current = npcRes.analysis

      const targetTrafficThrottle =
        npcRes.heroTargetSpeedCapKmh === null
          ? 1
          : npcRes.heroTargetSpeedCapKmh <= 2.5
            ? 0
            : Math.max(
                0.08,
                Math.min(
                  1,
                  npcRes.heroTargetSpeedCapKmh / Math.max(18, displayBaseKmh),
                ),
              )
      queueThrottleRef.current +=
        (targetTrafficThrottle - queueThrottleRef.current) *
        (1 - Math.exp(-5.5 * dtSec))
      if (targetTrafficThrottle === 0 && queueThrottleRef.current < 0.03) {
        queueThrottleRef.current = 0
      }

      const stepDist =
        baseRealSpeedMps * speedRef.current * queueThrottleRef.current * dtSec
      const nextRatio = Math.min(
        1,
        progressRatioRef.current + stepDist / track.totalDistM,
      )
      progressRatioRef.current = nextRatio

      const sample = sampleTrackAtDistance(track, nextRatio * track.totalDistM)
      const prevBearing = smoothBearingRef.current ?? sample.bearingDeg
      const smoothBearing = slerpAngleDeg(
        prevBearing,
        sample.bearingDeg,
        Math.min(1, dtSec * 9.5),
      )
      smoothBearingRef.current = smoothBearing

      const laneDelta = npcRes.heroLaneOffsetM - heroLaneOffsetRef.current
      heroLaneOffsetRef.current = npcRes.heroLaneOffsetM
      const [heroLng, heroLat] =
        Math.abs(npcRes.heroLaneOffsetM) > 0.02
          ? offsetLatLngByBearing(
              sample.lng,
              sample.lat,
              smoothBearing,
              npcRes.heroLaneOffsetM,
            )
          : [sample.lng, sample.lat]

      const turnRate =
        dtSec > 0 ? shortestAngleDiffDeg(prevBearing, smoothBearing) / dtSec : 0
      // Scale speedometer display naturally with 0.25x..4x inspection rate and traffic queue cap
      const turnSlowdown = Math.max(0.62, 1 - Math.abs(turnRate) / 140)
      const speedScaleFactor = Math.max(0.35, Math.min(1.6, speedRef.current))
      const rawSimKmh =
        displayBaseKmh *
        turnSlowdown *
        speedScaleFactor *
        queueThrottleRef.current
      const cappedSimKmh =
        npcRes.heroTargetSpeedCapKmh !== null
          ? Math.min(rawSimKmh, npcRes.heroTargetSpeedCapKmh * speedScaleFactor)
          : rawSimKmh
      const simSpeedKmh = nextRatio >= 1 ? 0 : Math.round(cappedSimKmh)

      const laneBankTerm = (laneDelta / Math.max(0.008, dtSec)) * 1.4
      const targetRoll = computeCornerRollDeg(
        turnRate + laneBankTerm,
        vehicleType,
        simSpeedKmh,
      )
      smoothRollRef.current +=
        (targetRoll - smoothRollRef.current) * Math.min(1, dtSec * 8)

      const simAccelKmhS = (simSpeedKmh - lastPhysSpeedKmhRef.current) / dtSec
      lastPhysSpeedKmhRef.current = simSpeedKmh
      const simTargetPitch =
        nextRatio >= 1
          ? -0.45
          : npcRes.heroForceBrake
            ? -1.8
            : Math.max(-2.2, Math.min(1.5, simAccelKmhS * 0.06))
      smoothPitchRef.current +=
        (simTargetPitch - smoothPitchRef.current) * Math.min(1, dtSec * 6.5)
      const simBrakeTarget =
        nextRatio >= 1 || npcRes.heroForceBrake || simSpeedKmh < 3
          ? 0.94
          : Math.abs(turnRate) > 35 || simAccelKmhS < -4
            ? 0.88
            : 0.1
      brakeGlowRef.current +=
        (simBrakeTarget - brakeGlowRef.current) * Math.min(1, dtSec * 8)

      poseRef.current = {
        visible: true,
        longitude: heroLng,
        latitude: heroLat,
        bearingDeg: smoothBearing,
        rollDeg: nextRatio >= 1 ? 0 : smoothRollRef.current,
        pitchDeg:
          (nextRatio >= 1 ? -0.4 : smoothPitchRef.current) +
          (nextRatio >= 1 ? 0 : npcRes.heroSlopePitchDeg),
        elevationMeters: nextRatio >= 1 ? 0 : npcRes.heroElevationMeters,
        brakeIntensity: brakeGlowRef.current,
        speedKmh: simSpeedKmh,
        sizeScale: sizeScaleRef.current,
        vehicleType,
        isMoving: nextRatio < 1 && simSpeedKmh > 0,
      }

      const map = mapRef.current
      if (map) {
        const isUserZoomingNow = nowMs < userZoomingUntilRef.current
        if (followRef.current && nowMs >= easeUntilRef.current && !isUserZoomingNow) {
          let nextCamBearing = map.getBearing()
          if (autoRotateRef.current) {
            const lookAheadHeading = sampleWeightedLookAheadBearing(
              track,
              nextRatio * track.totalDistM,
              smoothBearing,
            )
            const curCamBearing = smoothCamBearingRef.current ?? map.getBearing()
            nextCamBearing = slerpAngleDeg(
              curCamBearing,
              lookAheadHeading,
              1 - Math.exp(-3.6 * dtSec),
            )
            smoothCamBearingRef.current = nextCamBearing
          }
          const [leadLng, leadLat] = computeNavLeadCenter(
            heroLng,
            heroLat,
            autoRotateRef.current ? nextCamBearing : smoothBearing,
            map.getPitch(),
            map.getZoom(),
          )
          const camPos = smoothCamCenterRef.current ?? { lng: leadLng, lat: leadLat }
          const camAlpha = 1 - Math.exp(-9.5 * dtSec)
          camPos.lng += (leadLng - camPos.lng) * camAlpha
          camPos.lat += (leadLat - camPos.lat) * camAlpha
          smoothCamCenterRef.current = camPos
          map.jumpTo(
            {
              center: [camPos.lng, camPos.lat],
              bearing: nextCamBearing,
            },
            { raastaCamera: true },
          )
        } else if (followRef.current) {
          smoothCamBearingRef.current = map.getBearing()
          const c = map.getCenter()
          smoothCamCenterRef.current = { lng: c.lng, lat: c.lat }
        }
        map.triggerRepaint()
      }

      if (nowMs - lastHudSyncMs >= 180 || nextRatio >= 1) {
        lastHudSyncMs = nowMs
        const roundedBearing = Math.round(smoothBearing)
        setHudTelemetry((prev) => ({
          speedKmh: simSpeedKmh,
          headingDeg: roundedBearing,
          maxSpeedKmh: Math.max(prev.maxSpeedKmh, simSpeedKmh),
        }))
        setPlaybackState({
          track,
          isPlaying: nextRatio < 1,
          progressRatio: nextRatio,
        })
        const nextQa = nextRatio >= 1 ? null : latestQueueAnalysisRef.current
        setTrafficQueueAnalysis((prev) => {
          if (
            prev?.status === nextQa?.status &&
            prev?.headline === nextQa?.headline &&
            prev?.stoppedVehiclesAhead === nextQa?.stoppedVehiclesAhead &&
            prev?.nearestAheadMeters === nextQa?.nearestAheadMeters
          ) {
            return prev
          }
          return nextQa
        })
      }

      if (nextRatio >= 1) {
        poseRef.current.isMoving = false
        poseRef.current.rollDeg = 0
        poseRef.current.speedKmh = 0
        npcSim.reset()
        npcBuf.length = 0
        latestQueueAnalysisRef.current = null
        heroLaneOffsetRef.current = 0
        queueThrottleRef.current = 1
        return
      }

      rafId = window.requestAnimationFrame(tick)
    }

    rafId = window.requestAnimationFrame(tick)
    return () => {
      window.cancelAnimationFrame(rafId)
      poseRef.current.isMoving = false
      poseRef.current.rollDeg = 0
      npcSim.reset()
      npcBuf.length = 0
      heroLaneOffsetRef.current = 0
      queueThrottleRef.current = 1
    }
  }, [elevatedSpans, isPlaying, mapRef, track, vehicleType])

  const startLiveNavigation = useCallback(() => {
    if (!track) return
    voiceNavigationService.primeVoices()
    voiceTrackerRef.current.reset('')
    progressRatioRef.current = 0
    setPlaybackState({
      track,
      isPlaying: false,
      progressRatio: 0,
    })
    setHudTelemetry({ speedKmh: 0, headingDeg: 0, maxSpeedKmh: 0 })
    setDesiredNavMode('live_nav')
    followRef.current = true
    autoRotateRef.current = true
    setLocalFollow(true)
    setAutoRotateMap(true)
    onStartLiveGps()

    const map = mapRef.current
    if (map) {
      const startSample = sampleTrackAtDistance(track, 0)
      const targetLng = gpsPosition?.longitude ?? startSample.lng
      const targetLat = gpsPosition?.latitude ?? startSample.lat
      const targetHeading = gpsPosition?.heading ?? startSample.bearingDeg
      const currentZoom = map.getZoom()
      const targetZoom =
        userChosenZoomRef.current !== null
          ? userChosenZoomRef.current
          : currentZoom >= 15.2
            ? currentZoom
            : 16.5
      const targetPitch = Math.max(map.getPitch(), 58)
      const [leadLng, leadLat] = computeNavLeadCenter(
        targetLng,
        targetLat,
        targetHeading,
        targetPitch,
        targetZoom,
      )
      easeUntilRef.current = performance.now() + 880
      smoothCamBearingRef.current = map.getBearing()
      smoothCamCenterRef.current = { lng: leadLng, lat: leadLat }
      map.easeTo(
        {
          center: [leadLng, leadLat],
          zoom: targetZoom,
          pitch: targetPitch,
          bearing: targetHeading,
          duration: 850,
          essential: true,
        },
        { raastaCamera: true },
      )
    }
  }, [gpsPosition, mapRef, onStartLiveGps, track])

  const stopLiveNavigation = useCallback(() => {
    vehicleAudioEngine.silence()
    voiceNavigationService.stop()
    voiceTrackerRef.current.reset('')
    npcSimRef.current.reset()
    npcPosesRef.current = []
    latestQueueAnalysisRef.current = null
    setTrafficQueueAnalysis(null)
    heroLaneOffsetRef.current = 0
    setDesiredNavMode('idle')
    followRef.current = false
    setLocalFollow(false)
    onSetGpsFollowing(false)
    onStopLiveGps()
    easeUntilRef.current = 0
    userChosenZoomRef.current = null
    const map = mapRef.current
    if (map) {
      map.easeTo(
        { bearing: 0, pitch: 0, duration: 500, essential: true },
        { raastaCamera: true },
      )
    }
  }, [mapRef, onSetGpsFollowing, onStopLiveGps])

  const startRoadPreview = useCallback(() => {
    if (!track) return
    vehicleAudioEngine.unlock()
    voiceNavigationService.primeVoices()
    voiceTrackerRef.current.reset('')
    progressRatioRef.current = 0
    speedRef.current = 0.25
    setSpeedMultiplier(0.25)
    setHudTelemetry({ speedKmh: 0, headingDeg: 0, maxSpeedKmh: 0 })
    setDesiredNavMode('preview')
    setPlaybackState({
      track,
      isPlaying: true,
      progressRatio: 0,
    })

    const map = mapRef.current
    if (map) {
      const sample = sampleTrackAtDistance(track, 0)
      const lookHeading = sampleWeightedLookAheadBearing(
        track,
        0,
        sample.bearingDeg,
      )
      followRef.current = true
      autoRotateRef.current = true
      setLocalFollow(true)
      setAutoRotateMap(true)
      const currentZoom = map.getZoom()
      const targetZoom =
        userChosenZoomRef.current !== null
          ? userChosenZoomRef.current
          : currentZoom >= 15.2
            ? currentZoom
            : 16.5
      const targetPitch = Math.max(map.getPitch(), 58)
      const [leadLng, leadLat] = computeNavLeadCenter(
        sample.lng,
        sample.lat,
        lookHeading,
        targetPitch,
        targetZoom,
      )
      easeUntilRef.current = performance.now() + 880
      smoothCamBearingRef.current = map.getBearing()
      smoothCamCenterRef.current = { lng: leadLng, lat: leadLat }
      map.easeTo(
        {
          center: [leadLng, leadLat],
          zoom: targetZoom,
          pitch: targetPitch,
          bearing: lookHeading,
          duration: 850,
          essential: true,
        },
        { raastaCamera: true },
      )
    }
  }, [mapRef, track])

  const stopRoadPreview = useCallback(() => {
    vehicleAudioEngine.silence()
    voiceNavigationService.stop()
    voiceTrackerRef.current.reset('')
    npcSimRef.current.reset()
    npcPosesRef.current = []
    latestQueueAnalysisRef.current = null
    setTrafficQueueAnalysis(null)
    heroLaneOffsetRef.current = 0
    progressRatioRef.current = 0
    setDesiredNavMode('idle')
    setPlaybackState({
      track,
      isPlaying: false,
      progressRatio: 0,
    })
    followRef.current = false
    setLocalFollow(false)
    easeUntilRef.current = 0
    userChosenZoomRef.current = null
  }, [track])

  const togglePlay = useCallback(() => {
    if (!track) return
    if (progressRatioRef.current >= 0.999) {
      progressRatioRef.current = 0
    }
    const nextPlaying = !isPlaying
    if (nextPlaying) {
      vehicleAudioEngine.unlock()
      voiceNavigationService.primeVoices()
    } else {
      vehicleAudioEngine.silence()
    }
    setDesiredNavMode('preview')
    setPlaybackState({
      track,
      isPlaying: nextPlaying,
      progressRatio: progressRatioRef.current,
    })

    const map = mapRef.current
    if (nextPlaying && map) {
      // Automatically engage smooth Recenter (Follow) + Auto-Rotate (Heading-Up) whenever Drive starts
      const sample = sampleTrackAtDistance(
        track,
        progressRatioRef.current * track.totalDistM,
      )
      const lookHeading = sampleWeightedLookAheadBearing(
        track,
        progressRatioRef.current * track.totalDistM,
        sample.bearingDeg,
      )
      followRef.current = true
      autoRotateRef.current = true
      setLocalFollow(true)
      setAutoRotateMap(true)

      const currentZoom = map.getZoom()
      const targetZoom =
        userChosenZoomRef.current !== null
          ? userChosenZoomRef.current
          : currentZoom >= 15.2
            ? currentZoom
            : 16.5
      const targetPitch = Math.max(map.getPitch(), 58)
      const [leadLng, leadLat] = computeNavLeadCenter(
        sample.lng,
        sample.lat,
        lookHeading,
        targetPitch,
        targetZoom,
      )

      easeUntilRef.current = performance.now() + 880
      smoothCamBearingRef.current = map.getBearing()
      smoothCamCenterRef.current = { lng: leadLng, lat: leadLat }
      map.easeTo(
        {
          center: [leadLng, leadLat],
          zoom: targetZoom,
          pitch: targetPitch,
          bearing: lookHeading,
          duration: 850,
          essential: true,
        },
        { raastaCamera: true },
      )
    }
  }, [isPlaying, mapRef, track])

  const resetToStart = useCallback(() => {
    progressRatioRef.current = 0
    setPlaybackState({
      track,
      isPlaying: false,
      progressRatio: 0,
    })
    setHudTelemetry({ speedKmh: 0, headingDeg: 0, maxSpeedKmh: 0 })
    if (!track) return
    const startSample = sampleTrackAtDistance(track, 0)
    smoothBearingRef.current = startSample.bearingDeg
    smoothRollRef.current = 0
    poseRef.current = {
      visible: true,
      longitude: startSample.lng,
      latitude: startSample.lat,
      bearingDeg: startSample.bearingDeg,
      rollDeg: 0,
      speedKmh: 0,
      sizeScale: sizeScaleRef.current,
      vehicleType,
      isMoving: false,
    }
    const map = mapRef.current
    if (map) {
      if (followRef.current) {
        easeUntilRef.current = performance.now() + 500
        map.easeTo(
          {
            center: [startSample.lng, startSample.lat],
            bearing: autoRotateRef.current ? startSample.bearingDeg : map.getBearing(),
            duration: 450,
            essential: true,
          },
          { raastaCamera: true },
        )
      }
      map.triggerRepaint()
    }
  }, [mapRef, track, vehicleType])

  const scrubToRatio = useCallback(
    (ratio: number) => {
      if (!track) return
      const clamped = Math.max(0, Math.min(1, ratio))
      progressRatioRef.current = clamped
      setPlaybackState((prev) => ({
        track,
        isPlaying: prev.track === track ? prev.isPlaying : false,
        progressRatio: clamped,
      }))
      const sample = sampleTrackAtDistance(track, clamped * track.totalDistM)
      smoothBearingRef.current = sample.bearingDeg
      smoothRollRef.current = 0
      poseRef.current = {
        visible: true,
        longitude: sample.lng,
        latitude: sample.lat,
        bearingDeg: sample.bearingDeg,
        rollDeg: 0,
        speedKmh: isPlaying ? VEHICLE_CRUISE_KMH[vehicleType] : 0,
        sizeScale: sizeScaleRef.current,
        vehicleType,
        isMoving: isPlaying,
      }
      const map = mapRef.current
      if (map) {
        if (followRef.current) {
          easeUntilRef.current = 0
          const targetBearing = autoRotateRef.current
            ? sample.bearingDeg
            : map.getBearing()
          smoothCamBearingRef.current = targetBearing
          map.jumpTo(
            {
              center: [sample.lng, sample.lat],
              bearing: targetBearing,
            },
            { raastaCamera: true },
          )
        }
        map.triggerRepaint()
      }
    },
    [isPlaying, mapRef, track, vehicleType],
  )

  const cycleSpeed = useCallback(() => {
    setSpeedMultiplier((prev) => {
      const idx = SPEED_OPTIONS.indexOf(prev)
      return SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length] ?? 0.25
    })
  }, [])

  const cycleVehicleSize = useCallback(() => {
    setSizeScale((prev) => {
      const idx = SIZE_PRESETS.indexOf(prev)
      return SIZE_PRESETS[(idx + 1) % SIZE_PRESETS.length] ?? 1.2
    })
  }, [])

  const recenterVehicle = useCallback(() => {
    followRef.current = true
    autoRotateRef.current = true
    setLocalFollow(true)
    setAutoRotateMap(true)
    if (!track) {
      onSetGpsFollowing(true)
    }
    const map = mapRef.current
    if (map && poseRef.current.visible) {
      const currentZoom = map.getZoom()
      const targetZoom =
        userChosenZoomRef.current !== null
          ? userChosenZoomRef.current
          : currentZoom >= 15.2
            ? currentZoom
            : 16.5
      const targetPitch = Math.max(map.getPitch(), 58)
      const targetHeading = poseRef.current.bearingDeg
      const [leadLng, leadLat] = computeNavLeadCenter(
        poseRef.current.longitude,
        poseRef.current.latitude,
        targetHeading,
        targetPitch,
        targetZoom,
      )
      easeUntilRef.current = performance.now() + 740
      smoothCamBearingRef.current = map.getBearing()
      smoothCamCenterRef.current = { lng: leadLng, lat: leadLat }
      map.easeTo(
        {
          center: [leadLng, leadLat],
          zoom: targetZoom,
          pitch: targetPitch,
          bearing: targetHeading,
          duration: 700,
          essential: true,
        },
        { raastaCamera: true },
      )
    }
  }, [mapRef, onSetGpsFollowing, track])

  const toggleFollowVehicle = useCallback(() => {
    const next = !isFollowingVehicle
    followRef.current = next
    setLocalFollow(next)
    if (!track) {
      onSetGpsFollowing(next)
    }
    const map = mapRef.current
    if (next && map && poseRef.current.visible) {
      const currentZoom = map.getZoom()
      const targetZoom =
        userChosenZoomRef.current !== null
          ? userChosenZoomRef.current
          : currentZoom >= 15.2
            ? currentZoom
            : 16.5
      const targetPitch = Math.max(map.getPitch(), 58)
      const targetBearing = autoRotateRef.current
        ? poseRef.current.bearingDeg
        : map.getBearing()
      const [leadLng, leadLat] = computeNavLeadCenter(
        poseRef.current.longitude,
        poseRef.current.latitude,
        targetBearing,
        targetPitch,
        targetZoom,
      )
      easeUntilRef.current = performance.now() + 740
      smoothCamBearingRef.current = map.getBearing()
      smoothCamCenterRef.current = { lng: leadLng, lat: leadLat }
      map.easeTo(
        {
          center: [leadLng, leadLat],
          zoom: targetZoom,
          pitch: targetPitch,
          bearing: targetBearing,
          duration: 700,
          essential: true,
        },
        { raastaCamera: true },
      )
    } else {
      easeUntilRef.current = 0
    }
  }, [isFollowingVehicle, mapRef, onSetGpsFollowing, track])

  const toggleAutoRotateMap = useCallback(() => {
    const next = !autoRotateMap
    autoRotateRef.current = next
    setAutoRotateMap(next)
    const map = mapRef.current
    if (map) {
      easeUntilRef.current = performance.now() + 480
      if (!next) {
        map.easeTo(
          { bearing: 0, duration: 400, essential: true },
          { raastaCamera: true },
        )
      } else if (followRef.current && poseRef.current.visible) {
        smoothCamBearingRef.current = map.getBearing()
        map.easeTo(
          {
            bearing: poseRef.current.bearingDeg,
            duration: 450,
            essential: true,
          },
          { raastaCamera: true },
        )
      }
    }
  }, [autoRotateMap, mapRef])

  const totalKm = track ? track.totalDistM / 1000 : 0
  const hasVehicle = track !== null || origin !== null || gpsPosition !== null
  const showSpeedometer =
    navigationMode === 'live_nav' ||
    navigationMode === 'preview' ||
    isGpsTracking

  const toggleEcoMode = useCallback(() => {
    setEcoMode((prev) => !prev)
  }, [])

  const toggleEngineSoundMute = useCallback(() => {
    setIsEngineSoundMuted((prev) => {
      const next = !prev
      if (!next) {
        vehicleAudioEngine.unlock()
      } else {
        vehicleAudioEngine.silence()
      }
      return next
    })
  }, [])

  const toggleVoiceMute = useCallback(() => {
    setIsVoiceMuted((prev) => {
      const next = !prev
      if (next) {
        voiceNavigationService.stop()
      } else {
        voiceNavigationService.primeVoices()
      }
      return next
    })
  }, [])

  const repeatVoiceInstruction = useCallback(
    (instructionText: string) => {
      voiceNavigationService.primeVoices()
      voiceNavigationService.speak(instructionText, { interrupt: true })
    },
    [],
  )

  const turnGuidance = useMemo<TurnGuidanceSnapshot | null>(() => {
    if (!activeRoute || !track || navigationMode === 'idle') {
      return null
    }
    if (navigationMode === 'live_nav') {
      if (gpsPosition) {
        const proj = projectPointOntoRoute(
          activeRoute.geometry.coordinates,
          gpsPosition.longitude,
          gpsPosition.latitude,
        )
        return computeTurnGuidanceAtDistance(
          activeRoute,
          stepTargets,
          proj.alongDistMeters,
          proj.totalDistMeters,
          proj.perpOffsetMeters,
        )
      }
      return computeTurnGuidanceAtDistance(
        activeRoute,
        stepTargets,
        0,
        track.totalDistM,
        null,
      )
    }
    return computeTurnGuidanceAtDistance(
      activeRoute,
      stepTargets,
      progressRatio * track.totalDistM,
      track.totalDistM,
      null,
    )
  }, [activeRoute, gpsPosition, navigationMode, progressRatio, stepTargets, track])

  useEffect(() => {
    turnDistRef.current = {
      turnM: turnGuidance ? turnGuidance.distanceToManeuverMeters : null,
      flyoverM: turnGuidance?.activeFlyover
        ? turnGuidance.activeFlyover.distanceAheadMeters
        : null,
      routeAlongRatio: turnGuidance ? turnGuidance.routeProgressRatio : 0,
    }
  }, [turnGuidance])

  // Procedural 3D vehicle engine / drivetrain sound while playing Road Preview
  useEffect(() => {
    const active = navigationMode === 'preview' && isPlaying && !isEngineSoundMuted
    vehicleAudioEngine.update({
      active,
      vehicleType,
      speedKmh: hudTelemetry.speedKmh,
      speedMultiplier,
      muted: isEngineSoundMuted,
    })
  }, [
    hudTelemetry.speedKmh,
    isEngineSoundMuted,
    isPlaying,
    navigationMode,
    speedMultiplier,
    vehicleType,
  ])

  // Clean up audio & speech synthesis on hook unmount
  useEffect(() => {
    return () => {
      vehicleAudioEngine.silence()
      voiceNavigationService.stop()
    }
  }, [])

  // Turn-by-Turn spoken voice guidance for Live Nav and Road Preview
  useEffect(() => {
    if (!turnGuidance || navigationMode === 'idle' || !activeRoute) {
      return
    }
    const voiceActive =
      !isVoiceMuted &&
      (navigationMode === 'live_nav' ||
        (navigationMode === 'preview' && isPlaying))
    if (!voiceActive) {
      return
    }
    const sessionKey = `${navigationMode}:${activeRoute.routeId}`
    if (flyoverSessionKeyRef.current !== sessionKey) {
      flyoverSessionKeyRef.current = sessionKey
      flyoverVoiceSpokenRef.current.clear()
    }

    const flyover = turnGuidance.activeFlyover
    if (flyover && flyover.stage !== 'on_structure') {
      const fKey = `${flyover.event.id}:${flyover.stage}`
      if (!flyoverVoiceSpokenRef.current.has(fKey)) {
        flyoverVoiceSpokenRef.current.add(fKey)
        const ev = flyover.event
        const distPhrase =
          flyover.distanceAheadMeters >= 100
            ? `${Math.max(100, Math.round(flyover.distanceAheadMeters / 50) * 50)} metres`
            : `${Math.max(30, Math.round(flyover.distanceAheadMeters / 10) * 10)} metres`

        const isSkip =
          ev.action === 'keep_side_road' || ev.action === 'keep_surface_road'
        const structLabel =
          ev.action === 'take_underpass' || ev.action === 'keep_surface_road'
            ? 'underpass'
            : 'flyover'

        const msg =
          flyover.stage === 'early'
            ? isSkip
              ? `Caution. ${structLabel} split in ${distPhrase}. Keep ${ev.recommendedSide} onto the lower side road. Do not climb the ${ev.avoidSide} ${structLabel}.`
              : `${structLabel} ahead in ${distPhrase}. Keep ${ev.recommendedSide} to take the ${structLabel}. Avoid the ${ev.avoidSide} slip road.`
            : isSkip
              ? `Keep ${ev.recommendedSide} now onto the side road below the ${structLabel}. Avoid the ${ev.avoidSide} ramp.`
              : `Stay ${ev.recommendedSide} onto the ${structLabel} straight ahead.`

        voiceNavigationService.speak(msg, { interrupt: true })
      }
    }

    voiceTrackerRef.current.evaluate(
      sessionKey,
      turnGuidance,
      true,
      navigationMode === 'live_nav',
    )
  }, [activeRoute, isPlaying, isVoiceMuted, navigationMode, turnGuidance])

  return {
    poseRef,
    npcPosesRef,
    trafficQueueAnalysis,
    syncTrafficTelemetry,
    navigationMode,
    turnGuidance,
    isEngineSoundMuted,
    isVoiceMuted,
    hasRoute: track !== null,
    hasVehicle,
    showSpeedometer,
    isPlaying,
    isLiveGpsMotion,
    speedMultiplier,
    sizeScale,
    progressRatio,
    traveledKm: progressRatio * totalKm,
    totalKm,
    liveSpeedKmh: isPlaying
      ? hudTelemetry.speedKmh
      : isLiveGpsMotion
        ? hudTelemetry.speedKmh
        : 0,
    maxSpeedKmh: isPlaying || isLiveGpsMotion ? hudTelemetry.maxSpeedKmh : 0,
    liveHeadingDeg: isPlaying || isLiveGpsMotion ? hudTelemetry.headingDeg : 0,
    gpsAccuracyMeters: gpsPosition?.accuracy ?? null,
    gpsSnapSource: gpsPosition?.snapSource ?? null,
    gpsSignalQuality: gpsPosition?.signalQuality ?? null,
    isFollowingVehicle,
    autoRotateMap,
    ecoMode,
    activeRoadName: gpsPosition?.roadName ?? null,
    startLiveNavigation,
    stopLiveNavigation,
    startRoadPreview,
    stopRoadPreview,
    togglePlay,
    resetToStart,
    scrubToRatio,
    cycleSpeed,
    cycleVehicleSize,
    toggleFollowVehicle,
    recenterVehicle,
    toggleAutoRotateMap,
    toggleEcoMode,
    toggleEngineSoundMute,
    toggleVoiceMute,
    repeatVoiceInstruction,
  }
}
