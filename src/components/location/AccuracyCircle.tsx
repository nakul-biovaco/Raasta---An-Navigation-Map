import { useEffect } from 'react'
import type { RefObject } from 'react'
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl'
import { createAccuracyCircleCollection, EMPTY_ACCURACY_COLLECTION } from '../../services/geolocationService'
import { findLabelAnchorLayerId } from '../../config/mapLayers'
import type { GeolocationCoordinatesSnapshot } from '../../types/location'
import type { MapStyleId } from '../../types/map'

export const GPS_ACCURACY_SOURCE_ID = 'raasta-gps-accuracy-source'
export const GPS_ACCURACY_FILL_LAYER_ID = 'raasta-gps-accuracy-fill'
export const GPS_ACCURACY_OUTLINE_LAYER_ID = 'raasta-gps-accuracy-outline'

interface AccuracyCircleProps {
  mapRef: RefObject<MapLibreMap | null>
  isStyleReady: boolean
  styleRevision: number
  activeStyleId: MapStyleId
  position: GeolocationCoordinatesSnapshot | null
}

function getAccuracyColors(styleId: MapStyleId) {
  const isDarkOrSat = styleId === 'dark' || styleId === 'satellite'
  return {
    fillColor: isDarkOrSat ? '#60a5fa' : '#2563eb',
    fillOpacity: isDarkOrSat ? 0.2 : 0.14,
    lineColor: isDarkOrSat ? '#93c5fd' : '#1d4ed8',
    lineOpacity: isDarkOrSat ? 0.68 : 0.46,
  }
}

export function AccuracyCircle({
  mapRef,
  isStyleReady,
  styleRevision,
  activeStyleId,
  position,
}: AccuracyCircleProps) {
  useEffect(() => {
    const map = mapRef.current
    if (!map || !isStyleReady) {
      return
    }
    const style = map.getStyle()
    if (!style?.layers?.length) {
      return
    }

    const circleData =
      position && position.accuracy !== null && position.accuracy > 0
        ? createAccuracyCircleCollection(
            position.longitude,
            position.latitude,
            position.accuracy,
          )
        : EMPTY_ACCURACY_COLLECTION

    const hasCircle = circleData.features.length > 0
    const colors = getAccuracyColors(activeStyleId)

    const existingSource = map.getSource(GPS_ACCURACY_SOURCE_ID)
    if (!existingSource) {
      map.addSource(GPS_ACCURACY_SOURCE_ID, {
        type: 'geojson',
        data: circleData,
      })
    } else {
      ;(existingSource as GeoJSONSource).setData(circleData)
    }

    const beforeId = findLabelAnchorLayerId(map)

    if (!map.getLayer(GPS_ACCURACY_FILL_LAYER_ID)) {
      map.addLayer(
        {
          id: GPS_ACCURACY_FILL_LAYER_ID,
          type: 'fill',
          source: GPS_ACCURACY_SOURCE_ID,
          layout: {
            visibility: hasCircle ? 'visible' : 'none',
          },
          paint: {
            'fill-color': colors.fillColor,
            'fill-opacity': colors.fillOpacity,
          },
        },
        beforeId,
      )
    } else {
      map.setLayoutProperty(
        GPS_ACCURACY_FILL_LAYER_ID,
        'visibility',
        hasCircle ? 'visible' : 'none',
      )
      map.setPaintProperty(
        GPS_ACCURACY_FILL_LAYER_ID,
        'fill-color',
        colors.fillColor,
      )
      map.setPaintProperty(
        GPS_ACCURACY_FILL_LAYER_ID,
        'fill-opacity',
        colors.fillOpacity,
      )
    }

    if (!map.getLayer(GPS_ACCURACY_OUTLINE_LAYER_ID)) {
      map.addLayer(
        {
          id: GPS_ACCURACY_OUTLINE_LAYER_ID,
          type: 'line',
          source: GPS_ACCURACY_SOURCE_ID,
          layout: {
            visibility: hasCircle ? 'visible' : 'none',
          },
          paint: {
            'line-color': colors.lineColor,
            'line-opacity': colors.lineOpacity,
            'line-width': 1.6,
          },
        },
        beforeId,
      )
    } else {
      map.setLayoutProperty(
        GPS_ACCURACY_OUTLINE_LAYER_ID,
        'visibility',
        hasCircle ? 'visible' : 'none',
      )
      map.setPaintProperty(
        GPS_ACCURACY_OUTLINE_LAYER_ID,
        'line-color',
        colors.lineColor,
      )
      map.setPaintProperty(
        GPS_ACCURACY_OUTLINE_LAYER_ID,
        'line-opacity',
        colors.lineOpacity,
      )
    }
  }, [activeStyleId, isStyleReady, mapRef, position, styleRevision])

  useEffect(() => {
    const map = mapRef.current
    return () => {
      if (!map) return
      try {
        if (map.getLayer(GPS_ACCURACY_OUTLINE_LAYER_ID)) {
          map.removeLayer(GPS_ACCURACY_OUTLINE_LAYER_ID)
        }
        if (map.getLayer(GPS_ACCURACY_FILL_LAYER_ID)) {
          map.removeLayer(GPS_ACCURACY_FILL_LAYER_ID)
        }
        if (map.getSource(GPS_ACCURACY_SOURCE_ID)) {
          map.removeSource(GPS_ACCURACY_SOURCE_ID)
        }
      } catch {
        // Ignore teardown if map already disposed
      }
    }
  }, [mapRef])

  return null
}
