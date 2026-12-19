export type ErrorCode =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'CONFLICT_VERSION'
  | 'DUPLICATE_REQUEST'
  | 'SOURCE_UNAVAILABLE'
  | 'SOURCE_ACCESS_LOST'
  | 'RATE_LIMITED'
  | 'JOB_FAILED'
  | 'GRAPH_LIMIT_REACHED'
  | 'APP_CONFIGURATION_REQUIRED'
  | 'INTERNAL_ERROR';

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly transient: boolean;
  constructor(code: ErrorCode, message: string, transient = false) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.transient = transient;
  }
}

export const isAppError = (value: unknown): value is AppError => value instanceof AppError;
