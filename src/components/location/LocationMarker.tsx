import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { Marker } from 'maplibre-gl'
import type { Map as MapLibreMap } from 'maplibre-gl'
import type { GeolocationCoordinatesSnapshot } from '../../types/location'

interface LocationMarkerProps {
  mapRef: RefObject<MapLibreMap | null>
  styleRevision: number
  position: GeolocationCoordinatesSnapshot | null
  bearing: number
  hidden?: boolean
}

function createMarkerElements(): {
  root: HTMLDivElement
  headingArrow: HTMLDivElement
} {
  const root = document.createElement('div')
  root.className = 'raasta-gps-marker'
  root.setAttribute('role', 'img')
  root.setAttribute('aria-label', 'Current GPS location')

  const pulse = document.createElement('span')
  pulse.className = 'raasta-gps-pulse'

  const headingArrow = document.createElement('div')
  headingArrow.className = 'raasta-gps-heading'
  headingArrow.style.display = 'none'

  const dot = document.createElement('span')
  dot.className = 'raasta-gps-dot'

  root.append(pulse, headingArrow, dot)
  return { root, headingArrow }
}

export function LocationMarker({
  mapRef,
  styleRevision,
  position,
  bearing,
  hidden = false,
}: LocationMarkerProps) {
  const markerRef = useRef<Marker | null>(null)
  const headingElRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const map = mapRef.current
    if (!map) {
      return
    }

    if (!position || hidden) {
      if (markerRef.current) {
        markerRef.current.remove()
        markerRef.current = null
        headingElRef.current = null
      }
      return
    }

    if (!markerRef.current) {
      const { root, headingArrow } = createMarkerElements()
      headingElRef.current = headingArrow
      markerRef.current = new Marker({
        element: root,
        anchor: 'center',
      })
        .setLngLat([position.longitude, position.latitude])
        .addTo(map)
    } else {
      markerRef.current.setLngLat([position.longitude, position.latitude])
      // Re-attach cleanly in case MapLibre cleared DOM overlays during style swaps
      if (!markerRef.current.getElement().isConnected) {
        markerRef.current.addTo(map)
      }
    }

    if (headingElRef.current) {
      if (position.heading !== null) {
        const relativeDeg = position.heading - bearing
        headingElRef.current.style.display = 'block'
        headingElRef.current.style.transform = `rotate(${relativeDeg.toFixed(1)}deg)`
      } else {
        headingElRef.current.style.display = 'none'
      }
    }
  }, [bearing, hidden, mapRef, position, styleRevision])

  useEffect(() => {
    return () => {
      if (markerRef.current) {
        markerRef.current.remove()
        markerRef.current = null
        headingElRef.current = null
      }
    }
  }, [])

  return null
}
