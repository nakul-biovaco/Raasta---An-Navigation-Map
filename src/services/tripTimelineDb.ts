import type { LngLatCoordinate, RoutePreferenceMode } from '@raasta/shared-types'
import type { SupportedRouteVehicle } from '../hooks/useRouteCalculation'
import type { SelectedLocation } from '../types/place'

export type TripTravelMode = 'live_nav' | 'live_gps' | 'road_preview'
export type TripRecordStatus = 'active' | 'completed'

export interface DeviceProfile {
  deviceId: string
  deviceLabel: string
  platformSummary: string
  createdAt: number
  lastActiveAt: number
}

export interface TripTimelineRecord {
  id: string
  deviceId: string
  deviceLabel: string
  status: TripRecordStatus
  mode: TripTravelMode
  vehicleType: SupportedRouteVehicle
  preferenceMode: RoutePreferenceMode
  corridorSummary: string
  routeLabel: string
  avoidTolls: boolean
  avoidHighways: boolean
  origin: SelectedLocation | null
  destination: SelectedLocation | null
  plannedDistanceMeters: number | null
  actualDistanceMeters: number
  startedAt: number
  endedAt: number | null
  durationSeconds: number
  avgSpeedKmh: number
  maxSpeedKmh: number
  avgGpsAccuracyMeters: number | null
  bestGpsAccuracyMeters: number | null
  recordedPath: LngLatCoordinate[]
  plannedPath?: LngLatCoordinate[]
}

const DB_NAME = 'raasta_timeline_db_v1'
const DB_VERSION = 1
const TRIPS_STORE = 'trips'
const DEVICES_STORE = 'devices'
const DEVICE_PROFILE_LS_KEY = 'raasta_device_profile_v1'
const FALLBACK_TRIPS_LS_KEY = 'raasta_timeline_fallback_v1'

function detectPlatformLabel(): { deviceLabel: string; platformSummary: string } {
  if (typeof navigator === 'undefined') {
    return {
      deviceLabel: 'Web Client',
      platformSummary: 'Browser Environment',
    }
  }
  const ua = navigator.userAgent || ''
  let os = 'Desktop'
  if (/iPhone/i.test(ua)) os = 'iPhone'
  else if (/iPad/i.test(ua)) os = 'iPad'
  else if (/Android/i.test(ua)) os = 'Android Phone'
  else if (/Macintosh|Mac OS X/i.test(ua)) os = 'Mac'
  else if (/Windows/i.test(ua)) os = 'Windows PC'
  else if (/Linux/i.test(ua)) os = 'Linux PC'

  let browser = 'Browser'
  if (/Edg\//i.test(ua)) browser = 'Edge'
  else if (/Chrome|CriOS/i.test(ua)) browser = 'Chrome'
  else if (/Safari/i.test(ua) && !/Chrome/i.test(ua)) browser = 'Safari'
  else if (/Firefox|FxiOS/i.test(ua)) browser = 'Firefox'

  return {
    deviceLabel: `${os} · ${browser}`,
    platformSummary: `${os} (${browser})`,
  }
}

function generateDeviceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `dev-${crypto.randomUUID().slice(0, 8)}`
  }
  const rand = Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, '0')
  return `dev-${rand}`
}

export function getOrCreateDeviceProfile(): DeviceProfile {
  const detected = detectPlatformLabel()
  const now = Date.now()

  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(DEVICE_PROFILE_LS_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<DeviceProfile>
        if (
          typeof parsed.deviceId === 'string' &&
          parsed.deviceId.trim().length > 0 &&
          typeof parsed.deviceLabel === 'string'
        ) {
          const updated: DeviceProfile = {
            deviceId: parsed.deviceId,
            deviceLabel: parsed.deviceLabel,
            platformSummary: parsed.platformSummary || detected.platformSummary,
            createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : now,
            lastActiveAt: now,
          }
          window.localStorage.setItem(DEVICE_PROFILE_LS_KEY, JSON.stringify(updated))
          return updated
        }
      }
    } catch {
      // Ignore storage access errors
    }
  }

  const created: DeviceProfile = {
    deviceId: generateDeviceId(),
    deviceLabel: detected.deviceLabel,
    platformSummary: detected.platformSummary,
    createdAt: now,
    lastActiveAt: now,
  }

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(DEVICE_PROFILE_LS_KEY, JSON.stringify(created))
    } catch {
      // Ignore private browsing quota errors
    }
  }

  return created
}

