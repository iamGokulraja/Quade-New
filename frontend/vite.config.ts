import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  esbuild: {
    drop: ['console', 'debugger'],
  },
  build: {
    target: 'esnext',
    chunkSizeWarningLimit: 800,
    minify: 'esbuild',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          if (normalized.includes('node_modules')) {
            if (normalized.includes('/@livekit/') || normalized.includes('/livekit-client/')) {
              return 'vendor-livekit';
            }
            if (
              normalized.includes('/react-big-calendar/') ||
              normalized.includes('/date-fns/') ||
              normalized.includes('/moment/')
            ) {
              return 'vendor-calendar';
            }
            if (
              normalized.includes('/recharts/') ||
              normalized.includes('/d3-') ||
              normalized.includes('/victory-vendor/')
            ) {
              return 'vendor-charts';
            }
            if (normalized.includes('/framer-motion/')) {
              return 'vendor-motion';
            }
            if (normalized.includes('/lucide-react/')) {
              return 'vendor-icons';
            }
            if (normalized.includes('/@tanstack/')) {
              return 'vendor-query';
            }
            if (normalized.includes('/react-router-dom/') || normalized.includes('/react-router/')) {
              return 'vendor-router';
            }
          }
        },
      },
    },
  },
  server: {
    port: 3000,
    open: false,
    host: true,
    allowedHosts: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        ws: true,
      },
    },
  },
});
