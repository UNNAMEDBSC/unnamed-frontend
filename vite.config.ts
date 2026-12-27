import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  base: '/', // absolute: relative assets white-screen on trailing-slash/subpath URLs
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom'],
          ethers: ['ethers'],
          // snarkjs is intentionally NOT chunked here: it is dynamic-imported
          // on first proof so the initial bundle stays lean.
        },
      },
    },
  },
});
