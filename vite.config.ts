import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  // To develop against a running server: BLANK_SERVER=http://localhost:8795 npm run dev (that address is the default)
  const server = loadEnv(mode, '.', 'BLANK_').BLANK_SERVER || 'http://localhost:8795'
  // changeOrigin stays off so the server sees the dev page's own Host: its check that every change comes from the page's
  // origin (Origin against Host) then passes, as it does live. Vite's string shorthand would turn it on.
  const backend = { target: server, changeOrigin: false }
  return {
    base: '/',
    plugins: [react()],
    server: { proxy: { '/api': backend, '/auth': backend } },
    build: { assetsInlineLimit: 0 },
  }
})
