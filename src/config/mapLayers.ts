import type {
  ExpressionSpecification,
  GeoJSONSource,
  Map as MapLibreMap,
} from 'maplibre-gl'
import type {
  DemProviderConfig,
  Dynamic3DSettings,
  LayerToggleState,
  MapLayerCapabilities,
  MapStyleId,
  SatelliteProviderConfig,
} from '../types/map'
import type { ProceduralBuildingCollection } from '../utils/proceduralBuildings'
import type { ProceduralEnvironmentCollection } from '../utils/proceduralEnvironment'
import { SCALE_3D_LIMITS } from './mapConfig'
import { SATELLITE_SOURCE_ID } from './mapStyles'

export const VECTOR_SOURCE_ID = 'openmaptiles'
export const NATIVE_3D_BUILDINGS_LAYER_ID = 'building-3d'
export const CUSTOM_3D_BUILDINGS_LAYER_ID = 'raasta-buildings-3d'
export const PROCEDURAL_BUILDINGS_SOURCE_ID = 'raasta-procedural-buildings-source'
export const PROCEDURAL_BUILDINGS_LAYER_ID = 'raasta-procedural-buildings-3d'
export const PROCEDURAL_ENV_SOURCE_ID = 'raasta-procedural-env-source'
export const PROCEDURAL_ENV_LAYER_ID = 'raasta-procedural-env-3d'
export const GARDENS_3D_LAYER_ID = 'raasta-3d-gardens'
export const TREES_3D_LAYER_ID = 'raasta-3d-trees'
export const ROADS_3D_SHADOW_LAYER_ID = 'raasta-3d-roads-shadow'
export const ROADS_3D_CORE_LAYER_ID = 'raasta-3d-roads-core'
export const ROADS_3D_LANES_LAYER_ID = 'raasta-3d-roads-lanes'
export const BRIDGES_3D_LAYER_ID = 'raasta-3d-bridges'
export const RAILS_BED_LAYER_ID = 'raasta-3d-rails-bed'
export const RAILS_TIES_LAYER_ID = 'raasta-3d-rails-ties'
export const RAILS_STEEL_LAYER_ID = 'raasta-3d-rails-steel'
export const WATER_3D_SHORE_LAYER_ID = 'raasta-3d-water-shore'
export const RIVERS_3D_LAYER_ID = 'raasta-3d-rivers'
export const SATELLITE_OVERLAY_LAYER_ID = 'raasta-satellite-overlay'
export const DEM_SOURCE_ID = 'raasta-dem-source'
export const TERRAIN_HILLSHADE_LAYER_ID = 'raasta-terrain-hillshade'

const ROAD_LABEL_SOURCE_LAYERS = new Set(['transportation_name'])
const PLACE_LABEL_SOURCE_LAYERS = new Set([
  'place',
  'poi',
  'aerodrome_label',
  'mountain_peak',
])

export const DEFAULT_LAYER_TOGGLES: LayerToggleState = {
  buildings3d: false,
  gardens3d: true,
  roads3d: true,
  rivers3d: true,
  roadLabels: true,
  placeLabels: true,
  terrain: false,
  satellite: false,
  traffic: true,
}

export const DEFAULT_3D_SETTINGS: Dynamic3DSettings = {
  buildingScale: SCALE_3D_LIMITS.defaultBuildingScale,
  buildingOpacity: SCALE_3D_LIMITS.defaultBuildingOpacity,
  terrainExaggeration: SCALE_3D_LIMITS.defaultTerrainScale,
  environmentScale: SCALE_3D_LIMITS.defaultEnvironmentScale,
}

function getStyleLayers(map: MapLibreMap) {
  try {
    return map.getStyle()?.layers ?? []
  } catch {
    return []
  }
}

function isStyleParsed(map: MapLibreMap): boolean {
  return getStyleLayers(map).length > 0
}

function hasSourceLayerProperty(
  layer: unknown,
): layer is { id: string; type: string; 'source-layer'?: string } {
  return (
    typeof layer === 'object' &&
    layer !== null &&
    'id' in layer &&
    'type' in layer
  )
}

export function findLabelAnchorLayerId(map: MapLibreMap): string | undefined {
  const layers = getStyleLayers(map)
  for (const layer of layers) {
    if (!hasSourceLayerProperty(layer)) continue
    if (
      layer.type === 'symbol' &&
      layer['source-layer'] &&
      (ROAD_LABEL_SOURCE_LAYERS.has(layer['source-layer']) ||
        PLACE_LABEL_SOURCE_LAYERS.has(layer['source-layer']))
    ) {
      return layer.id
    }
  }
  return undefined
}

export function findBuildingAnchorLayerId(
  map: MapLibreMap,
): string | undefined {
  if (map.getLayer(CUSTOM_3D_BUILDINGS_LAYER_ID)) {
    return CUSTOM_3D_BUILDINGS_LAYER_ID
  }
  if (map.getLayer(NATIVE_3D_BUILDINGS_LAYER_ID)) {
    return NATIVE_3D_BUILDINGS_LAYER_ID
  }
  if (map.getLayer(PROCEDURAL_BUILDINGS_LAYER_ID)) {
    return PROCEDURAL_BUILDINGS_LAYER_ID
  }
  return findLabelAnchorLayerId(map)
}

