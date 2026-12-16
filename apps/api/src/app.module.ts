import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core'
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter'
import { RequestLoggingInterceptor } from './common/interceptors/request-logging.interceptor'
import { ResponseEnvelopeInterceptor } from './common/interceptors/response-envelope.interceptor'
import { loadConfiguration } from './config/configuration'
import { validateEnvironment } from './config/env.validation'
import { DatabaseModule } from './database/database.module'
import { GeocodingModule } from './modules/geocoding/geocoding.module'
import { HealthModule } from './modules/health/health.module'
import { MapsModule } from './modules/maps/maps.module'
import { RoutingModule } from './modules/routing/routing.module'
import { VehiclesModule } from './modules/vehicles/vehicles.module'
import { RedisModule } from './redis/redis.module'

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../../.env', '../../.env.local'],
      ignoreEnvFile: false,
      load: [loadConfiguration],
      validate: validateEnvironment,
    }),
    DatabaseModule,
    RedisModule,
    HealthModule,
    RoutingModule,
    GeocodingModule,
    VehiclesModule,
    MapsModule,
  ],
  providers: [
    {
      provide: APP_FILTER,
      useClass: AllExceptionsFilter,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: RequestLoggingInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: ResponseEnvelopeInterceptor,
    },
  ],
})
export class AppModule {}
