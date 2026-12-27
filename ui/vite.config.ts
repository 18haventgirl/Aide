import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { copyFileSync, readdirSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Keep PDF rendering assets on this origin in development and production.
for (const directory of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  const destination = fileURLToPath(new URL(`./public/pdfjs/${directory}`, import.meta.url))
  mkdirSync(destination, { recursive: true })
  // These directories contain flat PDF.js resources. Copy regular
  // files explicitly, avoiding native recursive cp on Unicode Windows paths.
  const source = fileURLToPath(new URL('./node_modules/pdfjs-dist/' + directory, import.meta.url))
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    if (entry.isFile()) copyFileSync(join(source, entry.name), join(destination, entry.name))
  }
}

const apiTarget = new URL(process.env.AIDE_API_BASE_URL || 'http://127.0.0.1:8000')
if (!['http:', 'https:'].includes(apiTarget.protocol) || apiTarget.username || apiTarget.password || apiTarget.pathname !== '/') {
  throw new Error('AIDE_API_BASE_URL must be an HTTP origin without credentials or a path')
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    proxy: {
      '/api/medical-documents': {
        target: apiTarget.origin,
        changeOrigin: false,
        timeout: 180000,
        proxyTimeout: 180000,
      },
      '/api': {
        target: apiTarget.origin,
        changeOrigin: false,
        timeout: 10000,
      },
      '/ws': {
        target: apiTarget.origin.replace(/^http/, 'ws'),
        ws: true,
        changeOrigin: false,
        timeout: 10000
      }
    }
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    minify: true,
    target: 'es2015',
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom'],
          router: ['react-router-dom']
        }
      }
    }
  }
})
