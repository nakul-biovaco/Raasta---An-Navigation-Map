import type { GeolocationCoordinatesSnapshot } from '../types/location'
import type { SelectedLocation } from '../types/place'
import type {
  RoutePreferenceState,
  SupportedRouteVehicle,
} from '../hooks/useRouteCalculation'

const GPS_SESSION_KEY = 'raasta_gps_session_v1'
const PLANNER_SESSION_KEY = 'raasta_planner_session_v1'
const SAVED_PLACES_KEY = 'raasta_saved_places_v1'

export interface PersistedGpsSession {
  isActive: boolean
  isTracking: boolean
  isFollowing: boolean
  snapToRoad?: boolean
  position: GeolocationCoordinatesSnapshot | null
  updatedAt: number | null
}

export interface PersistedSavedPlaces {
  home: SelectedLocation | null
  work: SelectedLocation | null
  favorites: SelectedLocation[]
}

export interface PersistedPlannerSession {
  origin: SelectedLocation | null
  destination: SelectedLocation | null
  vehicleType: SupportedRouteVehicle
  preferences: RoutePreferenceState
  hadActiveRoute: boolean
}

function isFiniteCoord(
  snap: unknown,
): snap is GeolocationCoordinatesSnapshot {
  if (!snap || typeof snap !== 'object') return false
  const s = snap as Record<string, unknown>
  return (
    typeof s.latitude === 'number' &&
    Number.isFinite(s.latitude) &&
    s.latitude >= -90 &&
    s.latitude <= 90 &&
    typeof s.longitude === 'number' &&
    Number.isFinite(s.longitude) &&
    s.longitude >= -180 &&
    s.longitude <= 180
  )
}

export function loadPersistedGpsSession(): PersistedGpsSession | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(GPS_SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PersistedGpsSession>
    if (!parsed || !parsed.isActive) return null
    return {
      isActive: true,
      isTracking: Boolean(parsed.isTracking),
      isFollowing: Boolean(parsed.isFollowing),
      snapToRoad:
        typeof parsed.snapToRoad === 'boolean' ? parsed.snapToRoad : true,
      position: isFiniteCoord(parsed.position) ? parsed.position : null,
      updatedAt:
        typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)
          ? parsed.updatedAt
          : null,
    }
  } catch {
    return null
  }
}

export function savePersistedGpsSession(session: PersistedGpsSession): void {
  if (typeof window === 'undefined') return
  try {
    if (!session.isActive) {
      window.localStorage.removeItem(GPS_SESSION_KEY)
      return
    }
    window.localStorage.setItem(GPS_SESSION_KEY, JSON.stringify(session))
  } catch {
    // Ignore storage quota or private-mode access errors
  }
}

export function clearPersistedGpsSession(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(GPS_SESSION_KEY)
  } catch {
    // Ignore storage access errors
  }
}

export function loadPersistedPlannerSession(): PersistedPlannerSession | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(PLANNER_SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PersistedPlannerSession>
    if (!parsed || typeof parsed !== 'object') return null

    const validVehicle: SupportedRouteVehicle =
      parsed.vehicleType === 'motorcycle' ||
      parsed.vehicleType === 'bicycle' ||
      parsed.vehicleType === 'truck'
        ? parsed.vehicleType
        : 'car'

    const validMode =
      parsed.preferences?.mode === 'fastest' ||
      parsed.preferences?.mode === 'shortest' ||
      parsed.preferences?.mode === 'scenic'
        ? parsed.preferences.mode
        : 'balanced'

    return {
      origin: parsed.origin ?? null,
      destination: parsed.destination ?? null,
      vehicleType: validVehicle,
      preferences: {
        mode: validMode,
        timeVsDistanceBias:
          typeof parsed.preferences?.timeVsDistanceBias === 'number'
            ? Math.max(
                0,
                Math.min(100, Math.round(parsed.preferences.timeVsDistanceBias)),
              )
            : 55,
        avoidTolls: Boolean(parsed.preferences?.avoidTolls),
        avoidHighways: Boolean(parsed.preferences?.avoidHighways),
      },
      hadActiveRoute: Boolean(parsed.hadActiveRoute),
    }
  } catch {
    return null
  }
}

export function savePersistedPlannerSession(
  session: PersistedPlannerSession,
): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(PLANNER_SESSION_KEY, JSON.stringify(session))
  } catch {
    // Ignore storage access errors
  }
}

export function loadSavedPlaces(): PersistedSavedPlaces {
  const empty: PersistedSavedPlaces = { home: null, work: null, favorites: [] }
  if (typeof window === 'undefined') return empty
  try {
    const raw = window.localStorage.getItem(SAVED_PLACES_KEY)
    if (!raw) return empty
    const parsed = JSON.parse(raw) as Partial<PersistedSavedPlaces>
    if (!parsed || typeof parsed !== 'object') return empty
    return {
      home: parsed.home ?? null,
      work: parsed.work ?? null,
      favorites: Array.isArray(parsed.favorites) ? parsed.favorites : [],
    }
  } catch {
    return empty
  }
}

export function saveSavedPlaces(places: PersistedSavedPlaces): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(SAVED_PLACES_KEY, JSON.stringify(places))
  } catch {
    // Ignore storage access errors
  }
}
