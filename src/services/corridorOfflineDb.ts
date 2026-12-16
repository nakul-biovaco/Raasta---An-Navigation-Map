import type { LngLatCoordinate } from '@raasta/shared-types'
import { DEM_PROVIDER, SATELLITE_PROVIDER } from '../config/mapProviders'

export type CorridorTileKind = 'sat' | 'dem'

export interface CorridorTileCoord {
  kind: CorridorTileKind
  z: number
  x: number
  y: number
  key: string
  url: string
}

export interface CorridorDownloadProgress {
  status: 'idle' | 'downloading' | 'ready' | 'clearing' | 'error'
  sessionId: string | null
  downloadedCount: number
  totalCount: number
  cachedBytes: number
}

const DB_NAME = 'raasta_corridor_tiles_db_v1'
const DB_VERSION = 1
const TILES_STORE = 'tiles'
const MAX_CORRIDOR_SAT_TILES = 220
const MAX_CORRIDOR_DEM_TILES = 48

interface StoredTileRecord {
  key: string
  sessionId: string
  kind: CorridorTileKind
  z: number
  x: number
  y: number
  bytes: number
  savedAt: number
  data: ArrayBuffer
}

// Fast L1 in-memory hot cache avoids IndexedDB async deserialization overhead mid-drive
const l1TileCache = new Map<string, { sessionId: string; data: ArrayBuffer }>()
const MAX_L1_CACHE_ITEMS = 220

export function makeCorridorTileKey(
  kind: CorridorTileKind,
  z: number,
  x: number,
  y: number,
): string {
  return `${kind}:${z}/${y}/${x}`
}

function writeL1Tile(key: string, sessionId: string, data: ArrayBuffer): void {
  if (l1TileCache.size >= MAX_L1_CACHE_ITEMS) {
    const oldestKey = l1TileCache.keys().next().value
    if (oldestKey !== undefined) l1TileCache.delete(oldestKey)
  }
  l1TileCache.set(key, { sessionId, data })
}

export function getCachedTileFromMemory(key: string): ArrayBuffer | null {
  const hit = l1TileCache.get(key)
  if (!hit) return null
  // Refresh LRU order
  l1TileCache.delete(key)
  l1TileCache.set(key, hit)
  return hit.data
}

function hasIndexedDb(): boolean {
  return typeof window !== 'undefined' && 'indexedDB' in window
}

function openCorridorDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('IndexedDB unavailable'))
      return
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(TILES_STORE)) {
        const store = db.createObjectStore(TILES_STORE, { keyPath: 'key' })
        store.createIndex('by_sessionId', 'sessionId', { unique: false })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Failed to open corridor tile DB'))
  })
}

export async function getCorridorTile(
  kind: CorridorTileKind,
  z: number,
  x: number,
  y: number,
): Promise<ArrayBuffer | null> {
  const key = makeCorridorTileKey(kind, z, x, y)
  const mem = getCachedTileFromMemory(key)
  if (mem) {
    return mem
  }
  if (!hasIndexedDb()) return null

  try {
    const db = await openCorridorDb()
    const record = await new Promise<StoredTileRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(TILES_STORE, 'readonly')
      const req = tx.objectStore(TILES_STORE).get(key)
      req.onsuccess = () => resolve(req.result as StoredTileRecord | undefined)
      req.onerror = () => reject(req.error)
    })
    db.close()
    if (record?.data) {
      writeL1Tile(key, record.sessionId, record.data)
      return record.data
    }
    return null
  } catch {
    return null
  }
}

export async function putCorridorTile(
  sessionId: string,
  tile: CorridorTileCoord,
  data: ArrayBuffer,
): Promise<void> {
  writeL1Tile(tile.key, sessionId, data)
  if (!hasIndexedDb()) return

  try {
    const db = await openCorridorDb()
    const rec: StoredTileRecord = {
      key: tile.key,
      sessionId,
      kind: tile.kind,
      z: tile.z,
      x: tile.x,
      y: tile.y,
      bytes: data.byteLength,
      savedAt: Date.now(),
      data,
    }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(TILES_STORE, 'readwrite')
      tx.objectStore(TILES_STORE).put(rec)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  } catch {
    // Non-fatal if IndexedDB quota is tight; L1 cache still serves current session
  }
}

export async function deleteCorridorSessionTiles(sessionId?: string): Promise<void> {
  // Always clear fast L1 memory entries for finished ride/preview immediately
  if (!sessionId) {
    l1TileCache.clear()
  } else {
    for (const [k, val] of l1TileCache.entries()) {
      if (val.sessionId === sessionId) {
        l1TileCache.delete(k)
      }
    }
  }

  if (!hasIndexedDb()) return

  try {
    const db = await openCorridorDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(TILES_STORE, 'readwrite')
      const store = tx.objectStore(TILES_STORE)
      if (!sessionId) {
        store.clear()
      } else {
        const index = store.index('by_sessionId')
        const req = index.getAllKeys(sessionId)
        req.onsuccess = () => {
          const keys = (req.result as IDBValidKey[]) ?? []
          for (const key of keys) {
            store.delete(key)
          }
        }
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  } catch {
    // Ignore storage cleanup errors cleanly
  }
}

export async function countStoredCorridorTiles(): Promise<{ count: number; bytes: number }> {
  if (!hasIndexedDb()) {
    let bytes = 0
    for (const item of l1TileCache.values()) {
      bytes += item.data.byteLength
    }
    return { count: l1TileCache.size, bytes }
  }
  try {
    const db = await openCorridorDb()
    const items = await new Promise<StoredTileRecord[]>((resolve, reject) => {
      const tx = db.transaction(TILES_STORE, 'readonly')
      const req = tx.objectStore(TILES_STORE).getAll()
      req.onsuccess = () => resolve((req.result as StoredTileRecord[]) ?? [])
      req.onerror = () => reject(req.error)
    })
    db.close()
    let bytes = 0
    for (const item of items) {
      bytes += item.bytes || 0
    }
    return { count: items.length, bytes }
  } catch {
    return { count: l1TileCache.size, bytes: 0 }
  }
}

function lngLatToTile(lng: number, lat: number, zoom: number): { x: number; y: number } {
  const n = Math.pow(2, zoom)
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat))
  const latRad = (clampedLat * Math.PI) / 180
  const x = Math.floor(((lng + 180) / 360) * n)
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n,
  )
  return {
    x: Math.max(0, Math.min(n - 1, x)),
    y: Math.max(0, Math.min(n - 1, y)),
  }
}

