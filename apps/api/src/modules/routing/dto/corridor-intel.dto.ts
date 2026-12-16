import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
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
  CorridorPoiRequestPayload,
  CorridorTrafficRequestPayload,
  LngLatCoordinate,
  RoadsidePoiCategory,
  VehicleCategory,
} from '@raasta/shared-types'
import { LatLngPointDto } from './calculate-route.dto'

export class CorridorPoiRequestDto implements CorridorPoiRequestPayload {
  @ApiProperty({ type: LatLngPointDto })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => LatLngPointDto)
  origin!: LatLngPointDto

  @ApiPropertyOptional({ type: LatLngPointDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => LatLngPointDto)
  destination?: LatLngPointDto

  @ApiPropertyOptional({ isArray: true, example: [[79.0882, 21.1458]] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3500)
  routeCoordinates?: LngLatCoordinate[]

  @ApiProperty({ enum: ['fuel', 'hospital'] })
  @IsIn(['fuel', 'hospital'])
  category!: RoadsidePoiCategory

  @ApiPropertyOptional({
    enum: ['car', 'motorcycle', 'truck', 'bus', 'van', 'bicycle'],
  })
  @IsOptional()
  @IsIn(['car', 'motorcycle', 'truck', 'bus', 'van', 'bicycle'])
  vehicleType?: VehicleCategory

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  currentRouteAlongMeters?: number
}

export class CorridorTrafficRequestDto implements CorridorTrafficRequestPayload {
  @ApiProperty()
  @IsString()
  routeId!: string

  @ApiProperty({ isArray: true, example: [[79.0882, 21.1458]] })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(4000)
  coordinates!: LngLatCoordinate[]

  @ApiPropertyOptional({
    enum: ['car', 'motorcycle', 'truck', 'bus', 'van', 'bicycle'],
  })
  @IsOptional()
  @IsIn(['car', 'motorcycle', 'truck', 'bus', 'van', 'bicycle'])
  vehicleType?: VehicleCategory

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  roadNames?: string[]

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(220)
  observedSpeedKmh?: number | null

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  currentRouteAlongMeters?: number | null
}
