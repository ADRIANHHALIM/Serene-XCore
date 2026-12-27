import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tsconfigPaths from 'vite-tsconfig-paths';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendTarget = process.env.E2E_PROXY || process.env.VITE_API_BASE_URL || 'http://localhost:8080';

const MEDIA_MIME = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};

// Vite 5.0's bundled sirv mis-handles `Range: bytes=0-0` (treats 0 as falsy and returns the full file),
// suffix ranges (`bytes=-N`), and omits `Accept-Ranges: bytes` on 200 responses, breaking HTML5 video on Safari/mobile.
function staticMediaRangePlugin() {
  const createHandler = (rootDir) => (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const rawUrl = (req.url || '').split('?')[0];
    let decodedPath;
    try {
      decodedPath = decodeURIComponent(rawUrl);
    } catch {
      return next();
    }
    const ext = path.extname(decodedPath).toLowerCase();
    const mime = MEDIA_MIME[ext];
    if (!mime) return next();

    const resolvedRoot = path.resolve(rootDir);
    const filePath = path.resolve(resolvedRoot, decodedPath.replace(/^\/+/, ''));
    if (!filePath.startsWith(`${resolvedRoot}${path.sep}`)) return next();

    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch {
      return next();
    }
    if (!stat.isFile()) return next();

    const size = stat.size;
    const baseHeaders = {
      'Content-Type': mime,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=3600',
      'Last-Modified': stat.mtime.toUTCString(),
      ETag: `"${size}-${Math.trunc(stat.mtimeMs)}"`,
    };

    const rangeHeader = req.headers.range;
    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (!match || (!match[1] && !match[2])) {
        res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${size}` });
        res.end();
        return;
      }

      let start;
      let end;
      if (match[1] === '') {
        const suffix = Number.parseInt(match[2], 10);
        if (!Number.isFinite(suffix) || suffix <= 0) {
          res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${size}` });
          res.end();
          return;
        }
        start = Math.max(size - suffix, 0);
        end = size - 1;
      } else {
        start = Number.parseInt(match[1], 10);
        end = match[2] === '' ? size - 1 : Math.min(Number.parseInt(match[2], 10), size - 1);
      }

      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= size || start > end) {
        res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${size}` });
        res.end();
        return;
      }

      res.writeHead(206, {
        ...baseHeaders,
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Content-Length': end - start + 1,
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      const stream = fs.createReadStream(filePath, { start, end });
      res.on('close', () => stream.destroy());
      stream.on('error', () => {
        if (!res.headersSent) res.statusCode = 500;
        res.end();
      });
      stream.pipe(res);
      return;
    }

    res.writeHead(200, {
      ...baseHeaders,
      'Content-Length': size,
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(filePath);
    res.on('close', () => stream.destroy());
    stream.on('error', () => {
      if (!res.headersSent) res.statusCode = 500;
      res.end();
    });
    stream.pipe(res);
  };

  return {
    name: 'xcore-static-media-range',
    configureServer(server) {
      server.middlewares.use(createHandler(path.resolve(__dirname, 'public')));
    },
    configurePreviewServer(server) {
      server.middlewares.use(createHandler(path.resolve(__dirname, 'dist')));
    },
  };
}

function landingPreloadPlugin() {
  const rawBase = (process.env.VITE_PUBLIC_MEDIA_BASE_URL || '').trim().replace(/\/+$/, '');
  const posterHref = rawBase ? `${rawBase}/films/panoramic.webp` : '/films/panoramic.webp';
  return {
    name: 'xcore-landing-preload',
    transformIndexHtml(html) {
      const preloadTag = `  <link rel="preload" as="image" href="${posterHref}" type="image/webp" fetchpriority="high" />`;
      return html.replace('</head>', `${preloadTag}\n</head>`);
    },
  };
}

export default defineConfig({
  ...(process.env.VITE_CACHE_DIR ? { cacheDir: process.env.VITE_CACHE_DIR } : {}),
  build: {
    outDir: 'dist',
    target: 'es2020',
    sourcemap: false,
    cssCodeSplit: true,
    chunkSizeWarningLimit: 3000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('@kitware/vtk.js')) return 'vtk-vendor';
          if (id.includes('framer-motion')) return 'motion-vendor';
          if (id.includes('axios')) return 'http-vendor';
          if (id.includes('react-router') || id.includes('@remix-run') || id.includes('/react-dom/') || id.includes('/react/') || id.includes('/scheduler/')) {
            return 'react-vendor';
          }
          return undefined;
        },
      },
    },
  },
  optimizeDeps: {
    include: ['@kitware/vtk.js'],
  },
  plugins: [staticMediaRangePlugin(), landingPreloadPlugin(), tsconfigPaths(), react()],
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
