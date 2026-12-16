import type {
  ApiErrorResponse,
  ApiResponse,
  ApiResponseMeta,
} from '@raasta/shared-types'

const LOCAL_DEFAULT_API_URL = 'http://localhost:4000/api/v1'
const DEFAULT_REQUEST_TIMEOUT_MS = 65000

export function isLocalDevelopmentHost(): boolean {
  if (typeof window === 'undefined') return true
  return /^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname)
}

export function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL?.trim()
  if (configured && configured.length > 0) {
    return configured.replace(/\/+$/, '')
  }
  if (!isLocalDevelopmentHost() && typeof window !== 'undefined') {
    return `${window.location.origin}/api/v1`
  }
  return LOCAL_DEFAULT_API_URL
}

export class BackendApiError extends Error {
  readonly code: string
  readonly statusCode: number
  readonly validationErrors?: string[]
  readonly details?: Record<string, unknown>
  readonly meta?: ApiResponseMeta

  constructor(options: {
    code: string
    message: string
    statusCode: number
    validationErrors?: string[]
    details?: Record<string, unknown>
    meta?: ApiResponseMeta
  }) {
    super(options.message)
    this.name = 'BackendApiError'
    this.code = options.code
    this.statusCode = options.statusCode
    this.validationErrors = options.validationErrors
    this.details = options.details
    this.meta = options.meta
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  signal?: AbortSignal
  timeoutMs?: number
}

export async function requestBackendApi<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  const url = `${getApiBaseUrl()}${normalizedPath}`

  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
  const controller = new AbortController()
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs)

  const handleExternalAbort = () => controller.abort()
  options.signal?.addEventListener('abort', handleExternalAbort, { once: true })

  const executeFetch = () =>
    fetch(url, {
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

  try {
    let response = await executeFetch()
    if (
      (response.status === 502 || response.status === 503) &&
      !controller.signal.aborted
    ) {
      await new Promise<void>((resolve) => {
        const retryTimer = window.setTimeout(resolve, 1800)
        controller.signal.addEventListener(
          'abort',
          () => {
            window.clearTimeout(retryTimer)
            resolve()
          },
          { once: true },
        )
      })
      if (!controller.signal.aborted) {
        response = await executeFetch()
      }
    }

    let parsed: ApiResponse<T> | null = null
    try {
      parsed = (await response.json()) as ApiResponse<T>
    } catch {
      parsed = null
    }

    if (!response.ok) {
      const errorPayload =
        parsed && !parsed.success
          ? (parsed as ApiErrorResponse & {
              error: ApiErrorResponse['error'] & {
                details?: Record<string, unknown>
              }
            })
          : null

      throw new BackendApiError({
        code: errorPayload?.error.code ?? `HTTP_${response.status}`,
        message:
          errorPayload?.error.message ??
          `Backend request failed with HTTP ${response.status}.`,
        statusCode: errorPayload?.error.statusCode ?? response.status,
        validationErrors: errorPayload?.error.validationErrors,
        details: errorPayload?.error.details,
        meta: errorPayload?.meta,
      })
    }

    if (!parsed || !parsed.success) {
      throw new BackendApiError({
        code: 'INVALID_API_RESPONSE',
        message: 'Unexpected response format from RaastaAI backend.',
        statusCode: response.status,
      })
    }

    return parsed.data
  } catch (err) {
    if (err instanceof BackendApiError) {
      throw err
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new BackendApiError({
        code: options.signal?.aborted ? 'REQUEST_ABORTED' : 'REQUEST_TIMEOUT',
        message: options.signal?.aborted
          ? 'Backend request was cancelled.'
          : 'Backend request timed out.',
        statusCode: 0,
      })
    }
    throw new BackendApiError({
      code: 'BACKEND_UNREACHABLE',
      message: 'RaastaAI backend service is unreachable right now.',
      statusCode: 0,
    })
  } finally {
    window.clearTimeout(timeoutId)
    options.signal?.removeEventListener('abort', handleExternalAbort)
  }
}
