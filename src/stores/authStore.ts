import { unwrap } from '@/lib/api';
import { supabase } from '@/lib/supabase';
import { closeAbly } from '@/lib/ably';
import { closeBloodAbly } from '@/lib/bloodAbly';
import { closeEmergencyAbly } from '@/lib/emergencyAbly';
import { logger } from '@/lib/logger';
import { clearOfflineMedicalId } from '@/lib/offlineMedicalId';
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

function clearClientSessionArtifacts(): void {
  closeAbly();
  closeBloodAbly();
  closeEmergencyAbly();
  clearOfflineMedicalId();
  queryClient.clear();
}

const DEV_BYPASS_USER_ID = '00000000-0000-4000-8000-000000000001';
export const DEV_PROFILE_STORAGE_KEY = 'medsphere_dev_profile';

function readDevProfileOverrides(): Partial<Profile> {
  try {
    const raw = localStorage.getItem(DEV_PROFILE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Partial<Profile>) : {};
  } catch {
    return {};
  }
}

let authListenerAttached = false;

export const useAuthStore = create<AuthState>((set, get) => ({
  status: 'loading',
  session: null,
  profile: null,
  mfaRequired: false,

  init: async () => {
    if (import.meta.env.DEV && localStorage.getItem('dev_bypass') === '1') {
      const role = (localStorage.getItem('dev_role') as Role) || 'citizen';
      const devSession: Session = {
        access_token: 'dev',
        refresh_token: 'dev',
        expires_in: 9999,
        token_type: 'bearer',
        user: {
          id: DEV_BYPASS_USER_ID,
          app_metadata: {},
          user_metadata: {},
          aud: 'authenticated',
          created_at: '',
        },
      };
      set({
        session: devSession,
        profile: {
          id: DEV_BYPASS_USER_ID,
          role,
          full_name: `Dev ${role}`,
          created_at: new Date().toISOString(),
          ...readDevProfileOverrides(),
        } as Profile,
        mfaRequired: false,
        status: 'signedIn',
      });
      return;
    }

    // Attach the auth listener synchronously before any await so concurrent init() calls never stack listeners.
    if (!authListenerAttached) {
      authListenerAttached = true;
      supabase.auth.onAuthStateChange(async (_event, session) => {
        if (import.meta.env.DEV && localStorage.getItem('dev_bypass') === '1') return;
        if (session) {
          try {
            const [, mfaPending] = await Promise.all([
              get().refreshProfile(),
              checkMfaRequired(),
            ]);
            set({ session, mfaRequired: mfaPending, status: 'signedIn' });
          } catch (error) {
            logger.error('Auth state refresh failed', error);
            clearClientSessionArtifacts();
            set({ session: null, profile: null, mfaRequired: false, status: 'signedOut' });
          }
        } else {
          clearClientSessionArtifacts();
          set({ session: null, profile: null, mfaRequired: false, status: 'signedOut' });
        }
      });
    }

    try {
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
    } catch (error) {
      logger.error('Auth initialization failed', error);
      clearClientSessionArtifacts();
      set({ session: null, profile: null, mfaRequired: false, status: 'signedOut' });
    }
  },

  refreshProfile: async () => {
    if (import.meta.env.DEV && localStorage.getItem('dev_bypass') === '1') {
      const role = (localStorage.getItem('dev_role') as Role) || 'citizen';
      set({
        profile: {
          id: DEV_BYPASS_USER_ID,
          role,
          full_name: `Dev ${role}`,
          created_at: new Date().toISOString(),
          ...readDevProfileOverrides(),
        } as Profile,
      });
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
    clearClientSessionArtifacts();
    set({ session: null, profile: null, mfaRequired: false, status: 'signedOut' });
  },

  hasRole: (...roles) => {
    const p = get().profile;
    return !!p && roles.includes(p.role);
  },
}));

useAuthStore.getState().init();
