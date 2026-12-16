import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  Min,
  ValidateNested,
} from 'class-validator'
import type {
  HazmatClass,
  VehicleAccessProfile,
  VehicleCategory,
} from '@raasta/shared-types'

export class VehicleRestrictionsDto {
  @ApiPropertyOptional({ example: 3.8 })
  @IsOptional()
  @IsNumber()
  @Min(0.5)
  heightMeters?: number

  @ApiPropertyOptional({ example: 2.5 })
  @IsOptional()
  @IsNumber()
  @Min(0.4)
  widthMeters?: number

  @ApiPropertyOptional({ example: 9.2 })
  @IsOptional()
  @IsNumber()
  @Min(1)
  lengthMeters?: number

  @ApiPropertyOptional({ example: 16200 })
  @IsOptional()
  @IsNumber()
  @Min(10)
  grossWeightKg?: number

  @ApiPropertyOptional({ example: 8100 })
  @IsOptional()
  @IsNumber()
  @Min(10)
  axleWeightKg?: number

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  hasTrailer?: boolean

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  trailerCount?: number

  @ApiProperty({
    enum: ['none', 'explosive', 'flammable', 'toxic', 'corrosive', 'other_regulated'],
    isArray: true,
  })
  @IsArray()
  @IsIn(
    ['none', 'explosive', 'flammable', 'toxic', 'corrosive', 'other_regulated'],
    { each: true },
  )
  hazmatRestrictions!: HazmatClass[]

  @ApiProperty({
    enum: [
      'standard_passenger',
      'two_wheeler',
      'light_commercial',
      'heavy_commercial',
      'public_transit',
      'non_motorized',
    ],
  })
  @IsIn([
    'standard_passenger',
    'two_wheeler',
    'light_commercial',
    'heavy_commercial',
    'public_transit',
    'non_motorized',
  ])
  accessProfile!: VehicleAccessProfile
}

export class ValidateVehicleProfileDto {
  @ApiProperty({
    enum: ['car', 'motorcycle', 'truck', 'bus', 'van', 'bicycle'],
  })
  @IsIn(['car', 'motorcycle', 'truck', 'bus', 'van', 'bicycle'])
  category!: VehicleCategory

  @ApiProperty({ type: VehicleRestrictionsDto })
  @ValidateNested()
  @Type(() => VehicleRestrictionsDto)
  restrictions!: VehicleRestrictionsDto
}
