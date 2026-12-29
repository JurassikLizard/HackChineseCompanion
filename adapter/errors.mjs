// Error type and helpers shared by the Hack Chinese adapter.

export class ApiError extends Error {
  constructor(code, message, { status = 400, retryable = false } = {}) {
    super(message || code);
    this.name = 'ApiError';
    this.code = code || 'upstream_rejected';
    this.status = status;
    this.retryable = Boolean(retryable);
  }

  toJSON() {
    return { error: { code: this.code, message: this.message, retryable: this.retryable } };
  }
}

export const err = {
  unauthenticated: (message = 'Sign in to your adapter to continue.') =>
    new ApiError('unauthenticated', message, { status: 401, retryable: false }),
  notFound: (message = 'Not found.') =>
    new ApiError('not_found', message, { status: 404, retryable: false }),
  notSupported: (message = 'This feature is not supported by the observed Hack Chinese protocol.') =>
    new ApiError('not_supported', message, { status: 422, retryable: false }),
  pendingReview: (message = 'This account uses the newer study flow, which is not enabled in this adapter yet.') =>
    new ApiError('not_supported_pending_review', message, { status: 422, retryable: false }),
  rejected: (message = 'The upstream service rejected the request.', opts = {}) =>
    new ApiError('upstream_rejected', message, { status: 422, ...opts }),
  unavailable: (message = 'Could not reach Hack Chinese.', { retryable = true } = {}) =>
    new ApiError('upstream_unavailable', message, { status: 502, retryable }),
  sessionExpired: (message = 'This study session has ended. Start a new one from Home.') =>
    new ApiError('session_expired', message, { status: 409, retryable: false }),
  rateLimited: (message = 'Hack Chinese asked us to slow down. Try again shortly.') =>
    new ApiError('rate_limited', message, { status: 429, retryable: true }),
};
