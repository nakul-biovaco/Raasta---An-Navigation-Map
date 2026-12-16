import { Module } from '@nestjs/common'
import { RouteRateLimitGuard } from '../../common/guards/route-rate-limit.guard'
import { GraphHopperRoutingProvider } from '../../providers/routing/graphhopper-routing.provider'
import { HereRoutingProvider } from '../../providers/routing/here-routing.provider'
import { RaastaNativeRoutingProvider } from '../../providers/routing/raasta-native-routing.provider'
import { RoutingProviderRegistry } from '../../providers/routing/routing-provider.registry'
import { ValhallaRoutingProvider } from '../../providers/routing/valhalla-routing.provider'
import { CorridorPoiService } from './corridor-poi.service'
import { CorridorTrafficService } from './corridor-traffic.service'
import { RoutesController } from './routes.controller'
import { RoutingController } from './routing.controller'
import { RoutingService } from './routing.service'

@Module({
  controllers: [RoutesController, RoutingController],
  providers: [
    RaastaNativeRoutingProvider,
    HereRoutingProvider,
    GraphHopperRoutingProvider,
    ValhallaRoutingProvider,
    RoutingProviderRegistry,
    RoutingService,
    CorridorPoiService,
    CorridorTrafficService,
    RouteRateLimitGuard,
  ],
  exports: [RoutingProviderRegistry, RoutingService],
})
export class RoutingModule {}
