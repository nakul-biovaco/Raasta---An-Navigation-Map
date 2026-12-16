import { randomUUID } from 'node:crypto'
import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common'
import { Observable } from 'rxjs'
import { tap } from 'rxjs/operators'
import type { Request, Response } from 'express'

@Injectable()
export class RequestLoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HttpRequest')

  intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    const http = context.switchToHttp()
    const request = http.getRequest<Request & { requestId?: string }>()
    const response = http.getResponse<Response>()

    const requestId = randomUUID().slice(0, 8)
    request.requestId = requestId
    response.setHeader('x-request-id', requestId)

    const startTime = Date.now()
    const path = (request.originalUrl ?? request.url).split('?')[0]

    return next.handle().pipe(
      tap({
        next: () => {
          const durationMs = Date.now() - startTime
          this.logger.log(
            `[${requestId}] ${request.method} ${path} ${response.statusCode} (${durationMs}ms)`,
          )
        },
        error: () => {
          const durationMs = Date.now() - startTime
          this.logger.warn(
            `[${requestId}] ${request.method} ${path} failed (${durationMs}ms)`,
          )
        },
      }),
    )
  }
}
