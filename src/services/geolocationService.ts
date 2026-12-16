import type * as GeoJSON from 'geojson'
import type {
  GeolocationCoordinatesSnapshot,
  GeolocationErrorInfo,
  GpsPermissionState,
} from '../types/location'

export const GEOLOCATION_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 15000,
  maximumAge: 0,
}

const CALIBRATION_WINDOW_MS = 3800
const TARGET_HIGH_PRECISION_M = 14

export const GEOLOCATION_ERROR_MESSAGES = {
  permissionDenied:
    'Location permission denied. Allow location access in browser settings.',
  positionUnavailable:
    'Your current location is unavailable. Check your GPS or network connection.',
  timeout: 'Location request timed out. Please try again.',
  unsupported: 'Geolocation is not supported by this browser.',
  invalidCoordinates:
    'Received invalid GPS coordinates. Please retry location lookup.',
} as const

export const EMPTY_ACCURACY_COLLECTION: GeoJSON.FeatureCollection<GeoJSON.Polygon> =
  {
    type: 'FeatureCollection',
    features: [],
  }

export function isGeolocationSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'geolocation' in navigator &&
    typeof navigator.geolocation?.getCurrentPosition === 'function'
  )
}

export async function queryLocationPermissionState(): Promise<GpsPermissionState> {
  if (!isGeolocationSupported()) {
    return 'unsupported'
  }
  if (typeof navigator.permissions?.query !== 'function') {
    return 'unknown'
  }
  try {
    const result = await navigator.permissions.query({ name: 'geolocation' })
    return result.state
  } catch {
    return 'unknown'
  }
}

export function validatePosition(
  raw: GeolocationPosition,
): GeolocationCoordinatesSnapshot | null {
  const coords = raw?.coords
  if (!coords) {
    return null
  }

  const { latitude, longitude, accuracy, heading, speed, altitude, altitudeAccuracy } =
    coords

  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null
  }

  const validAccuracy =
    typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy > 0
      ? accuracy
      : null

  const validHeading =
    typeof heading === 'number' &&
    Number.isFinite(heading) &&
    heading >= 0 &&
    heading <= 360
      ? heading
      : null

  const validSpeed =
    typeof speed === 'number' && Number.isFinite(speed) && speed >= 0
      ? speed
      : null

  const validAltitude =
    typeof altitude === 'number' && Number.isFinite(altitude) ? altitude : null

  const validAltAccuracy =
    typeof altitudeAccuracy === 'number' &&
    Number.isFinite(altitudeAccuracy) &&
    altitudeAccuracy >= 0
      ? altitudeAccuracy
      : null

  const timestamp =
    typeof raw.timestamp === 'number' && Number.isFinite(raw.timestamp)
      ? raw.timestamp
      : Date.now()

  return {
    latitude,
    longitude,
    accuracy: validAccuracy,
    heading: validHeading,
    speed: validSpeed,
    altitude: validAltitude,
    altitudeAccuracy: validAltAccuracy,
    timestamp,
  }
}

export function mapGeolocationError(error: unknown): GeolocationErrorInfo {
  if (!isGeolocationSupported()) {
    return {
      code: 'unsupported',
      message: GEOLOCATION_ERROR_MESSAGES.unsupported,
    }
  }

  if (typeof error === 'object' && error !== null && 'code' in error) {
    const numericCode = Number((error as { code: unknown }).code)
    if (numericCode === 1) {
      return {
        code: 'permission_denied',
        message: GEOLOCATION_ERROR_MESSAGES.permissionDenied,
      }
    }
    if (numericCode === 2) {
      return {
        code: 'position_unavailable',
        message: GEOLOCATION_ERROR_MESSAGES.positionUnavailable,
      }
    }
    if (numericCode === 3) {
      return {
        code: 'timeout',
        message: GEOLOCATION_ERROR_MESSAGES.timeout,
      }
    }
  }

  return {
    code: 'position_unavailable',
    message: GEOLOCATION_ERROR_MESSAGES.positionUnavailable,
  }
}