export function updateLocalDeviceLabel(newLabel: string): DeviceProfile {
  const current = getOrCreateDeviceProfile()
  const cleanLabel = newLabel.trim().slice(0, 42) || current.platformSummary
  const updated: DeviceProfile = {
    ...current,
    deviceLabel: cleanLabel,
    lastActiveAt: Date.now(),
  }

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(DEVICE_PROFILE_LS_KEY, JSON.stringify(updated))
    } catch {
      // Ignore storage errors
    }
  }
  return updated
}

/**
 * Downsample long polyline paths while always preserving first and final coordinates.
 */
export function downsampleTimelinePath(
  coords: LngLatCoordinate[],
  maxPoints = 550,
): LngLatCoordinate[] {
  if (coords.length <= maxPoints) {
    return coords.map((pt) => [
      Number(pt[0].toFixed(6)),
      Number(pt[1].toFixed(6)),
    ])
  }
  const result: LngLatCoordinate[] = []
  const step = (coords.length - 1) / (maxPoints - 1)
  for (let i = 0; i < maxPoints - 1; i++) {
    const pt = coords[Math.round(i * step)]
    result.push([Number(pt[0].toFixed(6)), Number(pt[1].toFixed(6))])
  }
  const tail = coords[coords.length - 1]
  result.push([Number(tail[0].toFixed(6)), Number(tail[1].toFixed(6))])
  return result
}

function hasIndexedDb(): boolean {
  return typeof window !== 'undefined' && 'indexedDB' in window
}

function openTimelineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('IndexedDB unavailable'))
      return
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(TRIPS_STORE)) {
        const tripStore = db.createObjectStore(TRIPS_STORE, { keyPath: 'id' })
        tripStore.createIndex('by_deviceId', 'deviceId', { unique: false })
        tripStore.createIndex('by_startedAt', 'startedAt', { unique: false })
      }
      if (!db.objectStoreNames.contains(DEVICES_STORE)) {
        db.createObjectStore(DEVICES_STORE, { keyPath: 'deviceId' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'))
  })
}

function readFallbackTrips(): TripTimelineRecord[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(FALLBACK_TRIPS_LS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as TripTimelineRecord[]) : []
  } catch {
    return []
  }
}

function writeFallbackTrips(trips: TripTimelineRecord[]): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(FALLBACK_TRIPS_LS_KEY, JSON.stringify(trips.slice(0, 120)))
  } catch {
    // Ignore storage limits
  }
}

export async function saveDeviceRecord(profile: DeviceProfile): Promise<void> {
  if (!hasIndexedDb()) return
  try {
    const db = await openTimelineDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DEVICES_STORE, 'readwrite')
      tx.objectStore(DEVICES_STORE).put(profile)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  } catch {
    // Non-fatal
  }
}

export async function listStoredDevices(): Promise<DeviceProfile[]> {
  const current = getOrCreateDeviceProfile()
  if (!hasIndexedDb()) {
    return [current]
  }
  try {
    const db = await openTimelineDb()
    const items = await new Promise<DeviceProfile[]>((resolve, reject) => {
      const tx = db.transaction(DEVICES_STORE, 'readonly')
      const req = tx.objectStore(DEVICES_STORE).getAll()
      req.onsuccess = () => resolve((req.result as DeviceProfile[]) ?? [])
      req.onerror = () => reject(req.error)
    })
    db.close()
    const map = new Map<string, DeviceProfile>()
    for (const d of items) {
      map.set(d.deviceId, d)
    }
    map.set(current.deviceId, current)
    return Array.from(map.values()).sort((a, b) => b.lastActiveAt - a.lastActiveAt)
  } catch {
    return [current]
  }
}

