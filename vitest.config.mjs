import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'jsdom',
    environmentOptions: {
      jsdom: { pretendToBeVisual: true },
    },
    include: ['test/**/*.test.js'],
    setupFiles: ['test/helpers/setup.js'],
  },
})