export function requestCurrentPosition(
  onSuccess: (snapshot: GeolocationCoordinatesSnapshot) => void,
  onError: (error: GeolocationErrorInfo) => void,
  options: PositionOptions = GEOLOCATION_OPTIONS,
): void {
  if (!isGeolocationSupported()) {
    onError({
      code: 'unsupported',
      message: GEOLOCATION_ERROR_MESSAGES.unsupported,
    })
    return
  }

  try {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const validated = validatePosition(position)
        if (!validated) {
          onError({
            code: 'invalid_coordinates',
            message: GEOLOCATION_ERROR_MESSAGES.invalidCoordinates,
          })
          return
        }
        onSuccess(validated)
      },
      (geoError) => {
        onError(mapGeolocationError(geoError))
      },
      options,
    )
  } catch (err) {
    onError(mapGeolocationError(err))
  }
}

/**
 * Acquires the sharpest available fix via a short multi-sample GNSS/Wi-Fi settlement
 * burst (up to ~3.8s), returning the initial fix immediately and promoting tighter
 * readings automatically until high precision (<= 14 m) is achieved.
 */
export function requestPrecisionPosition(
  callbacks: {
    onInitialFix: (snapshot: GeolocationCoordinatesSnapshot) => void
    onBetterFix: (snapshot: GeolocationCoordinatesSnapshot) => void
    onSettled: () => void
    onError: (error: GeolocationErrorInfo) => void
  },
  options: PositionOptions = GEOLOCATION_OPTIONS,
): () => void {
  if (!isGeolocationSupported()) {
    callbacks.onError({
      code: 'unsupported',
      message: GEOLOCATION_ERROR_MESSAGES.unsupported,
    })
    return () => {}
  }

  let finished = false
  let hasInitialFix = false
  let bestAccuracy = Infinity
  let watchId: number | null = null
  let windowTimer: number | null = null

  const cleanup = () => {
    if (finished) return
    finished = true
    if (watchId !== null) {
      clearLiveWatch(watchId)
      watchId = null
    }
    if (windowTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(windowTimer)
      windowTimer = null
    }
    callbacks.onSettled()
  }

  try {
    watchId = navigator.geolocation.watchPosition(
      (position) => {
        if (finished) return
        const validated = validatePosition(position)
        if (!validated) {
          if (!hasInitialFix) {
            callbacks.onError({
              code: 'invalid_coordinates',
              message: GEOLOCATION_ERROR_MESSAGES.invalidCoordinates,
            })
          }
          return
        }

        const acc = validated.accuracy ?? 9999
        if (!hasInitialFix) {
          hasInitialFix = true
          bestAccuracy = acc
          callbacks.onInitialFix(validated)
          if (acc <= TARGET_HIGH_PRECISION_M) {
            cleanup()
          }
          return
        }

        if (acc <= bestAccuracy * 0.88 || (acc <= TARGET_HIGH_PRECISION_M && acc < bestAccuracy)) {
          bestAccuracy = acc
          callbacks.onBetterFix(validated)
        }

        if (bestAccuracy <= TARGET_HIGH_PRECISION_M) {
          cleanup()
        }
      },
      (geoError) => {
        if (finished) return
        const mapped = mapGeolocationError(geoError)
        if (!hasInitialFix) {
          cleanup()
          callbacks.onError(mapped)
        } else if (mapped.code === 'permission_denied') {
          cleanup()
          callbacks.onError(mapped)
        }
      },
      options,
    )

    if (typeof window !== 'undefined') {
      windowTimer = window.setTimeout(() => {
        if (!finished && !hasInitialFix) {
          // Fall back cleanly if watch didn't fire before window elapsed
          requestCurrentPosition(
            (snap) => {
              if (!finished) {
                callbacks.onInitialFix(snap)
                cleanup()
              }
            },
            (err) => {
              if (!finished) {
                cleanup()
                callbacks.onError(err)
              }
            },
            options,
          )
          return
        }
        cleanup()
      }, CALIBRATION_WINDOW_MS)
    }
  } catch (err) {
    cleanup()
    callbacks.onError(mapGeolocationError(err))
  }

  return cleanup
}

