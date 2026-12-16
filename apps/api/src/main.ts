import 'reflect-metadata'
import { Logger, ValidationPipe } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { NestFactory } from '@nestjs/core'
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger'
import { AppModule } from './app.module'

async function bootstrap(): Promise<void> {
  const logger = new Logger('Bootstrap')
  const app = await NestFactory.create(AppModule, {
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
      if (!origin || frontendOrigins.includes(origin)) {
        callback(null, true)
        return
      }
      callback(new Error('Origin not permitted by CORS policy'))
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

  const swaggerConfig = new DocumentBuilder()
    .setTitle('RaastaAI India API')
    .setDescription(
      'Modular monolith REST API foundation for routing providers, vehicle profiles, geocoding, maps metadata, and dependency health checks.',
    )
    .setVersion(version)
    .build()

  const document = SwaggerModule.createDocument(app, swaggerConfig)
  SwaggerModule.setup('api/docs', app, document)

  await app.listen(port)
  logger.log(
    `RaastaAI India API (${nodeEnv} v${version}) listening on http://localhost:${port}/api/v1 (Swagger: /api/docs)`,
  )
}

void bootstrap()
