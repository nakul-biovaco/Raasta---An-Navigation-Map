import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common'
import type { DependencyCheckResult } from '@raasta/shared-types'
import { DataSource } from 'typeorm'
import { createDatabaseOptions } from './data-source'

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name)
  private readonly dataSource: DataSource

  constructor() {
    this.dataSource = new DataSource(createDatabaseOptions())
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.dataSource.initialize()
      this.logger.log('PostgreSQL + PostGIS connection pool initialized.')
    } catch {
      this.logger.warn(
        'PostgreSQL unavailable at startup; readiness checks will report degraded until reachable.',
      )
    }
  }

  async checkHealth(): Promise<
    DependencyCheckResult & { postgisEnabled?: boolean }
  > {
    const start = Date.now()
    try {
      if (!this.dataSource.isInitialized) {
        await this.dataSource.initialize()
      }
      await this.dataSource.query('SELECT 1')
      const extRows = (await this.dataSource.query(
        "SELECT extversion FROM pg_extension WHERE extname = 'postgis'",
      )) as Array<{ extversion?: string }>

      const postgisVersion = extRows[0]?.extversion
      return {
        status: 'up',
        latencyMs: Date.now() - start,
        postgisEnabled: Boolean(postgisVersion),
        ...(postgisVersion ? { version: `PostGIS ${postgisVersion}` } : {}),
      }
    } catch {
      return {
        status: 'down',
        latencyMs: Date.now() - start,
        postgisEnabled: false,
        error: 'PostgreSQL database is unreachable.',
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.dataSource.isInitialized) {
      await this.dataSource.destroy()
      this.logger.log('PostgreSQL connection pool closed.')
    }
  }
}
