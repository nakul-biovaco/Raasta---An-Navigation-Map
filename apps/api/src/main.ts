import { existsSync } from 'node:fs'
import path from 'node:path'
import 'reflect-metadata'
import { Logger, ValidationPipe } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger'
import type { NextFunction, Request, Response } from 'express'
import { AppModule } from './app.module'

function normalizeOrigin(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

function isOriginPermitted(
  requestOrigin: string | undefined,
  allowedPatterns: string[],
  requestHost?: string,
): boolean {
  if (!requestOrigin) return true
  const normalized = normalizeOrigin(requestOrigin)

  if (requestHost) {
    try {
      const parsed = new URL(normalized)
      if (parsed.host === requestHost) return true
    } catch {
      // Ignore malformed origin string
    }
  }

  for (const rawPattern of allowedPatterns) {
    const pattern = normalizeOrigin(rawPattern)
    if (!pattern) continue
    if (pattern === '*' || pattern === normalized) return true
    if (pattern.startsWith('https://*.') && normalized.startsWith('https://')) {
      const suffix = pattern.slice('https://*'.length)
      if (normalized.endsWith(suffix)) return true
    }
  }
  return false
}

function resolveFrontendDistDir(): string | null {
  const candidates = [
    path.resolve(process.cwd(), 'dist'),
    path.resolve(process.cwd(), '../../dist'),
    path.resolve(__dirname, '../../../../dist'),
    path.resolve(__dirname, '../../../../../dist'),
  ]
  for (const dir of candidates) {
    if (existsSync(path.join(dir, 'index.html'))) {
      return dir
    }
  }
  return null
}

async function bootstrap(): Promise<void> {
  const logger = new Logger('Bootstrap')
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
  })

  const configService = app.get(ConfigService)
  const port = configService.get<number>('port') ?? 4000
  const nodeEnv = configService.get<string>('nodeEnv') ?? 'development'
  const version = configService.get<string>('version') ?? '0.6.0'
  const frontendOrigins = configService.get<string[]>('frontendOrigins') ?? [
    'http://localhost:5173',
  ]

  app.enableShutdownHooks()
  app.setGlobalPrefix('api/v1')

  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (isOriginPermitted(origin, frontendOrigins)) {
        callback(null, true)
        return
      }
      callback(new Error(`Origin ${origin} not permitted by CORS policy`))
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  })

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: false,
      },
    }),
  )

  if (nodeEnv !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('RaastaAI India API')
      .setDescription(
        'Modular monolith REST API foundation for routing providers, vehicle profiles, geocoding, maps metadata, and dependency health checks.',
      )
      .setVersion(version)
      .build()

    const document = SwaggerModule.createDocument(app, swaggerConfig)
    SwaggerModule.setup('api/docs', app, document)
  }

  // When frontend `dist/` is built in unified full-stack deploy (Render/Railway/Docker), serve it seamlessly on `/`
  const distDir = resolveFrontendDistDir()
  if (distDir) {
    app.useStaticAssets(distDir, { index: false })
    const indexHtmlPath = path.join(distDir, 'index.html')
    const expressApp = app.getHttpAdapter().getInstance()
    expressApp.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' || req.path.startsWith('/api')) {
        next()
        return
      }
      res.sendFile(indexHtmlPath)
    })
    logger.log(`Serving built frontend static assets from ${distDir}`)
  }

  await app.listen(port, '0.0.0.0')
  logger.log(
    `RaastaAI India API (${nodeEnv} v${version}) listening on 0.0.0.0:${port}/api/v1 (Swagger: /api/docs)`,
  )
}

void bootstrap()
