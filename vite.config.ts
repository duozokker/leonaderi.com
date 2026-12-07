import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
import { scenesPlugin } from './build/scenes-plugin.ts'

export default defineConfig({
  plugins: [scenesPlugin()],
  test: {
    include: ['tests/**/*.test.ts'],
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        notFound: resolve(import.meta.dirname, '404.html'),
        impressum: resolve(import.meta.dirname, 'impressum/index.html'),
      },
    },
  },
})
