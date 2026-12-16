import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator'
import type {
  LngLatCoordinate,
  RoutePreferenceMode,
  RouteRequest,
  VehicleCategory,
} from '@raasta/shared-types'

export class RouteWaypointDto {
  @ApiProperty({
    description: 'GeoJSON coordinate pair in [longitude, latitude] order',
    example: [79.0882, 21.1458],
    type: [Number],
  })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(2)
  @IsNumber({}, { each: true })
  coordinate!: LngLatCoordinate

  @ApiPropertyOptional({ example: 'Nagpur' })
  @IsOptional()
  @IsString()
  name?: string

  @ApiPropertyOptional({ example: 'Maharashtra, India' })
  @IsOptional()
  @IsString()
  address?: string
}

export class RouteRequestDto implements RouteRequest {
  @ApiProperty({ type: RouteWaypointDto })
  @ValidateNested()
  @Type(() => RouteWaypointDto)
  origin!: RouteWaypointDto

  @ApiProperty({ type: RouteWaypointDto })
  @ValidateNested()
  @Type(() => RouteWaypointDto)
  destination!: RouteWaypointDto

  @ApiPropertyOptional({ type: [RouteWaypointDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RouteWaypointDto)
  waypoints?: RouteWaypointDto[]

  @ApiProperty({
    enum: ['car', 'motorcycle', 'truck', 'bus', 'van', 'bicycle'],
    example: 'car',
  })
  @IsIn(['car', 'motorcycle', 'truck', 'bus', 'van', 'bicycle'])
  vehicleCategory!: VehicleCategory

  @ApiPropertyOptional({ minimum: 0, maximum: 5, example: 2 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(5)
  alternatives?: number

  @ApiPropertyOptional({ enum: ['fastest', 'shortest', 'balanced', 'scenic'] })
  @IsOptional()
  @IsIn(['fastest', 'shortest', 'balanced', 'scenic'])
  preferenceMode?: RoutePreferenceMode

  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(100)
  timeVsDistanceBias?: number

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  avoidTolls?: boolean

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  avoidHighways?: boolean

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  avoidFerries?: boolean

  @ApiPropertyOptional({
    enum: ['raasta-engine', 'here', 'graphhopper', 'valhalla'],
  })
  @IsOptional()
  @IsIn(['raasta-engine', 'here', 'graphhopper', 'valhalla'])
  preferredProvider?: string
}
