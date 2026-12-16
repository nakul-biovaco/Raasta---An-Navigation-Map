import { useCallback, useEffect, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import {
  isDuplicateReading,
  isGeolocationSupported,
  queryLocationPermissionState,
  requestPrecisionPosition,
} from '../services/geolocationService'
import { GpsPrecisionFilter } from '../services/gpsPrecisionFilter'
import type {
  GeolocationCoordinatesSnapshot,
  GeolocationErrorInfo,
  GpsPermissionState,
  GpsStatus,
} from '../types/location'

export interface InitialGeolocationState {
  status?: GpsStatus
  position?: GeolocationCoordinatesSnapshot | null
  lastUpdatedAt?: number | null
}

export interface UseGeolocationResult {
  status: GpsStatus
  position: GeolocationCoordinatesSnapshot | null
  error: GeolocationErrorInfo | null
  lastUpdatedAt: number | null
  permissionState: GpsPermissionState
  isCalibrating: boolean
  requestCurrentLocation: (
    onSuccess?: (
      snapshot: GeolocationCoordinatesSnapshot,
      isUpgrade: boolean,
    ) => void,
    onError?: (error: GeolocationErrorInfo) => void,
    transformReading?: (
      filtered: GeolocationCoordinatesSnapshot,
    ) => GeolocationCoordinatesSnapshot,
  ) => void
  applyReading: (
    snapshot: GeolocationCoordinatesSnapshot,
    activeStatus?: GpsStatus,
    transformReading?: (
      filtered: GeolocationCoordinatesSnapshot,
    ) => GeolocationCoordinatesSnapshot,
  ) => GeolocationCoordinatesSnapshot | null
  applyError: (error: GeolocationErrorInfo) => void
  clearReading: () => void
  setStatus: Dispatch<SetStateAction<GpsStatus>>
  refreshPermissionState: () => Promise<GpsPermissionState>
}

export function useGeolocation(
  initial?: InitialGeolocationState,
): UseGeolocationResult {
  const [status, setStatus] = useState<GpsStatus>(() => {
    if (!isGeolocationSupported()) return 'error'
    return initial?.status ?? 'waiting'
  })
  const [position, setPosition] =
    useState<GeolocationCoordinatesSnapshot | null>(
      () => initial?.position ?? null,
    )
  const [error, setError] = useState<GeolocationErrorInfo | null>(() =>
    isGeolocationSupported()
      ? null
      : {
          code: 'unsupported',
          message: 'Geolocation is not supported by this browser.',
        },
  )
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(
    () => initial?.lastUpdatedAt ?? null,
  )
  const [permissionState, setPermissionState] = useState<GpsPermissionState>(
    () => (isGeolocationSupported() ? 'unknown' : 'unsupported'),
  )
  const [isCalibrating, setIsCalibrating] = useState(false)

  const mountedRef = useRef(true)
  const latestPositionRef = useRef<GeolocationCoordinatesSnapshot | null>(
    initial?.position ?? null,
  )
  const filterRef = useRef<GpsPrecisionFilter | null>(null)
  const burstCancelRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    mountedRef.current = true
    if (!filterRef.current) {
      filterRef.current = new GpsPrecisionFilter(latestPositionRef.current)
    }
    return () => {
      mountedRef.current = false
      burstCancelRef.current?.()
      burstCancelRef.current = null
    }
  }, [])

  const getFilter = useCallback((): GpsPrecisionFilter => {
    if (!filterRef.current) {
      filterRef.current = new GpsPrecisionFilter(latestPositionRef.current)
    }
    return filterRef.current
  }, [])

  const refreshPermissionState = useCallback(async () => {
    const perm = await queryLocationPermissionState()
    if (mountedRef.current) {
      setPermissionState(perm)
    }
    return perm
  }, [])

  const applyReading = useCallback(
    (
      rawSnapshot: GeolocationCoordinatesSnapshot,
      activeStatus: GpsStatus = 'connected',
      transformReading?: (
        filtered: GeolocationCoordinatesSnapshot,
      ) => GeolocationCoordinatesSnapshot,
    ): GeolocationCoordinatesSnapshot | null => {
      if (!mountedRef.current) {
        return null
      }

      const filteredResult = getFilter().process(rawSnapshot)
      if (!filteredResult.accepted) {
        return null
      }

      const finalSnapshot = transformReading
        ? transformReading(filteredResult.snapshot)
        : filteredResult.snapshot

      if (isDuplicateReading(latestPositionRef.current, finalSnapshot)) {
        setStatus((prev) => (prev === activeStatus ? prev : activeStatus))
        setError((prev) => (prev === null ? prev : null))
        return null
      }

      latestPositionRef.current = finalSnapshot
      setPosition(finalSnapshot)
      setError(null)
      setStatus(activeStatus)
      setLastUpdatedAt(Date.now())
      setPermissionState('granted')
      return finalSnapshot
    },
    [getFilter],
  )

  const applyError = useCallback((geoError: GeolocationErrorInfo) => {
    if (!mountedRef.current) {
      return
    }
    setError(geoError)
    setStatus('error')
    if (geoError.code === 'permission_denied') {
      setPermissionState('denied')
    } else if (geoError.code === 'unsupported') {
      setPermissionState('unsupported')
    }
  }, [])

  const requestCurrentLocation = useCallback(
    (
      onSuccess?: (
        snapshot: GeolocationCoordinatesSnapshot,
        isUpgrade: boolean,
      ) => void,
      onError?: (geoError: GeolocationErrorInfo) => void,
      transformReading?: (
        filtered: GeolocationCoordinatesSnapshot,
      ) => GeolocationCoordinatesSnapshot,
    ) => {
      if (!isGeolocationSupported()) {
        const unsupportedErr: GeolocationErrorInfo = {
          code: 'unsupported',
          message: 'Geolocation is not supported by this browser.',
        }
        applyError(unsupportedErr)
        onError?.(unsupportedErr)
        return
      }

      burstCancelRef.current?.()
      burstCancelRef.current = null

      setError(null)
      setIsCalibrating(true)
      void queryLocationPermissionState().then((perm) => {
        if (!mountedRef.current) return
        setPermissionState(perm)
        if (perm === 'prompt') {
          setStatus('permission_required')
        } else {
          setStatus('locating')
        }
      })
      setStatus((prev) =>
        prev === 'permission_required' ? prev : 'locating',
      )

      burstCancelRef.current = requestPrecisionPosition({
        onInitialFix: (rawSnap) => {
          const accepted =
            applyReading(rawSnap, 'connected', transformReading) ?? rawSnap
          onSuccess?.(accepted, false)
        },
        onBetterFix: (rawSnap) => {
          const accepted = applyReading(rawSnap, 'connected', transformReading)
          if (accepted) {
            onSuccess?.(accepted, true)
          }
        },
        onSettled: () => {
          if (mountedRef.current) {
            setIsCalibrating(false)
          }
        },
        onError: (geoError) => {
          if (mountedRef.current) {
            setIsCalibrating(false)
          }
          applyError(geoError)
          onError?.(geoError)
        },
      })
    },
    [applyError, applyReading],
  )

  const clearReading = useCallback(() => {
    burstCancelRef.current?.()
    burstCancelRef.current = null
    latestPositionRef.current = null
    filterRef.current?.reset()
    setIsCalibrating(false)
    setPosition(null)
    setError(null)
    setLastUpdatedAt(null)
    setStatus(isGeolocationSupported() ? 'waiting' : 'error')
  }, [])

  return {
    status,
    position,
    error,
    lastUpdatedAt,
    permissionState,
    isCalibrating,
    requestCurrentLocation,
    applyReading,
    applyError,
    clearReading,
    setStatus,
    refreshPermissionState,
  }
}