function haversineMeters(a: LngLatCoordinate, b: LngLatCoordinate): number {
  const R = 6_371_008.8
  const dLat = ((b[1] - a[1]) * Math.PI) / 180
  const dLng = ((b[0] - a[0]) * Math.PI) / 180
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a[1] * Math.PI) / 180) *
      Math.cos((b[1] * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s))
}

function resampleRoutePoints(
  coords: LngLatCoordinate[],
  stepMeters: number,
): LngLatCoordinate[] {
  if (coords.length < 2) return coords
  const sampled: LngLatCoordinate[] = [coords[0]]
  let accum = 0
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1]
    const curr = coords[i]
    const seg = haversineMeters(prev, curr)
    accum += seg
    if (accum >= stepMeters) {
      sampled.push(curr)
      accum = 0
    }
  }
  const last = coords[coords.length - 1]
  const tail = sampled[sampled.length - 1]
  if (!tail || tail[0] !== last[0] || tail[1] !== last[1]) {
    sampled.push(last)
  }
  return sampled
}

function buildHttpTileUrl(kind: CorridorTileKind, z: number, x: number, y: number): string {
  const template = kind === 'sat' ? SATELLITE_PROVIDER.tileUrl : DEM_PROVIDER.tileUrl
  return template
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y))
}

/**
 * Generates a compact, route-hugging set of Satellite + DEM Terrain tiles from source (A)
 * to destination (B) so offline-cached rides open fast and consume minimal mobile data.
 */
export function computeRouteCorridorTiles(
  coords: LngLatCoordinate[],
  routeDistanceMeters: number,
): CorridorTileCoord[] {
  if (coords.length < 2) return []

  const distKm = routeDistanceMeters / 1000
  const corridorStepM = distKm > 80 ? 1800 : distKm > 25 ? 850 : 380
  const sampled = resampleRoutePoints(coords, corridorStepM)
  const satTiles = new Map<string, CorridorTileCoord>()
  const demTiles = new Map<string, CorridorTileCoord>()

  const pushTile = (
    bag: Map<string, CorridorTileCoord>,
    kind: CorridorTileKind,
    z: number,
    x: number,
    y: number,
    limit: number,
  ) => {
    if (bag.size >= limit) return
    const key = makeCorridorTileKey(kind, z, x, y)
    if (bag.has(key)) return
    bag.set(key, {
      kind,
      z,
      x,
      y,
      key,
      url: buildHttpTileUrl(kind, z, x, y),
    })
  }

  // Always cache crisp high-zoom 3x3 patches around Start (A) and Destination (B)
  const endpoints = [coords[0], coords[coords.length - 1]]
  for (const pt of endpoints) {
    for (const z of [16, 17]) {
      const c = lngLatToTile(pt[0], pt[1], z)
      for (const dx of [-1, 0, 1]) {
        for (const dy of [-1, 0, 1]) {
          if (satTiles.size < MAX_CORRIDOR_SAT_TILES) {
            pushTile(satTiles, 'sat', z, c.x + dx, c.y + dy, MAX_CORRIDOR_SAT_TILES)
          }
        }
      }
    }
  }

  // Corridor imagery zoom ladder adapts smoothly to total trip length
  const midSatZooms = distKm <= 20 ? [15, 16] : distKm <= 80 ? [14, 15] : [13, 14]
  for (const pt of sampled) {
    for (const z of midSatZooms) {
      const c = lngLatToTile(pt[0], pt[1], z)
      pushTile(satTiles, 'sat', z, c.x, c.y, MAX_CORRIDOR_SAT_TILES)
      // Include 1 lateral neighbor on tight segments
      if (z === midSatZooms[0]) {
        pushTile(satTiles, 'sat', z, c.x + 1, c.y, MAX_CORRIDOR_SAT_TILES)
        pushTile(satTiles, 'sat', z, c.x, c.y + 1, MAX_CORRIDOR_SAT_TILES)
      }
    }

    // Terrarium DEM elevation tiles (z11 + z13) stay compact & crisp with zero lag
    if (DEM_PROVIDER.isConfigured) {
      for (const demZ of [11, 13]) {
        const d = lngLatToTile(pt[0], pt[1], demZ)
        pushTile(demTiles, 'dem', demZ, d.x, d.y, MAX_CORRIDOR_DEM_TILES)
      }
    }
  }

  return [...satTiles.values(), ...demTiles.values()]
}
