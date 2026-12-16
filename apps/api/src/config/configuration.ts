export interface AppConfiguration {
  nodeEnv: string
  port: number
  version: string
  frontendOrigins: string[]
  database: {
    host: string
    port: number
    name: string
    user: string
    password: string
    ssl: boolean
    poolMax: number
  }
  redis: {
    host: string
    port: number
    password?: string
    db: number
  }
  providers: {
    routingPrimary: 'raasta-engine' | 'here' | 'graphhopper' | 'valhalla'
    routingFallbackOrder: string[]
    hereApiKey: string
    hereBaseUrl: string
    graphHopperApiKey: string
    graphHopperBaseUrl: string
    valhallaBaseUrl: string
    mapTilerApiKey: string
  }
}

export function loadConfiguration(): AppConfiguration {
  const rawOrigins =
    process.env.FRONTEND_ORIGIN ??
    'http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173,capacitor://localhost,http://localhost'
  const frontendOrigins = rawOrigins
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)

  const rawFallback =
    process.env.ROUTING_FALLBACK_ORDER ??
    'raasta-engine,here,graphhopper,valhalla'
  const routingFallbackOrder = rawFallback
    .split(',')
    .map((id) => id.trim().toLowerCase())
    .filter(Boolean)

  const primaryRaw = (
    process.env.ROUTING_PRIMARY_PROVIDER ?? 'raasta-engine'
  ).toLowerCase()
  const routingPrimary =
    primaryRaw === 'here' ||
    primaryRaw === 'graphhopper' ||
    primaryRaw === 'valhalla'
      ? primaryRaw
      : 'raasta-engine'

  return {
    nodeEnv: process.env.NODE_ENV ?? 'development',
    port: Number(process.env.PORT ?? process.env.API_PORT ?? 4000),
    version: process.env.APP_VERSION ?? '0.6.0',
    frontendOrigins,
    database: {
      host: process.env.DATABASE_HOST ?? 'localhost',
      port: Number(process.env.DATABASE_PORT ?? 5432),
      name: process.env.DATABASE_NAME ?? 'raasta_ai_india',
      user: process.env.DATABASE_USER ?? 'raasta_admin',
      password:
        process.env.DATABASE_PASSWORD ?? 'change_me_local_postgres_password',
      ssl: process.env.DATABASE_SSL === 'true',
      poolMax: Number(process.env.DATABASE_POOL_MAX ?? 10),
    },
    redis: {
      host: process.env.REDIS_HOST ?? 'localhost',
      port: Number(process.env.REDIS_PORT ?? 6379),
      password: process.env.REDIS_PASSWORD?.trim() || undefined,
      db: Number(process.env.REDIS_DB ?? 0),
    },
    providers: {
      routingPrimary,
      routingFallbackOrder,
      hereApiKey: process.env.HERE_API_KEY?.trim() ?? '',
      hereBaseUrl:
        process.env.HERE_ROUTING_BASE_URL?.trim() ||
        'https://router.hereapi.com/v8/routes',
      graphHopperApiKey: process.env.GRAPHHOPPER_API_KEY?.trim() ?? '',
      graphHopperBaseUrl:
        process.env.GRAPHHOPPER_BASE_URL?.trim() ||
        'https://graphhopper.com/api/1',
      valhallaBaseUrl: process.env.VALHALLA_BASE_URL?.trim() ?? '',
      mapTilerApiKey: process.env.MAPTILER_API_KEY?.trim() ?? '',
    },
  }
}
