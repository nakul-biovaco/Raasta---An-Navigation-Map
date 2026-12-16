import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { DependencyCheckResult } from '@raasta/shared-types'
import Redis from 'ioredis'

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name)
  private readonly client: Redis

  constructor(private readonly configService: ConfigService) {
    const host = this.configService.get<string>('redis.host') ?? 'localhost'
    const port = this.configService.get<number>('redis.port') ?? 6379
    const password = this.configService.get<string>('redis.password')
    const db = this.configService.get<number>('redis.db') ?? 0

    this.client = new Redis({
      host,
      port,
      ...(password ? { password } : {}),
      db,
      lazyConnect: true,
      connectTimeout: 2000,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      retryStrategy: () => null,
    })

    // Prevent unhandled socket error events from crashing the NestJS process.
    this.client.on('error', () => {
      // Reported explicitly via health checks without leaking connection credentials.
    })
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.client.connect()
      const pong = await this.client.ping()
      if (pong === 'PONG') {
        this.logger.log('Redis connection verified.')
      }
    } catch {
      this.logger.warn(
        'Redis unavailable at startup; readiness checks will report degraded until reachable.',
      )
    }
  }

  async checkHealth(): Promise<DependencyCheckResult> {
    const start = Date.now()
    try {
      if (
        this.client.status === 'wait' ||
        this.client.status === 'end' ||
        this.client.status === 'close'
      ) {
        await this.client.connect()
      }
      const pong = await this.client.ping()
      if (pong !== 'PONG') {
        return {
          status: 'down',
          latencyMs: Date.now() - start,
          error: 'Redis did not acknowledge health ping.',
        }
      }
      return {
        status: 'up',
        latencyMs: Date.now() - start,
      }
    } catch {
      return {
        status: 'down',
        latencyMs: Date.now() - start,
        error: 'Redis service is unreachable.',
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    try {
      if (this.client.status === 'ready') {
        await this.client.quit()
      } else {
        this.client.disconnect()
      }
      this.logger.log('Redis client shut down cleanly.')
    } catch {
      this.client.disconnect()
    }
  }
}
