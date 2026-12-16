import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import {
  Map as MapLibreMap,
  NavigationControl,
  ScaleControl,
  setMaxParallelImageRequests,
  setWorkerUrl,
} from 'maplibre-gl'
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import type { ErrorEvent, IControl, StyleSpecification } from 'maplibre-gl'
import {
  INDIA_INITIAL_VIEW,
  INDIA_PITCH_LIMITS,
  INDIA_ZOOM_LIMITS,
  MAP_STYLE_URL,
} from '../config/mapConfig'
import { DEFAULT_MAP_STYLE_ID, getMapStyleById } from '../config/mapStyles'
import { ensureSatelliteProtocolRegistered } from '../services/satelliteTileProtocol'
import type { MapStyleId, MapViewState } from '../types/map'

export type MapStatus = 'loading' | 'ready' | 'error'

export interface MapCameraActions {
  zoomIn: () => void
  zoomOut: () => void
  rotateBy: (deltaDegrees: number) => void
  resetNorth: () => void
  pitchBy: (deltaDegrees: number) => void
  setPitch: (targetPitch: number) => void
  setImmediatePitch: (targetPitch: number) => void
  setCameraMode: (pitch: number, bearing?: number) => void
  resetIndiaView: () => void
}

export interface UseMapLibreMapResult {
  mapRef: RefObject<MapLibreMap | null>
  containerRef: RefObject<HTMLDivElement | null>
  controlsMountEl: HTMLDivElement | null
  bottomLeftMountEl: HTMLDivElement | null
  status: MapStatus
  errorMessage: string | null
  styleError: string | null
  activeStyleId: MapStyleId
  isStyleSwitching: boolean
  isStyleReady: boolean
  styleRevision: number
  viewState: MapViewState
  actions: MapCameraActions
  selectStyle: (styleId: MapStyleId) => void
  clearStyleError: () => void
  retry: () => void
}

class PortalMountControl implements IControl {
  private readonly container: HTMLDivElement

  constructor(container: HTMLDivElement) {
    this.container = container
  }

  onAdd(): HTMLElement {
    return this.container
  }

  onRemove(): void {
    this.container.remove()
  }
}

const SAFE_MAPLIBRE_MAX_PITCH = 179.5

function clampPitch(value: number): number {
  return Math.min(
    SAFE_MAPLIBRE_MAX_PITCH,
    Math.max(INDIA_PITCH_LIMITS.minPitch, value),
  )
}

function syncCenterElevationForPitch(map: MapLibreMap, targetPitch: number): number {
  const safePitch = clampPitch(targetPitch)
  if (safePitch > 90) {
    map.setCenterClampedToGround(false)
    const center = map.getCenter()
    const groundEl = map.getTerrain()
      ? (map.queryTerrainElevation(center) ?? 0)
      : 0
    const containerH = map.getContainer().clientHeight || 800
    const metersPerPx =
      (40075016.686 * Math.max(0.2, Math.cos((center.lat * Math.PI) / 180))) /
      (512 * Math.pow(2, map.getZoom()))
    const camDistM = Math.max(180, containerH * 1.55 * metersPerPx)
    const requiredPivotEl =
      groundEl + camDistM * (-Math.cos((safePitch * Math.PI) / 180)) + 160
    map.jumpTo({ elevation: requiredPivotEl })
    return safePitch
  }

  map.setCenterClampedToGround(true)
  if (!map.getTerrain() && map.getCenterElevation() > 0) {
    map.jumpTo({ elevation: 0 })
  }
  return safePitch
}

function normalizeBearing(bearing: number): number {
  const normalized = ((bearing + 180) % 360 + 360) % 360 - 180
  return Math.abs(normalized) < 0.05 ? 0 : normalized
}

function readMapViewState(map: MapLibreMap): MapViewState {
  const center = map.getCenter()
  return {
    lng: center.lng,
    lat: center.lat,
    zoom: map.getZoom(),
    bearing: normalizeBearing(map.getBearing()),
    pitch: map.getPitch(),
  }
}

