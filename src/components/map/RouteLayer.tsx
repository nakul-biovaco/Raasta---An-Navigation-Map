import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { LngLatBounds } from 'maplibre-gl'
import type {
  GeoJSONSource,
  MapLayerMouseEvent,
  Map as MapLibreMap,
} from 'maplibre-gl'
import type { RoutePreferenceMode, RouteResponse } from '@raasta/shared-types'
import { findLabelAnchorLayerId } from '../../config/mapLayers'

const ALT_ROUTES_SOURCE_ID = 'raasta-alt-routes-source'
const ALT_ROUTES_CASING_LAYER_ID = 'raasta-alt-routes-casing'
const ALT_ROUTES_LINE_LAYER_ID = 'raasta-alt-routes-line'

const ROUTE_SOURCE_ID = 'raasta-active-route-source'
const ROUTE_CASING_LAYER_ID = 'raasta-active-route-casing'
const ROUTE_LINE_LAYER_ID = 'raasta-active-route-line'
const ACCESS_CONNECTOR_SOURCE_ID = 'raasta-access-connectors-source'
const ACCESS_CONNECTOR_LAYER_ID = 'raasta-access-connectors-line'

const MODE_LINE_COLORS: Record<
  RoutePreferenceMode,
  { line: string; casing: string }
> = {
  fastest: { line: '#18a37b', casing: '#0b3b2e' },
  shortest: { line: '#0284c7', casing: '#0c4a6e' },
  balanced: { line: '#0d9488', casing: '#134e4a' },
  scenic: { line: '#d97706', casing: '#78350f' },
}

interface RouteLayerProps {
  mapRef: RefObject<MapLibreMap | null>
  isStyleReady: boolean
  styleRevision: number
  routes: RouteResponse[]
  selectedRouteIndex: number
  originCoord: [number, number] | null
  destCoord: [number, number] | null
  disableAutoFitBounds?: boolean
  onSelectRouteIndex: (index: number) => void
}

function removeRouteLayersAndSources(map: MapLibreMap): void {
  try {
    if (!map.getStyle()) {
      return
    }
    for (const layerId of [
      ACCESS_CONNECTOR_LAYER_ID,
      ROUTE_LINE_LAYER_ID,
      ROUTE_CASING_LAYER_ID,
      ALT_ROUTES_LINE_LAYER_ID,
      ALT_ROUTES_CASING_LAYER_ID,
    ]) {
      if (map.getLayer(layerId)) {
        map.removeLayer(layerId)
      }
    }
    for (const sourceId of [
      ACCESS_CONNECTOR_SOURCE_ID,
      ROUTE_SOURCE_ID,
      ALT_ROUTES_SOURCE_ID,
    ]) {
      if (map.getSource(sourceId)) {
        map.removeSource(sourceId)
      }
    }
  } catch {
    // Ignore errors when the map instance is mid-destroy or mid-style teardown.
  }
}

