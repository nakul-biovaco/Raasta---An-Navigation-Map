import { Controller, Get, Query } from '@nestjs/common'
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger'
import type {
  BackendGeocodingStatus,
  SharedPlaceResult,
} from '@raasta/shared-types'
import { SearchPlacesDto } from './dto/search-places.dto'
import { GeocodingService } from './geocoding.service'

@ApiTags('Geocoding')
@Controller('geocoding')
export class GeocodingController {
  constructor(private readonly geocodingService: GeocodingService) {}

  @Get('status')
  @ApiOperation({
    summary: 'Inspect backend geocoding provider readiness without exposing keys',
  })
  @ApiResponse({ status: 200, description: 'Geocoding provider status' })
  getStatus(): BackendGeocodingStatus {
    return this.geocodingService.getStatus()
  }

  @Get('search')
  @ApiOperation({
    summary:
      'Future backend-proxied geocoding endpoint (Step 05 keeps frontend search active)',
  })
  @ApiResponse({
    status: 501,
    description: 'Explicitly reports Step 06 server-proxy readiness state',
  })
  search(@Query() query: SearchPlacesDto): Promise<SharedPlaceResult[]> {
    return this.geocodingService.searchPlaces(query.q, query.limit)
  }
}
