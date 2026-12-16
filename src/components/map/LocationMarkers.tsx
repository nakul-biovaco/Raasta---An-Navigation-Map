import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { LngLatBounds, Marker } from 'maplibre-gl'
import type { Map as MapLibreMap } from 'maplibre-gl'
import type { SelectedLocation } from '../../types/place'

interface LocationMarkersProps {
  mapRef: RefObject<MapLibreMap | null>
  styleRevision: number
  origin: SelectedLocation | null
  destination: SelectedLocation | null
}

function createPinElement(
  variant: 'origin' | 'destination',
  label: string,
  placeName: string,
): HTMLDivElement {
  const root = document.createElement('div')
  root.className = `raasta-route-marker is-${variant}`
  root.setAttribute('role', 'img')
  root.setAttribute(
    'aria-label',
    `${variant === 'origin' ? 'Starting point' : 'Destination'}: ${placeName}`,
  )
  root.title = `${variant === 'origin' ? 'Start' : 'Destination'}: ${placeName}`

  const pin = document.createElement('span')
  pin.className = 'raasta-route-marker-badge'
  pin.textContent = label

  const stem = document.createElement('span')
  stem.className = 'raasta-route-marker-tip'

  root.append(pin, stem)
  return root
}

function syncMarkerInstance(
  markerRef: RefObject<Marker | null>,
  map: MapLibreMap,
  location: SelectedLocation | null,
  variant: 'origin' | 'destination',
  badgeLetter: string,
): void {
  if (!location) {
    if (markerRef.current) {
      markerRef.current.remove()
      markerRef.current = null
    }
    return
  }

  const { longitude, latitude } = location.coordinates
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) {
    return
  }

  if (!markerRef.current) {
    const el = createPinElement(variant, badgeLetter, location.name)
    markerRef.current = new Marker({
      element: el,
      anchor: 'bottom',
    })
      .setLngLat([longitude, latitude])
      .addTo(map)
    return
  }

  markerRef.current.setLngLat([longitude, latitude])
  const el = markerRef.current.getElement()
  el.setAttribute(
    'aria-label',
    `${variant === 'origin' ? 'Starting point' : 'Destination'}: ${location.name}`,
  )
  el.title = `${variant === 'origin' ? 'Start' : 'Destination'}: ${location.name}`
  if (!el.isConnected) {
    markerRef.current.addTo(map)
  }
}

export function LocationMarkers({
  mapRef,
  styleRevision,
  origin,
  destination,
}: LocationMarkersProps) {
  const originMarkerRef = useRef<Marker | null>(null)
  const destinationMarkerRef = useRef<Marker | null>(null)
  const lastCameraKeyRef = useRef<string>('none|none')

  // Sync green origin & red destination markers onto existing MapLibre instance
  useEffect(() => {
    const map = mapRef.current
    if (!map) {
      return
    }

    syncMarkerInstance(originMarkerRef, map, origin, 'origin', 'A')
    syncMarkerInstance(
      destinationMarkerRef,
      map,
      destination,
      'destination',
      'B',
    )
  }, [destination, mapRef, origin, styleRevision])

  // Frame selected location(s) smoothly without reacting to styleRevision swaps
  useEffect(() => {
    const map = mapRef.current
    if (!map) {
      return
    }

    const originKey = origin
      ? `${origin.id}:${origin.coordinates.longitude.toFixed(5)},${origin.coordinates.latitude.toFixed(5)}`
      : 'none'
    const destKey = destination
      ? `${destination.id}:${destination.coordinates.longitude.toFixed(5)},${destination.coordinates.latitude.toFixed(5)}`
      : 'none'
    const cameraKey = `${originKey}|${destKey}`

    if (cameraKey === lastCameraKeyRef.current) {
      return
    }
    lastCameraKeyRef.current = cameraKey

    if (origin && destination) {
      const oLng = origin.coordinates.longitude
      const oLat = origin.coordinates.latitude
      const dLng = destination.coordinates.longitude
      const dLat = destination.coordinates.latitude

      const sameSpot =
        Math.abs(oLng - dLng) < 0.0012 && Math.abs(oLat - dLat) < 0.0012
      if (sameSpot) {
        map.flyTo({
          center: [(oLng + dLng) * 0.5, (oLat + dLat) * 0.5],
          zoom: 15,
          duration: 750,
          essential: true,
        })
        return
      }

      const bounds = new LngLatBounds()
      bounds.extend([oLng, oLat])
      bounds.extend([dLng, dLat])

      const isCompact =
        typeof window !== 'undefined' ? window.innerWidth < 768 : false
      map.fitBounds(bounds, {
        padding: isCompact
          ? { top: 82, right: 44, bottom: 90, left: 44 }
          : { top: 105, right: 120, bottom: 200, left: 220 },
        maxZoom: 14.8,
        duration: 800,
      })
      return
    }

    const single = origin ?? destination
    if (single) {
      map.flyTo({
        center: [single.coordinates.longitude, single.coordinates.latitude],
        zoom: Math.max(map.getZoom(), 14),
        duration: 720,
        essential: true,
      })
    }
  }, [destination, mapRef, origin])

  useEffect(() => {
    return () => {
      originMarkerRef.current?.remove()
      originMarkerRef.current = null
      destinationMarkerRef.current?.remove()
      destinationMarkerRef.current = null
    }
  }, [])

  return null
}
