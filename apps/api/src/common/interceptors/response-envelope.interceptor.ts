import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { Observable } from 'rxjs'
import { map } from 'rxjs/operators'
import { SKIP_RESPONSE_ENVELOPE_KEY } from '../decorators/api-message.decorator'
import type { Request } from 'express'

@Injectable()
export class ResponseEnvelopeInterceptor<T> implements NestInterceptor<T> {
  constructor(private readonly reflector: Reflector) {}

  intercept(
    context: ExecutionContext,
    next: CallHandler<T>,
  ): Observable<unknown> {
    const skip = this.reflector.getAllAndOverride<boolean>(
      SKIP_RESPONSE_ENVELOPE_KEY,
      [context.getHandler(), context.getClass()],
    )
    if (skip) {
      return next.handle()
    }

    const request = context
      .switchToHttp()
      .getRequest<Request & { requestId?: string }>()

    return next.handle().pipe(
      map((data) => ({
        success: true,
        data,
        meta: {
          timestamp: new Date().toISOString(),
          path: request.originalUrl ?? request.url,
          requestId: request.requestId ?? 'req-unknown',
        },
      })),
    )
  }
}
