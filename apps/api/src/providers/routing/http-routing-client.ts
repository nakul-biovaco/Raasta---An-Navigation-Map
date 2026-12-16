import { HttpStatus } from '@nestjs/common'
import type { LngLatCoordinate, RouteRequest } from '@raasta/shared-types'
import {
  InvalidRouteRequestException,
  NoRouteFoundException,
  UpstreamRoutingException,
} from '../../common/exceptions/domain.exceptions'

const DEFAULT_ROUTING_TIMEOUT_MS = 12_000

export function validateRouteCoordinates(request: RouteRequest): void {
  const points: Array<{ label: string; coord: LngLatCoordinate }> = [
    { label: 'origin', coord: request.origin.coordinate },
    { label: 'destination', coord: request.destination.coordinate },
    ...(request.waypoints ?? []).map((wp, idx) => ({
      label: `waypoint[${idx}]`,
      coord: wp.coordinate,
    })),
  ]

  for (const item of points) {
    if (!Array.isArray(item.coord) || item.coord.length !== 2) {
      throw new InvalidRouteRequestException(
        `Invalid ${item.label} coordinate format. Expected [longitude, latitude].`,
      )
    }
    const [lng, lat] = item.coord
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      throw new InvalidRouteRequestException(
        `Invalid ${item.label} latitude: must be between -90 and 90.`,
      )
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      throw new InvalidRouteRequestException(
        `Invalid ${item.label} longitude: must be between -180 and 180.`,
      )
    }
  }

  const [oLng, oLat] = request.origin.coordinate
  const [dLng, dLat] = request.destination.coordinate
  if (Math.abs(oLat - dLat) < 1e-6 && Math.abs(oLng - dLng) < 1e-6) {
    throw new InvalidRouteRequestException(
      'Origin and destination coordinates must not be identical.',
    )
  }
}

export interface ExecuteRoutingHttpOptions {
  provider: string
  url: string
  method?: 'GET' | 'POST'
  body?: unknown
  timeoutMs?: number
}

/**
 * Executes a server-side routing HTTP request with timeout enforcement and
 * strict sanitization so provider credentials or stack traces are never exposed.
 */
export async function fetchRoutingJson<T>(
  options: ExecuteRoutingHttpOptions,
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_ROUTING_TIMEOUT_MS
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  let response: Response
  try {
    response = await fetch(options.url, {
      method: options.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        ...(options.body !== undefined
          ? { 'Content-Type': 'application/json' }
          : {}),
      },
      ...(options.body !== undefined
        ? { body: JSON.stringify(options.body) }
        : {}),
      signal: controller.signal,
    })
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new UpstreamRoutingException({
        code: 'ROUTING_PROVIDER_TIMEOUT',
        message: `Routing provider "${options.provider}" timed out after ${timeoutMs}ms. Please try again.`,
        statusCode: HttpStatus.GATEWAY_TIMEOUT,
        provider: options.provider,
      })
    }

    throw new UpstreamRoutingException({
      code: 'ROUTING_PROVIDER_UNAVAILABLE',
      message: `Unable to reach the "${options.provider}" routing service. Please try again shortly.`,
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      provider: options.provider,
    })
  } finally {
    clearTimeout(timer)
  }

  let parsedBody: unknown = null
  try {
    const rawText = await response.text()
    parsedBody = rawText.trim().length > 0 ? JSON.parse(rawText) : null
  } catch {
    if (!response.ok) {
      throw mapUpstreamHttpError(options.provider, response.status, null, response.headers)
    }
    throw new UpstreamRoutingException({
      code: 'ROUTING_MALFORMED_RESPONSE',
      message: `Received a malformed response from routing provider "${options.provider}".`,
      statusCode: HttpStatus.BAD_GATEWAY,
      provider: options.provider,
    })
  }

  if (!response.ok) {
    throw mapUpstreamHttpError(
      options.provider,
      response.status,
      parsedBody,
      response.headers,
    )
  }

  if (parsedBody === null || typeof parsedBody !== 'object') {
    throw new UpstreamRoutingException({
      code: 'ROUTING_MALFORMED_RESPONSE',
      message: `Routing provider "${options.provider}" returned an empty or unexpected payload.`,
      statusCode: HttpStatus.BAD_GATEWAY,
      provider: options.provider,
    })
  }

  return parsedBody as T
}

function mapUpstreamHttpError(
  provider: string,
  status: number,
  body: unknown,
  headers: Headers,
): Error {
  const safeDetail = extractSafeUpstreamMessage(body)

  if (status === 401 || status === 403) {
    return new UpstreamRoutingException({
      code: 'ROUTING_PROVIDER_AUTH_ERROR',
      message: `Routing provider "${provider}" rejected server authentication credentials. Verify backend API key configuration.`,
      statusCode: HttpStatus.BAD_GATEWAY,
      provider,
    })
  }

  if (status === 429) {
    const retryAfterRaw = headers.get('retry-after')
    const retryAfterSeconds =
      retryAfterRaw && /^\d+$/.test(retryAfterRaw.trim())
        ? Number(retryAfterRaw.trim())
        : undefined
    return new UpstreamRoutingException({
      code: 'ROUTING_RATE_LIMIT',
      message: `Routing provider "${provider}" rate limit reached. Please retry shortly.`,
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      provider,
      retryAfterSeconds,
    })
  }

  if (status === 400) {
    if (safeDetail && /no route|not found|unreachable/i.test(safeDetail)) {
      return new NoRouteFoundException(provider, safeDetail)
    }
    return new InvalidRouteRequestException(
      safeDetail ?? `Routing request parameters were rejected by "${provider}".`,
    )
  }

  if (status === 404 || status === 422) {
    return new NoRouteFoundException(provider, safeDetail)
  }

  if (status >= 500) {
    return new UpstreamRoutingException({
      code: 'ROUTING_PROVIDER_UNAVAILABLE',
      message: `Routing provider "${provider}" is temporarily unavailable (HTTP ${status}).`,
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      provider,
    })
  }

  return new UpstreamRoutingException({
    code: 'ROUTING_UPSTREAM_ERROR',
    message:
      safeDetail ??
      `Routing provider "${provider}" returned an unexpected error (HTTP ${status}).`,
    statusCode: HttpStatus.BAD_GATEWAY,
    provider,
  })
}

function extractSafeUpstreamMessage(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined
  const record = body as Record<string, unknown>
  const candidate =
    typeof record.title === 'string'
      ? record.title
      : typeof record.message === 'string'
        ? record.message
        : typeof record.error === 'string'
          ? record.error
          : undefined

  if (!candidate) return undefined
  // Redact any accidental apiKey/key query fragments if echoed by an upstream proxy.
  return candidate.replace(/(apiKey|key)=[^&\s]+/gi, '$1=[REDACTED]').slice(0, 240)
}
