import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type {
  ErrorEvent,
  Map as MapLibreMap,
  MapSourceDataEvent,
} from 'maplibre-gl'
import { INDIA_PITCH_LIMITS, SCALE_3D_LIMITS } from '../config/mapConfig'
import {
  computeEffectiveTerrainExaggeration,
  DEFAULT_3D_SETTINGS,
  DEFAULT_LAYER_TOGGLES,
  DEM_SOURCE_ID,
  detectLayerCapabilities,
  ensureDemSource,
  sync3DBuildingsLayer,
  sync3DGardensLayer,
  sync3DRiversLayer,
  sync3DRoadsLayer,
  syncAtmosphereAndLighting,
  syncLabelLayers,
  syncProceduralBuildingsLayer,
  syncProceduralEnvironmentLayer,
  syncSatelliteOverlayLayer,
  syncTerrainHillshadeLayer,
  VECTOR_SOURCE_ID,
} from '../config/mapLayers'
import { DEM_PROVIDER, SATELLITE_PROVIDER } from '../config/mapProviders'
import { getMapStyleById } from '../config/mapStyles'
import {
  EMPTY_PROCEDURAL_BUILDINGS,
  generateProceduralSceneForViewport,
} from '../utils/proceduralBuildings'
import type { ProceduralBuildingCollection } from '../utils/proceduralBuildings'
import { EMPTY_PROCEDURAL_ENVIRONMENT } from '../utils/proceduralEnvironment'
import type { ProceduralEnvironmentCollection } from '../utils/proceduralEnvironment'
import type {
  Dynamic3DSettings,
  LayerToggleState,
  MapLayerCapabilities,
  MapLayerControlDescriptor,
  MapStyleId,
  MapViewMode,
  MapViewState,
} from '../types/map'
import type { MapCameraActions } from './useMapLibreMap'

interface UseMapLayersParams {
  mapRef: RefObject<MapLibreMap | null>
  isStyleReady: boolean
  styleRevision: number
  activeStyleId: MapStyleId
  viewState: MapViewState
  actions: MapCameraActions
  selectStyle: (styleId: MapStyleId) => void
}

export interface UseMapLayersResult {
  viewMode: MapViewMode
  layers: LayerToggleState
  settings3D: Dynamic3DSettings
  capabilities: MapLayerCapabilities
  layerControls: readonly MapLayerControlDescriptor[]
  activeLayerCount: number
  setViewMode: (mode: MapViewMode) => void
  toggleLayer: (layerId: keyof LayerToggleState) => void
  update3DSetting: <K extends keyof Dynamic3DSettings>(
    key: K,
    value: Dynamic3DSettings[K],
  ) => void
  handleStyleSelect: (styleId: MapStyleId) => void
  handleResetView: () => void
}

function getSourceIdFromError(event: ErrorEvent): string | undefined {
  if ('sourceId' in event && typeof event.sourceId === 'string') {
    return event.sourceId
  }
  return undefined
}

function clampScale(value: number): number {
  return Math.min(
    SCALE_3D_LIMITS.maxScale,
    Math.max(SCALE_3D_LIMITS.minScale, value),
  )
}

