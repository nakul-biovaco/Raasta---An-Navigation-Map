import type { StyleSpecification } from 'maplibre-gl'

export type MapStyleId = 'standard' | 'dark' | 'light' | 'satellite' | 'terrain'

export type MapViewMode = '2d' | '3d'

export type MapLayerId =
  | 'buildings3d'
  | 'gardens3d'
  | 'roads3d'
  | 'rivers3d'
  | 'roadLabels'
  | 'placeLabels'
  | 'terrain'
  | 'satellite'
  | 'traffic'
  | 'safetyHazards'

export interface MapViewState {
  lng: number
  lat: number
  zoom: number
  bearing: number
  pitch: number
}

export interface MapStyleOption {
  id: MapStyleId
  label: string
  shortLabel: string
  description: string
  styleSource: string | StyleSpecification | null
  isAvailable: boolean
  unavailableReason?: string
  enablesTerrainByDefault?: boolean
  enables3DByDefault?: boolean
}

export interface DemProviderConfig {
  id: string
  name: string
  tileUrl: string
  tileSize: 256 | 512
  encoding: 'terrarium' | 'mapbox'
  maxzoom: number
  attribution: string
  defaultExaggeration: number
  isConfigured: boolean
}

export interface SatelliteProviderConfig {
  id: string
  name: string
  tileUrl: string
  tileSize: 256 | 512
  maxzoom: number
  attribution: string
  isConfigured: boolean
}

export interface LayerToggleState {
  buildings3d: boolean
  gardens3d: boolean
  roads3d: boolean
  rivers3d: boolean
  roadLabels: boolean
  placeLabels: boolean
  terrain: boolean
  satellite: boolean
  traffic: boolean
}

export interface Dynamic3DSettings {
  buildingScale: number
  buildingOpacity: number
  terrainExaggeration: number
  environmentScale: number
}

export interface MapLayerCapabilities {
  hasBuildingData: boolean
  hasGardenData: boolean
  hasRoadData: boolean
  hasWaterData: boolean
  hasRoadLabelLayers: boolean
  hasPlaceLabelLayers: boolean
  hasDemProvider: boolean
  hasSatelliteProvider: boolean
  terrainStatus: 'idle' | 'loading' | 'ready' | 'error' | 'unavailable'
  terrainError: string | null
}

export interface MapLayerControlDescriptor {
  id: MapLayerId
  label: string
  description: string
  isAvailable: boolean
  isComingSoon?: boolean
  unavailableReason?: string
}