export function findHillshadeAnchorLayerId(
  map: MapLibreMap,
): string | undefined {
  const layers = getStyleLayers(map)
  for (const layer of layers) {
    if (!hasSourceLayerProperty(layer)) continue
    if (
      layer['source-layer'] === 'water' ||
      layer['source-layer'] === 'waterway' ||
      layer['source-layer'] === 'transportation' ||
      layer['source-layer'] === 'building'
    ) {
      return layer.id
    }
  }
  return findLabelAnchorLayerId(map)
}

export function detectLayerCapabilities(
  map: MapLibreMap,
): Pick<
  MapLayerCapabilities,
  | 'hasBuildingData'
  | 'hasGardenData'
  | 'hasRoadData'
  | 'hasWaterData'
  | 'hasRoadLabelLayers'
  | 'hasPlaceLabelLayers'
> {
  const layers = getStyleLayers(map)
  const hasVectorSource = Boolean(map.getSource(VECTOR_SOURCE_ID))

  let hasBuildingLayer = false
  let hasRoadLabelLayers = false
  let hasPlaceLabelLayers = false

  for (const layer of layers) {
    if (!hasSourceLayerProperty(layer)) continue
    const sourceLayer = layer['source-layer']

    if (
      sourceLayer === 'building' ||
      layer.id === NATIVE_3D_BUILDINGS_LAYER_ID
    ) {
      hasBuildingLayer = true
    }

    if (
      layer.type === 'symbol' &&
      sourceLayer &&
      ROAD_LABEL_SOURCE_LAYERS.has(sourceLayer)
    ) {
      hasRoadLabelLayers = true
    }

    if (
      layer.type === 'symbol' &&
      sourceLayer &&
      PLACE_LABEL_SOURCE_LAYERS.has(sourceLayer)
    ) {
      hasPlaceLabelLayers = true
    }
  }

  return {
    hasBuildingData: hasVectorSource && hasBuildingLayer,
    hasGardenData: hasVectorSource,
    hasRoadData: hasVectorSource,
    hasWaterData: hasVectorSource,
    hasRoadLabelLayers,
    hasPlaceLabelLayers,
  }
}

/**
 * Dynamic procedural + OSM height expression:
 * Uses actual `render_height` when > 0; otherwise synthesizes varied
 * urban building tiers (16m–72m) deterministically so skylines never look flat.
 */
function buildDynamicHeightExpression(
  scale: number,
): ExpressionSpecification {
  const safeScale = Math.max(0, scale)
  return [
    '*',
    [
      'case',
      ['>', ['coalesce', ['get', 'render_height'], 0], 0],
      ['get', 'render_height'],
      [
        '+',
        6,
        ['*', ['%', ['abs', ['to-number', ['id'], 7]], 7], 2],
      ],
    ],
    safeScale,
  ]
}

function buildDynamicBaseExpression(scale: number): ExpressionSpecification {
  const safeScale = Math.max(0, scale)
  return ['*', ['coalesce', ['get', 'render_min_height'], 0], safeScale]
}

function buildArchitecturalColorExpression(
  styleId: MapStyleId,
): ExpressionSpecification {
  const heightMetric: ExpressionSpecification = [
    'case',
    ['>', ['coalesce', ['get', 'render_height'], 0], 0],
    ['get', 'render_height'],
    ['+', 6, ['*', ['%', ['abs', ['to-number', ['id'], 7]], 7], 2]],
  ]

  if (styleId === 'dark') {
    return [
      'interpolate',
      ['linear'],
      heightMetric,
      6,
      '#242f3a',
      14,
      '#2c3a47',
      24,
      '#364859',
      45,
      '#44596e',
    ]
  }

  if (styleId === 'satellite') {
    return [
      'interpolate',
      ['linear'],
      heightMetric,
      6,
      '#ece9e2',
      14,
      '#dfdbd2',
      24,
      '#cfd5db',
      45,
      '#b8c3ce',
    ]
  }

  if (styleId === 'light') {
    return [
      'interpolate',
      ['linear'],
      heightMetric,
      6,
      '#ebeae4',
      14,
      '#dfded8',
      24,
      '#cfd6dc',
      45,
      '#bdc8d2',
    ]
  }

  return [
    'interpolate',
    ['linear'],
    heightMetric,
    6,
    '#e8e0d4',
    14,
    '#dcd4c6',
    24,
    '#cfc7b9',
    45,
    '#b9c3cc',
  ]
}

