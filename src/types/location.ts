export type GpsStatus =
  | 'waiting'
  | 'permission_required'
  | 'locating'
  | 'connected'
  | 'tracking'
  | 'error'

export type GeolocationErrorCode =
  | 'permission_denied'
  | 'position_unavailable'
  | 'timeout'
  | 'unsupported'
  | 'invalid_coordinates'
  | 'unknown'

export interface GeolocationCoordinatesSnapshot {
  latitude: number
  longitude: number
  accuracy: number | null
  heading: number | null
  speed: number | null
  altitude: number | null
  altitudeAccuracy: number | null
  timestamp: number
}

export interface GeolocationErrorInfo {
  code: GeolocationErrorCode
  message: string
}

export type GpsPermissionState = PermissionState | 'unsupported' | 'unknown'

export type GpsSignalQuality = 'high' | 'good' | 'moderate' | 'coarse'
export type GpsSnapSource = 'route' | 'road-tile' | 'gnss'

export interface GeolocationCoordinatesSnapshot {
  latitude: number
  longitude: number
  accuracy: number | null
  rawAccuracy?: number | null
  heading: number | null
  speed: number | null
  altitude: number | null
  altitudeAccuracy: number | null
  timestamp: number
  roadName?: string | null
  snapOffsetMeters?: number | null
  snapSource?: GpsSnapSource
  routeAlongMeters?: number | null
  offRouteMeters?: number | null
  signalQuality?: GpsSignalQuality
  isFiltered?: boolean
}

export interface LocationState {
  status: GpsStatus
  position: GeolocationCoordinatesSnapshot | null
  error: GeolocationErrorInfo | null
  isTracking: boolean
  isFollowing: boolean
  snapToRoad: boolean
  isCalibrating: boolean
  lastUpdatedAt: number | null
  permissionState: GpsPermissionState
}
