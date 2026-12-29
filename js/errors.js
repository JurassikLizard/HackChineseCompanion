// Shared error type for the façade client. Shape follows API_SPECIFICATION.md §1.2:
// { error: { code, message, retryable } }

export class ApiError extends Error {
  constructor(code, message, { status = 0, retryable = false } = {}) {
    super(message || code);
    this.name = 'ApiError';
    this.code = code || 'upstream_unavailable';
    this.status = status;
    this.retryable = Boolean(retryable);
  }
}

export function errorFromResponse(status, body) {
  const err = body && typeof body === 'object' ? body.error : null;
  const code = err?.code || (status === 401 ? 'unauthenticated' : status === 404 ? 'not_found' : status === 429 ? 'rate_limited' : status >= 500 ? 'upstream_unavailable' : 'upstream_rejected');
  const message = err?.message || `The adapter replied with HTTP ${status}.`;
  const retryable = err?.retryable ?? (status >= 500 || status === 429);
  return new ApiError(code, message, { status, retryable });
}

export function friendlyErrorMessage(err) {
  if (!err) return 'Something went wrong.';
  if (err instanceof ApiError) return err.message;
  if (err.name === 'AbortError') return 'The request timed out.';
  if (err instanceof TypeError) return 'Could not reach the adapter. Check the connection and adapter URL.';
  return err.message || 'Something went wrong.';
}

export function isAuthError(err) {
  return err instanceof ApiError && ['unauthenticated', 'csrf_refresh_required', 'session_expired', 'signed_out'].includes(err.code);
}
