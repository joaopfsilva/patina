import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  optimizeDeps: {
    // libraw-wasm spawns its decode worker via `new URL('./worker.js', import.meta.url)`;
    // esbuild pre-bundling would inline the module and break that URL.
    exclude: ['libraw-wasm'],
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
