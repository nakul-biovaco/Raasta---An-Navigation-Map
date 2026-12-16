import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common'
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger'
import type { RouteResponse, RoutingProviderStatus } from '@raasta/shared-types'
import { RouteRateLimitGuard } from '../../common/guards/route-rate-limit.guard'
import { RouteRequestDto } from './dto/route-request.dto'
import { RoutingService } from './routing.service'

@ApiTags('Routing')
@Controller('routing')
export class RoutingController {
  constructor(private readonly routingService: RoutingService) {}

  @Get('providers')
  @ApiOperation({
    summary:
      'List registered routing providers, configuration readiness, and capabilities',
  })
  @ApiResponse({ status: 200, description: 'Registered routing providers list' })
  listProviders(): {
    primaryProvider: string
    fallbackOrder: string[]
    providers: RoutingProviderStatus[]
  } {
    return this.routingService.getProviderOverview()
  }

  @Post('calculate')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RouteRateLimitGuard)
  @ApiOperation({
    summary:
      'Calculate a road route using the GeoJSON RouteRequest contract',
  })
  @ApiResponse({
    status: 200,
    description: 'Normalized road route response',
  })
  @ApiResponse({
    status: 501,
    description: 'Configured routing provider missing API credentials',
  })
  calculateRoute(@Body() body: RouteRequestDto): Promise<RouteResponse> {
    return this.routingService.calculateRoute(body)
  }
}
