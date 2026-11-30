import { QueryClient } from '@tanstack/react-query';
import { ApiError } from './api';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: (failureCount, error) => {
        if (failureCount >= 2) return false;
        if (error instanceof Error && error.message === 'Not authenticated') return false;
        if (error instanceof ApiError) {
          const nonRetryCodes = ['AUTH', 'UNAUTHORIZED', 'FORBIDDEN', '401', '403', 'PGRST301'];
          if (nonRetryCodes.includes(error.code.toUpperCase())) return false;
        }
        const status = (error as { status?: number })?.status;
        if (status === 401 || status === 403 || status === 404) return false;
        return true;
      },
      refetchOnWindowFocus: true,
    },
    mutations: { retry: 0 },
  },
});
