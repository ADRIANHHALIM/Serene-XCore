import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tsconfigPaths from 'vite-tsconfig-paths';

const backendTarget = process.env.E2E_PROXY || process.env.VITE_API_BASE_URL || 'http://localhost:8080';

export default defineConfig({
  ...(process.env.VITE_CACHE_DIR ? { cacheDir: process.env.VITE_CACHE_DIR } : {}),
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 3000,
  },
  optimizeDeps: {
    include: ['@kitware/vtk.js'],
  },
  plugins: [tsconfigPaths(), react()],
  server: {
    port: 5174,
    host: '0.0.0.0',
    strictPort: true,
    proxy: {
      // The draft of the assistant, a program of its own on this computer: see xcore-agent.
      ...(process.env.VITE_COPILOT_PROXY ? { '/copilot/': { target: process.env.VITE_COPILOT_PROXY, changeOrigin: true } } : {}),
      '/api': {
        target: backendTarget,
        changeOrigin: true,
        secure: false,
      },
      '/ws': {
        target: backendTarget,
        changeOrigin: true,
        secure: false,
        ws: true,
      },
      ...(process.env.E2E_PROXY || process.env.VITE_DEEPDENTAL_PROXY_BASE_URL
        ? {
            '/py-api': {
              target: process.env.E2E_PROXY || process.env.VITE_DEEPDENTAL_PROXY_TARGET || backendTarget,
              changeOrigin: true,
              secure: false,
              ws: true,
              rewrite: (path) => path.replace(/^\/py-api/, ''),
            },
          }
        : {}),
      '/stream/': {
        target: backendTarget,
        changeOrigin: true,
        secure: false,
      },
      '/preview/': {
        target: backendTarget,
        changeOrigin: true,
        secure: false,
      },
      '/density-histogram/': {
        target: backendTarget,
        changeOrigin: true,
        secure: false,
      },
      '/instances/': {
        target: backendTarget,
        changeOrigin: true,
        secure: false,
      },
      '/sr/': {
        target: backendTarget,
        changeOrigin: true,
        secure: false,
      },
      '/gallery/': {
        target: backendTarget,
        changeOrigin: true,
        secure: false,
      },
      '/metadata/': {
        target: backendTarget,
        changeOrigin: true,
        secure: false,
      },
      '/volume/': {
        target: backendTarget,
        changeOrigin: true,
        secure: false,
      },
      '/image/': {
        target: backendTarget,
        changeOrigin: true,
        secure: false,
      },
      '/thumbnail/': {
        target: backendTarget,
        changeOrigin: true,
        secure: false,
      },
      '/thumb/': {
        target: backendTarget,
        changeOrigin: true,
        secure: false,
      },
    },
  },
});