export function watchLivePosition(
  onSuccess: (snapshot: GeolocationCoordinatesSnapshot) => void,
  onError: (error: GeolocationErrorInfo) => void,
  options: PositionOptions = GEOLOCATION_OPTIONS,
): number | null {
  if (!isGeolocationSupported()) {
    onError({
      code: 'unsupported',
      message: GEOLOCATION_ERROR_MESSAGES.unsupported,
    })
    return null
  }

  try {
    return navigator.geolocation.watchPosition(
      (position) => {
        const validated = validatePosition(position)
        if (!validated) {
          onError({
            code: 'invalid_coordinates',
            message: GEOLOCATION_ERROR_MESSAGES.invalidCoordinates,
          })
          return
        }
        onSuccess(validated)
      },
      (geoError) => {
        onError(mapGeolocationError(geoError))
      },
      options,
    )
  } catch (err) {
    onError(mapGeolocationError(err))
    return null
  }
}

export function clearLiveWatch(watchId: number | null): void {
  if (
    watchId === null ||
    typeof navigator === 'undefined' ||
    typeof navigator.geolocation?.clearWatch !== 'function'
  ) {
    return
  }
  try {
    navigator.geolocation.clearWatch(watchId)
  } catch {
    // Ignore teardown errors if browser context already closed
  }
}

export function haversineDistanceMeters(
  aLng: number,
  aLat: number,
  bLng: number,
  bLat: number,
): number {
  const earthRadiusM = 6371000
  const dLat = ((bLat - aLat) * Math.PI) / 180
  const dLng = ((bLng - aLng) * Math.PI) / 180
  const lat1 = (aLat * Math.PI) / 180
  const lat2 = (bLat * Math.PI) / 180
  const sinDLat = Math.sin(dLat * 0.5)
  const sinDLng = Math.sin(dLng * 0.5)
  const h =
    sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng
  return 2 * earthRadiusM * Math.asin(Math.min(1, Math.sqrt(h)))
}

export function isDuplicateReading(
  prev: GeolocationCoordinatesSnapshot | null,
  next: GeolocationCoordinatesSnapshot,
): boolean {
  if (!prev) {
    return false
  }
  const sameLat = Math.abs(prev.latitude - next.latitude) < 1e-7
  const sameLng = Math.abs(prev.longitude - next.longitude) < 1e-7
  const sameAcc = prev.accuracy === next.accuracy
  const sameHeading = prev.heading === next.heading
  return sameLat && sameLng && sameAcc && sameHeading
}

/**
 * Generates a spherical geodesic polygon approximation representing horizontal GPS
 * accuracy in metres. Returns empty collection when accuracy is unavailable.
 */
export function createAccuracyCircleCollection(
  longitude: number,
  latitude: number,
  accuracyMeters: number | null,
  steps = 64,
): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
  if (
    accuracyMeters === null ||
    !Number.isFinite(accuracyMeters) ||
    accuracyMeters <= 0
  ) {
    return EMPTY_ACCURACY_COLLECTION
  }

  const earthRadiusM = 6371000
  const clampedRadiusM = Math.min(accuracyMeters, 500000)
  const angularDist = clampedRadiusM / earthRadiusM
  const latRad = (latitude * Math.PI) / 180
  const lngRad = (longitude * Math.PI) / 180
  const ring: [number, number][] = []

  for (let i = 0; i <= steps; i++) {
    const bearing = (i / steps) * 2 * Math.PI
    const targetLat = Math.asin(
      Math.sin(latRad) * Math.cos(angularDist) +
        Math.cos(latRad) * Math.sin(angularDist) * Math.cos(bearing),
    )
    const targetLng =
      lngRad +
      Math.atan2(
        Math.sin(bearing) * Math.sin(angularDist) * Math.cos(latRad),
        Math.cos(angularDist) - Math.sin(latRad) * Math.sin(targetLat),
      )

    ring.push([
      (targetLng * 180) / Math.PI,
      Math.max(-85.05, Math.min(85.05, (targetLat * 180) / Math.PI)),
    ])
  }

  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [ring],
        },
        properties: {
          accuracy: accuracyMeters,
        },
      },
    ],
  }
}
