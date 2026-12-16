import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common'
import type { Request, Response } from 'express'

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name)

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp()
    const request = ctx.getRequest<Request & { requestId?: string }>()
    const response = ctx.getResponse<Response>()

    const requestId = request.requestId ?? 'req-unknown'
    const timestamp = new Date().toISOString()
    const path = request.originalUrl ?? request.url

    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR
    let code = 'INTERNAL_SERVER_ERROR'
    let message = 'An unexpected server error occurred.'
    let validationErrors: string[] | undefined
    let details: Record<string, unknown> | undefined

    if (exception instanceof HttpException) {
      statusCode = exception.getStatus()
      const rawResponse = exception.getResponse()

      if (typeof rawResponse === 'string') {
        message = rawResponse
      } else if (typeof rawResponse === 'object' && rawResponse !== null) {
        const body = rawResponse as Record<string, unknown>
        if (typeof body.code === 'string') {
          code = body.code
        } else {
          code =
            HttpStatus[statusCode] !== undefined
              ? String(HttpStatus[statusCode])
              : 'HTTP_ERROR'
        }

        if (Array.isArray(body.message)) {
          message = 'Request validation failed.'
          validationErrors = body.message.map(String)
          code = 'VALIDATION_ERROR'
        } else if (typeof body.message === 'string') {
          message = body.message
        }

        if (
          typeof body.details === 'object' &&
          body.details !== null &&
          !Array.isArray(body.details)
        ) {
          details = body.details as Record<string, unknown>
        }
      }
    } else if (exception instanceof Error) {
      // Log only safe internal summary on server console; never expose raw stack traces to clients.
      this.logger.error(
        `[${requestId}] Unhandled error on ${request.method} ${path}: ${exception.name}`,
      )
    }

    response.status(statusCode).json({
      success: false,
      error: {
        code,
        message,
        statusCode,
        ...(validationErrors ? { validationErrors } : {}),
        ...(details ? { details } : {}),
      },
      meta: {
        timestamp,
        path,
        requestId,
      },
    })
  }
}
