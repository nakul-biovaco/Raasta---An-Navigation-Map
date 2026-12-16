import {
  CanActivate,
  ExecutionContext,
  Injectable,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { RateLimitExceededException } from '../exceptions/domain.exceptions'

interface SlidingWindowBucket {
  timestamps: number[]
}

/**
 * In-memory per-IP sliding-window guard protecting outbound paid routing API
 * quota without requiring Redis availability for basic rate control.
 */
@Injectable()
export class RouteRateLimitGuard implements CanActivate {
  private readonly buckets = new Map<string, SlidingWindowBucket>()
  private readonly windowMs = Number(
    process.env.ROUTING_RATE_LIMIT_WINDOW_MS ?? 60_000,
  )
  private readonly maxRequests = Number(
    process.env.ROUTING_RATE_LIMIT_MAX ?? 30,
  )

  canActivate(context: ExecutionContext): boolean {
    if (process.env.NODE_ENV === 'test' && process.env.ENFORCE_RATE_LIMIT_TEST !== 'true') {
      return true
    }

    const http = context.switchToHttp()
    const request = http.getRequest<Request>()
    const response = http.getResponse<Response>()
    const key = this.extractClientKey(request)
    const now = Date.now()
    const cutoff = now - this.windowMs

    let bucket = this.buckets.get(key)
    if (!bucket) {
      bucket = { timestamps: [] }
      this.buckets.set(key, bucket)
    }

    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff)

    if (bucket.timestamps.length >= this.maxRequests) {
      const oldest = bucket.timestamps[0] ?? now
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + this.windowMs - now) / 1000),
      )
      response.setHeader('Retry-After', String(retryAfterSeconds))
      throw new RateLimitExceededException(retryAfterSeconds)
    }

    bucket.timestamps.push(now)
    this.pruneIdleBuckets(cutoff)
    return true
  }

  private extractClientKey(request: Request): string {
    const forwarded = request.headers['x-forwarded-for']
    if (typeof forwarded === 'string' && forwarded.trim().length > 0) {
      return forwarded.split(',')[0]!.trim()
    }
    return request.ip || request.socket?.remoteAddress || 'unknown'
  }

  private pruneIdleBuckets(cutoff: number): void {
    if (this.buckets.size < 250) return
    for (const [key, bucket] of this.buckets.entries()) {
      const latest = bucket.timestamps[bucket.timestamps.length - 1]
      if (!latest || latest <= cutoff) {
        this.buckets.delete(key)
      }
    }
  }
}