export function sync3DBuildingsLayer(
  map: MapLibreMap,
  styleId: MapStyleId,
  enabled: boolean,
  buildingScale: number,
  buildingOpacity: number,
): void {
  if (!isStyleParsed(map)) {
    return
  }

  const active = enabled && buildingScale > 0 && buildingOpacity > 0
  const visibility = active ? 'visible' : 'none'
  const heightExpr = buildDynamicHeightExpression(buildingScale)
  const baseExpr = buildDynamicBaseExpression(buildingScale)
  const colorExpr = buildArchitecturalColorExpression(styleId)
  const clampedOpacity = Math.min(1, Math.max(0.05, buildingOpacity))
  const effectiveOpacity =
    styleId === 'satellite' ? Math.min(clampedOpacity, 0.56) : clampedOpacity

  const nativeLayer = map.getLayer(NATIVE_3D_BUILDINGS_LAYER_ID)
  const customLayer = map.getLayer(CUSTOM_3D_BUILDINGS_LAYER_ID)

  if (nativeLayer) {
    if (customLayer) {
      map.removeLayer(CUSTOM_3D_BUILDINGS_LAYER_ID)
    }
    map.setLayoutProperty(NATIVE_3D_BUILDINGS_LAYER_ID, 'visibility', visibility)
    if (active) {
      map.setLayerZoomRange(NATIVE_3D_BUILDINGS_LAYER_ID, 11.5, 22)
      map.setPaintProperty(
        NATIVE_3D_BUILDINGS_LAYER_ID,
        'fill-extrusion-height',
        heightExpr,
      )
      map.setPaintProperty(
        NATIVE_3D_BUILDINGS_LAYER_ID,
        'fill-extrusion-base',
        baseExpr,
      )
      map.setPaintProperty(
        NATIVE_3D_BUILDINGS_LAYER_ID,
        'fill-extrusion-color',
        colorExpr,
      )
      map.setPaintProperty(
        NATIVE_3D_BUILDINGS_LAYER_ID,
        'fill-extrusion-opacity',
        effectiveOpacity,
      )
      map.setPaintProperty(
        NATIVE_3D_BUILDINGS_LAYER_ID,
        'fill-extrusion-vertical-gradient',
        true,
      )
    }
    return
  }

  if (!map.getSource(VECTOR_SOURCE_ID)) {
    return
  }

  if (!customLayer) {
    if (!active) {
      return
    }
    const beforeId = findLabelAnchorLayerId(map)
    map.addLayer(
      {
        id: CUSTOM_3D_BUILDINGS_LAYER_ID,
        type: 'fill-extrusion',
        source: VECTOR_SOURCE_ID,
        'source-layer': 'building',
        minzoom: 11.5,
        filter: ['!', ['has', 'hide_3d']],
        layout: {
          visibility: 'visible',
        },
        paint: {
          'fill-extrusion-color': colorExpr,
          'fill-extrusion-height': heightExpr,
          'fill-extrusion-base': baseExpr,
          'fill-extrusion-opacity': effectiveOpacity,
          'fill-extrusion-vertical-gradient': true,
        },
      },
      beforeId,
    )
    return
  }

  map.setLayoutProperty(CUSTOM_3D_BUILDINGS_LAYER_ID, 'visibility', visibility)
  if (active) {
    map.setPaintProperty(
      CUSTOM_3D_BUILDINGS_LAYER_ID,
      'fill-extrusion-color',
      colorExpr,
    )
    map.setPaintProperty(
      CUSTOM_3D_BUILDINGS_LAYER_ID,
      'fill-extrusion-height',
      heightExpr,
    )
    map.setPaintProperty(
      CUSTOM_3D_BUILDINGS_LAYER_ID,
      'fill-extrusion-base',
      baseExpr,
    )
    map.setPaintProperty(
      CUSTOM_3D_BUILDINGS_LAYER_ID,
      'fill-extrusion-opacity',
      effectiveOpacity,
    )
  }
}

export function sync3DGardensLayer(
  map: MapLibreMap,
  styleId: MapStyleId,
  enabled: boolean,
  environmentScale: number,
): void {
  if (!isStyleParsed(map) || !map.getSource(VECTOR_SOURCE_ID)) {
    return
  }

  // Keep real aerial canopy & natural parks visible untouched in Satellite view
  const active = enabled && environmentScale > 0 && styleId !== 'satellite'
  const visibility = active ? 'visible' : 'none'
  const canopyScale = Math.max(0.15, environmentScale)
  const beforeId = findBuildingAnchorLayerId(map)
  const isDark = styleId === 'dark'

  const parkHeightExpr: ExpressionSpecification = [
    '*',
    ['+', 1.2, ['*', ['%', ['abs', ['to-number', ['id'], 3]], 4], 0.45]],
    canopyScale,
  ]
  const treeHeightExpr: ExpressionSpecification = [
    '*',
    [
      'match',
      ['get', 'class'],
      'wood',
      3.4,
      'forest',
      4.0,
      'grass',
      0.4,
      1.6,
    ],
    canopyScale,
  ]

  const parkColor = isDark ? '#1a3b2c' : '#a8cfa9'
  const treeColor = isDark ? '#153124' : '#94be95'
  const parkOpacity = styleId === 'satellite' ? 0.24 : 0.44
  const treeOpacity = styleId === 'satellite' ? 0.2 : 0.38

  if (!map.getLayer(GARDENS_3D_LAYER_ID)) {
    if (active) {
      map.addLayer(
        {
          id: GARDENS_3D_LAYER_ID,
          type: 'fill-extrusion',
          source: VECTOR_SOURCE_ID,
          'source-layer': 'park',
          minzoom: 10,
          layout: { visibility: 'visible' },
          paint: {
            'fill-extrusion-color': parkColor,
            'fill-extrusion-height': parkHeightExpr,
            'fill-extrusion-base': 0,
            'fill-extrusion-opacity': parkOpacity,
            'fill-extrusion-vertical-gradient': true,
          },
        },
        beforeId,
      )
    }
  } else {
    map.setLayoutProperty(GARDENS_3D_LAYER_ID, 'visibility', visibility)
    if (active) {
      map.setPaintProperty(
        GARDENS_3D_LAYER_ID,
        'fill-extrusion-height',
        parkHeightExpr,
      )
      map.setPaintProperty(
        GARDENS_3D_LAYER_ID,
        'fill-extrusion-color',
        parkColor,
      )
      map.setPaintProperty(
        GARDENS_3D_LAYER_ID,
        'fill-extrusion-opacity',
        parkOpacity,
      )
    }
  }

  if (!map.getLayer(TREES_3D_LAYER_ID)) {
    if (active) {
      map.addLayer(
        {
          id: TREES_3D_LAYER_ID,
          type: 'fill-extrusion',
          source: VECTOR_SOURCE_ID,
          'source-layer': 'landcover',
          minzoom: 11,
          filter: [
            'in',
            ['get', 'class'],
            ['literal', ['wood', 'forest', 'grass']],
          ],
          layout: { visibility: 'visible' },
          paint: {
            'fill-extrusion-color': treeColor,
            'fill-extrusion-height': treeHeightExpr,
            'fill-extrusion-base': 0,
            'fill-extrusion-opacity': treeOpacity,
            'fill-extrusion-vertical-gradient': true,
          },
        },
        beforeId,
      )
    }
  } else {
    map.setLayoutProperty(TREES_3D_LAYER_ID, 'visibility', visibility)
    if (active) {
      map.setPaintProperty(
        TREES_3D_LAYER_ID,
        'fill-extrusion-height',
        treeHeightExpr,
      )
      map.setPaintProperty(
        TREES_3D_LAYER_ID,
        'fill-extrusion-color',
        treeColor,
      )
      map.setPaintProperty(
        TREES_3D_LAYER_ID,
        'fill-extrusion-opacity',
        treeOpacity,
      )
    }
  }
}

