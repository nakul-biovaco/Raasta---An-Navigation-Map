import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl'
import type { CorridorTrafficResponse } from '@raasta/shared-types'

interface TrafficCorridorLayerProps {
  mapRef: RefObject<MapLibreMap | null>
  isStyleReady: boolean
  styleRevision: number
  traffic: CorridorTrafficResponse | null
  enabled: boolean
  is3DMode: boolean
  isVehicleMoving: boolean
}

const TRAFFIC_SOURCE_ID = 'raasta-traffic-corridor-src'
const TRAFFIC_BEACON_SOURCE_ID = 'raasta-traffic-beacons-src'
const TRAFFIC_CASING_LAYER_ID = 'raasta-traffic-corridor-casing'
const TRAFFIC_LINE_LAYER_ID = 'raasta-traffic-corridor-line'
const TRAFFIC_FLOW_LAYER_ID = 'raasta-traffic-corridor-flow'
const TRAFFIC_BEACON_3D_LAYER_ID = 'raasta-traffic-beacons-3d'

const FLOW_DASH_FRAMES: number[][] = [
  [0, 3.2, 2.0, 0.8],
  [0.8, 3.2, 2.0, 0],
  [1.6, 2.4, 2.0, 0],
  [2.4, 1.6, 2.0, 0],
]

function removeTrafficLayers(map: MapLibreMap): void {
  try {
    if (!map.getStyle()) return
    for (const id of [
      TRAFFIC_BEACON_3D_LAYER_ID,
      TRAFFIC_FLOW_LAYER_ID,
      TRAFFIC_LINE_LAYER_ID,
      TRAFFIC_CASING_LAYER_ID,
    ]) {
      if (map.getLayer(id)) map.removeLayer(id)
    }
    for (const src of [TRAFFIC_BEACON_SOURCE_ID, TRAFFIC_SOURCE_ID]) {
      if (map.getSource(src)) map.removeSource(src)
    }
  } catch {
    // Ignore mid-teardown MapLibre errors
  }
}

function buildOffsetSquarePolygon(
  lng: number,
  lat: number,
  radiusMeters: number,
): [number, number][][] {
  const latOffset = radiusMeters / 111132.92
  const lngOffset =
    radiusMeters / Math.max(1000, 111412.84 * Math.cos((lat * Math.PI) / 180))
  return [
    [
      [lng - lngOffset, lat - latOffset],
      [lng + lngOffset, lat - latOffset],
      [lng + lngOffset, lat + latOffset],
      [lng - lngOffset, lat + latOffset],
      [lng - lngOffset, lat - latOffset],
    ],
  ]
}

