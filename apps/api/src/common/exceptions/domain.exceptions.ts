import { HttpException, HttpStatus } from '@nestjs/common'

export class ProviderNotConfiguredException extends HttpException {
  constructor(providerName: string, detail?: string) {
    super(
      {
        code: 'PROVIDER_NOT_CONFIGURED',
        message:
          detail ??
          `Routing provider "${providerName}" is not configured. Configure server credentials to enable real road routing.`,
        details: { provider: providerName },
      },
      HttpStatus.NOT_IMPLEMENTED,
    )
  }
}

export class DependencyUnavailableException extends HttpException {
  constructor(message: string, details?: Record<string, unknown>) {
    super(
      {
        code: 'DEPENDENCY_UNAVAILABLE',
        message,
        ...(details ? { details } : {}),
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    )
  }
}

export class InvalidRouteRequestException extends HttpException {
  constructor(message: string, details?: Record<string, unknown>) {
    super(
      {
        code: 'INVALID_ROUTE_REQUEST',
        message,
        ...(details ? { details } : {}),
      },
      HttpStatus.BAD_REQUEST,
    )
  }
}

export class UnsupportedVehicleProfileException extends HttpException {
  constructor(
    vehicleCategory: string,
    providerName: string,
    supportedCategories: string[],
  ) {
    super(
      {
        code: 'UNSUPPORTED_VEHICLE_PROFILE',
        message: `Vehicle profile "${vehicleCategory}" is not supported by the "${providerName}" routing provider. Supported profiles: ${supportedCategories.join(', ')}.`,
        details: {
          vehicleCategory,
          provider: providerName,
          supportedVehicleCategories: supportedCategories,
        },
      },
      HttpStatus.UNPROCESSABLE_ENTITY,
    )
  }
}

export class NoRouteFoundException extends HttpException {
  constructor(providerName: string, message?: string) {
    super(
      {
        code: 'NO_ROUTE_FOUND',
        message:
          message ??
          `No drivable road route could be found between the selected locations using ${providerName}.`,
        details: { provider: providerName },
      },
      HttpStatus.UNPROCESSABLE_ENTITY,
    )
  }
}

export type UpstreamRoutingErrorCode =
  | 'ROUTING_PROVIDER_TIMEOUT'
  | 'ROUTING_RATE_LIMIT'
  | 'ROUTING_PROVIDER_UNAVAILABLE'
  | 'ROUTING_MALFORMED_RESPONSE'
  | 'ROUTING_PROVIDER_AUTH_ERROR'
  | 'ROUTING_UPSTREAM_ERROR'

export class UpstreamRoutingException extends HttpException {
  constructor(options: {
    code: UpstreamRoutingErrorCode
    message: string
    statusCode: HttpStatus
    provider: string
    retryAfterSeconds?: number
  }) {
    super(
      {
        code: options.code,
        message: options.message,
        details: {
          provider: options.provider,
          ...(options.retryAfterSeconds !== undefined
            ? { retryAfterSeconds: options.retryAfterSeconds }
            : {}),
        },
      },
      options.statusCode,
    )
  }
}

export class RateLimitExceededException extends HttpException {
  constructor(retryAfterSeconds: number) {
    super(
      {
        code: 'RATE_LIMIT_EXCEEDED',
        message: `Too many route calculation requests. Please wait ${retryAfterSeconds}s and try again.`,
        details: { retryAfterSeconds },
      },
      HttpStatus.TOO_MANY_REQUESTS,
    )
  }
}