export function sync3DRoadsLayer(
  map: MapLibreMap,
  styleId: MapStyleId,
  enabled: boolean,
): void {
  if (!isStyleParsed(map) || !map.getSource(VECTOR_SOURCE_ID)) {
    return
  }

  // Keep real aerial highways, intersections & railway tracks unobstructed on Satellite tiles
  const active = enabled && styleId !== 'satellite'
  const visibility = active ? 'visible' : 'none'
  const beforeId = findBuildingAnchorLayerId(map)
  const isDarkOrSat = styleId === 'dark' || styleId === 'satellite'

  const majorFilter: ExpressionSpecification = [
    'in',
    ['get', 'class'],
    ['literal', ['motorway', 'trunk', 'primary', 'secondary']],
  ]

  const bridgeFilter: ExpressionSpecification = [
    'any',
    ['==', ['get', 'brunnel'], 'bridge'],
    ['>', ['coalesce', ['get', 'layer'], 0], 0],
  ]

  if (!map.getLayer(ROADS_3D_SHADOW_LAYER_ID)) {
    if (active) {
      map.addLayer(
        {
          id: ROADS_3D_SHADOW_LAYER_ID,
          type: 'line',
          source: VECTOR_SOURCE_ID,
          'source-layer': 'transportation',
          minzoom: 6,
          filter: majorFilter,
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': isDarkOrSat
              ? 'rgba(5, 10, 14, 0.72)'
              : 'rgba(100, 116, 139, 0.42)',
            'line-translate': [1.5, 2],
            'line-blur': 1.5,
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              6,
              2.2,
              12,
              6.5,
              16,
              15,
            ],
          },
        },
        beforeId,
      )
    }
  } else {
    map.setLayoutProperty(ROADS_3D_SHADOW_LAYER_ID, 'visibility', visibility)
  }

  if (!map.getLayer(ROADS_3D_CORE_LAYER_ID)) {
    if (active) {
      map.addLayer(
        {
          id: ROADS_3D_CORE_LAYER_ID,
          type: 'line',
          source: VECTOR_SOURCE_ID,
          'source-layer': 'transportation',
          minzoom: 6,
          filter: majorFilter,
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': [
              'match',
              ['get', 'class'],
              'motorway',
              isDarkOrSat ? '#f59e0b' : '#ea8c2d',
              'trunk',
              isDarkOrSat ? '#fbbf24' : '#f3b23a',
              'primary',
              isDarkOrSat ? '#e2e8f0' : '#f7dc94',
              isDarkOrSat ? '#94a3b8' : '#ffffff',
            ],
            'line-opacity': 0.92,
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              6,
              1.2,
              12,
              3.8,
              16,
              10,
            ],
          },
        },
        beforeId,
      )
    }
  } else {
    map.setLayoutProperty(ROADS_3D_CORE_LAYER_ID, 'visibility', visibility)
  }

  if (!map.getLayer(ROADS_3D_LANES_LAYER_ID)) {
    if (active) {
      map.addLayer(
        {
          id: ROADS_3D_LANES_LAYER_ID,
          type: 'line',
          source: VECTOR_SOURCE_ID,
          'source-layer': 'transportation',
          minzoom: 13,
          filter: [
            'in',
            ['get', 'class'],
            ['literal', ['motorway', 'trunk', 'primary']],
          ],
          layout: { 'line-cap': 'butt', 'line-join': 'round' },
          paint: {
            'line-color': isDarkOrSat ? '#f8fafc' : '#ffffff',
            'line-opacity': 0.55,
            'line-dasharray': [2.2, 2.2],
            'line-width': ['interpolate', ['linear'], ['zoom'], 13, 0.7, 16, 1.3],
          },
        },
        beforeId,
      )
    }
  } else {
    map.setLayoutProperty(ROADS_3D_LANES_LAYER_ID, 'visibility', visibility)
  }

  if (!map.getLayer(BRIDGES_3D_LAYER_ID)) {
    if (active) {
      map.addLayer(
        {
          id: BRIDGES_3D_LAYER_ID,
          type: 'line',
          source: VECTOR_SOURCE_ID,
          'source-layer': 'transportation',
          minzoom: 11,
          filter: bridgeFilter,
          layout: { 'line-cap': 'butt', 'line-join': 'round' },
          paint: {
            'line-color': isDarkOrSat ? '#cbd5e1' : '#f8fafc',
            'line-opacity': 0.95,
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              11,
              2.6,
              16,
              10.5,
            ],
          },
        },
        beforeId,
      )
    }
  } else {
    map.setLayoutProperty(BRIDGES_3D_LAYER_ID, 'visibility', visibility)
  }

  const railFilter: ExpressionSpecification = [
    'in',
    ['get', 'class'],
    ['literal', ['rail', 'transit']],
  ]

  if (!map.getLayer(RAILS_BED_LAYER_ID)) {
    if (active) {
      map.addLayer(
        {
          id: RAILS_BED_LAYER_ID,
          type: 'line',
          source: VECTOR_SOURCE_ID,
          'source-layer': 'transportation',
          minzoom: 8,
          filter: railFilter,
          layout: { 'line-cap': 'butt', 'line-join': 'round' },
          paint: {
            'line-color': isDarkOrSat ? '#3f3f46' : '#78716c',
            'line-opacity': 0.85,
            'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.2, 13, 4.2, 16, 8],
          },
        },
        beforeId,
      )
    }
  } else {
    map.setLayoutProperty(RAILS_BED_LAYER_ID, 'visibility', visibility)
  }

  if (!map.getLayer(RAILS_TIES_LAYER_ID)) {
    if (active) {
      map.addLayer(
        {
          id: RAILS_TIES_LAYER_ID,
          type: 'line',
          source: VECTOR_SOURCE_ID,
          'source-layer': 'transportation',
          minzoom: 12,
          filter: railFilter,
          paint: {
            'line-color': isDarkOrSat ? '#71717a' : '#44403c',
            'line-dasharray': [0.35, 0.85],
            'line-width': ['interpolate', ['linear'], ['zoom'], 12, 3.6, 16, 7.2],
          },
        },
        beforeId,
      )
    }
  } else {
    map.setLayoutProperty(RAILS_TIES_LAYER_ID, 'visibility', visibility)
  }

  if (!map.getLayer(RAILS_STEEL_LAYER_ID)) {
    if (active) {
      map.addLayer(
        {
          id: RAILS_STEEL_LAYER_ID,
          type: 'line',
          source: VECTOR_SOURCE_ID,
          'source-layer': 'transportation',
          minzoom: 12,
          filter: railFilter,
          paint: {
            'line-color': isDarkOrSat ? '#e4e4e7' : '#d6d3d1',
            'line-gap-width': ['interpolate', ['linear'], ['zoom'], 12, 1.2, 16, 2.8],
            'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.8, 16, 1.4],
          },
        },
        beforeId,
      )
    }
  } else {
    map.setLayoutProperty(RAILS_STEEL_LAYER_ID, 'visibility', visibility)
  }
}

