import type { VehicleCategory, VehicleProfile } from './vehicle'

/** Strictly GeoJSON [longitude, latitude] ordering. */
export type LngLatCoordinate = [number, number]

export interface GeoJsonLineStringGeometry {
  type: 'LineString'
  coordinates: LngLatCoordinate[]
}

export interface RouteWaypoint {
  coordinate: LngLatCoordinate
  name?: string
  address?: string
}

export type RoutePreferenceMode = 'fastest' | 'shortest' | 'balanced' | 'scenic'

export interface RoutePreferencesInput {
  mode?: RoutePreferenceMode
  /** 0 = shortest road distance, 50 = balanced, 100 = fastest highway speed */
  timeVsDistanceBias?: number
  avoidTolls?: boolean
  avoidHighways?: boolean
}

export interface RoutePreferencesSummary {
  mode: RoutePreferenceMode
  timeVsDistanceBias: number
  avoidTolls: boolean
  avoidHighways: boolean
}

export interface RouteRequest {
  origin: RouteWaypoint
  destination: RouteWaypoint
  waypoints?: RouteWaypoint[]
  vehicleCategory: VehicleCategory
  vehicleProfile?: VehicleProfile
  alternatives?: number
  preferenceMode?: RoutePreferenceMode
  timeVsDistanceBias?: number
  avoidTolls?: boolean
  avoidHighways?: boolean
  avoidFerries?: boolean
  preferredProvider?: string
}

export interface RouteInstruction {
  index: number
  text: string
  maneuverType?: string
  roadName?: string
  distanceMeters: number
  durationSeconds: number
  coordinate: LngLatCoordinate
}

export interface RouteRoadSegment {
  id: string
  name?: string
  roadClass?: string
  distanceMeters: number
  durationSeconds: number
  speedLimitKmh?: number
  isTollSegment?: boolean
  hasUnknownRestrictions?: boolean
}

export interface RouteTollInfo {
  hasTolls: boolean
  estimatedTotalInr?: number
  currency?: string
  tollPlazasCount?: number
}

export interface RouteWarning {
  code: string
  severity: 'info' | 'warning' | 'critical'
  message: string
  coordinate?: LngLatCoordinate
}

export interface LatLngCoordinatePayload {
  latitude: number
  longitude: number
  name?: string
  address?: string
}

export interface CalculateRouteVehicleInput {
  type: VehicleCategory
}

/** Step 7+ REST request contract accepted by POST /api/v1/routes. */
export interface CalculateRoutePayload {
  origin: LatLngCoordinatePayload
  destination: LatLngCoordinatePayload
  waypoints?: LatLngCoordinatePayload[]
  alternatives?: number
  vehicle: CalculateRouteVehicleInput
  preferences?: RoutePreferencesInput
  preferredProvider?: string
}

export type RoadsidePoiCategory = 'fuel' | 'hospital'

export interface RoadsidePoiItem {
  id: string
  category: RoadsidePoiCategory
  name: string
  brand?: string
  address?: string
  latitude: number
  longitude: number
  distanceFromCurrentMeters: number
  distanceAlongRouteMeters: number | null
  detourMeters: number | null
  etaMinutes: number
  isAheadOnRoute: boolean
  source: string
}

export interface CorridorPoiRequestPayload {
  origin: LatLngCoordinatePayload
  destination?: LatLngCoordinatePayload
  routeCoordinates?: LngLatCoordinate[]
  category: RoadsidePoiCategory
  vehicleType?: VehicleCategory
  currentRouteAlongMeters?: number
}

export interface CorridorPoiResponse {
  category: RoadsidePoiCategory
  items: RoadsidePoiItem[]
  nearestAhead: RoadsidePoiItem | null
  nearestOverall: RoadsidePoiItem | null
  sourceSummary: string
  generatedAt: string
}

export type TrafficCongestionLevel = 'free' | 'moderate' | 'heavy' | 'severe'

export interface TrafficSegmentTelemetry {
  startIndex: number
  endIndex: number
  coordinates: LngLatCoordinate[]
  congestionLevel: TrafficCongestionLevel
  congestionPercent: number
  freeFlowSpeedKmh: number
  currentSpeedKmh: number
  delaySeconds: number
  roadLabel?: string
  roadClass?: string
  laneCount?: number
  isDivided?: boolean
  isBridge?: boolean
  junctionCount?: number
  isRealTimeCrowdCalibrated?: boolean
}

export interface CorridorTrafficRequestPayload {
  routeId: string
  coordinates: LngLatCoordinate[]
  vehicleType?: VehicleCategory
  roadNames?: string[]
  observedSpeedKmh?: number | null
  currentRouteAlongMeters?: number | null
}

export interface CorridorTrafficResponse {
  routeId: string
  provider: string
  overallLevel: TrafficCongestionLevel
  overallCongestionPercent: number
  totalDelaySeconds: number
  estimatedSpeedKmh: number
  freeFlowSpeedKmh: number
  headline: string
  nextSlowdownNotice: string | null
  segments: TrafficSegmentTelemetry[]
  generatedAt: string
}

export interface RouteMetadata {
  provider: string
  /** Canonical attribution source identifying the real upstream routing engine. */
  source: string
  dataSource: string
  /** Explicit confidence score only when provided; null otherwise (never fabricated). */
  confidence: number | null
  confidenceScore?: number | null
  durationIsTrafficAdjusted?: boolean
  appliedPreferences?: RoutePreferencesSummary
  generatedAt: string
}

export type FlyoverAction =
  | 'take_flyover'
  | 'keep_side_road'
  | 'take_underpass'
  | 'keep_surface_road'

export type SideLaneChoice = 'left' | 'right' | 'center'

export interface FlyoverGuidanceEvent {
  id: string
  action: FlyoverAction
  entryDistanceMeters: number
  spanMeters: number
  coordinate: LngLatCoordinate
  spanCoordinates: LngLatCoordinate[]
  avoidBranchCoordinates?: LngLatCoordinate[]
  roadName?: string
  recommendedSide: SideLaneChoice
  avoidSide: SideLaneChoice
  headline: string
  safeSideDetail: string
  harmfulSideWarning: string
  possibilityNote: string
  safetyLevel: 'advisory' | 'caution' | 'critical_split'
}

export interface RouteResponse {
  routeId: string
  provider: string
  summaryLabel?: string
  viaSummary?: string
  geometry: GeoJsonLineStringGeometry
  distanceMeters: number
  durationSeconds: number
  durationInTrafficSeconds?: number | null
  estimatedArrival?: string | null
  estimatedArrivalTime?: string | null
  instructions: RouteInstruction[]
  segments: RouteRoadSegment[]
  flyoverAdvisories?: FlyoverGuidanceEvent[]
  tollInfo?: RouteTollInfo | null
  warnings: RouteWarning[]
  metadata: RouteMetadata
  alternatives?: RouteResponse[]
}

export interface RoutingCapabilities {
  providerId: string
  displayName: string
  supportedVehicleCategories: VehicleCategory[]
  supportsAlternativeRoutes: boolean
  supportsTruckRestrictions: boolean
  supportsMotorcycles: boolean
  supportsTollEstimation: boolean
  supportsLiveTraffic: boolean
  maxWaypoints: number
}

export interface RoutingProviderStatus {
  providerId: string
  displayName: string
  isConfigured: boolean
  isPrimary: boolean
  capabilities: RoutingCapabilities
}
