import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  MinLength,
} from 'class-validator'

export class SearchPlacesDto {
  @ApiProperty({
    description: 'Place search text inside India',
    minLength: 3,
    example: 'Nagpur',
  })
  @IsString()
  @MinLength(3)
  q!: string

  @ApiPropertyOptional({ minimum: 1, maximum: 10, default: 6 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  limit?: number
}
