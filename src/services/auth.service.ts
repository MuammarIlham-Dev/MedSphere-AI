import { supabase } from '@/lib/supabase';
import { ApiError } from '@/lib/api';
export interface SignupDemographics {
  dob?: string;
  gender?: 'male' | 'female' | 'other';
  city?: string;
}

export const authService = {
  signInEmail: (email: string, password: string, captchaToken?: string) =>
    supabase.auth.signInWithPassword({ email, password, options: { captchaToken } }),

  signUpEmail: (
    email: string,
    password: string,
    fullName: string,
    role: string,
    captchaToken?: string,
    demographics?: SignupDemographics,
  ) => {
    const metadata: Record<string, string> = { full_name: fullName, role };
    if (demographics?.dob?.trim()) metadata.dob = demographics.dob.trim();
    if (demographics?.gender) metadata.gender = demographics.gender;
    if (demographics?.city?.trim()) metadata.city = demographics.city.trim();
    return supabase.auth.signUp({
      email,
      password,
      options: { data: metadata, captchaToken, emailRedirectTo: window.location.origin },
    });
  },

  signInGoogle: () =>
    supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${window.location.origin}/app` } }),

  resendConfirmationEmail: (email: string) =>
    supabase.auth.resend({
      type: 'signup',
      email,
      options: { emailRedirectTo: window.location.origin },
    }),

  sendPhoneOtp: (phone: string, captchaToken?: string) =>
    supabase.auth.signInWithOtp({ phone, options: { captchaToken } }),

  verifyPhoneOtp: (phone: string, token: string) =>
    supabase.auth.verifyOtp({ phone, token, type: 'sms' }),

  resetPassword: (email: string) =>
    supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/reset` }),

  updatePassword: (password: string) =>
    supabase.auth.updateUser({ password }),

  /** True when user authenticated at AAL1 but must complete TOTP (AAL2). */
  needsMfaChallenge: async () => {
    const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    return data?.nextLevel === 'aal2' && data.currentLevel !== 'aal2';
  },

  listMfaFactors: () => supabase.auth.mfa.listFactors(),

  verifyEnrolledTotp: async (factorId: string, code: string) => {
    const challenge = await supabase.auth.mfa.challenge({ factorId });
    if (challenge.error) throw challenge.error;
    return supabase.auth.mfa.verify({ factorId, challengeId: challenge.data.id, code });
  },

  unenrollMfa: (factorId: string) => supabase.auth.mfa.unenroll({ factorId }),

  verifyMfaTotp: async (code: string) => {
    const factors = await supabase.auth.mfa.listFactors();
    const totp = factors.data?.totp.find((f) => f.status === 'verified') ?? factors.data?.totp[0];
    if (!totp) throw new ApiError('MFA_NONE', 'No TOTP factor enrolled');
    const challenge = await supabase.auth.mfa.challenge({ factorId: totp.id });
    if (challenge.error) throw challenge.error;
    return supabase.auth.mfa.verify({ factorId: totp.id, challengeId: challenge.data.id, code });
  },

  enrollTotp: () => supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'MedSphere Authenticator' }),

  syncMfaStatus: async () => {
    const { error } = await supabase.rpc('sync_my_mfa_status');
    return { error };
  },
};
