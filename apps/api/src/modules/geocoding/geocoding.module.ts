import { Module } from '@nestjs/common'
import { GeocodingProviderRegistry } from '../../providers/geocoding/geocoding-provider.registry'
import { MapTilerServerGeocodingProvider } from '../../providers/geocoding/maptiler-server-geocoding.provider'
import { GeocodingController } from './geocoding.controller'
import { GeocodingService } from './geocoding.service'

@Module({
  controllers: [GeocodingController],
  providers: [
    MapTilerServerGeocodingProvider,
    GeocodingProviderRegistry,
    GeocodingService,
  ],
  exports: [GeocodingProviderRegistry, GeocodingService],
})
export class GeocodingModule {}
