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
