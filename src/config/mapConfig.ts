import type { MapViewState } from '../types/map'
import { DEFAULT_MAP_STYLE_ID, getMapStyleById } from './mapStyles'

export type { MapViewState }

const defaultStyleOption = getMapStyleById(DEFAULT_MAP_STYLE_ID)

export const MAP_STYLE_URL =
  typeof defaultStyleOption.styleSource === 'string'
    ? defaultStyleOption.styleSource
    : 'https://tiles.openfreemap.org/styles/liberty'

export const INDIA_INITIAL_VIEW: MapViewState = {
  lng: 78.9629,
  lat: 22.5937,
  zoom: 4.25,
  bearing: 0,
  pitch: 0,
}

export const INDIA_ZOOM_LIMITS = {
  minZoom: 3.5,
  maxZoom: 21.5,
} as const

export const INDIA_PITCH_LIMITS = {
  minPitch: 0,
  maxPitch: 180,
  presetTiltPitch: 60,
} as const

export const SCALE_3D_LIMITS = {
  minScale: 0,
  maxScale: 100,
  defaultBuildingScale: 1.0,
  defaultBuildingOpacity: 0.9,
  defaultTerrainScale: 2.5,
  defaultEnvironmentScale: 1.0,
} as const

export const MAP_CONTROL_STEPS = {
  bearingStepDeg: 15,
  pitchStepDeg: 15,
} as const

export const INDIA_PREVIEW_BOUNDS = {
  minLng: 68.1,
  maxLng: 97.4,
  minLat: 6.7,
  maxLat: 37.1,
} as const

/**
 * Simplified mainland silhouette of India mapped into a 100x110 SVG viewBox
 * matching INDIA_PREVIEW_BOUNDS so live camera coordinates track accurately.
 */
export const INDIA_OUTLINE_SVG_PATH =
  'M 26.1 6.6 L 34.5 7.9 L 37.2 11.2 L 40.5 16.6 L 38.7 24.4 L 44.4 28.2 L 42.0 32.4 L 53.2 37.6 L 66.1 35.7 L 68.5 37.9 L 76.6 36.0 L 85.3 31.8 L 93.7 35.0 L 87.4 39.2 L 85.6 46.9 L 81.7 54.4 L 78.4 48.9 L 77.8 44.7 L 71.2 41.1 L 67.0 44.0 L 68.5 55.3 L 62.2 58.5 L 56.5 64.0 L 48.6 71.1 L 42.6 83.4 L 41.1 92.4 L 36.0 97.2 L 34.4 99.6 L 30.3 93.7 L 26.1 84.0 L 23.1 75.6 L 20.1 64.3 L 19.8 57.3 L 15.0 58.9 L 8.7 53.7 L 6.3 49.5 L 14.4 46.6 L 13.2 38.6 L 20.4 31.1 L 25.5 23.7 L 23.1 14.7 L 24.3 10.2 Z'

export function projectToIndiaPreview(lng: number, lat: number): {
  x: number
  y: number
  isWithinIndiaBounds: boolean
} {
  const { minLng, maxLng, minLat, maxLat } = INDIA_PREVIEW_BOUNDS
  const isWithinIndiaBounds =
    lng >= minLng && lng <= maxLng && lat >= minLat && lat <= maxLat

  const rawX = 6 + ((lng - minLng) / (maxLng - minLng)) * 88
  const rawY = 104 - ((lat - minLat) / (maxLat - minLat)) * 98

  return {
    x: Math.min(95, Math.max(5, rawX)),
    y: Math.min(105, Math.max(5, rawY)),
    isWithinIndiaBounds,
  }
}
