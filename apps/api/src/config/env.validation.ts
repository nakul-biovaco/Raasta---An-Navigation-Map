import { plainToInstance, Type } from 'class-transformer'
import {
  IsBooleanString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  validateSync,
} from 'class-validator'

export class EnvironmentVariables {
  @IsOptional()
  @IsIn(['development', 'test', 'production'])
  NODE_ENV: string = 'development'

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT?: number

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  API_PORT: number = 4000

  @IsOptional()
  @IsString()
  APP_VERSION: string = '0.6.0'

  @IsOptional()
  @IsString()
  FRONTEND_ORIGIN: string = 'http://localhost:5173,http://127.0.0.1:5173'

  @IsOptional()
  @IsString()
  DATABASE_HOST: string = 'localhost'

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  DATABASE_PORT: number = 5432

  @IsOptional()
  @IsString()
  DATABASE_NAME: string = 'raasta_ai_india'

  @IsOptional()
  @IsString()
  DATABASE_USER: string = 'raasta_admin'

  @IsOptional()
  @IsString()
  DATABASE_PASSWORD: string = 'change_me_local_postgres_password'

  @IsOptional()
  @IsBooleanString()
  DATABASE_SSL: string = 'false'

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  DATABASE_POOL_MAX: number = 10

  @IsOptional()
  @IsString()
  REDIS_HOST: string = 'localhost'

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  REDIS_PORT: number = 6379

  @IsOptional()
  @IsString()
  REDIS_PASSWORD?: string

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(15)
  REDIS_DB: number = 0

  @IsOptional()
  @IsIn(['raasta-engine', 'here', 'graphhopper', 'valhalla'])
  ROUTING_PRIMARY_PROVIDER: string = 'raasta-engine'

  @IsOptional()
  @IsString()
  ROUTING_FALLBACK_ORDER: string = 'raasta-engine,here,graphhopper,valhalla'

  @IsOptional()
  @IsString()
  HERE_API_KEY?: string

  @IsOptional()
  @IsString()
  GRAPHHOPPER_API_KEY?: string

  @IsOptional()
  @IsString()
  VALHALLA_BASE_URL?: string

  @IsOptional()
  @IsString()
  MAPTILER_API_KEY?: string
}

export function validateEnvironment(
  config: Record<string, unknown>,
): Record<string, unknown> {
  const validated = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: false,
  })

  const errors = validateSync(validated, {
    skipMissingProperties: false,
  })

  if (errors.length > 0) {
    // Log only failing variable names/constraints, never raw secret values.
    const safeFields = errors.map((err) => {
      const constraints = err.constraints
        ? Object.values(err.constraints).join('; ')
        : 'invalid value'
      return `${err.property}: ${constraints}`
    })
    throw new Error(
      `Environment validation failed for: ${safeFields.join(' | ')}`,
    )
  }

  // Require explicit DB password in production ONLY if an external database host is configured.
  const hasExternalDatabase =
    Boolean(validated.DATABASE_HOST) && validated.DATABASE_HOST !== 'localhost'
  if (
    validated.NODE_ENV === 'production' &&
    hasExternalDatabase &&
    (!validated.DATABASE_PASSWORD ||
      validated.DATABASE_PASSWORD === 'change_me_local_postgres_password')
  ) {
    throw new Error(
      'Environment validation failed: DATABASE_PASSWORD must be explicitly configured when DATABASE_HOST is set in production.',
    )
  }

  return { ...validated }
}
