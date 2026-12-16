import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { LngLatBounds } from 'maplibre-gl'
import type {
  GeoJSONSource,
  MapLayerMouseEvent,
  Map as MapLibreMap,
} from 'maplibre-gl'
import type { RoadsidePoiItem } from '@raasta/shared-types'

interface RoadsidePoiLayerProps {
  mapRef: RefObject<MapLibreMap | null>
  isStyleReady: boolean
  styleRevision: number
  pois: RoadsidePoiItem[]
  selectedPoiId: string | null
  onSelectPoi: (poi: RoadsidePoiItem) => void
}

const POI_SOURCE_ID = 'raasta-roadside-poi-src'
const POI_HALO_LAYER_ID = 'raasta-roadside-poi-halo'
const POI_CIRCLE_LAYER_ID = 'raasta-roadside-poi-circle'
const POI_GLYPH_LAYER_ID = 'raasta-roadside-poi-glyph'
const POI_LABEL_LAYER_ID = 'raasta-roadside-poi-label'

function removePoiLayers(map: MapLibreMap): void {
  try {
    if (!map.getStyle()) return
    for (const id of [
      POI_LABEL_LAYER_ID,
      POI_GLYPH_LAYER_ID,
      POI_CIRCLE_LAYER_ID,
      POI_HALO_LAYER_ID,
    ]) {
      if (map.getLayer(id)) map.removeLayer(id)
    }
    if (map.getSource(POI_SOURCE_ID)) {
      map.removeSource(POI_SOURCE_ID)
    }
  } catch {
    // Style may be mid-swap
  }
}

function formatShortDistance(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`
  return `${Math.max(50, Math.round(meters / 50) * 50)} m`
}

export function RoadsidePoiLayer({
  mapRef,
  isStyleReady,
  styleRevision,
  pois,
  selectedPoiId,
  onSelectPoi,
}: RoadsidePoiLayerProps) {
  const poisRef = useRef<RoadsidePoiItem[]>(pois)
  const onSelectRef = useRef(onSelectPoi)
  const fittedSigRef = useRef<string>('')

  useEffect(() => {
    poisRef.current = pois
  }, [pois])

  useEffect(() => {
    onSelectRef.current = onSelectPoi
  }, [onSelectPoi])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !isStyleReady) return

    if (pois.length === 0) {
      fittedSigRef.current = ''
      removePoiLayers(map)
      return
    }

    const features: GeoJSON.Feature[] = pois.map((poi) => ({
      type: 'Feature',
      properties: {
        id: poi.id,
        category: poi.category,
        glyph: poi.category === 'fuel' ? '⛽' : 'H',
        label: `${poi.name} · ${formatShortDistance(poi.distanceFromCurrentMeters)}`,
        isSelected: poi.id === selectedPoiId ? 1 : 0,
      },
      geometry: {
        type: 'Point',
        coordinates: [poi.longitude, poi.latitude],
      },
    }))

    const collection: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features,
    }

    const existing = map.getSource(POI_SOURCE_ID) as GeoJSONSource | undefined
    if (existing) {
      existing.setData(collection)
    } else {
      map.addSource(POI_SOURCE_ID, {
        type: 'geojson',
        data: collection,
      })

      map.addLayer({
        id: POI_HALO_LAYER_ID,
        type: 'circle',
        source: POI_SOURCE_ID,
        filter: ['==', ['get', 'isSelected'], 1],
        paint: {
          'circle-radius': 20,
          'circle-color': [
            'match',
            ['get', 'category'],
            'fuel',
            'rgba(245, 158, 11, 0.28)',
            'rgba(220, 38, 38, 0.28)',
          ],
          'circle-stroke-color': [
            'match',
            ['get', 'category'],
            'fuel',
            '#d97706',
            '#dc2626',
          ],
          'circle-stroke-width': 2,
        },
      })

      map.addLayer({
        id: POI_CIRCLE_LAYER_ID,
        type: 'circle',
        source: POI_SOURCE_ID,
        paint: {
          'circle-radius': ['case', ['==', ['get', 'isSelected'], 1], 13, 10.5],
          'circle-color': [
            'match',
            ['get', 'category'],
            'fuel',
            '#ea580c',
            '#dc2626',
          ],
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2.5,
        },
      })

      map.addLayer({
        id: POI_GLYPH_LAYER_ID,
        type: 'symbol',
        source: POI_SOURCE_ID,
        layout: {
          'text-field': ['get', 'glyph'],
          'text-size': 11,
          'text-allow-overlap': true,
        },
        paint: {
          'text-color': '#ffffff',
        },
      })

      map.addLayer({
        id: POI_LABEL_LAYER_ID,
        type: 'symbol',
        source: POI_SOURCE_ID,
        minzoom: 11,
        layout: {
          'text-field': ['get', 'label'],
          'text-font': ['Noto Sans Bold'],
          'text-size': 11,
          'text-offset': [0, 1.45],
          'text-anchor': 'top',
          'text-optional': true,
        },
        paint: {
          'text-color': '#142a24',
          'text-halo-color': '#ffffff',
          'text-halo-width': 1.8,
        },
      })
    }

    const sig = pois.slice(0, 3).map((p) => p.id).join('|')
    if (sig && fittedSigRef.current !== sig) {
      fittedSigRef.current = sig
      const bounds = new LngLatBounds()
      for (const p of pois.slice(0, 4)) {
        bounds.extend([p.longitude, p.latitude])
      }
      map.fitBounds(bounds, {
        padding: { top: 96, right: 70, bottom: 185, left: 70 },
        maxZoom: 15.6,
        duration: 650,
      })
    }

    const handleClick = (event: MapLayerMouseEvent) => {
      const feature = event.features?.[0]
      const clickedId = feature?.properties?.id
      if (typeof clickedId !== 'string') return
      const match = poisRef.current.find((item) => item.id === clickedId)
      if (match) onSelectRef.current(match)
    }

    map.on('click', POI_CIRCLE_LAYER_ID, handleClick)
    return () => {
      map.off('click', POI_CIRCLE_LAYER_ID, handleClick)
    }
  }, [isStyleReady, mapRef, pois, selectedPoiId, styleRevision])

  useEffect(() => {
    const map = mapRef.current
    return () => {
      if (map) removePoiLayers(map)
    }
  }, [mapRef])

  return null
}
