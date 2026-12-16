import { Controller, Get } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import {
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger'
import type {
  ApiHealthStatus,
  ApiReadinessStatus,
} from '@raasta/shared-types'
import { DependencyUnavailableException } from '../../common/exceptions/domain.exceptions'
import { DatabaseService } from '../../database/database.service'
import { RedisService } from '../../redis/redis.service'

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly configService: ConfigService,
    private readonly databaseService: DatabaseService,
    private readonly redisService: RedisService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Check API liveness and application metadata' })
  @ApiResponse({ status: 200, description: 'API service is running' })
  getHealth(): ApiHealthStatus {
    return {
      status: 'ok',
      version: this.configService.get<string>('version') ?? '0.6.0',
      environment: this.configService.get<string>('nodeEnv') ?? 'development',
      timestamp: new Date().toISOString(),
    }
  }

  @Get('ready')
  @ApiOperation({
    summary: 'Check PostgreSQL/PostGIS and Redis dependency readiness',
  })
  @ApiResponse({ status: 200, description: 'All required dependencies are up' })
  @ApiResponse({
    status: 503,
    description: 'One or more dependencies are unavailable',
  })
  async getReadiness(): Promise<ApiReadinessStatus> {
    const version = this.configService.get<string>('version') ?? '0.6.0'
    const environment =
      this.configService.get<string>('nodeEnv') ?? 'development'
    const timestamp = new Date().toISOString()

    const [postgres, redis] = await Promise.all([
      this.databaseService.checkHealth(),
      this.redisService.checkHealth(),
    ])

    const allReady = postgres.status === 'up' && redis.status === 'up'
    const payload: ApiReadinessStatus = {
      status: allReady ? 'ready' : 'degraded',
      version,
      environment,
      timestamp,
      dependencies: {
        postgres,
        redis,
      },
    }

    if (!allReady) {
      throw new DependencyUnavailableException(
        'Required infrastructure dependencies are not ready.',
        payload as unknown as Record<string, unknown>,
      )
    }

    return payload
  }
}