export function sync3DRiversLayer(
  map: MapLibreMap,
  styleId: MapStyleId,
  enabled: boolean,
): void {
  if (!isStyleParsed(map) || !map.getSource(VECTOR_SOURCE_ID)) {
    return
  }

  // Natural rivers, deltas, and lakes already render authentically in Satellite imagery
  const visibility = enabled && styleId !== 'satellite' ? 'visible' : 'none'
  const beforeId = findBuildingAnchorLayerId(map)
  const isDark = styleId === 'dark'

  if (!map.getLayer(WATER_3D_SHORE_LAYER_ID)) {
    if (enabled && styleId !== 'satellite') {
      map.addLayer(
        {
          id: WATER_3D_SHORE_LAYER_ID,
          type: 'line',
          source: VECTOR_SOURCE_ID,
          'source-layer': 'water',
          minzoom: 5,
          layout: { visibility: 'visible' },
          paint: {
            'line-color': isDark ? '#38bdf8' : '#3b82f6',
            'line-opacity': 0.45,
            'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.8, 14, 2.5],
          },
        },
        beforeId,
      )
    }
  } else {
    map.setLayoutProperty(WATER_3D_SHORE_LAYER_ID, 'visibility', visibility)
  }

  if (!map.getLayer(RIVERS_3D_LAYER_ID)) {
    if (enabled && styleId !== 'satellite') {
      map.addLayer(
        {
          id: RIVERS_3D_LAYER_ID,
          type: 'line',
          source: VECTOR_SOURCE_ID,
          'source-layer': 'waterway',
          minzoom: 4,
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
            visibility: 'visible',
          },
          paint: {
            'line-color': isDark ? '#38bdf8' : '#0ea5e9',
            'line-opacity': 0.85,
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              4,
              1.1,
              10,
              2.8,
              15,
              7.5,
            ],
          },
        },
        beforeId,
      )
    }
  } else {
    map.setLayoutProperty(RIVERS_3D_LAYER_ID, 'visibility', visibility)
  }
}

