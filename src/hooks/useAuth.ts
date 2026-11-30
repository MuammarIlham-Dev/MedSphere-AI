import { useAuthStore } from '@/stores/authStore';
import { useEffect } from 'react';
export function useAuth() {
  const store = useAuthStore();
  const { status, init } = store;
  useEffect(() => {
    if (status === 'loading') void init();
  }, [status, init]);
  return store;
}
