import { promises as fs } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import {
  decodePoiVectorTile,
  decodeTransportVectorTile,
  type DecodedTransportTile,
  type MvtPoiFeature,
} from './mvt-decoder'

const TILEJSON_URL = 'https://tiles.openfreemap.org/planet'
const TEMPLATE_TTL_MS = 60 * 60 * 1000
const MEMORY_CACHE_LIMIT = 8

const SHARED_MEMORY_CACHE = new Map<string, DecodedTransportTile>()

export function clearSharedTileMemoryCache(): void {
  SHARED_MEMORY_CACHE.clear()
}

interface TileTemplateState {
  template: string
  fetchedAt: number
}

export interface TileCoord {
  z: number
  x: number
  y: number
}

export interface LoadedTransportTile {
  z: number
  x: number
  y: number
  decoded: DecodedTransportTile
}

export interface LoadedPoiTile {
  z: number
  x: number
  y: number
  pois: MvtPoiFeature[]
}

export function lngLatToTile(lng: number, lat: number, z: number): TileCoord {
  const n = 2 ** z
  const x = Math.max(0, Math.min(n - 1, Math.floor(((lng + 180) / 360) * n)))
  const latClamped = Math.max(-85.0511, Math.min(85.0511, lat))
  const latRad = (latClamped * Math.PI) / 180
  const y = Math.max(
    0,
    Math.min(
      n - 1,
      Math.floor(((1 - Math.asinh(Math.tan(latRad)) / Math.PI) / 2) * n),
    ),
  )
  return { z, x, y }
}

export function tilePixelToLngLat(
  px: number,
  py: number,
  tx: number,
  ty: number,
  z: number,
  extent: number,
): [number, number] {
  const n = 2 ** z
  const lng = ((tx + px / extent) / n) * 360 - 180
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + py / extent)) / n)))
  const lat = (latRad * 180) / Math.PI
  return [lng, lat]
}

export class OpenFreeMapTileStore {
  private templateState: TileTemplateState | null = null
  private templatePromise: Promise<string> | null = null
  private readonly memoryCache = SHARED_MEMORY_CACHE
  private readonly cacheRootDir = path.resolve(
    process.cwd(),
    '.cache',
    'openfreemap-tiles',
  )

  private async resolveTileTemplate(forceRefresh = false): Promise<string> {
    if (
      !forceRefresh &&
      this.templateState &&
      Date.now() - this.templateState.fetchedAt < TEMPLATE_TTL_MS
    ) {
      return this.templateState.template
    }

    if (this.templatePromise && !forceRefresh) {
      return this.templatePromise
    }

    this.templatePromise = (async () => {
      const response = await fetch(TILEJSON_URL, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'RaastaAI-India-NativeRouter/0.7',
        },
        signal: AbortSignal.timeout(8000),
      })

      if (!response.ok) {
        throw new Error(
          `Failed to load OpenFreeMap planet TileJSON (HTTP ${response.status})`,
        )
      }

      const json = (await response.json()) as { tiles?: string[] }
      const template = json.tiles?.[0]
      if (!template || !template.includes('{z}')) {
        throw new Error('OpenFreeMap TileJSON did not provide a valid tile template.')
      }

      this.templateState = { template, fetchedAt: Date.now() }
      return template
    })()

    try {
      return await this.templatePromise
    } finally {
      this.templatePromise = null
    }
  }

  private getSnapshotBucket(template: string): string {
    const match = template.match(/\/planet\/([^/]+)\//)
    return match?.[1]?.replace(/[^a-zA-Z0-9_-]/g, '_') || 'default'
  }

  private getDiskCachePath(
    snapshot: string,
    z: number,
    x: number,
    y: number,
  ): string {
    return path.join(this.cacheRootDir, snapshot, String(z), String(x), `${y}.pbf`)
  }

  private rememberInMemory(key: string, decoded: DecodedTransportTile): void {
    // On 512MB Render containers, rely on disk .cache PBFs rather than pinning decoded JS objects in RAM
    if (process.env.RENDER === 'true') {
      return
    }
    if (this.memoryCache.has(key)) {
      this.memoryCache.delete(key)
    } else if (this.memoryCache.size >= MEMORY_CACHE_LIMIT) {
      const oldestKey = this.memoryCache.keys().next().value
      if (oldestKey) {
        this.memoryCache.delete(oldestKey)
      }
    }
    this.memoryCache.set(key, decoded)
  }

  async loadTiles(coords: TileCoord[]): Promise<LoadedTransportTile[]> {
    const template = await this.resolveTileTemplate()
    const snapshot = this.getSnapshotBucket(template)

    const CONCURRENCY = 14
    const loaded: LoadedTransportTile[] = []

    for (let i = 0; i < coords.length; i += CONCURRENCY) {
      const batch = coords.slice(i, i + CONCURRENCY)
      const batchResults = await Promise.all(
        batch.map(async ({ z, x, y }) => {
          const decoded = await this.loadSingleTile(template, snapshot, z, x, y)
          if (!decoded) return null
          return { z, x, y, decoded }
        }),
      )
      for (const item of batchResults) {
        if (item) loaded.push(item)
      }
    }

    return loaded
  }

  async loadPoiTiles(coords: TileCoord[]): Promise<LoadedPoiTile[]> {
    const template = await this.resolveTileTemplate()
    const snapshot = this.getSnapshotBucket(template)
    const CONCURRENCY = 6
    const loaded: LoadedPoiTile[] = []

    for (let i = 0; i < coords.length; i += CONCURRENCY) {
      const batch = coords.slice(i, i + CONCURRENCY)
      const batchResults = await Promise.all(
        batch.map(async ({ z, x, y }) => {
          const unzipped = await this.loadRawTileBytes(template, snapshot, z, x, y)
          if (!unzipped) return null
          return { z, x, y, pois: decodePoiVectorTile(unzipped) }
        }),
      )
      for (const item of batchResults) {
        if (item) loaded.push(item)
      }
    }
    return loaded
  }

  private async loadRawTileBytes(
    template: string,
    snapshot: string,
    z: number,
    x: number,
    y: number,
  ): Promise<Uint8Array | null> {
    const diskPath = this.getDiskCachePath(snapshot, z, x, y)
    try {
      const diskBytes = await fs.readFile(diskPath)
      return decodeMaybeGzip(diskBytes)
    } catch {
      // Cache miss — fetch raw vector tile from OpenFreeMap CDN
    }

    const fetchTile = async (tpl: string): Promise<Response> => {
      const url = tpl
        .replace('{z}', String(z))
        .replace('{x}', String(x))
        .replace('{y}', String(y))
      return fetch(url, {
        headers: {
          'User-Agent': 'RaastaAI-India-NativeRouter/0.7',
        },
        signal: AbortSignal.timeout(9000),
      })
    }

    let response = await fetchTile(template)
    if (response.status === 404 || response.status === 410) {
      const freshTemplate = await this.resolveTileTemplate(true)
      if (freshTemplate !== template) {
        response = await fetchTile(freshTemplate)
        snapshot = this.getSnapshotBucket(freshTemplate)
      }
    }

    if (response.status === 204 || response.status === 404) {
      return null
    }

    if (!response.ok) {
      throw new Error(
        `OpenFreeMap tile ${z}/${x}/${y} failed with HTTP ${response.status}`,
      )
    }

    const rawBytes = new Uint8Array(await response.arrayBuffer())
    const unzipped = decodeMaybeGzip(rawBytes)

    // Best-effort non-blocking disk cache
    void fs
      .mkdir(path.dirname(diskPath), { recursive: true })
      .then(() => fs.writeFile(diskPath, unzipped))
      .catch(() => {})

    return unzipped
  }

  private async loadSingleTile(
    template: string,
    snapshot: string,
    z: number,
    x: number,
    y: number,
  ): Promise<DecodedTransportTile | null> {
    const memKey = `${snapshot}:${z}/${x}/${y}`
    const fromMem = this.memoryCache.get(memKey)
    if (fromMem) {
      return fromMem
    }

    const unzipped = await this.loadRawTileBytes(template, snapshot, z, x, y)
    if (!unzipped) return null

    const decoded = decodeTransportVectorTile(unzipped)
    this.rememberInMemory(memKey, decoded)
    return decoded
  }
}

function decodeMaybeGzip(bytes: Uint8Array): Uint8Array {
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    return new Uint8Array(gunzipSync(bytes))
  }
  return bytes
}
