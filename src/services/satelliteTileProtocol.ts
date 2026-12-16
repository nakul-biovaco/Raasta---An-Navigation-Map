import { addProtocol } from 'maplibre-gl'
import { DEM_PROVIDER, SATELLITE_PROVIDER } from '../config/mapProviders'
import { getCorridorTile } from './corridorOfflineDb'

export const RAASTA_SATELLITE_PROTOCOL_URL = 'raasta-sat://{z}/{y}/{x}'
export const RAASTA_DEM_PROTOCOL_URL = 'raasta-dem://{z}/{y}/{x}'

let isRegistered = false
const tileAvailabilityCache = new Map<string, boolean>()

function buildUpstreamSatUrl(z: number, x: number, y: number): string {
  return SATELLITE_PROVIDER.tileUrl
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y))
}

function buildUpstreamDemUrl(z: number, x: number, y: number): string {
  return DEM_PROVIDER.tileUrl
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y))
}

function buildTileMapUrl(z: number, x: number, y: number): string | null {
  const base = SATELLITE_PROVIDER.tileUrl.split('/tile/')[0]
  if (!base || base === SATELLITE_PROVIDER.tileUrl) return null
  return `${base}/tilemap/${z}/${y}/${x}/1/1`
}

async function isTileDataAvailable(
  z: number,
  x: number,
  y: number,
  signal: AbortSignal,
): Promise<boolean> {
  const key = `${z}/${y}/${x}`
  const cached = tileAvailabilityCache.get(key)
  if (cached !== undefined) {
    return cached
  }

  const tmUrl = buildTileMapUrl(z, x, y)
  if (!tmUrl) return true

  try {
    const res = await fetch(tmUrl, { signal })
    if (!res.ok) return true
    const json = (await res.json()) as { data?: number[] }
    const available = Array.isArray(json.data) ? json.data[0] !== 0 : true
    if (tileAvailabilityCache.size > 1500) {
      const oldest = tileAvailabilityCache.keys().next().value
      if (oldest !== undefined) tileAvailabilityCache.delete(oldest)
    }
    tileAvailabilityCache.set(key, available)
    return available
  } catch {
    return true
  }
}

async function upscaleSubQuadrant(
  parentBuffer: ArrayBuffer,
  dz: number,
  x: number,
  y: number,
): Promise<ArrayBuffer> {
  if (
    typeof createImageBitmap !== 'function' ||
    typeof OffscreenCanvas === 'undefined'
  ) {
    return parentBuffer
  }

  const scaleFactor = 1 << dz
  const subX = x & (scaleFactor - 1)
  const subY = y & (scaleFactor - 1)

  const blob = new Blob([parentBuffer])
  const bitmap = await createImageBitmap(blob)
  try {
    const srcW = bitmap.width / scaleFactor
    const srcH = bitmap.height / scaleFactor
    const canvas = new OffscreenCanvas(256, 256)
    const ctx = canvas.getContext('2d')
    if (!ctx) return parentBuffer
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(
      bitmap,
      subX * srcW,
      subY * srcH,
      srcW,
      srcH,
      0,
      0,
      256,
      256,
    )
    const outBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 })
    return await outBlob.arrayBuffer()
  } finally {
    bitmap.close()
  }
}

export async function fetchRealSatelliteTile(
  z: number,
  y: number,
  x: number,
  signal: AbortSignal,
): Promise<ArrayBuffer> {
  const cached = await getCorridorTile('sat', z, x, y)
  if (cached) {
    return cached
  }

  const res = await fetch(buildUpstreamSatUrl(z, x, y), { signal })
  if (!res.ok) {
    throw new Error(`Satellite tile HTTP ${res.status}`)
  }
  const buffer = await res.arrayBuffer()

  // Esri "Map data not yet available" JPEG placeholders are tiny (~2.5 KB) at z >= 15
  if (z >= 15 && buffer.byteLength < 4800) {
    const hasNative = await isTileDataAvailable(z, x, y, signal)
    if (!hasNative) {
      for (let dz = 1; dz <= 4; dz++) {
        const parentZ = z - dz
        if (parentZ < 12) break
        const parentX = x >> dz
        const parentY = y >> dz
        const parentCached = await getCorridorTile('sat', parentZ, parentX, parentY)
        if (parentCached && (parentCached.byteLength >= 4800 || parentZ <= 14)) {
          return await upscaleSubQuadrant(parentCached, dz, x, y)
        }

        const parentOk = await isTileDataAvailable(parentZ, parentX, parentY, signal)
        if (!parentOk) continue

        const parentRes = await fetch(
          buildUpstreamSatUrl(parentZ, parentX, parentY),
          { signal },
        )
        if (!parentRes.ok) continue
        const parentBuf = await parentRes.arrayBuffer()
        if (parentBuf.byteLength >= 4800 || parentZ <= 14) {
          tileAvailabilityCache.set(`${z}/${y}/${x}`, false)
          return await upscaleSubQuadrant(parentBuf, dz, x, y)
        }
      }
    }
  }

  return buffer
}

export async function fetchRealDemTile(
  z: number,
  y: number,
  x: number,
  signal: AbortSignal,
): Promise<ArrayBuffer> {
  const cached = await getCorridorTile('dem', z, x, y)
  if (cached) {
    return cached
  }

  const res = await fetch(buildUpstreamDemUrl(z, x, y), { signal })
  if (!res.ok) {
    throw new Error(`DEM tile HTTP ${res.status}`)
  }
  return await res.arrayBuffer()
}

export function isArcGisWorldImagery(): boolean {
  return SATELLITE_PROVIDER.tileUrl.includes('arcgisonline.com')
}

export function getEffectiveSatelliteTileTemplate(): string {
  if (SATELLITE_PROVIDER.isConfigured && isArcGisWorldImagery()) {
    ensureSatelliteProtocolRegistered()
    return RAASTA_SATELLITE_PROTOCOL_URL
  }
  return SATELLITE_PROVIDER.tileUrl
}

export function getEffectiveDemTileTemplate(): string {
  if (DEM_PROVIDER.isConfigured) {
    ensureSatelliteProtocolRegistered()
    return RAASTA_DEM_PROTOCOL_URL
  }
  return DEM_PROVIDER.tileUrl
}

export function ensureSatelliteProtocolRegistered(): void {
  if (isRegistered || typeof window === 'undefined') {
    return
  }
  isRegistered = true

  addProtocol('raasta-sat', async (params, abortController) => {
    const match = /raasta-sat:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url)
    if (!match) {
      throw new Error(`Invalid satellite tile URL: ${params.url}`)
    }
    const z = Number(match[1])
    const y = Number(match[2])
    const x = Number(match[3])
    const data = await fetchRealSatelliteTile(z, y, x, abortController.signal)
    return { data }
  })

  addProtocol('raasta-dem', async (params, abortController) => {
    const match = /raasta-dem:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url)
    if (!match) {
      throw new Error(`Invalid DEM tile URL: ${params.url}`)
    }
    const z = Number(match[1])
    const y = Number(match[2])
    const x = Number(match[3])
    const data = await fetchRealDemTile(z, y, x, abortController.signal)
    return { data }
  })
}