export function useMapLayers({
  mapRef,
  isStyleReady,
  styleRevision,
  activeStyleId,
  viewState,
  actions,
  selectStyle,
}: UseMapLayersParams): UseMapLayersResult {
  const [viewMode, setViewModeState] = useState<MapViewMode>('2d')
  const [layers, setLayers] = useState<LayerToggleState>(DEFAULT_LAYER_TOGGLES)
  const [settings3D, setSettings3D] =
    useState<Dynamic3DSettings>(DEFAULT_3D_SETTINGS)
  const [proceduralCount, setProceduralCount] = useState(0)
  const proceduralDataRef = useRef<ProceduralBuildingCollection>(
    EMPTY_PROCEDURAL_BUILDINGS,
  )
  const proceduralEnvRef = useRef<ProceduralEnvironmentCollection>(
    EMPTY_PROCEDURAL_ENVIRONMENT,
  )
  const [capabilities, setCapabilities] = useState<MapLayerCapabilities>({
    hasBuildingData: false,
    hasGardenData: false,
    hasRoadData: false,
    hasWaterData: false,
    hasRoadLabelLayers: false,
    hasPlaceLabelLayers: false,
    hasDemProvider: DEM_PROVIDER.isConfigured,
    hasSatelliteProvider: SATELLITE_PROVIDER.isConfigured,
    terrainStatus: DEM_PROVIDER.isConfigured ? 'idle' : 'unavailable',
    terrainError: null,
  })

  const lastAppliedTerrainExagRef = useRef(-1)
  const lastProceduralViewRef = useRef<{
    lng: number
    lat: number
    zoom: number
    styleId: MapStyleId
    buildings3d: boolean
    gardens3d: boolean
    roads3d: boolean
  } | null>(null)

  const stateRef = useRef({
    activeStyleId,
    layers,
    settings3D,
    viewMode,
  })

  useEffect(() => {
    stateRef.current = {
      activeStyleId,
      layers,
      settings3D,
      viewMode,
    }
  }, [activeStyleId, layers, settings3D, viewMode])

  const applyAllLayersToMap = useCallback(
    (
      map: MapLibreMap,
      styleId: MapStyleId,
      layerState: LayerToggleState,
      dynamicSettings: Dynamic3DSettings,
      mode: MapViewMode,
    ) => {
      const style = map.getStyle()
      if (!style?.layers?.length) {
        return
      }

      const detected = detectLayerCapabilities(map)
      const is3D = mode === '3d'

      syncSatelliteOverlayLayer(
        map,
        styleId,
        layerState.satellite,
        SATELLITE_PROVIDER,
      )
      sync3DRiversLayer(map, styleId, layerState.rivers3d && detected.hasWaterData)
      sync3DRoadsLayer(map, styleId, layerState.roads3d && detected.hasRoadData)
      sync3DGardensLayer(
        map,
        styleId,
        is3D && layerState.gardens3d && detected.hasGardenData,
        dynamicSettings.environmentScale,
      )
      sync3DBuildingsLayer(
        map,
        styleId,
        is3D && layerState.buildings3d && detected.hasBuildingData,
        dynamicSettings.buildingScale,
        dynamicSettings.buildingOpacity,
      )
      syncProceduralBuildingsLayer(
        map,
        styleId,
        is3D && layerState.buildings3d && detected.hasRoadData,
        dynamicSettings.buildingScale,
        dynamicSettings.buildingOpacity,
        proceduralDataRef.current,
      )
      syncProceduralEnvironmentLayer(
        map,
        styleId,
        is3D &&
          (layerState.gardens3d || layerState.roads3d || layerState.buildings3d) &&
          detected.hasRoadData,
        dynamicSettings.environmentScale,
        proceduralEnvRef.current,
      )
      syncLabelLayers(map, layerState.roadLabels, layerState.placeLabels)
      syncAtmosphereAndLighting(map, styleId, is3D)

      const terrainWanted =
        layerState.terrain &&
        DEM_PROVIDER.isConfigured &&
        dynamicSettings.terrainExaggeration > 0

      if (!terrainWanted) {
        if (map.getTerrain()) {
          map.setTerrain(null)
        }
        lastAppliedTerrainExagRef.current = -1
        syncTerrainHillshadeLayer(map, styleId, false, 0)
        setCapabilities((prev) => ({
          ...prev,
          ...detected,
          hasDemProvider: DEM_PROVIDER.isConfigured,
          hasSatelliteProvider: SATELLITE_PROVIDER.isConfigured,
          terrainStatus: DEM_PROVIDER.isConfigured ? 'idle' : 'unavailable',
        }))
        return
      }

      const effectiveExag = computeEffectiveTerrainExaggeration(
        dynamicSettings.terrainExaggeration,
        map.getZoom(),
      )
      const demReady = ensureDemSource(map, DEM_PROVIDER)
      syncTerrainHillshadeLayer(map, styleId, demReady, effectiveExag)

      if (demReady && (map.getTerrain() || map.isSourceLoaded(DEM_SOURCE_ID))) {
        if (
          !map.getTerrain() ||
          Math.abs(effectiveExag - lastAppliedTerrainExagRef.current) >= 0.15
        ) {
          lastAppliedTerrainExagRef.current = effectiveExag
          map.setTerrain({
            source: DEM_SOURCE_ID,
            exaggeration: effectiveExag,
          })
        }
        setCapabilities((prev) => ({
          ...prev,
          ...detected,
          hasDemProvider: true,
          hasSatelliteProvider: SATELLITE_PROVIDER.isConfigured,
          terrainStatus: 'ready',
          terrainError: null,
        }))
      } else {
        setCapabilities((prev) => ({
          ...prev,
          ...detected,
          hasDemProvider: DEM_PROVIDER.isConfigured,
          hasSatelliteProvider: SATELLITE_PROVIDER.isConfigured,
          terrainStatus: demReady ? 'loading' : 'unavailable',
        }))
      }
    },
    [],
  )

  // Reapply all custom layers whenever the map initializes or replaces its style.
  useEffect(() => {
    const map = mapRef.current
    if (!map || styleRevision === 0) {
      return
    }
    const {
      activeStyleId: currentStyleId,
      layers: currentLayers,
      settings3D: currentSettings,
      viewMode: currentMode,
    } = stateRef.current

    applyAllLayersToMap(
      map,
      currentStyleId,
      currentLayers,
      currentSettings,
      currentMode,
    )
  }, [applyAllLayersToMap, mapRef, styleRevision])

  // Apply layer, 3D scale, and mode updates immediately without recreating the map.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !isStyleReady) {
      return
    }
    applyAllLayersToMap(map, activeStyleId, layers, settings3D, viewMode)
  }, [
    activeStyleId,
    applyAllLayersToMap,
    isStyleReady,
    layers,
    mapRef,
    settings3D,
    viewMode,
  ])

  // Sync viewMode & zoom-adaptive terrain exaggeration on pitch/zoom changes.
  useEffect(() => {
    const map = mapRef.current
    if (!map || styleRevision === 0) {
      return
    }
    const handleMoveEnd = () => {
      const pitch = Math.round(map.getPitch())
      if (pitch >= 10 && stateRef.current.viewMode === '2d') {
        setViewModeState('3d')
        setLayers((prev) =>
          prev.buildings3d ? prev : { ...prev, buildings3d: true },
        )
      } else if (pitch < 2 && stateRef.current.viewMode === '3d') {
        setViewModeState('2d')
        setLayers((prev) =>
          prev.buildings3d ? { ...prev, buildings3d: false } : prev,
        )
      }

      if (
        stateRef.current.layers.terrain &&
        map.getTerrain() &&
        stateRef.current.settings3D.terrainExaggeration > 0
      ) {
        const nextExag = computeEffectiveTerrainExaggeration(
          stateRef.current.settings3D.terrainExaggeration,
          map.getZoom(),
        )
        if (Math.abs(nextExag - lastAppliedTerrainExagRef.current) >= 0.18) {
          lastAppliedTerrainExagRef.current = nextExag
          map.setTerrain({
            source: DEM_SOURCE_ID,
            exaggeration: nextExag,
          })
        }
      }
    }
    map.on('moveend', handleMoveEnd)
    return () => {
      map.off('moveend', handleMoveEnd)
    }
  }, [mapRef, styleRevision])

  const hasPositiveBuildingScale = settings3D.buildingScale > 0
  const hasPositiveEnvScale = settings3D.environmentScale > 0

  // Dynamically synthesize non-colliding 3D buildings, trees, bridge parapets, stations & petrol pumps.
  useEffect(() => {
    const map = mapRef.current
    if (!map || styleRevision === 0) {
      return
    }

    let timerId: number | null = null

    const refreshProceduralBuildings = () => {
      const {
        activeStyleId: currentStyleId,
        layers: currentLayers,
        settings3D: currentSettings,
        viewMode: currentMode,
      } = stateRef.current

      const isZoomReady = currentMode === '3d' && map.getZoom() >= 11.5
      const center = map.getCenter()
      const zoom = map.getZoom()
      const prevProc = lastProceduralViewRef.current

      if (
        isZoomReady &&
        prevProc &&
        prevProc.styleId === currentStyleId &&
        prevProc.buildings3d === currentLayers.buildings3d &&
        prevProc.gardens3d === currentLayers.gardens3d &&
        prevProc.roads3d === currentLayers.roads3d
      ) {
        const dLat = (center.lat - prevProc.lat) * 111132.92
        const dLng =
          (center.lng - prevProc.lng) *
          111412.84 *
          Math.cos((center.lat * Math.PI) / 180)
        const distMoved = Math.hypot(dLng, dLat)
        if (distMoved < 520 && Math.abs(zoom - prevProc.zoom) < 0.85) {
          return
        }
      }

      lastProceduralViewRef.current = {
        lng: center.lng,
        lat: center.lat,
        zoom,
        styleId: currentStyleId,
        buildings3d: currentLayers.buildings3d,
        gardens3d: currentLayers.gardens3d,
        roads3d: currentLayers.roads3d,
      }

      const shouldGenerateBuildings =
        isZoomReady &&
        currentLayers.buildings3d &&
        currentSettings.buildingScale > 0
      const shouldGenerateEnvironment =
        isZoomReady &&
        (currentLayers.gardens3d ||
          currentLayers.roads3d ||
          currentLayers.buildings3d) &&
        currentSettings.environmentScale > 0

      const scene =
        shouldGenerateBuildings || shouldGenerateEnvironment
          ? generateProceduralSceneForViewport(map, {
              generateBuildings: shouldGenerateBuildings,
              generateEnvironment: shouldGenerateEnvironment,
            })
          : {
              buildings: EMPTY_PROCEDURAL_BUILDINGS,
              environment: EMPTY_PROCEDURAL_ENVIRONMENT,
            }

      proceduralDataRef.current = scene.buildings
      proceduralEnvRef.current = scene.environment
      setProceduralCount(scene.buildings.features.length)

      syncProceduralBuildingsLayer(
        map,
        currentStyleId,
        shouldGenerateBuildings,
        currentSettings.buildingScale,
        currentSettings.buildingOpacity,
        scene.buildings,
      )
      syncProceduralEnvironmentLayer(
        map,
        currentStyleId,
        shouldGenerateEnvironment,
        currentSettings.environmentScale,
        scene.environment,
      )
    }

    const scheduleRefresh = () => {
      if (timerId !== null) {
        window.clearTimeout(timerId)
      }
      timerId = window.setTimeout(() => {
        timerId = null
        // Defer heavy synchronous queryRenderedFeatures work if animated camera is still mid-motion
        if (map.isMoving()) {
          scheduleRefresh()
          return
        }
        refreshProceduralBuildings()
      }, 1100)
    }

    const handleVectorData = (event: MapSourceDataEvent) => {
      if (event.sourceId === VECTOR_SOURCE_ID && event.isSourceLoaded && !map.isMoving()) {
        scheduleRefresh()
      }
    }

    refreshProceduralBuildings()
    map.on('moveend', scheduleRefresh)
    map.on('sourcedata', handleVectorData)

    return () => {
      if (timerId !== null) {
        window.clearTimeout(timerId)
      }
      map.off('moveend', scheduleRefresh)
      map.off('sourcedata', handleVectorData)
    }
  }, [
    hasPositiveBuildingScale,
    hasPositiveEnvScale,
    layers.buildings3d,
    layers.gardens3d,
    layers.roads3d,
    mapRef,
    styleRevision,
    viewMode,
  ])

  // Wait for DEM raster tiles to load before enabling map.setTerrain(), and handle DEM errors gracefully.
  useEffect(() => {
    const map = mapRef.current
    if (!map || styleRevision === 0) {
      return
    }

    const markTerrainReadyIfLoaded = () => {
      const { layers: currentLayers, settings3D: currentSettings } =
        stateRef.current

      if (
        !currentLayers.terrain ||
        !DEM_PROVIDER.isConfigured ||
        currentSettings.terrainExaggeration <= 0
      ) {
        return false
      }

      if (map.getSource(DEM_SOURCE_ID) && map.isSourceLoaded(DEM_SOURCE_ID)) {
        const nextExag = computeEffectiveTerrainExaggeration(
          currentSettings.terrainExaggeration,
          map.getZoom(),
        )
        if (
          !map.getTerrain() ||
          Math.abs(nextExag - lastAppliedTerrainExagRef.current) >= 0.15
        ) {
          lastAppliedTerrainExagRef.current = nextExag
          map.setTerrain({
            source: DEM_SOURCE_ID,
            exaggeration: nextExag,
          })
        }
        setCapabilities((prev) => ({
          ...prev,
          terrainStatus: 'ready',
          terrainError: null,
        }))
        return true
      }
      return false
    }

    const handleSourceData = (event: MapSourceDataEvent) => {
      if (event.sourceId !== DEM_SOURCE_ID) {
        return
      }
      const { layers: currentLayers, settings3D: currentSettings } =
        stateRef.current

      if (
        !currentLayers.terrain ||
        !DEM_PROVIDER.isConfigured ||
        currentSettings.terrainExaggeration <= 0
      ) {
        return
      }

      if (
        event.isSourceLoaded ||
        Boolean(event.tile) ||
        map.isSourceLoaded(DEM_SOURCE_ID)
      ) {
        map.setTerrain({
          source: DEM_SOURCE_ID,
          exaggeration: computeEffectiveTerrainExaggeration(
            currentSettings.terrainExaggeration,
            map.getZoom(),
          ),
        })
        setCapabilities((prev) => ({
          ...prev,
          terrainStatus: 'ready',
          terrainError: null,
        }))
      }
    }

    const handleIdle = () => {
      markTerrainReadyIfLoaded()
    }

    const handleDemError = (event: ErrorEvent) => {
      const sourceId = getSourceIdFromError(event)
      if (sourceId !== DEM_SOURCE_ID) {
        return
      }

      const message =
        event.error?.message || 'Elevation DEM tiles failed to load.'

      if (map.getTerrain()) {
        map.setTerrain(null)
      }
      syncTerrainHillshadeLayer(map, stateRef.current.activeStyleId, false, 0)

      setLayers((prev) => (prev.terrain ? { ...prev, terrain: false } : prev))
      setCapabilities((prev) => ({
        ...prev,
        terrainStatus: 'error',
        terrainError: message,
      }))
    }

    map.on('sourcedata', handleSourceData)
    map.on('idle', handleIdle)
    map.on('error', handleDemError)

    return () => {
      map.off('sourcedata', handleSourceData)
      map.off('idle', handleIdle)
      map.off('error', handleDemError)
    }
  }, [mapRef, styleRevision])

  const setViewMode = useCallback(
    (mode: MapViewMode) => {
      setViewModeState(mode)
      if (mode === '2d') {
        setLayers((prev) =>
          prev.buildings3d ? { ...prev, buildings3d: false } : prev,
        )
        actions.setCameraMode(INDIA_PITCH_LIMITS.minPitch, 0)
        return
      }

      setLayers((prev) =>
        prev.buildings3d ? prev : { ...prev, buildings3d: true },
      )
      actions.setCameraMode(INDIA_PITCH_LIMITS.presetTiltPitch)
    },
    [actions],
  )

  const toggleLayer = useCallback(
    (layerId: keyof LayerToggleState) => {
      if (layerId === 'terrain' && !DEM_PROVIDER.isConfigured) {
        return
      }
      if (layerId === 'satellite' && !SATELLITE_PROVIDER.isConfigured) {
        return
      }

      const nextValue = !layers[layerId]
      setLayers((prev) => ({
        ...prev,
        [layerId]: nextValue,
      }))

      if ((layerId === 'buildings3d' || layerId === 'gardens3d') && nextValue) {
        setViewModeState('3d')
        if (Math.round(viewState.pitch) < 10) {
          actions.setCameraMode(INDIA_PITCH_LIMITS.presetTiltPitch)
        }
      }
    },
    [actions, layers, viewState.pitch],
  )

  const update3DSetting = useCallback(
    <K extends keyof Dynamic3DSettings>(
      key: K,
      value: Dynamic3DSettings[K],
    ) => {
      const normalized =
        key === 'buildingOpacity'
          ? Math.min(1, Math.max(0.05, Number(value)))
          : clampScale(Number(value))

      setSettings3D((prev) => ({
        ...prev,
        [key]: normalized,
      }))

      if (key === 'terrainExaggeration' && normalized > 0 && !layers.terrain) {
        setLayers((prev) => ({ ...prev, terrain: true }))
      }
      if (key === 'buildingScale' && normalized > 0 && !layers.buildings3d) {
        setViewModeState('3d')
        setLayers((prev) => ({ ...prev, buildings3d: true }))
      }
    },
    [layers.buildings3d, layers.terrain],
  )

  const handleStyleSelect = useCallback(
    (styleId: MapStyleId) => {
      const styleOption = getMapStyleById(styleId)
      if (!styleOption.isAvailable) {
        return
      }

      const nextSatellite = styleId === 'satellite'
      const nextTerrain = styleOption.enablesTerrainByDefault
        ? DEM_PROVIDER.isConfigured
        : activeStyleId === 'terrain'
          ? false
          : layers.terrain

      setLayers((prev) => ({
        ...prev,
        satellite: nextSatellite,
        terrain: nextTerrain,
        ...(styleOption.enables3DByDefault ? { buildings3d: true } : {}),
      }))

      if (styleOption.enables3DByDefault && viewMode === '2d') {
        setViewModeState('3d')
        actions.setCameraMode(INDIA_PITCH_LIMITS.presetTiltPitch)
      }

      selectStyle(styleId)
    },
    [actions, activeStyleId, layers.terrain, selectStyle, viewMode],
  )

  const handleResetView = useCallback(() => {
    setViewModeState('2d')
    setLayers(DEFAULT_LAYER_TOGGLES)
    setSettings3D(DEFAULT_3D_SETTINGS)
    actions.resetIndiaView()
  }, [actions])

  const layerControls = useMemo<readonly MapLayerControlDescriptor[]>(
    () => [
      {
        id: 'buildings3d',
        label: '3D Buildings',
        description:
          viewMode === '2d'
            ? 'Enable 3D view or raise scale to extrude towers'
            : viewState.zoom >= 11.5
              ? proceduralCount > 0
                ? `OSM + ${proceduralCount} dynamic 3D structures (${settings3D.buildingScale}×)`
                : `Dynamic architectural skyline (${settings3D.buildingScale}×)`
              : 'Zoom in (z11.5+) for 3D building skylines',
        isAvailable: capabilities.hasBuildingData || capabilities.hasRoadData,
        unavailableReason: 'Building footprints unavailable in active style',
      },
      {
        id: 'terrain',
        label: '3D Terrain & Mountains',
        description:
          capabilities.terrainStatus === 'error'
            ? capabilities.terrainError || 'DEM provider failed to load'
            : DEM_PROVIDER.isConfigured
              ? `${DEM_PROVIDER.name} (${settings3D.terrainExaggeration}×)`
              : 'No valid DEM provider configured',
        isAvailable:
          DEM_PROVIDER.isConfigured && capabilities.terrainStatus !== 'error',
        unavailableReason:
          capabilities.terrainError ?? 'No DEM provider configured',
      },
      {
        id: 'gardens3d',
        label: '3D Gardens & Parks',
        description:
          viewMode === '2d'
            ? 'Extruded green canopies (3D mode)'
            : `Lush parks & forest canopies (${settings3D.environmentScale}×)`,
        isAvailable: capabilities.hasGardenData,
        unavailableReason: 'Park layers unavailable in active style',
      },
      {
        id: 'roads3d',
        label: '3D Roads & Bridges',
        description: 'Elevated expressway decks & bridge spans',
        isAvailable: capabilities.hasRoadData,
        unavailableReason: 'Road vectors unavailable',
      },
      {
        id: 'rivers3d',
        label: '3D Rivers & Water',
        description: 'Highlighted waterways & lake shorelines',
        isAvailable: capabilities.hasWaterData,
        unavailableReason: 'Water vectors unavailable',
      },
      {
        id: 'satellite',
        label: 'Satellite Imagery',
        description: SATELLITE_PROVIDER.isConfigured
          ? `${SATELLITE_PROVIDER.name} hybrid overlay`
          : 'Requires licensed imagery provider',
        isAvailable: SATELLITE_PROVIDER.isConfigured,
        unavailableReason: 'Provider not configured',
      },
      {
        id: 'roadLabels',
        label: 'Road Labels',
        description: 'Highway shields & street names',
        isAvailable: capabilities.hasRoadLabelLayers,
        unavailableReason: 'Road labels unavailable in active style',
      },
      {
        id: 'placeLabels',
        label: 'Place Labels / POIs',
        description: 'Cities, towns & points of interest',
        isAvailable: capabilities.hasPlaceLabelLayers,
        unavailableReason: 'Place labels unavailable in active style',
      },
      {
        id: 'traffic',
        label: 'Live Traffic',
        description: 'Corridor flow speed & congestion beacons',
        isAvailable: true,
        isComingSoon: false,
      },
      {
        id: 'safetyHazards',
        label: 'Safety Hazards',
        description: 'Coming in a future step',
        isAvailable: false,
        isComingSoon: true,
      },
    ],
    [
      capabilities,
      proceduralCount,
      settings3D.buildingScale,
      settings3D.environmentScale,
      settings3D.terrainExaggeration,
      viewMode,
      viewState.zoom,
    ],
  )

  const activeLayerCount =
    Number(viewMode === '3d' && layers.buildings3d) +
    Number(viewMode === '3d' && layers.gardens3d) +
    Number(layers.roads3d) +
    Number(layers.rivers3d) +
    Number(layers.roadLabels) +
    Number(layers.placeLabels) +
    Number(layers.terrain) +
    Number(layers.traffic) +
    Number(layers.satellite || activeStyleId === 'satellite')

  return {
    viewMode,
    layers,
    settings3D,
    capabilities,
    layerControls,
    activeLayerCount,
    setViewMode,
    toggleLayer,
    update3DSetting,
    handleStyleSelect,
    handleResetView,
  }
}
