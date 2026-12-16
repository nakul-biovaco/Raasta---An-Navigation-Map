export interface ApiResponseMeta {
  timestamp: string
  path: string
  requestId: string
}

export interface ApiSuccessResponse<T> {
  success: true
  data: T
  meta: ApiResponseMeta
}

export interface ApiErrorDetails {
  code: string
  message: string
  statusCode: number
  validationErrors?: string[]
}

export interface ApiErrorResponse {
  success: false
  error: ApiErrorDetails
  meta: ApiResponseMeta
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse
