export type DependencyHealthState = 'up' | 'down'

export interface DependencyCheckResult {
  status: DependencyHealthState
  latencyMs?: number
  version?: string
  error?: string
}

export interface ApiHealthStatus {
  status: 'ok'
  version: string
  environment: string
  timestamp: string
}

export interface ApiReadinessStatus {
  status: 'ready' | 'degraded'
  version: string
  environment: string
  timestamp: string
  dependencies: {
    postgres: DependencyCheckResult & { postgisEnabled?: boolean }
    redis: DependencyCheckResult
  }
}
