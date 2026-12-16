import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import type {
  GeoJSONSource,
  MapLayerMouseEvent,
  Map as MapLibreMap,
} from 'maplibre-gl'
import type { FlyoverGuidanceEvent } from '@raasta/shared-types'
import { findLabelAnchorLayerId } from '../../config/mapLayers'

interface FlyoverGuidanceLayerProps {
  mapRef: RefObject<MapLibreMap | null>
  isStyleReady: boolean
  styleRevision: number
  advisories: FlyoverGuidanceEvent[]
  focusedFlyoverId: string | null
  onSelectFlyover?: (event: FlyoverGuidanceEvent) => void
}

const FLYOVER_SPAN_SRC = 'raasta-flyover-span-src'
const FLYOVER_AVOID_SRC = 'raasta-flyover-avoid-src'
const FLYOVER_PIN_SRC = 'raasta-flyover-pin-src'

const FLYOVER_DECK_HALO_LAYER = 'raasta-flyover-deck-halo'
const FLYOVER_DECK_LINE_LAYER = 'raasta-flyover-deck-line'
const FLYOVER_SLIP_HALO_LAYER = 'raasta-flyover-slip-halo'
const FLYOVER_SLIP_LINE_LAYER = 'raasta-flyover-slip-line'
const FLYOVER_AVOID_LINE_LAYER = 'raasta-flyover-avoid-line'
const FLYOVER_PIN_CIRCLE_LAYER = 'raasta-flyover-pin-circle'
const FLYOVER_PIN_TEXT_LAYER = 'raasta-flyover-pin-text'

function cleanupFlyoverLayers(map: MapLibreMap): void {
  try {
    if (!map.getStyle()) return
    for (const layerId of [
      FLYOVER_PIN_TEXT_LAYER,
      FLYOVER_PIN_CIRCLE_LAYER,
      FLYOVER_AVOID_LINE_LAYER,
      FLYOVER_SLIP_LINE_LAYER,
      FLYOVER_SLIP_HALO_LAYER,
      FLYOVER_DECK_LINE_LAYER,
      FLYOVER_DECK_HALO_LAYER,
    ]) {
      if (map.getLayer(layerId)) map.removeLayer(layerId)
    }
    for (const srcId of [FLYOVER_PIN_SRC, FLYOVER_AVOID_SRC, FLYOVER_SPAN_SRC]) {
      if (map.getSource(srcId)) map.removeSource(srcId)
    }
  } catch {
    // Style teardown in progress
  }
}

