import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { LngLatBounds } from 'maplibre-gl'
import type { Map as MapLibreMap, GeoJSONSource } from 'maplibre-gl'
import type { TripTimelineRecord } from '../../services/tripTimelineDb'

interface TimelineTraceLayerProps {
  mapRef: RefObject<MapLibreMap | null>
  isStyleReady: boolean
  styleRevision: number
  inspectedTrip: TripTimelineRecord | null
}

const TRACE_SOURCE_ID = 'raasta-timeline-trace-src'
const TRACE_CASING_ID = 'raasta-timeline-trace-casing'
const TRACE_LINE_ID = 'raasta-timeline-trace-line'
const TRACE_POINTS_ID = 'raasta-timeline-trace-points'

function cleanupTraceLayers(map: MapLibreMap): void {
  try {
    if (map.getLayer(TRACE_POINTS_ID)) map.removeLayer(TRACE_POINTS_ID)
    if (map.getLayer(TRACE_LINE_ID)) map.removeLayer(TRACE_LINE_ID)
    if (map.getLayer(TRACE_CASING_ID)) map.removeLayer(TRACE_CASING_ID)
    if (map.getSource(TRACE_SOURCE_ID)) map.removeSource(TRACE_SOURCE_ID)
  } catch {
    // Style may be mid-swap during unmount
  }
}

export function TimelineTraceLayer({
  mapRef,
  isStyleReady,
  styleRevision,
  inspectedTrip,
}: TimelineTraceLayerProps) {
  const fittedTripIdRef = useRef<string | null>(null)

  useEffect(() => {
    const map = mapRef.current
    if (!map || !isStyleReady) return

    const coords =
      inspectedTrip && inspectedTrip.recordedPath.length >= 2
        ? inspectedTrip.recordedPath
        : inspectedTrip?.plannedPath && inspectedTrip.plannedPath.length >= 2
          ? inspectedTrip.plannedPath
          : null

    if (!inspectedTrip || !coords || coords.length < 2) {
      fittedTripIdRef.current = null
      cleanupTraceLayers(map)
      return
    }

    const featureCollection: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { kind: 'track', mode: inspectedTrip.mode },
          geometry: {
            type: 'LineString',
            coordinates: coords,
          },
        },
        {
          type: 'Feature',
          properties: { kind: 'start' },
          geometry: {
            type: 'Point',
            coordinates: coords[0],
          },
        },
        {
          type: 'Feature',
          properties: { kind: 'end' },
          geometry: {
            type: 'Point',
            coordinates: coords[coords.length - 1],
          },
        },
      ],
    }

    const existingSrc = map.getSource(TRACE_SOURCE_ID) as GeoJSONSource | undefined
    if (existingSrc) {
      existingSrc.setData(featureCollection)
    } else {
      map.addSource(TRACE_SOURCE_ID, {
        type: 'geojson',
        data: featureCollection,
      })

      map.addLayer({
        id: TRACE_CASING_ID,
        type: 'line',
        source: TRACE_SOURCE_ID,
        filter: ['==', ['get', 'kind'], 'track'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#ffffff',
          'line-width': 8,
          'line-opacity': 0.92,
        },
      })

      map.addLayer({
        id: TRACE_LINE_ID,
        type: 'line',
        source: TRACE_SOURCE_ID,
        filter: ['==', ['get', 'kind'], 'track'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#0284c7',
          'line-width': 4.8,
          'line-dasharray': [2.2, 1.3],
        },
      })

      map.addLayer({
        id: TRACE_POINTS_ID,
        type: 'circle',
        source: TRACE_SOURCE_ID,
        filter: ['in', ['get', 'kind'], ['literal', ['start', 'end']]],
        paint: {
          'circle-radius': 6.5,
          'circle-color': [
            'match',
            ['get', 'kind'],
            'start',
            '#176b55',
            '#dc2626',
          ],
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2.5,
        },
      })
    }

    if (fittedTripIdRef.current !== inspectedTrip.id) {
      fittedTripIdRef.current = inspectedTrip.id
      const bounds = new LngLatBounds()
      for (const pt of coords) {
        bounds.extend([pt[0], pt[1]])
      }
      map.fitBounds(bounds, {
        padding: { top: 80, right: 64, bottom: 90, left: 64 },
        maxZoom: 15.8,
        duration: 750,
      })
    }
  }, [inspectedTrip, isStyleReady, mapRef, styleRevision])

  useEffect(() => {
    const map = mapRef.current
    return () => {
      if (map) {
        cleanupTraceLayers(map)
      }
    }
  }, [mapRef])

  return null
}

