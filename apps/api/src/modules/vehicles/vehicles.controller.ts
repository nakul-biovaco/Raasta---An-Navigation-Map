import { Controller, Get } from '@nestjs/common'
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger'
import type { VehicleProfile } from '@raasta/shared-types'
import { VehiclesService } from './vehicles.service'

@ApiTags('Vehicles')
@Controller('vehicles')
export class VehiclesController {
  constructor(private readonly vehiclesService: VehiclesService) {}

  @Get('profiles')
  @ApiOperation({
    summary:
      'List strongly typed vehicle profile foundations (restrictionsEvaluated: false)',
  })
  @ApiResponse({ status: 200, description: 'Vehicle profile definitions' })
  listProfiles(): readonly VehicleProfile[] {
    return this.vehiclesService.listProfiles()
  }
}
