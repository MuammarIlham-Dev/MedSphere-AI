import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath } from 'node:url';

export default defineConfig(({ mode }) => {
  const serverEnv = loadEnv(mode, process.cwd(), '');
  const aegisTarget = serverEnv.AEGIS_RAG_URL?.trim() || 'http://127.0.0.1:8080';
  const aegisKey = serverEnv.AEGIS_API_KEY?.trim() || '';

  return {
    server: {
      host: true,
      port: 5173,
      allowedHosts: true,
      proxy: {
        '/api/aegis': {
          target: aegisTarget,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/aegis/, ''),
          configure: (proxy) => {
            proxy.on('proxyReq', (proxyReq) => {
              if (aegisKey) {
                proxyReq.setHeader('x-aegis-key', aegisKey);
              }
            });
          },
        },
      },
    },
    preview: {
      host: true,
      port: 5173,
      allowedHosts: true,
    },
    plugins: [
      react(),
      VitePWA({
        strategies: 'injectManifest',
        srcDir: 'src',
        filename: 'sw.ts',
        registerType: 'autoUpdate',
        manifest: {
          name: 'MedSphere AI',
          short_name: 'MedSphere',
          description: 'National Intelligent Public Health & Emergency Response Platform',
          theme_color: '#0e7490',
          background_color: '#f8fafc',
          display: 'standalone',
          start_url: '/',
          icons: [
            { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        injectManifest: {
          globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
          injectionPoint: 'self.__WB_MANIFEST',
        },
      }),
    ],
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    define: {
      'import.meta.env.VITE_SUPABASE_DB_URL': JSON.stringify(undefined),
    },
    build: {
      target: 'es2022',
      cssCodeSplit: true,
      rollupOptions: {
        output: {
          manualChunks: {
            vendor: ['react', 'react-dom', 'react-router-dom'],
            data: ['@supabase/supabase-js', '@tanstack/react-query', 'zustand'],
            realtime: ['ably'],
            charts: ['chart.js'],
            motion: ['gsap'],
            forms: ['react-hook-form', 'zod', '@hookform/resolvers'],
            daily: ['@daily-co/daily-js', '@daily-co/daily-react'],
            icons: ['lucide-react', 'react-icons'],
          },
        },
      },
    },
  };
});
