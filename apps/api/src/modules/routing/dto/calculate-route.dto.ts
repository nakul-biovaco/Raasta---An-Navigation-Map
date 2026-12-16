import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator'
import type {
  CalculateRoutePayload,
  CalculateRouteVehicleInput,
  LatLngCoordinatePayload,
  RoutePreferenceMode,
  RoutePreferencesInput,
  VehicleCategory,
} from '@raasta/shared-types'

export class LatLngPointDto implements LatLngCoordinatePayload {
  @ApiProperty({ example: 21.1458, minimum: -90, maximum: 90 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-90)
  @Max(90)
  latitude!: number

  @ApiProperty({ example: 79.0882, minimum: -180, maximum: 180 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-180)
  @Max(180)
  longitude!: number

  @ApiPropertyOptional({ example: 'Nagpur' })
  @IsOptional()
  @IsString()
  name?: string

  @ApiPropertyOptional({ example: 'Nagpur, Maharashtra, India' })
  @IsOptional()
  @IsString()
  address?: string
}

export class RouteVehicleInputDto implements CalculateRouteVehicleInput {
  @ApiProperty({
    enum: ['car', 'motorcycle', 'truck', 'bus', 'van', 'bicycle'],
    example: 'car',
  })
  @IsIn(['car', 'motorcycle', 'truck', 'bus', 'van', 'bicycle'])
  type!: VehicleCategory
}

export class RoutePreferencesDto implements RoutePreferencesInput {
  @ApiPropertyOptional({
    enum: ['fastest', 'shortest', 'balanced', 'scenic'],
    example: 'fastest',
  })
  @IsOptional()
  @IsIn(['fastest', 'shortest', 'balanced', 'scenic'])
  mode?: RoutePreferenceMode

  @ApiPropertyOptional({
    description: '0 = shortest distance, 50 = balanced, 100 = fastest time',
    minimum: 0,
    maximum: 100,
    example: 100,
  })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(100)
  timeVsDistanceBias?: number

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  avoidTolls?: boolean

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  avoidHighways?: boolean
}

export class CalculateRouteDto implements CalculateRoutePayload {
  @ApiProperty({ type: LatLngPointDto })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => LatLngPointDto)
  origin!: LatLngPointDto

  @ApiProperty({ type: LatLngPointDto })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => LatLngPointDto)
  destination!: LatLngPointDto

  @ApiPropertyOptional({ type: [LatLngPointDto], maxItems: 3 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @ValidateNested({ each: true })
  @Type(() => LatLngPointDto)
  waypoints?: LatLngPointDto[]

  @ApiPropertyOptional({ minimum: 0, maximum: 4, example: 3 })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(4)
  alternatives?: number

  @ApiProperty({ type: RouteVehicleInputDto })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => RouteVehicleInputDto)
  vehicle!: RouteVehicleInputDto

  @ApiPropertyOptional({ type: RoutePreferencesDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => RoutePreferencesDto)
  preferences?: RoutePreferencesDto

  @ApiPropertyOptional({
    enum: ['raasta-engine', 'here', 'graphhopper', 'valhalla'],
  })
  @IsOptional()
  @IsIn(['raasta-engine', 'here', 'graphhopper', 'valhalla'])
  preferredProvider?: string
}
