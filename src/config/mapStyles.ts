import type { StyleSpecification } from 'maplibre-gl'
import { getEffectiveSatelliteTileTemplate } from '../services/satelliteTileProtocol'
import type { MapStyleId, MapStyleOption } from '../types/map'
import { DEM_PROVIDER, SATELLITE_PROVIDER } from './mapProviders'

export const DEFAULT_MAP_STYLE_ID: MapStyleId = 'standard'
export const OPENFREEMAP_VECTOR_URL = 'https://tiles.openfreemap.org/planet'
export const SATELLITE_SOURCE_ID = 'raasta-satellite-source'

export function createSatelliteHybridStyle(): StyleSpecification | null {
  if (!SATELLITE_PROVIDER.isConfigured) {
    return null
  }

  return {
    version: 8,
    sources: {
      [SATELLITE_SOURCE_ID]: {
        type: 'raster',
        tiles: [getEffectiveSatelliteTileTemplate()],
        tileSize: SATELLITE_PROVIDER.tileSize,
        maxzoom: SATELLITE_PROVIDER.maxzoom,
        attribution: SATELLITE_PROVIDER.attribution,
      },
      openmaptiles: {
        type: 'vector',
        url: OPENFREEMAP_VECTOR_URL,
      },
    },
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sprite: 'https://tiles.openfreemap.org/sprites/ofm_f384/ofm',
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: {
          'background-color': '#091622',
        },
      },
      {
        id: 'raasta-satellite-base',
        type: 'raster',
        source: SATELLITE_SOURCE_ID,
        paint: {
          'raster-opacity': 1,
          'raster-contrast': 0.24,
          'raster-saturation': 0.2,
          'raster-brightness-min': 0.03,
          'raster-brightness-max': 1.0,
          'raster-fade-duration': 0,
          'raster-resampling': 'linear',
        },
      },
      {
        id: 'highway-satellite-casing',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['motorway', 'trunk', 'primary']],
        ],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': 'rgba(10, 18, 20, 0.45)',
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 12, 0.7, 16, 0.25],
          'line-width': [
            'interpolate',
            ['linear'],
            ['zoom'],
            5,
            1.2,
            12,
            3.5,
            16,
            6.5,
          ],
        },
      },
      {
        id: 'highway-satellite-core',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['motorway', 'trunk', 'primary']],
        ],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': [
            'match',
            ['get', 'class'],
            'motorway',
            '#fbbf24',
            'trunk',
            '#fde68a',
            '#f8fafc',
          ],
          'line-width': [
            'interpolate',
            ['linear'],
            ['zoom'],
            5,
            0.7,
            12,
            2.0,
            16,
            3.8,
          ],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 12, 0.65, 16, 0.22],
        },
      },
      {
        id: 'boundary-country-satellite',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'boundary',
        filter: ['==', ['get', 'admin_level'], 2],
        paint: {
          'line-color': '#f8fafc',
          'line-width': 1.4,
          'line-opacity': 0.85,
        },
      },
      {
        id: 'boundary-state-satellite',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'boundary',
        filter: ['==', ['get', 'admin_level'], 4],
        paint: {
          'line-color': '#cbd5e1',
          'line-width': 0.9,
          'line-dasharray': [3, 2],
          'line-opacity': 0.65,
        },
      },
      {
        id: 'highway-name-satellite',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'transportation_name',
        minzoom: 8,
        layout: {
          'symbol-placement': 'line',
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name'], ['get', 'ref']],
          'text-font': ['Noto Sans Bold'],
          'text-size': 11,
        },
        paint: {
          'text-color': '#ffffff',
          'text-halo-color': 'rgba(10, 22, 18, 0.9)',
          'text-halo-width': 1.6,
        },
      },
      {
        id: 'place-city-satellite',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['country', 'state', 'city', 'town', 'village']],
        ],
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Bold'],
          'text-size': [
            'match',
            ['get', 'class'],
            'country',
            15,
            'state',
            12,
            'city',
            13,
            'town',
            11.5,
            10.5,
          ],
        },
        paint: {
          'text-color': '#ffffff',
          'text-halo-color': 'rgba(10, 22, 18, 0.92)',
          'text-halo-width': 1.8,
        },
      },
      {
        id: 'poi-satellite',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'poi',
        minzoom: 13,
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': 10.5,
          'text-optional': true,
        },
        paint: {
          'text-color': '#d1fae5',
          'text-halo-color': 'rgba(10, 22, 18, 0.9)',
          'text-halo-width': 1.5,
        },
      },
    ],
  }
}

export const MAP_STYLES: readonly MapStyleOption[] = [
  {
    id: 'standard',
    label: 'Standard Map',
    shortLabel: 'Standard',
    description: 'OpenFreeMap Liberty',
    styleSource: 'https://tiles.openfreemap.org/styles/liberty',
    isAvailable: true,
  },
  {
    id: 'dark',
    label: 'Dark Map',
    shortLabel: 'Dark',
    description: 'OpenFreeMap Dark',
    styleSource: 'https://tiles.openfreemap.org/styles/dark',
    isAvailable: true,
  },
  {
    id: 'light',
    label: 'Light Map',
    shortLabel: 'Light',
    description: 'OpenFreeMap Positron',
    styleSource: 'https://tiles.openfreemap.org/styles/positron',
    isAvailable: true,
  },
  {
    id: 'satellite',
    label: 'Satellite 3D Hybrid',
    shortLabel: 'Satellite',
    description: SATELLITE_PROVIDER.isConfigured
      ? '4K Imagery, 3D Mountains & Buildings'
      : 'No imagery provider configured',
    styleSource: createSatelliteHybridStyle(),
    isAvailable: SATELLITE_PROVIDER.isConfigured,
    unavailableReason: SATELLITE_PROVIDER.isConfigured
      ? undefined
      : 'Requires a satellite imagery provider',
    enablesTerrainByDefault: DEM_PROVIDER.isConfigured,
    enables3DByDefault: true,
  },
  {
    id: 'terrain',
    label: 'Terrain Map',
    shortLabel: 'Terrain',
    description: DEM_PROVIDER.isConfigured
      ? 'Liberty + Open DEM Mountains'
      : 'DEM provider unavailable',
    styleSource: DEM_PROVIDER.isConfigured
      ? 'https://tiles.openfreemap.org/styles/liberty'
      : null,
    isAvailable: DEM_PROVIDER.isConfigured,
    unavailableReason: DEM_PROVIDER.isConfigured
      ? undefined
      : 'Requires a valid raster-dem provider',
    enablesTerrainByDefault: true,
    enables3DByDefault: true,
  },
] as const

export function getMapStyleById(styleId: MapStyleId): MapStyleOption {
  return MAP_STYLES.find((style) => style.id === styleId) ?? MAP_STYLES[0]
}
