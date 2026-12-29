import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'ui/test/**/*.test.ts'],
    testTimeout: 15000,
  },
});