function createPortalMountElement(className: string): HTMLDivElement | null {
  if (typeof document === 'undefined') {
    return null
  }
  const el = document.createElement('div')
  el.className = className
  return el
}

export function useMapLibreMap(): UseMapLibreMapResult {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const activeStyleIdRef = useRef<MapStyleId>(DEFAULT_MAP_STYLE_ID)
  const activeStyleSourceRef = useRef<string | StyleSpecification>(MAP_STYLE_URL)
  const isStyleSwitchingRef = useRef(false)
  const pendingCameraRef = useRef<MapViewState | null>(null)

  const [controlsMountEl] = useState<HTMLDivElement | null>(() =>
    createPortalMountElement('maplibregl-ctrl raasta-ctrl-portal'),
  )
  const [bottomLeftMountEl] = useState<HTMLDivElement | null>(() =>
    createPortalMountElement('maplibregl-ctrl raasta-bottom-left-portal'),
  )
  const [status, setStatus] = useState<MapStatus>('loading')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [styleError, setStyleError] = useState<string | null>(null)
  const [activeStyleId, setActiveStyleId] =
    useState<MapStyleId>(DEFAULT_MAP_STYLE_ID)
  const [isStyleSwitching, setIsStyleSwitching] = useState(false)
  const [isStyleReady, setIsStyleReady] = useState(false)
  const [styleRevision, setStyleRevision] = useState(0)
  const [viewState, setViewState] = useState<MapViewState>(INDIA_INITIAL_VIEW)
  const [initAttempt, setInitAttempt] = useState(0)

  const clearStyleError = useCallback(() => {
    setStyleError(null)
  }, [])

  const retry = useCallback(() => {
    setErrorMessage(null)
    setStyleError(null)
    setStatus('loading')
    setInitAttempt((prev) => prev + 1)
  }, [])

  useEffect(() => {
    const container = containerRef.current
    if (!container) {
      return
    }

    let isDisposed = false
    let hasLoaded = false
    let rafId: number | null = null
    let mapInstance: MapLibreMap | null = null
    let resizeObserver: ResizeObserver | null = null

    try {
      setWorkerUrl(maplibreWorkerUrl)
      setMaxParallelImageRequests(12)
      ensureSatelliteProtocolRegistered()

      mapInstance = new MapLibreMap({
        container,
        style: activeStyleSourceRef.current,
        center: [INDIA_INITIAL_VIEW.lng, INDIA_INITIAL_VIEW.lat],
        zoom: INDIA_INITIAL_VIEW.zoom,
        bearing: INDIA_INITIAL_VIEW.bearing,
        pitch: INDIA_INITIAL_VIEW.pitch,
        minZoom: INDIA_ZOOM_LIMITS.minZoom,
        maxZoom: INDIA_ZOOM_LIMITS.maxZoom,
        maxPitch: INDIA_PITCH_LIMITS.maxPitch,
        pixelRatio:
          typeof window !== 'undefined'
            ? Math.min(window.devicePixelRatio || 1, 2.0)
            : 1,
        maxTileCacheSize: 900,
        refreshExpiredTiles: false,
        fadeDuration: 0,
        attributionControl: false,
      })

      mapRef.current = mapInstance

      // MapLibre prepends bottom-positioned controls, so add from bottommost to topmost.
      const navigationControl = new NavigationControl({
        showCompass: true,
        showZoom: true,
        visualizePitch: true,
      })
      mapInstance.addControl(navigationControl, 'bottom-right')

      if (controlsMountEl) {
        const portalControl = new PortalMountControl(controlsMountEl)
        mapInstance.addControl(portalControl, 'bottom-right')
      }

      const scaleControl = new ScaleControl({
        maxWidth: 112,
        unit: 'metric',
      })
      mapInstance.addControl(scaleControl, 'bottom-left')

      if (bottomLeftMountEl) {
        const bottomLeftPortal = new PortalMountControl(bottomLeftMountEl)
        mapInstance.addControl(bottomLeftPortal, 'bottom-left')
      }

      let lastSyncTimeMs = 0
      const syncViewState = (forceImmediate = false, isAutoCamera = false) => {
        if (isDisposed || !mapInstance) {
          return
        }
        const nowMs = performance.now()
        // Programmatic animated follow camera moves throttle React viewState updates to ~2.4Hz to eliminate UI lag
        const minGapMs = isAutoCamera ? 420 : 120
        if (!forceImmediate && nowMs - lastSyncTimeMs < minGapMs) {
          return
        }
        if (rafId !== null) {
          return
        }
        rafId = window.requestAnimationFrame(() => {
          rafId = null
          if (!isDisposed && mapInstance) {
            lastSyncTimeMs = performance.now()
            setViewState(readMapViewState(mapInstance))
          }
        })
      }

      const handleContinuousMove = (event: unknown) =>
        syncViewState(
          false,
          Boolean(
            typeof event === 'object' &&
              event !== null &&
              'raastaCamera' in event &&
              (event as { raastaCamera?: boolean }).raastaCamera,
          ),
        )
      const handleMoveEnd = () => syncViewState(true, false)

      const handleStyleLoad = () => {
        if (isDisposed || !mapInstance) {
          return
        }

        if (pendingCameraRef.current) {
          const cam = pendingCameraRef.current
          pendingCameraRef.current = null
          mapInstance.jumpTo({
            center: [cam.lng, cam.lat],
            zoom: cam.zoom,
            bearing: cam.bearing,
            pitch: cam.pitch,
          })
        }

        isStyleSwitchingRef.current = false
        setIsStyleSwitching(false)
        setIsStyleReady(true)
        setStyleError(null)
        setStyleRevision((prev) => prev + 1)
        setViewState(readMapViewState(mapInstance))
      }

      const handleLoad = () => {
        if (isDisposed) {
          return
        }
        hasLoaded = true
        setStatus('ready')
        setIsStyleReady(true)
        if (mapInstance) {
          setViewState(readMapViewState(mapInstance))
        }
      }

      const handleError = (event: ErrorEvent) => {
        if (isDisposed) {
          return
        }
        const message =
          event.error?.message || 'Unable to load map tiles or style resources.'

        if (!hasLoaded && !mapInstance?.isStyleLoaded()) {
          setStatus('error')
          setErrorMessage(message)
          return
        }

        if (isStyleSwitchingRef.current && !mapInstance?.isStyleLoaded()) {
          isStyleSwitchingRef.current = false
          setIsStyleSwitching(false)
          setStyleError(`Could not switch map style: ${message}`)
          return
        }

        console.warn('MapLibre non-fatal map error:', message)
      }

      mapInstance.on('style.load', handleStyleLoad)
      mapInstance.on('load', handleLoad)
      mapInstance.on('error', handleError)
      mapInstance.on('move', handleContinuousMove)
      mapInstance.on('rotate', handleContinuousMove)
      mapInstance.on('pitch', handleContinuousMove)
      mapInstance.on('moveend', handleMoveEnd)
      mapInstance.on('rotateend', handleMoveEnd)
      mapInstance.on('pitchend', handleMoveEnd)

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          if (!isDisposed) {
            mapInstance?.resize()
          }
        })
        resizeObserver.observe(container)
      }
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'WebGL could not be initialized for the interactive map.'
      queueMicrotask(() => {
        if (!isDisposed) {
          setStatus('error')
          setErrorMessage(message)
        }
      })
    }

    return () => {
      isDisposed = true
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
      }
      resizeObserver?.disconnect()
      if (mapInstance) {
        mapInstance.remove()
      }
      mapRef.current = null
    }
  }, [bottomLeftMountEl, controlsMountEl, initAttempt])

  const selectStyle = useCallback((styleId: MapStyleId) => {
    const map = mapRef.current
    const option = getMapStyleById(styleId)

    if (!map || !option.isAvailable || !option.styleSource) {
      return
    }

    if (activeStyleIdRef.current === styleId && !isStyleSwitchingRef.current) {
      return
    }

    const previousSource = activeStyleSourceRef.current
    const nextSource = option.styleSource
    activeStyleIdRef.current = styleId
    activeStyleSourceRef.current = nextSource
    setActiveStyleId(styleId)
    setStyleError(null)

    if (
      typeof previousSource === 'string' &&
      typeof nextSource === 'string' &&
      previousSource === nextSource &&
      map.isStyleLoaded()
    ) {
      setStyleRevision((prev) => prev + 1)
      return
    }

    pendingCameraRef.current = readMapViewState(map)
    if (map.getTerrain()) {
      map.setTerrain(null)
    }

    isStyleSwitchingRef.current = true
    setIsStyleSwitching(true)
    setIsStyleReady(false)
    map.setStyle(nextSource, { diff: false })
  }, [])

  const actions = useMemo<MapCameraActions>(
    () => ({
      zoomIn: () => {
        mapRef.current?.zoomIn({ duration: 240 })
      },
      zoomOut: () => {
        mapRef.current?.zoomOut({ duration: 240 })
      },
      rotateBy: (deltaDegrees: number) => {
        const map = mapRef.current
        if (!map) return
        map.easeTo({
          bearing: map.getBearing() + deltaDegrees,
          duration: 240,
        })
      },
      resetNorth: () => {
        mapRef.current?.resetNorth({ duration: 300 })
      },
      pitchBy: (deltaDegrees: number) => {
        const map = mapRef.current
        if (!map) return
        const target = syncCenterElevationForPitch(
          map,
          map.getPitch() + deltaDegrees,
        )
        map.easeTo({
          pitch: target,
          duration: 240,
        })
      },
      setPitch: (targetPitch: number) => {
        const map = mapRef.current
        if (!map) return
        const target = syncCenterElevationForPitch(map, targetPitch)
        map.easeTo({
          pitch: target,
          duration: 350,
        })
      },
      setImmediatePitch: (targetPitch: number) => {
        const map = mapRef.current
        if (!map) return
        const target = syncCenterElevationForPitch(map, targetPitch)
        map.setPitch(target)
      },
      setCameraMode: (pitch: number, bearing?: number) => {
        const map = mapRef.current
        if (!map) return
        const target = syncCenterElevationForPitch(map, pitch)
        map.easeTo({
          pitch: target,
          ...(bearing !== undefined ? { bearing } : {}),
          duration: 500,
        })
      },
      resetIndiaView: () => {
        const map = mapRef.current
        if (!map) return

        map.setCenterClampedToGround(true)
        if (map.getCenterElevation() > 0) {
          map.jumpTo({ elevation: 0 })
        }

        const defaultOption = getMapStyleById(DEFAULT_MAP_STYLE_ID)
        const needsStyleSwitch =
          defaultOption.styleSource &&
          activeStyleSourceRef.current !== defaultOption.styleSource

        activeStyleIdRef.current = DEFAULT_MAP_STYLE_ID
        if (defaultOption.styleSource) {
          activeStyleSourceRef.current = defaultOption.styleSource
        }
        setActiveStyleId(DEFAULT_MAP_STYLE_ID)
        setStyleError(null)

        if (needsStyleSwitch && defaultOption.styleSource) {
          pendingCameraRef.current = INDIA_INITIAL_VIEW
          if (map.getTerrain()) {
            map.setTerrain(null)
          }
          isStyleSwitchingRef.current = true
          setIsStyleSwitching(true)
          setIsStyleReady(false)
          map.setStyle(defaultOption.styleSource, { diff: false })
          return
        }

        map.flyTo({
          center: [INDIA_INITIAL_VIEW.lng, INDIA_INITIAL_VIEW.lat],
          zoom: INDIA_INITIAL_VIEW.zoom,
          bearing: INDIA_INITIAL_VIEW.bearing,
          pitch: INDIA_INITIAL_VIEW.pitch,
          duration: 700,
        })
        setStyleRevision((prev) => prev + 1)
      },
    }),
    [],
  )

  return {
    mapRef,
    containerRef,
    controlsMountEl,
    bottomLeftMountEl,
    status,
    errorMessage,
    styleError,
    activeStyleId,
    isStyleSwitching,
    isStyleReady,
    styleRevision,
    viewState,
    actions,
    selectStyle,
    clearStyleError,
    retry,
  }
}
