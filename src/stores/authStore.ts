import { unwrap } from '@/lib/api';
import { supabase } from '@/lib/supabase';
import { closeAbly } from '@/lib/ably';
import { closeBloodAbly } from '@/lib/bloodAbly';
import { closeEmergencyAbly } from '@/lib/emergencyAbly';
import { queryClient } from '@/lib/queryClient';
import { create } from 'zustand';
import type { Session } from '@supabase/supabase-js';
import type { Profile, Role } from '@/types';

type AuthStatus = 'loading' | 'signedOut' | 'signedIn';

interface AuthState {
  status: AuthStatus;
  session: Session | null;
  profile: Profile | null;
  mfaRequired: boolean;
  init: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
  hasRole: (...roles: Role[]) => boolean;
}

async function checkMfaRequired(): Promise<boolean> {
  try {
    const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    return data?.nextLevel === 'aal2' && data?.currentLevel !== 'aal2';
  } catch {
    return false;
  }
}

export const useAuthStore = create<AuthState>((set, get) => ({
  status: 'loading',
  session: null,
  profile: null,
  mfaRequired: false,

  init: async () => {
    if (import.meta.env.DEV && localStorage.getItem('dev_bypass') === '1') {
      const role = (localStorage.getItem('dev_role') as Role) || 'citizen';
      set({
        session: { access_token: 'dev', refresh_token: 'dev', expires_in: 9999, token_type: 'bearer', user: { id: 'dev-user-id', app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '' } } as any,
        profile: { id: 'dev-user-id', role, full_name: `Dev ${role}`, created_at: new Date().toISOString() } as Profile,
        mfaRequired: false,
        status: 'signedIn',
      });
      return;
    }

    const { data } = await supabase.auth.getSession();
    set({ session: data.session });
    if (data.session) {
      const [, mfaPending] = await Promise.all([
        get().refreshProfile(),
        checkMfaRequired(),
      ]);
      set({ mfaRequired: mfaPending, status: 'signedIn' });
    } else {
      set({ mfaRequired: false, status: 'signedOut' });
    }

    supabase.auth.onAuthStateChange(async (_event, session) => {
      if (import.meta.env.DEV && localStorage.getItem('dev_bypass') === '1') return;
      if (session) {
        const [, mfaPending] = await Promise.all([
          get().refreshProfile(),
          checkMfaRequired(),
        ]);
        set({ session, mfaRequired: mfaPending, status: 'signedIn' });
      } else {
        set({ session: null, profile: null, mfaRequired: false, status: 'signedOut' });
        closeAbly();
        closeBloodAbly();
        closeEmergencyAbly();
      }
    });
  },

  refreshProfile: async () => {
    if (import.meta.env.DEV && localStorage.getItem('dev_bypass') === '1') {
      const role = (localStorage.getItem('dev_role') as Role) || 'citizen';
      set({ profile: { id: 'dev-user-id', role, full_name: `Dev ${role}`, created_at: new Date().toISOString() } as Profile });
      return;
    }
    const { data: user } = await supabase.auth.getUser();
    if (!user.user) return set({ profile: null });
    const profile = await unwrap<Profile>(
      supabase.from('profiles').select('*').eq('id', user.user.id).single(),
    );
    set({ profile });
  },

  signOut: async () => {
    if (import.meta.env.DEV && localStorage.getItem('dev_bypass') === '1') {
      localStorage.removeItem('dev_bypass');
      localStorage.removeItem('dev_role');
    }
    await supabase.auth.signOut();
    closeAbly();
    closeBloodAbly();
    closeEmergencyAbly();
    queryClient.clear();
    set({ session: null, profile: null, mfaRequired: false, status: 'signedOut' });
  },

  hasRole: (...roles) => {
    const p = get().profile;
    return !!p && roles.includes(p.role);
  },
}));

useAuthStore.getState().init();