export async function upsertTripRecord(trip: TripTimelineRecord): Promise<void> {
  const sanitized: TripTimelineRecord = {
    ...trip,
    recordedPath: downsampleTimelinePath(trip.recordedPath, 550),
    plannedPath: trip.plannedPath
      ? downsampleTimelinePath(trip.plannedPath, 400)
      : undefined,
  }

  if (!hasIndexedDb()) {
    const existing = readFallbackTrips().filter((item) => item.id !== sanitized.id)
    writeFallbackTrips([sanitized, ...existing])
    return
  }

  try {
    const db = await openTimelineDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(TRIPS_STORE, 'readwrite')
      tx.objectStore(TRIPS_STORE).put(sanitized)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  } catch {
    const existing = readFallbackTrips().filter((item) => item.id !== sanitized.id)
    writeFallbackTrips([sanitized, ...existing])
  }
}

export async function listTripRecords(
  deviceId?: string | 'all',
): Promise<TripTimelineRecord[]> {
  if (!hasIndexedDb()) {
    const all = readFallbackTrips()
    const filtered =
      deviceId && deviceId !== 'all'
        ? all.filter((item) => item.deviceId === deviceId)
        : all
    return filtered.sort((a, b) => b.startedAt - a.startedAt)
  }

  try {
    const db = await openTimelineDb()
    const items = await new Promise<TripTimelineRecord[]>((resolve, reject) => {
      const tx = db.transaction(TRIPS_STORE, 'readonly')
      const store = tx.objectStore(TRIPS_STORE)
      const req =
        deviceId && deviceId !== 'all'
          ? store.index('by_deviceId').getAll(deviceId)
          : store.getAll()
      req.onsuccess = () => resolve((req.result as TripTimelineRecord[]) ?? [])
      req.onerror = () => reject(req.error)
    })
    db.close()
    return items.sort((a, b) => b.startedAt - a.startedAt)
  } catch {
    const all = readFallbackTrips()
    return all
      .filter((item) => (!deviceId || deviceId === 'all' ? true : item.deviceId === deviceId))
      .sort((a, b) => b.startedAt - a.startedAt)
  }
}

export async function deleteTripRecord(tripId: string): Promise<void> {
  if (!hasIndexedDb()) {
    writeFallbackTrips(readFallbackTrips().filter((item) => item.id !== tripId))
    return
  }
  try {
    const db = await openTimelineDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(TRIPS_STORE, 'readwrite')
      tx.objectStore(TRIPS_STORE).delete(tripId)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  } catch {
    writeFallbackTrips(readFallbackTrips().filter((item) => item.id !== tripId))
  }
}

export async function clearTripsForDevice(deviceId: string): Promise<void> {
  if (!hasIndexedDb()) {
    writeFallbackTrips(readFallbackTrips().filter((item) => item.deviceId !== deviceId))
    return
  }
  try {
    const items = await listTripRecords(deviceId)
    const db = await openTimelineDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(TRIPS_STORE, 'readwrite')
      const store = tx.objectStore(TRIPS_STORE)
      for (const item of items) {
        store.delete(item.id)
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  } catch {
    writeFallbackTrips(readFallbackTrips().filter((item) => item.deviceId !== deviceId))
  }
}

export interface TimelineSummaryStats {
  totalTrips: number
  totalDistanceKm: number
  totalDurationSeconds: number
  topSpeedKmh: number
  liveNavCount: number
}

export function summarizeTimelineStats(
  trips: TripTimelineRecord[],
): TimelineSummaryStats {
  let distM = 0
  let durationSec = 0
  let topSpeed = 0
  let liveNavCount = 0

  for (const trip of trips) {
    distM += Math.max(0, trip.actualDistanceMeters)
    durationSec += Math.max(0, trip.durationSeconds)
    if (trip.maxSpeedKmh > topSpeed) {
      topSpeed = trip.maxSpeedKmh
    }
    if (trip.mode === 'live_nav' || trip.mode === 'live_gps') {
      liveNavCount += 1
    }
  }

  return {
    totalTrips: trips.length,
    totalDistanceKm: Number((distM / 1000).toFixed(1)),
    totalDurationSeconds: durationSec,
    topSpeedKmh: Math.round(topSpeed),
    liveNavCount,
  }
}
