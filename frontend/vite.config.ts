/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    // Workspace packages expose TypeScript source under the "source" condition.
    conditions: ['source'],
  },
  server: { port: 5173, proxy: { '/api': process.env.VITE_API_PROXY ?? 'http://127.0.0.1:4000' } },
  preview: { port: 4173, proxy: { '/api': process.env.VITE_API_PROXY ?? 'http://127.0.0.1:4000' } },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          charts: ['recharts'],
          map: ['leaflet', 'react-leaflet'],
          table: ['@tanstack/react-table', '@tanstack/react-query'],
        },
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
});
