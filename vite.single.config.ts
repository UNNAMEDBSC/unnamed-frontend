import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
export default defineConfig({
  plugins:[react()], base:'./',
  resolve:{ alias:{ '@': path.resolve(__dirname,'./src') } },
  build:{ outDir:'dist-single', assetsInlineLimit:100000000, chunkSizeWarningLimit:5000,
    rollupOptions:{ output:{ inlineDynamicImports:true } } }
})
