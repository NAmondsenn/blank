import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  // To develop against a running server: BLANK_SERVER=http://localhost:8795 npm run dev (that address is the default)
  const server = loadEnv(mode, '.', 'BLANK_').BLANK_SERVER || 'http://localhost:8795'
  return {
    base: '/',
    plugins: [react()],
    server: { proxy: { '/api': server } },
    build: { assetsInlineLimit: 0 },
  }
})
