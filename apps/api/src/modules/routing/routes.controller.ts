import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common'
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger'
import type {
  CorridorPoiResponse,
  CorridorTrafficResponse,
  RouteRequest,
  RouteResponse,
} from '@raasta/shared-types'
import { RouteRateLimitGuard } from '../../common/guards/route-rate-limit.guard'
import { CorridorPoiService } from './corridor-poi.service'
import { CorridorTrafficService } from './corridor-traffic.service'
import { CalculateRouteDto } from './dto/calculate-route.dto'
import {
  CorridorPoiRequestDto,
  CorridorTrafficRequestDto,
} from './dto/corridor-intel.dto'
import { RoutingService } from './routing.service'

@ApiTags('Routes')
@Controller('routes')
export class RoutesController {
  constructor(
    private readonly routingService: RoutingService,
    private readonly corridorPoiService: CorridorPoiService,
    private readonly corridorTrafficService: CorridorTrafficService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @UseGuards(RouteRateLimitGuard)
  @ApiOperation({
    summary:
      'Calculate a real road route between origin and destination using configured routing provider',
  })
  @ApiResponse({
    status: 200,
    description: 'Normalized GeoJSON LineString route response',
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid coordinates or malformed request payload',
  })
  @ApiResponse({
    status: 422,
    description: 'Unsupported vehicle profile or no road route found',
  })
  @ApiResponse({
    status: 501,
    description: 'Configured routing provider missing API credentials',
  })
  calculateRoadRoute(@Body() body: CalculateRouteDto): Promise<RouteResponse> {
    const normalizedRequest: RouteRequest = {
      origin: {
        coordinate: [body.origin.longitude, body.origin.latitude],
        name: body.origin.name,
        address: body.origin.address,
      },
      destination: {
        coordinate: [body.destination.longitude, body.destination.latitude],
        name: body.destination.name,
        address: body.destination.address,
      },
      waypoints: body.waypoints?.map((wp) => ({
        coordinate: [wp.longitude, wp.latitude],
        name: wp.name,
        address: wp.address,
      })),
      alternatives: body.alternatives,
      vehicleCategory: body.vehicle.type,
      preferenceMode: body.preferences?.mode,
      timeVsDistanceBias: body.preferences?.timeVsDistanceBias,
      avoidTolls: body.preferences?.avoidTolls,
      avoidHighways: body.preferences?.avoidHighways,
      preferredProvider: body.preferredProvider,
    }
    return this.routingService.calculateRoute(normalizedRequest)
  }

  @Post('pois')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RouteRateLimitGuard)
  @ApiOperation({
    summary:
      'Find real petrol pumps or hospitals along and near the active corridor with exact distance ahead',
  })
  findCorridorPois(
    @Body() body: CorridorPoiRequestDto,
  ): Promise<CorridorPoiResponse> {
    return this.corridorPoiService.findCorridorPois(body)
  }

  @Post('traffic')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RouteRateLimitGuard)
  @ApiOperation({
    summary:
      'Analyze corridor traffic congestion segments using live flow or IST + geometry + rider probe telemetry',
  })
  evaluateTraffic(
    @Body() body: CorridorTrafficRequestDto,
  ): Promise<CorridorTrafficResponse> {
    return this.corridorTrafficService.evaluateCorridorTraffic(body)
  }
}