export function RouteLayer({
  mapRef,
  isStyleReady,
  styleRevision,
  routes,
  selectedRouteIndex,
  originCoord,
  destCoord,
  disableAutoFitBounds = false,
  onSelectRouteIndex,
}: RouteLayerProps) {
  const lastFittedBatchIdRef = useRef<string | null>(null)
  const onSelectRef = useRef(onSelectRouteIndex)

  useEffect(() => {
    onSelectRef.current = onSelectRouteIndex
  }, [onSelectRouteIndex])

  const activeRoute = routes[selectedRouteIndex] ?? routes[0] ?? null

  // Render active + clickable alternative GeoJSON corridors whenever routes, selection, or style change.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !isStyleReady) {
      return
    }

    if (
      !activeRoute ||
      activeRoute.geometry.type !== 'LineString' ||
      activeRoute.geometry.coordinates.length < 2
    ) {
      removeRouteLayersAndSources(map)
      lastFittedBatchIdRef.current = null
      return
    }

    const altFeatures: Array<GeoJSON.Feature<GeoJSON.LineString>> = []
    routes.forEach((candidate, index) => {
      if (index === selectedRouteIndex) return
      if (
        candidate.geometry.type !== 'LineString' ||
        candidate.geometry.coordinates.length < 2
      ) {
        return
      }
      altFeatures.push({
        type: 'Feature',
        properties: {
          routeIndex: index,
          routeId: candidate.routeId,
          label: candidate.summaryLabel ?? `Route ${index + 1}`,
        },
        geometry: {
          type: 'LineString',
          coordinates: candidate.geometry.coordinates,
        },
      })
    })

    const altCollection: GeoJSON.FeatureCollection<GeoJSON.LineString> = {
      type: 'FeatureCollection',
      features: altFeatures,
    }

    const activeCollection: GeoJSON.FeatureCollection<GeoJSON.LineString> = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            routeId: activeRoute.routeId,
            provider: activeRoute.provider,
          },
          geometry: {
            type: 'LineString',
            coordinates: activeRoute.geometry.coordinates,
          },
        },
      ],
    }

    const labelAnchorId = findLabelAnchorLayerId(map)

    // 1. Render clickable inactive alternative lines below the active route
    const existingAltSource = map.getSource(ALT_ROUTES_SOURCE_ID) as
      | GeoJSONSource
      | undefined
    if (existingAltSource) {
      existingAltSource.setData(altCollection)
    } else {
      map.addSource(ALT_ROUTES_SOURCE_ID, {
        type: 'geojson',
        data: altCollection,
      })
    }

    if (!map.getLayer(ALT_ROUTES_CASING_LAYER_ID)) {
      map.addLayer(
        {
          id: ALT_ROUTES_CASING_LAYER_ID,
          type: 'line',
          source: ALT_ROUTES_SOURCE_ID,
          layout: {
            'line-join': 'round',
            'line-cap': 'round',
          },
          paint: {
            'line-color': '#f8fafc',
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              4,
              4.2,
              10,
              6.5,
              15,
              9.0,
            ],
            'line-opacity': 0.88,
          },
        },
        labelAnchorId,
      )
    }

    if (!map.getLayer(ALT_ROUTES_LINE_LAYER_ID)) {
      map.addLayer(
        {
          id: ALT_ROUTES_LINE_LAYER_ID,
          type: 'line',
          source: ALT_ROUTES_SOURCE_ID,
          layout: {
            'line-join': 'round',
            'line-cap': 'round',
          },
          paint: {
            'line-color': '#64748b',
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              4,
              2.2,
              10,
              4.0,
              15,
              5.8,
            ],
            'line-opacity': 0.85,
          },
        },
        labelAnchorId,
      )
    }

    // 2. Render primary selected route strictly on top of alternatives (and below map labels)
    const existingActiveSource = map.getSource(ROUTE_SOURCE_ID) as
      | GeoJSONSource
      | undefined
    if (existingActiveSource) {
      existingActiveSource.setData(activeCollection)
    } else {
      map.addSource(ROUTE_SOURCE_ID, {
        type: 'geojson',
        data: activeCollection,
      })
    }

    const modeKey: RoutePreferenceMode =
      activeRoute.metadata.appliedPreferences?.mode ?? 'fastest'
    const palette = MODE_LINE_COLORS[modeKey] ?? MODE_LINE_COLORS.fastest

    if (!map.getLayer(ROUTE_CASING_LAYER_ID)) {
      map.addLayer(
        {
          id: ROUTE_CASING_LAYER_ID,
          type: 'line',
          source: ROUTE_SOURCE_ID,
          layout: {
            'line-join': 'round',
            'line-cap': 'round',
          },
          paint: {
            'line-color': palette.casing,
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              4,
              5.0,
              10,
              8.0,
              15,
              11.0,
            ],
            'line-opacity': 0.92,
          },
        },
        labelAnchorId,
      )
    } else {
      map.setPaintProperty(ROUTE_CASING_LAYER_ID, 'line-color', palette.casing)
    }

    if (!map.getLayer(ROUTE_LINE_LAYER_ID)) {
      map.addLayer(
        {
          id: ROUTE_LINE_LAYER_ID,
          type: 'line',
          source: ROUTE_SOURCE_ID,
          layout: {
            'line-join': 'round',
            'line-cap': 'round',
          },
          paint: {
            'line-color': palette.line,
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              4,
              2.8,
              10,
              5.0,
              15,
              7.5,
            ],
            'line-opacity': 0.98,
          },
        },
        labelAnchorId,
      )
    } else {
      map.setPaintProperty(ROUTE_LINE_LAYER_ID, 'line-color', palette.line)
    }

    // 3. Render crisp dotted access stems connecting Markers A & B cleanly into exact road start/end
    const activeCoords = activeRoute.geometry.coordinates
    const accessFeatures: Array<GeoJSON.Feature<GeoJSON.LineString>> = []
    const routeStart = activeCoords[0]
    const routeEnd = activeCoords[activeCoords.length - 1]
    if (
      originCoord &&
      routeStart &&
      (Math.abs(originCoord[0] - routeStart[0]) > 1e-5 ||
        Math.abs(originCoord[1] - routeStart[1]) > 1e-5)
    ) {
      accessFeatures.push({
        type: 'Feature',
        properties: { end: 'origin' },
        geometry: {
          type: 'LineString',
          coordinates: [originCoord, routeStart],
        },
      })
    }
    if (
      destCoord &&
      routeEnd &&
      (Math.abs(destCoord[0] - routeEnd[0]) > 1e-5 ||
        Math.abs(destCoord[1] - routeEnd[1]) > 1e-5)
    ) {
      accessFeatures.push({
        type: 'Feature',
        properties: { end: 'destination' },
        geometry: {
          type: 'LineString',
          coordinates: [routeEnd, destCoord],
        },
      })
    }

    const accessCollection: GeoJSON.FeatureCollection<GeoJSON.LineString> = {
      type: 'FeatureCollection',
      features: accessFeatures,
    }
    const existingAccessSource = map.getSource(ACCESS_CONNECTOR_SOURCE_ID) as
      | GeoJSONSource
      | undefined
    if (existingAccessSource) {
      existingAccessSource.setData(accessCollection)
    } else {
      map.addSource(ACCESS_CONNECTOR_SOURCE_ID, {
        type: 'geojson',
        data: accessCollection,
      })
    }

    if (!map.getLayer(ACCESS_CONNECTOR_LAYER_ID)) {
      map.addLayer(
        {
          id: ACCESS_CONNECTOR_LAYER_ID,
          type: 'line',
          source: ACCESS_CONNECTOR_SOURCE_ID,
          layout: {
            'line-join': 'round',
            'line-cap': 'round',
          },
          paint: {
            'line-color': palette.line,
            'line-width': 3.5,
            'line-dasharray': [0.3, 1.8],
            'line-opacity': 0.92,
          },
        },
        labelAnchorId,
      )
    } else {
      map.setPaintProperty(ACCESS_CONNECTOR_LAYER_ID, 'line-color', palette.line)
    }

    const handleAltClick = (e: MapLayerMouseEvent) => {
      const feature = e.features?.[0]
      const rawIdx = feature?.properties?.routeIndex
      if (typeof rawIdx === 'number') {
        onSelectRef.current(rawIdx)
      } else if (typeof rawIdx === 'string' && /^\d+$/.test(rawIdx)) {
        onSelectRef.current(Number(rawIdx))
      }
    }
    const handleAltEnter = () => {
      map.getCanvas().style.cursor = 'pointer'
    }
    const handleAltLeave = () => {
      map.getCanvas().style.cursor = ''
    }

    map.on('click', ALT_ROUTES_LINE_LAYER_ID, handleAltClick)
    map.on('mouseenter', ALT_ROUTES_LINE_LAYER_ID, handleAltEnter)
    map.on('mouseleave', ALT_ROUTES_LINE_LAYER_ID, handleAltLeave)

    return () => {
      map.off('click', ALT_ROUTES_LINE_LAYER_ID, handleAltClick)
      map.off('mouseenter', ALT_ROUTES_LINE_LAYER_ID, handleAltEnter)
      map.off('mouseleave', ALT_ROUTES_LINE_LAYER_ID, handleAltLeave)
      if (map.getCanvas()) {
        map.getCanvas().style.cursor = ''
      }
    }
  }, [
    activeRoute,
    destCoord,
    isStyleReady,
    mapRef,
    originCoord,
    routes,
    selectedRouteIndex,
    styleRevision,
  ])

  // Fit bounds smoothly over all returned alternative corridors once per newly calculated batch.
  const batchId = routes[0]?.routeId ?? null
  useEffect(() => {
    const map = mapRef.current
    if (!map || !batchId || routes.length === 0) {
      return
    }

    if (lastFittedBatchIdRef.current === batchId) {
      return
    }
    lastFittedBatchIdRef.current = batchId

    // During live turn-by-turn navigation or preview (e.g., instant auto-rerouting),
    // keep the camera locked on the vehicle instead of zooming out to the whole corridor.
    if (disableAutoFitBounds) {
      return
    }

    const bounds = new LngLatBounds()
    if (originCoord) bounds.extend(originCoord)
    if (destCoord) bounds.extend(destCoord)
    for (const r of routes) {
      for (const coord of r.geometry.coordinates) {
        bounds.extend(coord)
      }
    }

    if (bounds.isEmpty()) {
      return
    }

    const isCompact =
      typeof window !== 'undefined' ? window.innerWidth < 768 : false

    map.fitBounds(
      bounds,
      {
        padding: isCompact
          ? { top: 84, right: 44, bottom: 96, left: 44 }
          : { top: 105, right: 115, bottom: 175, left: 100 },
        maxZoom: 15.2,
        duration: 800,
      },
      { raastaCamera: true },
    )
  }, [batchId, destCoord, disableAutoFitBounds, mapRef, originCoord, routes])

  useEffect(() => {
    const map = mapRef.current
    return () => {
      if (map) {
        removeRouteLayersAndSources(map)
      }
    }
  }, [mapRef])

  return null
}
