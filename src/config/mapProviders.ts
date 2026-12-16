import type { DemProviderConfig, SatelliteProviderConfig } from '../types/map'

const DEFAULT_TERRARIUM_URL =
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'

const DEFAULT_SATELLITE_URL =
  'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'

function resolveDemProvider(): DemProviderConfig {
  const configuredUrl = import.meta.env.VITE_DEM_TILE_URL?.trim()
  const isDisabledByEnv =
    configuredUrl === 'disabled' || configuredUrl === 'none'

  if (isDisabledByEnv) {
    return {
      id: 'disabled',
      name: 'No DEM provider configured',
      tileUrl: '',
      tileSize: 256,
      encoding: 'terrarium',
      maxzoom: 15,
      attribution: '',
      defaultExaggeration: 3.0,
      isConfigured: false,
    }
  }

  const tileUrl = configuredUrl || DEFAULT_TERRARIUM_URL
  const encoding =
    import.meta.env.VITE_DEM_ENCODING === 'mapbox' ? 'mapbox' : 'terrarium'

  return {
    id: 'aws-open-data-terrarium',
    name: 'AWS Open Data Terrain Tiles (Terrarium)',
    tileUrl,
    tileSize: 256,
    encoding,
    maxzoom: 13,
    attribution: 'Terrain Tiles by Mapzen / Tilezen (AWS Open Data)',
    defaultExaggeration: 3.0,
    isConfigured: tileUrl.startsWith('https://') || tileUrl.startsWith('http://'),
  }
}

function resolveSatelliteProvider(): SatelliteProviderConfig {
  const configuredUrl = import.meta.env.VITE_SATELLITE_TILE_URL?.trim()
  const isDisabledByEnv =
    configuredUrl === 'disabled' || configuredUrl === 'none'

  if (isDisabledByEnv) {
    return {
      id: 'disabled',
      name: 'No satellite provider configured',
      tileUrl: '',
      tileSize: 256,
      maxzoom: 18,
      attribution: '',
      isConfigured: false,
    }
  }

  const tileUrl = configuredUrl || DEFAULT_SATELLITE_URL

  return {
    id: 'esri-world-imagery',
    name: 'Esri World Imagery 4K',
    tileUrl,
    tileSize: 256,
    maxzoom: 18,
    attribution:
      'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
    isConfigured: tileUrl.startsWith('https://') || tileUrl.startsWith('http://'),
  }
}

export const DEM_PROVIDER: DemProviderConfig = resolveDemProvider()
export const SATELLITE_PROVIDER: SatelliteProviderConfig =
  resolveSatelliteProvider()
