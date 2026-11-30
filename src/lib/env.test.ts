import { describe, it, expect, vi, afterEach } from 'vitest';

describe('env validation', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('parses configured environment variables and builds derived URLs', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_SUPABASE_URL', 'https://project.supabase.co');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon-key-with-more-than-twenty-chars');
    vi.stubEnv('VITE_APP_NAME', 'MedSphere Staging');

    const { env } = await import('./env');

    expect(env.supabaseUrl).toBe('https://project.supabase.co');
    expect(env.appName).toBe('MedSphere Staging');
    expect(env.ablyAuthUrl).toBe('https://project.supabase.co/functions/v1/ably-token');
  });

  it('fails fast when VITE_SUPABASE_URL is invalid', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_SUPABASE_URL', 'not-a-valid-url');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon-key-with-more-than-twenty-chars');

    await expect(import('./env')).rejects.toThrow(/Invalid environment/);
  });
});