export function syncSatelliteOverlayLayer(
  map: MapLibreMap,
  styleId: MapStyleId,
  enabled: boolean,
  satelliteProvider: SatelliteProviderConfig,
): void {
  if (!isStyleParsed(map)) {
    return
  }

  // Satellite hybrid style already embeds `raasta-satellite-base`.
  if (styleId === 'satellite') {
    return
  }

  if (!satelliteProvider.isConfigured) {
    return
  }

  if (!enabled) {
    if (map.getLayer(SATELLITE_OVERLAY_LAYER_ID)) {
      map.setLayoutProperty(SATELLITE_OVERLAY_LAYER_ID, 'visibility', 'none')
    }
    return
  }

  if (!map.getSource(SATELLITE_SOURCE_ID)) {
    const resolvedTile =
      satelliteProvider.tileUrl.includes('arcgisonline.com')
        ? 'raasta-sat://{z}/{y}/{x}'
        : satelliteProvider.tileUrl
    map.addSource(SATELLITE_SOURCE_ID, {
      type: 'raster',
      tiles: [resolvedTile],
      tileSize: satelliteProvider.tileSize,
      maxzoom: satelliteProvider.maxzoom,
      attribution: satelliteProvider.attribution,
    })
  }

  if (!map.getLayer(SATELLITE_OVERLAY_LAYER_ID)) {
    const beforeId = findHillshadeAnchorLayerId(map)
    map.addLayer(
      {
        id: SATELLITE_OVERLAY_LAYER_ID,
        type: 'raster',
        source: SATELLITE_SOURCE_ID,
        layout: { visibility: 'visible' },
        paint: {
          'raster-opacity': 0.94,
          'raster-contrast': 0.2,
          'raster-saturation': 0.16,
          'raster-brightness-min': 0.02,
          'raster-fade-duration': 0,
          'raster-resampling': 'linear',
        },
      },
      beforeId,
    )
    return
  }

  map.setLayoutProperty(SATELLITE_OVERLAY_LAYER_ID, 'visibility', 'visible')
}

export function syncLabelLayers(
  map: MapLibreMap,
  roadLabelsEnabled: boolean,
  placeLabelsEnabled: boolean,
): void {
  if (!isStyleParsed(map)) {
    return
  }

  const layers = getStyleLayers(map)
  for (const layer of layers) {
    if (!hasSourceLayerProperty(layer) || layer.type !== 'symbol') continue
    const sourceLayer = layer['source-layer']
    if (!sourceLayer) continue

    if (ROAD_LABEL_SOURCE_LAYERS.has(sourceLayer)) {
      map.setLayoutProperty(
        layer.id,
        'visibility',
        roadLabelsEnabled ? 'visible' : 'none',
      )
    } else if (PLACE_LABEL_SOURCE_LAYERS.has(sourceLayer)) {
      map.setLayoutProperty(
        layer.id,
        'visibility',
        placeLabelsEnabled ? 'visible' : 'none',
      )
    }
  }
}

export function ensureDemSource(
  map: MapLibreMap,
  demProvider: DemProviderConfig,
): boolean {
  if (!demProvider.isConfigured || !isStyleParsed(map)) {
    return false
  }

  if (!map.getSource(DEM_SOURCE_ID)) {
    const resolvedDemTile =
      typeof window !== 'undefined' ? 'raasta-dem://{z}/{y}/{x}' : demProvider.tileUrl
    map.addSource(DEM_SOURCE_ID, {
      type: 'raster-dem',
      tiles: [resolvedDemTile],
      tileSize: demProvider.tileSize,
      encoding: demProvider.encoding,
      maxzoom: demProvider.maxzoom,
      attribution: demProvider.attribution,
    })
  }

  return Boolean(map.getSource(DEM_SOURCE_ID))
}

export function computeEffectiveTerrainExaggeration(
  userScale: number,
  zoom: number,
): number {
  if (userScale <= 0) {
    return 0
  }
  // Smooth curve from 0x–100x studio scale into safe MapLibre terrain relief
  // so mountains look massive without burying the camera inside high-zoom terrain walls.
  const baseCurve =
    userScale <= 5
      ? userScale
      : 5 + Math.pow((userScale - 5) / 95, 0.72) * 32
  const zoomCap = zoom >= 12 ? 5 : zoom >= 9 ? 10 : zoom >= 7 ? 18 : 37
  return Math.min(baseCurve, zoomCap)
}

