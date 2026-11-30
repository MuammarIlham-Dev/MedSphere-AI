import { describe, it, expect } from 'vitest';
import { queryClient } from './queryClient';
import { ApiError } from './api';

const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

describe('queryClient default retry policy', () => {
  it('never retries auth/permission/not-found errors and caps transient retries at 2', () => {
    const retry = queryClient.getDefaultOptions().queries?.retry;
    expect(typeof retry).toBe('function');
    if (typeof retry !== 'function') return;

    expect(retry(0, new ApiError('UNAUTHORIZED', 'denied'))).toBe(false);
    expect(retry(0, new ApiError('FORBIDDEN', 'blocked'))).toBe(false);
    expect(retry(0, new ApiError('PGRST301', 'jwt expired'))).toBe(false);
    expect(retry(0, httpError(401))).toBe(false);
    expect(retry(0, httpError(403))).toBe(false);
    expect(retry(0, httpError(404))).toBe(false);

    expect(retry(0, httpError(503))).toBe(true);
    expect(retry(1, httpError(503))).toBe(true);
    expect(retry(2, httpError(503))).toBe(false);
  });
});
