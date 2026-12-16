import { Controller, Get } from '@nestjs/common'
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger'
import type { BackendMapProviderSummary } from '@raasta/shared-types'
import { MapsService } from './maps.service'

@ApiTags('Maps')
@Controller('maps')
export class MapsController {
  constructor(private readonly mapsService: MapsService) {}

  @Get('providers')
  @ApiOperation({
    summary: 'List non-secret active map visualization provider metadata',
  })
  @ApiResponse({ status: 200, description: 'Map provider catalog' })
  listProviders(): readonly BackendMapProviderSummary[] {
    return this.mapsService.getProviders()
  }
}
