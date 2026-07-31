import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Relative asset paths so the build works from any static host or subpath.
  base: './',
  server: {
    host: true, // reachable from a phone on the LAN when testing in Nimiq Pay
  },
  build: {
    target: 'es2022',
  },
})
