import { useMutation } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/api';
import { DEV_PROFILE_STORAGE_KEY, useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import type { Profile } from '@/types';

export function useUpdateProfile() {
  const toast = useUiStore((s) => s.toast);

  return useMutation({
    mutationFn: async (data: Partial<Profile>) => {
      const currentProfile = useAuthStore.getState().profile;
      if (!currentProfile) throw new Error('Not signed in');

      // If in dev bypass during local testing, update local store and persist overrides locally
      if (import.meta.env.DEV && localStorage.getItem('dev_bypass') === '1') {
        const merged = { ...currentProfile, ...data } as Profile;
        try {
          const prevRaw = localStorage.getItem(DEV_PROFILE_STORAGE_KEY);
          const prev = prevRaw ? (JSON.parse(prevRaw) as Record<string, unknown>) : {};
          localStorage.setItem(DEV_PROFILE_STORAGE_KEY, JSON.stringify({ ...prev, ...data }));
        } catch {
          // ignore storage quota errors
        }
        useAuthStore.setState({ profile: merged });
        return merged;
      }

      const updated = await unwrap<Profile>(
        supabase
          .from('profiles')
          .update(data)
          .eq('id', currentProfile.id)
          .select()
          .single()
      );
      
      // Refresh global auth store so UI everywhere updates
      await useAuthStore.getState().refreshProfile();
      return updated;
    },
    onSuccess: () => {
      toast('success', 'Profile updated successfully');
    },
    onError: (err) => {
      toast('error', err instanceof Error ? err.message : 'Failed to update profile');
    },
  });
}