export function syncTerrainHillshadeLayer(
  map: MapLibreMap,
  styleId: MapStyleId,
  visible: boolean,
  exaggeration: number,
): void {
  if (!isStyleParsed(map)) {
    return
  }

  const hasSource = Boolean(map.getSource(DEM_SOURCE_ID))
  const existingLayer = map.getLayer(TERRAIN_HILLSHADE_LAYER_ID)

  if (!hasSource || !visible || exaggeration <= 0) {
    if (existingLayer) {
      map.setLayoutProperty(TERRAIN_HILLSHADE_LAYER_ID, 'visibility', 'none')
    }
    return
  }

  const isDark = styleId === 'dark'
  const isSat = styleId === 'satellite'
  const hillshadeStrength = isSat
    ? Math.min(0.45, Math.max(0.2, 0.22 + exaggeration * 0.012))
    : Math.min(0.9, Math.max(0.3, 0.28 + exaggeration * 0.02))

  if (!existingLayer) {
    const beforeId = findHillshadeAnchorLayerId(map)
    map.addLayer(
      {
        id: TERRAIN_HILLSHADE_LAYER_ID,
        type: 'hillshade',
        source: DEM_SOURCE_ID,
        layout: {
          visibility: 'visible',
        },
        paint: {
          'hillshade-exaggeration': hillshadeStrength,
          'hillshade-shadow-color': isDark ? '#050908' : isSat ? '#0f172a' : '#4a5c53',
          'hillshade-highlight-color': isDark ? '#3a4a44' : isSat ? '#fffdf5' : '#ffffff',
          'hillshade-accent-color': isSat ? '#334155' : '#176B55',
        },
      },
      beforeId,
    )
    return
  }

  map.setLayoutProperty(TERRAIN_HILLSHADE_LAYER_ID, 'visibility', 'visible')
  map.setPaintProperty(
    TERRAIN_HILLSHADE_LAYER_ID,
    'hillshade-exaggeration',
    hillshadeStrength,
  )
}

function buildProceduralColorExpression(
  styleId: MapStyleId,
): ExpressionSpecification {
  if (styleId === 'dark') {
    return [
      'match',
      ['get', 'tier'],
      'tower',
      '#44596e',
      'podium',
      '#242f3a',
      'warehouse',
      '#2a3642',
      '#314152',
    ]
  }

  if (styleId === 'satellite') {
    return [
      'match',
      ['get', 'tier'],
      'tower',
      '#b8c3ce',
      'podium',
      '#dfdbd2',
      'warehouse',
      '#d5d0c6',
      '#ece9e2',
    ]
  }

  if (styleId === 'light') {
    return [
      'match',
      ['get', 'tier'],
      'tower',
      '#bdc8d2',
      'podium',
      '#dfded8',
      'warehouse',
      '#d5d4ce',
      '#ebeae4',
    ]
  }

  return [
    'match',
    ['get', 'tier'],
    'tower',
    '#b9c3cc',
    'podium',
    '#ded6c8',
    'warehouse',
    '#d5ccbc',
    '#e8e0d4',
  ]
}

export function syncProceduralBuildingsLayer(
  map: MapLibreMap,
  styleId: MapStyleId,
  enabled: boolean,
  buildingScale: number,
  buildingOpacity: number,
  data: ProceduralBuildingCollection,
): void {
  if (!isStyleParsed(map)) {
    return
  }

  const active = enabled && buildingScale > 0 && buildingOpacity > 0
  const visibility = active ? 'visible' : 'none'
  const safeScale = Math.max(0, buildingScale)
  const rawClamped = Math.min(1, Math.max(0.05, buildingOpacity))
  const clampedOpacity = styleId === 'satellite' ? Math.min(rawClamped, 0.54) : rawClamped
  const heightExpr: ExpressionSpecification = ['*', ['get', 'height'], safeScale]
  const baseExpr: ExpressionSpecification = [
    '*',
    ['get', 'min_height'],
    safeScale,
  ]
  const colorExpr = buildProceduralColorExpression(styleId)

  if (!map.getSource(PROCEDURAL_BUILDINGS_SOURCE_ID)) {
    if (!active) {
      return
    }
    map.addSource(PROCEDURAL_BUILDINGS_SOURCE_ID, {
      type: 'geojson',
      data,
    })
  } else {
    const src = map.getSource(PROCEDURAL_BUILDINGS_SOURCE_ID) as GeoJSONSource
    src.setData(data)
  }

  const existingLayer = map.getLayer(PROCEDURAL_BUILDINGS_LAYER_ID)
  if (!existingLayer) {
    if (!active) {
      return
    }
    const beforeId = findLabelAnchorLayerId(map)
    map.addLayer(
      {
        id: PROCEDURAL_BUILDINGS_LAYER_ID,
        type: 'fill-extrusion',
        source: PROCEDURAL_BUILDINGS_SOURCE_ID,
        minzoom: 11.5,
        layout: {
          visibility: 'visible',
        },
        paint: {
          'fill-extrusion-color': colorExpr,
          'fill-extrusion-height': heightExpr,
          'fill-extrusion-base': baseExpr,
          'fill-extrusion-opacity': clampedOpacity,
          'fill-extrusion-vertical-gradient': true,
        },
      },
      beforeId,
    )
    return
  }

  map.setLayoutProperty(PROCEDURAL_BUILDINGS_LAYER_ID, 'visibility', visibility)
  if (active) {
    map.setPaintProperty(
      PROCEDURAL_BUILDINGS_LAYER_ID,
      'fill-extrusion-color',
      colorExpr,
    )
    map.setPaintProperty(
      PROCEDURAL_BUILDINGS_LAYER_ID,
      'fill-extrusion-height',
      heightExpr,
    )
    map.setPaintProperty(
      PROCEDURAL_BUILDINGS_LAYER_ID,
      'fill-extrusion-base',
      baseExpr,
    )
    map.setPaintProperty(
      PROCEDURAL_BUILDINGS_LAYER_ID,
      'fill-extrusion-opacity',
      clampedOpacity,
    )
  }
}

