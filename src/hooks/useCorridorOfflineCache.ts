import { useCallback, useEffect, useRef, useState } from 'react'
import type { RouteResponse } from '@raasta/shared-types'
import {
  computeRouteCorridorTiles,
  deleteCorridorSessionTiles,
  getCorridorTile,
  putCorridorTile,
} from '../services/corridorOfflineDb'
import type { CorridorDownloadProgress } from '../services/corridorOfflineDb'
import {
  fetchRealDemTile,
  fetchRealSatelliteTile,
} from '../services/satelliteTileProtocol'
import type { NavigationMode } from './useVehiclePlayback'

interface UseCorridorOfflineCacheOptions {
  activeRoute: RouteResponse | null
  navigationMode: NavigationMode
  ecoMode: boolean
}

export interface UseCorridorOfflineCacheResult {
  corridorProgress: CorridorDownloadProgress
  purgeCorridorCache: () => Promise<void>
}

export function useCorridorOfflineCache({
  activeRoute,
  navigationMode,
  ecoMode,
}: UseCorridorOfflineCacheOptions): UseCorridorOfflineCacheResult {
  const [corridorProgress, setCorridorProgress] =
    useState<CorridorDownloadProgress>({
      status: 'idle',
      sessionId: null,
      downloadedCount: 0,
      totalCount: 0,
      cachedBytes: 0,
    })
  const [dismissedRouteId, setDismissedRouteId] = useState<string | null>(null)

  const prevNavModeRef = useRef<NavigationMode>('idle')
  const ecoModeRef = useRef(ecoMode)

  useEffect(() => {
    ecoModeRef.current = ecoMode
  }, [ecoMode])

  const purgeCorridorCache = useCallback(async () => {
    setDismissedRouteId(activeRoute?.routeId ?? null)
    await deleteCorridorSessionTiles()
    setCorridorProgress({
      status: 'idle',
      sessionId: null,
      downloadedCount: 0,
      totalCount: 0,
      cachedBytes: 0,
    })
  }, [activeRoute?.routeId])

  useEffect(() => {
    const prevMode = prevNavModeRef.current
    prevNavModeRef.current = navigationMode
    const currentRouteId = activeRoute?.routeId ?? null

    if (!currentRouteId) {
      void deleteCorridorSessionTiles().then(() => {
        setDismissedRouteId(null)
        setCorridorProgress({
          status: 'idle',
          sessionId: null,
          downloadedCount: 0,
          totalCount: 0,
          cachedBytes: 0,
        })
      })
      return
    }

    if (navigationMode === 'live_nav' || navigationMode === 'preview') {
      const t = window.setTimeout(() => setDismissedRouteId(null), 0)
      return () => window.clearTimeout(t)
    }

    // Auto-delete all downloaded corridor tiles as soon as Live Ride OR Road Preview ends
    if (
      (prevMode === 'live_nav' || prevMode === 'preview') &&
      navigationMode === 'idle'
    ) {
      void deleteCorridorSessionTiles().then(() => {
        setDismissedRouteId(currentRouteId)
        setCorridorProgress({
          status: 'idle',
          sessionId: null,
          downloadedCount: 0,
          totalCount: 0,
          cachedBytes: 0,
        })
      })
    }
  }, [activeRoute?.routeId, navigationMode])

  const routeId = activeRoute?.routeId ?? null
  const shouldCacheCorridor = Boolean(
    activeRoute &&
      activeRoute.geometry.coordinates.length >= 2 &&
      (navigationMode !== 'idle' || dismissedRouteId !== routeId),
  )

  useEffect(() => {
    if (!shouldCacheCorridor || !activeRoute) {
      return
    }

    const controller = new AbortController()
    let cancelled = false
    const corridorTiles = computeRouteCorridorTiles(
      activeRoute.geometry.coordinates,
      activeRoute.distanceMeters,
    )

    if (corridorTiles.length === 0) {
      return
    }

    const totalCount = corridorTiles.length

    void (async () => {
      await deleteCorridorSessionTiles()
      if (cancelled || controller.signal.aborted) return

      setCorridorProgress({
        status: 'downloading',
        sessionId: activeRoute.routeId,
        downloadedCount: 0,
        totalCount,
        cachedBytes: 0,
      })

      let nextIndex = 0
      let completed = 0
      let totalBytes = 0
      let lastReportMs = 0
      const workerCount = ecoModeRef.current ? 3 : 5

      const runWorker = async () => {
        while (!cancelled && !controller.signal.aborted) {
          const idx = nextIndex++
          if (idx >= corridorTiles.length) break
          const tile = corridorTiles[idx]

          try {
            const existing = await getCorridorTile(tile.kind, tile.z, tile.x, tile.y)
            if (existing) {
              completed += 1
              totalBytes += existing.byteLength
            } else {
              const buffer =
                tile.kind === 'sat'
                  ? await fetchRealSatelliteTile(
                      tile.z,
                      tile.y,
                      tile.x,
                      controller.signal,
                    )
                  : await fetchRealDemTile(
                      tile.z,
                      tile.y,
                      tile.x,
                      controller.signal,
                    )
              if (cancelled || controller.signal.aborted) break
              await putCorridorTile(activeRoute.routeId, tile, buffer)
              completed += 1
              totalBytes += buffer.byteLength
            }
          } catch {
            completed += 1
          }

          const now = Date.now()
          if (now - lastReportMs >= 260 || completed === totalCount) {
            lastReportMs = now
            if (!cancelled && !controller.signal.aborted) {
              setCorridorProgress({
                status: completed >= totalCount ? 'ready' : 'downloading',
                sessionId: activeRoute.routeId,
                downloadedCount: completed,
                totalCount,
                cachedBytes: totalBytes,
              })
            }
          }
        }
      }

      await Promise.all(Array.from({ length: workerCount }, () => runWorker()))
    })()

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [activeRoute, shouldCacheCorridor])

  return {
    corridorProgress,
    purgeCorridorCache,
  }
}
