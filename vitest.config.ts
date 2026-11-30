import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  define: {
    'import.meta.env.VITE_SUPABASE_DB_URL': JSON.stringify(undefined),
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    css: false,
    exclude: ['node_modules/**', 'dist/**', 'e2e/**', 'supabase/**'],
    coverage: {
      provider: 'v8',
      include: [
        'src/App.tsx',
        'src/components/auth/**/*.tsx',
        'src/lib/**/*.ts',
        'src/services/**/*.ts',
        'src/stores/**/*.ts',
        'src/pages/auth/**/*.tsx',
        'src/pages/common/ProfileSettings.tsx',
        'src/pages/services/blood-bank/BloodBankDashboard.tsx',
        'src/pages/roles/citizen/MyAppointments.tsx',
        'src/pages/services/organ-donation/OrganDashboard.tsx',
      ],
      exclude: ['src/**/*.test.*', 'src/tests/**', 'src/test/**', 'src/lib/gsap.ts', 'src/lib/animations/**'],
      thresholds: {
        lines: 80,
      },
    },
  },
});
