import { defineConfig } from 'vite';
import base from './vite.config.mjs';

const scanPort = Number(process.env.SCAN_FRONTEND_PORT || 5187);
const authTarget = process.env.SCAN_XCORE_ORIGIN || 'http://127.0.0.1:8080';
const reconstructionPort = Number(process.env.RECONSTRUCTION_PORT || 8091);

export default defineConfig({
  ...base,
  plugins: [
    ...base.plugins,
    {
      name: 'scan-gateway-health',
      configureServer(server) {
        server.middlewares.use('/scan-gateway/health', (_request, response) => {
          response.setHeader('Content-Type', 'application/json');
          response.end('{"service":"scan-gateway"}');
        });
      },
    },
  ],
  server: {
    host: '0.0.0.0',
    port: scanPort,
    strictPort: true,
    proxy: {
      '^/api/v1/auth/(login|me)$': { target: authTarget, changeOrigin: true },
      '^/scan-api/v1/reconstruct/video$': {
        target: 'http://127.0.0.1:' + reconstructionPort,
        changeOrigin: true,
        rewrite: (path) => path.slice('/scan-api'.length),
      },
    },
  },
});
