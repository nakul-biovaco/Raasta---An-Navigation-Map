import { Injectable } from '@nestjs/common'
import type { BackendMapProviderSummary } from '@raasta/shared-types'

const MAP_PROVIDER_CATALOG: readonly BackendMapProviderSummary[] = [
  {
    id: 'openfreemap-liberty',
    label: 'OpenFreeMap Liberty Vector',
    kind: 'vector_style',
    isConfigured: true,
  },
  {
    id: 'aws-terrarium-dem',
    label: 'AWS Open Data Terrain Tiles (Terrarium)',
    kind: 'raster_dem',
    isConfigured: true,
  },
  {
    id: 'esri-world-imagery',
    label: 'Esri World Imagery Hybrid',
    kind: 'raster_satellite',
    isConfigured: true,
  },
] as const

@Injectable()
export class MapsService {
  getProviders(): readonly BackendMapProviderSummary[] {
    return MAP_PROVIDER_CATALOG
  }
}