export function FlyoverGuidanceLayer({
  mapRef,
  isStyleReady,
  styleRevision,
  advisories,
  focusedFlyoverId,
  onSelectFlyover,
}: FlyoverGuidanceLayerProps) {
  const onSelectRef = useRef(onSelectFlyover)
  const advisoriesRef = useRef(advisories)

  useEffect(() => {
    onSelectRef.current = onSelectFlyover
  }, [onSelectFlyover])

  useEffect(() => {
    advisoriesRef.current = advisories
  }, [advisories])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !isStyleReady) return

    if (advisories.length === 0) {
      cleanupFlyoverLayers(map)
      return
    }

    const spanFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = []
    const avoidFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = []
    const pinFeatures: GeoJSON.Feature<GeoJSON.Point>[] = []

    for (const ev of advisories) {
      const isSkip =
        ev.action === 'keep_side_road' || ev.action === 'keep_surface_road'
      const isFocused = ev.id === focusedFlyoverId
      const kindTag = isSkip ? 'slip' : 'deck'

      if (ev.spanCoordinates.length >= 2) {
        spanFeatures.push({
          type: 'Feature',
          properties: {
            id: ev.id,
            kind: kindTag,
            focused: isFocused ? 1 : 0,
          },
          geometry: {
            type: 'LineString',
            coordinates: ev.spanCoordinates,
          },
        })
      }

      if (ev.avoidBranchCoordinates && ev.avoidBranchCoordinates.length >= 2) {
        avoidFeatures.push({
          type: 'Feature',
          properties: {
            id: ev.id,
            avoidSide: ev.avoidSide,
          },
          geometry: {
            type: 'LineString',
            coordinates: ev.avoidBranchCoordinates,
          },
        })

        // Warning marker at tip of the unsafe / wrong branch
        const avoidTip =
          ev.avoidBranchCoordinates[
            Math.min(
              ev.avoidBranchCoordinates.length - 1,
              Math.max(1, Math.floor(ev.avoidBranchCoordinates.length * 0.65)),
            )
          ]!
        pinFeatures.push({
          type: 'Feature',
          properties: {
            id: ev.id,
            pinKind: 'avoid',
            badge: isSkip ? '✕ AVOID FLYOVER' : '✕ AVOID SLIP',
            glyph: '✕',
            focused: 0,
          },
          geometry: {
            type: 'Point',
            coordinates: avoidTip,
          },
        })
      }

      const sideAbbr =
        ev.recommendedSide === 'left'
          ? 'L'
          : ev.recommendedSide === 'right'
            ? 'R'
            : 'C'
      const pinLabel = isSkip
        ? `↙ SIDE ROAD (${sideAbbr})`
        : ev.action === 'take_underpass'
          ? `⬇ UNDERPASS (${sideAbbr})`
          : `⬆ FLYOVER (${sideAbbr})`

      pinFeatures.push({
        type: 'Feature',
        properties: {
          id: ev.id,
          pinKind: kindTag,
          badge: pinLabel,
          glyph: isSkip ? '↙' : '⬆',
          focused: isFocused ? 1 : 0,
        },
        geometry: {
          type: 'Point',
          coordinates: ev.coordinate,
        },
      })
    }

    const spanCollection: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: spanFeatures,
    }
    const avoidCollection: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: avoidFeatures,
    }
    const pinCollection: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: pinFeatures,
    }

    const upsertSource = (id: string, data: GeoJSON.FeatureCollection) => {
      const existing = map.getSource(id) as GeoJSONSource | undefined
      if (existing) {
        existing.setData(data)
      } else {
        map.addSource(id, { type: 'geojson', data })
      }
    }

    upsertSource(FLYOVER_SPAN_SRC, spanCollection)
    upsertSource(FLYOVER_AVOID_SRC, avoidCollection)
    upsertSource(FLYOVER_PIN_SRC, pinCollection)

    const labelAnchorId = findLabelAnchorLayerId(map)

    if (!map.getLayer(FLYOVER_AVOID_LINE_LAYER)) {
      map.addLayer(
        {
          id: FLYOVER_AVOID_LINE_LAYER,
          type: 'line',
          source: FLYOVER_AVOID_SRC,
          minzoom: 10.5,
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#dc2626',
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              11,
              3,
              15,
              6.2,
              19,
              8.5,
            ],
            'line-dasharray': [1.2, 1.1],
            'line-opacity': 0.9,
          },
        },
        labelAnchorId,
      )
    }

    if (!map.getLayer(FLYOVER_DECK_HALO_LAYER)) {
      map.addLayer(
        {
          id: FLYOVER_DECK_HALO_LAYER,
          type: 'line',
          source: FLYOVER_SPAN_SRC,
          minzoom: 10,
          filter: ['==', ['get', 'kind'], 'deck'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#0369a1',
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              10,
              6.5,
              15,
              12.5,
              19,
              17,
            ],
            'line-opacity': 0.85,
          },
        },
        labelAnchorId,
      )
    }

    if (!map.getLayer(FLYOVER_DECK_LINE_LAYER)) {
      map.addLayer(
        {
          id: FLYOVER_DECK_LINE_LAYER,
          type: 'line',
          source: FLYOVER_SPAN_SRC,
          minzoom: 10,
          filter: ['==', ['get', 'kind'], 'deck'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#38bdf8',
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              10,
              3.5,
              15,
              6.5,
              19,
              9.5,
            ],
            'line-dasharray': [2.2, 1.0],
            'line-opacity': 0.98,
          },
        },
        labelAnchorId,
      )
    }

    if (!map.getLayer(FLYOVER_SLIP_HALO_LAYER)) {
      map.addLayer(
        {
          id: FLYOVER_SLIP_HALO_LAYER,
          type: 'line',
          source: FLYOVER_SPAN_SRC,
          minzoom: 10,
          filter: ['==', ['get', 'kind'], 'slip'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#78350f',
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              10,
              6,
              15,
              11.5,
              19,
              15,
            ],
            'line-opacity': 0.86,
          },
        },
        labelAnchorId,
      )
    }

    if (!map.getLayer(FLYOVER_SLIP_LINE_LAYER)) {
      map.addLayer(
        {
          id: FLYOVER_SLIP_LINE_LAYER,
          type: 'line',
          source: FLYOVER_SPAN_SRC,
          minzoom: 10,
          filter: ['==', ['get', 'kind'], 'slip'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#fbbf24',
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              10,
              3.2,
              15,
              6.2,
              19,
              8.8,
            ],
            'line-dasharray': [1.6, 1.1],
            'line-opacity': 0.98,
          },
        },
        labelAnchorId,
      )
    }

    if (!map.getLayer(FLYOVER_PIN_CIRCLE_LAYER)) {
      map.addLayer({
        id: FLYOVER_PIN_CIRCLE_LAYER,
        type: 'circle',
        source: FLYOVER_PIN_SRC,
        minzoom: 10.5,
        paint: {
          'circle-radius': [
            'case',
            ['==', ['get', 'focused'], 1],
            12,
            ['==', ['get', 'pinKind'], 'avoid'],
            8.5,
            10,
          ],
          'circle-color': [
            'match',
            ['get', 'pinKind'],
            'avoid',
            '#dc2626',
            'slip',
            '#d97706',
            '#0284c7',
          ],
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2.2,
        },
      })
    }

    if (!map.getLayer(FLYOVER_PIN_TEXT_LAYER)) {
      map.addLayer({
        id: FLYOVER_PIN_TEXT_LAYER,
        type: 'symbol',
        source: FLYOVER_PIN_SRC,
        minzoom: 11.2,
        layout: {
          'text-field': ['get', 'badge'],
          'text-font': ['Open Sans Semibold', 'Arial Unicode MS Regular'],
          'text-size': 11,
          'text-offset': [0, 1.45],
          'text-anchor': 'top',
          'text-allow-overlap': false,
          'text-optional': true,
        },
        paint: {
          'text-color': [
            'match',
            ['get', 'pinKind'],
            'avoid',
            '#b91c1c',
            'slip',
            '#92400e',
            '#0369a1',
          ],
          'text-halo-color': 'rgba(255,255,255,0.96)',
          'text-halo-width': 2.0,
        },
      })
    }

    const handleClick = (e: MapLayerMouseEvent) => {
      const id = e.features?.[0]?.properties?.id
      if (typeof id !== 'string') return
      const found = advisoriesRef.current.find((a) => a.id === id)
      if (found) onSelectRef.current?.(found)
    }
    const handleEnter = () => {
      map.getCanvas().style.cursor = 'pointer'
    }
    const handleLeave = () => {
      map.getCanvas().style.cursor = ''
    }

    map.on('click', FLYOVER_PIN_CIRCLE_LAYER, handleClick)
    map.on('mouseenter', FLYOVER_PIN_CIRCLE_LAYER, handleEnter)
    map.on('mouseleave', FLYOVER_PIN_CIRCLE_LAYER, handleLeave)

    return () => {
      map.off('click', FLYOVER_PIN_CIRCLE_LAYER, handleClick)
      map.off('mouseenter', FLYOVER_PIN_CIRCLE_LAYER, handleEnter)
      map.off('mouseleave', FLYOVER_PIN_CIRCLE_LAYER, handleLeave)
    }
  }, [advisories, focusedFlyoverId, isStyleReady, mapRef, styleRevision])

  useEffect(() => {
    const map = mapRef.current
    return () => {
      if (map) cleanupFlyoverLayers(map)
    }
  }, [mapRef])

  return null
}
