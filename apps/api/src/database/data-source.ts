import 'reflect-metadata'
import { DataSource } from 'typeorm'
import type { DataSourceOptions } from 'typeorm'
import { loadConfiguration } from '../config/configuration'
import { EnablePostgis1765800000000 } from './migrations/1765800000000-EnablePostgis'

export function createDatabaseOptions(): DataSourceOptions {
  const config = loadConfiguration()
  const isProd = config.nodeEnv === 'production'

  return {
    type: 'postgres',
    host: config.database.host,
    port: config.database.port,
    username: config.database.user,
    password: config.database.password,
    database: config.database.name,
    ssl:
      isProd && config.database.ssl ? { rejectUnauthorized: true } : false,
    synchronize: false,
    migrationsRun: false,
    logging: config.nodeEnv === 'development' ? ['error', 'warn'] : ['error'],
    entities: [],
    migrations: [EnablePostgis1765800000000],
    extra: {
      max: config.database.poolMax,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 2500,
    },
  }
}

export const AppDataSource = new DataSource(createDatabaseOptions())
