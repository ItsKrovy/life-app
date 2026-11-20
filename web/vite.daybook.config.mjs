import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('./daybook', import.meta.url))

export default defineConfig({
  root,
  cacheDir: fileURLToPath(new URL('./node_modules/.vite-daybook', import.meta.url)),
  envDir: false,
  publicDir: false,
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 4173,
    strictPort: true,
    allowedHosts: [
      'life-application-redesign-life-daybook.v0.build',
      'sb-zb80aqqkp4uw.vercel.run',
    ],
    fs: { allow: [root, fileURLToPath(new URL('./node_modules', import.meta.url))] },
  },
})
