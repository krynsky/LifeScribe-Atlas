import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  const isDemo = mode === 'demo' || process.env.VITE_DEMO_MODE === 'true';
  return {
    base: isDemo ? process.env.VITE_BASE_PATH || '/atlas/demo/' : '/',
    publicDir: isDemo ? 'demo-static' : 'public',
    plugins: [react(), tailwindcss()],
    define: isDemo
      ? {
          'import.meta.env.VITE_DEMO_MODE': JSON.stringify('true'),
        }
      : undefined,
    build: {
      outDir: isDemo ? 'dist-demo' : 'dist',
      emptyOutDir: true,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('maplibre-gl')) return 'vendor-maplibre';
            if (id.includes('recharts') || id.includes('d3-') || id.includes('victory-vendor')) {
              return 'vendor-charts';
            }
            if (
              id.includes('react-dom') ||
              id.includes('react-router') ||
              id.includes('@tanstack/react-query') ||
              /node_modules[\\/]react[\\/]/.test(id)
            ) {
              return 'vendor-react';
            }
            return undefined;
          },
        },
      },
    },
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: 'http://127.0.0.1:8749',
          changeOrigin: false,
        },
      },
    },
  };
});