export function TrafficCorridorLayer({
  mapRef,
  isStyleReady,
  styleRevision,
  traffic,
  enabled,
  is3DMode,
  isVehicleMoving,
}: TrafficCorridorLayerProps) {
  const stepIdxRef = useRef(0)

  useEffect(() => {
    const map = mapRef.current
    if (!map || !isStyleReady) return

    if (!enabled || !traffic || traffic.segments.length === 0) {
      removeTrafficLayers(map)
      return
    }

    const lineFeatures: GeoJSON.Feature[] = traffic.segments.map((seg, idx) => ({
      type: 'Feature',
      properties: {
        idx,
        level: seg.congestionLevel,
        pct: seg.congestionPercent,
        speed: seg.currentSpeedKmh,
      },
      geometry: {
        type: 'LineString',
        coordinates: seg.coordinates,
      },
    }))

    // Render subtle 3D roadside traffic beacon prisms at moderate/heavy bottlenecks
    const beaconFeatures: GeoJSON.Feature[] = []
    for (let i = 0; i < traffic.segments.length; i++) {
      const seg = traffic.segments[i]!
      if (seg.congestionLevel === 'free' || seg.coordinates.length < 2) continue
      const mid = seg.coordinates[Math.floor(seg.coordinates.length * 0.5)]!
      // Shift beacon cleanly off the lane edge (~14m northeast) so it never collides with 3D Vehicle
      const beaconLng = mid[0] + 0.00014
      const beaconLat = mid[1] + 0.00012
      const heightM =
        seg.congestionLevel === 'severe'
          ? 28
          : seg.congestionLevel === 'heavy'
            ? 20
            : 13
      beaconFeatures.push({
        type: 'Feature',
        properties: {
          level: seg.congestionLevel,
          height: heightM,
        },
        geometry: {
          type: 'Polygon',
          coordinates: buildOffsetSquarePolygon(beaconLng, beaconLat, 4.5),
        },
      })
    }

    const lineCollection: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: lineFeatures,
    }
    const beaconCollection: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: beaconFeatures,
    }

    const existingLineSrc = map.getSource(TRAFFIC_SOURCE_ID) as
      | GeoJSONSource
      | undefined
    if (existingLineSrc) {
      existingLineSrc.setData(lineCollection)
    } else {
      map.addSource(TRAFFIC_SOURCE_ID, {
        type: 'geojson',
        data: lineCollection,
      })

      const beforeId = map.getLayer('raasta-3d-vehicle-layer')
        ? 'raasta-3d-vehicle-layer'
        : undefined

      map.addLayer(
        {
          id: TRAFFIC_CASING_LAYER_ID,
          type: 'line',
          source: TRAFFIC_SOURCE_ID,
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': 'rgba(15, 23, 42, 0.36)',
            'line-width': ['interpolate', ['linear'], ['zoom'], 6, 4, 14, 9, 17, 13],
            'line-opacity': 0.72,
          },
        },
        beforeId,
      )

      map.addLayer(
        {
          id: TRAFFIC_LINE_LAYER_ID,
          type: 'line',
          source: TRAFFIC_SOURCE_ID,
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': [
              'match',
              ['get', 'level'],
              'severe',
              '#dc2626',
              'heavy',
              '#ea580c',
              'moderate',
              '#f59e0b',
              '#16a34a',
            ],
            'line-width': ['interpolate', ['linear'], ['zoom'], 6, 2.5, 14, 5.5, 17, 8.2],
            'line-opacity': 0.94,
          },
        },
        beforeId,
      )

      map.addLayer(
        {
          id: TRAFFIC_FLOW_LAYER_ID,
          type: 'line',
          source: TRAFFIC_SOURCE_ID,
          layout: { 'line-cap': 'butt', 'line-join': 'round' },
          paint: {
            'line-color': '#ffffff',
            'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1, 14, 2, 17, 2.8],
            'line-opacity': 0.68,
            'line-dasharray': FLOW_DASH_FRAMES[0],
          },
        },
        beforeId,
      )
    }

    const existingBeaconSrc = map.getSource(TRAFFIC_BEACON_SOURCE_ID) as
      | GeoJSONSource
      | undefined
    if (existingBeaconSrc) {
      existingBeaconSrc.setData(beaconCollection)
    } else {
      map.addSource(TRAFFIC_BEACON_SOURCE_ID, {
        type: 'geojson',
        data: beaconCollection,
      })

      map.addLayer({
        id: TRAFFIC_BEACON_3D_LAYER_ID,
        type: 'fill-extrusion',
        source: TRAFFIC_BEACON_SOURCE_ID,
        minzoom: 13.2,
        layout: {
          visibility: is3DMode ? 'visible' : 'none',
        },
        paint: {
          'fill-extrusion-color': [
            'match',
            ['get', 'level'],
            'severe',
            '#ef4444',
            'heavy',
            '#f97316',
            '#f59e0b',
          ],
          'fill-extrusion-height': ['get', 'height'],
          'fill-extrusion-base': 1,
          'fill-extrusion-opacity': 0.84,
        },
      })
    }

    if (map.getLayer(TRAFFIC_BEACON_3D_LAYER_ID)) {
      map.setLayoutProperty(
        TRAFFIC_BEACON_3D_LAYER_ID,
        'visibility',
        is3DMode ? 'visible' : 'none',
      )
    }
  }, [enabled, is3DMode, isStyleReady, mapRef, styleRevision, traffic])

  // Low-power stepped animation for traffic flow dashes ONLY while riding/moving
  useEffect(() => {
    const map = mapRef.current
    if (!map || !isStyleReady || !enabled || !traffic || !isVehicleMoving) {
      return
    }

    const intervalId = window.setInterval(() => {
      if (!map.getLayer(TRAFFIC_FLOW_LAYER_ID)) return
      stepIdxRef.current = (stepIdxRef.current + 1) % FLOW_DASH_FRAMES.length
      try {
        map.setPaintProperty(
          TRAFFIC_FLOW_LAYER_ID,
          'line-dasharray',
          FLOW_DASH_FRAMES[stepIdxRef.current],
        )
      } catch {
        // Ignore mid-style reload
      }
    }, 240)

    return () => {
      window.clearInterval(intervalId)
    }
  }, [enabled, isStyleReady, isVehicleMoving, mapRef, traffic])

  useEffect(() => {
    const map = mapRef.current
    return () => {
      if (map) {
        removeTrafficLayers(map)
      }
    }
  }, [mapRef])

  return null
}