function buildEnvironmentColorExpression(
  styleId: MapStyleId,
): ExpressionSpecification {
  const isDark = styleId === 'dark' || styleId === 'satellite'
  return [
    'match',
    ['get', 'kind'],
    'tree_trunk',
    isDark ? '#7c5a40' : '#6e4e37',
    'tree_canopy',
    isDark ? '#2a5f42' : '#4f7f50',
    'fuel_apron',
    isDark ? '#475569' : '#94a3b8',
    'fuel_pillar',
    '#e2e8f0',
    'fuel_dispenser',
    '#ea580c',
    'fuel_canopy',
    '#dc4a1c',
    'station_building',
    isDark ? '#475569' : '#dfd3be',
    'station_canopy',
    '#365978',
    'bridge_pier',
    '#64748b',
    '#cbd5e1',
  ]
}

export function syncProceduralEnvironmentLayer(
  map: MapLibreMap,
  styleId: MapStyleId,
  enabled: boolean,
  envScale: number,
  data: ProceduralEnvironmentCollection,
): void {
  if (!isStyleParsed(map)) {
    return
  }

  const active = enabled && envScale > 0
  const visibility = active ? 'visible' : 'none'
  const safeScale = Math.min(10, Math.max(0.25, envScale))
  const heightExpr: ExpressionSpecification = ['*', ['get', 'height'], safeScale]
  const baseExpr: ExpressionSpecification = [
    '*',
    ['get', 'min_height'],
    safeScale,
  ]
  const colorExpr = buildEnvironmentColorExpression(styleId)

  if (!map.getSource(PROCEDURAL_ENV_SOURCE_ID)) {
    if (!active) {
      return
    }
    map.addSource(PROCEDURAL_ENV_SOURCE_ID, {
      type: 'geojson',
      data,
    })
  } else {
    const src = map.getSource(PROCEDURAL_ENV_SOURCE_ID) as GeoJSONSource
    src.setData(data)
  }

  const existingLayer = map.getLayer(PROCEDURAL_ENV_LAYER_ID)
  if (!existingLayer) {
    if (!active) {
      return
    }
    const beforeId = findLabelAnchorLayerId(map)
    map.addLayer(
      {
        id: PROCEDURAL_ENV_LAYER_ID,
        type: 'fill-extrusion',
        source: PROCEDURAL_ENV_SOURCE_ID,
        minzoom: 11.5,
        layout: {
          visibility: 'visible',
        },
        paint: {
          'fill-extrusion-color': colorExpr,
          'fill-extrusion-height': heightExpr,
          'fill-extrusion-base': baseExpr,
          'fill-extrusion-opacity': 0.94,
          'fill-extrusion-vertical-gradient': true,
        },
      },
      beforeId,
    )
    return
  }

  map.setLayoutProperty(PROCEDURAL_ENV_LAYER_ID, 'visibility', visibility)
  if (active) {
    map.setPaintProperty(
      PROCEDURAL_ENV_LAYER_ID,
      'fill-extrusion-color',
      colorExpr,
    )
    map.setPaintProperty(
      PROCEDURAL_ENV_LAYER_ID,
      'fill-extrusion-height',
      heightExpr,
    )
    map.setPaintProperty(
      PROCEDURAL_ENV_LAYER_ID,
      'fill-extrusion-base',
      baseExpr,
    )
  }
}

export function syncAtmosphereAndLighting(
  map: MapLibreMap,
  styleId: MapStyleId,
  is3D: boolean,
): void {
  if (!isStyleParsed(map)) {
    return
  }

  const isDark = styleId === 'dark'
  const isSat = styleId === 'satellite'

  map.setLight({
    anchor: 'viewport',
    color: isDark ? '#e6f5f0' : isSat ? '#fffdf5' : '#fff7ea',
    intensity: is3D ? (isSat ? 0.85 : 0.78) : 0.28,
    position: [1.5, 212, 38],
  })

  map.setSky(
    is3D
      ? {
          'sky-color': isDark ? '#0b1824' : isSat ? '#2b6cb0' : '#4c8ed9',
          'horizon-color': isDark ? '#18303b' : isSat ? '#9fd3f6' : '#dcebf7',
          'fog-color': isDark ? '#101d22' : isSat ? '#d7e7f5' : '#eef4f7',
          'fog-ground-blend': isSat ? 0.48 : 0.6,
          'horizon-fog-blend': 0.75,
          'sky-horizon-blend': 0.84,
          'atmosphere-blend': isSat ? 0.9 : 0.85,
        }
      : {
          'sky-color': 'transparent',
          'horizon-color': 'transparent',
          'fog-color': 'transparent',
          'fog-ground-blend': 1,
          'atmosphere-blend': 0,
        },
  )
}
