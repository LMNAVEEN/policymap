/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // GitHub Pages serves the site under /<repo>/; the deploy workflow sets BASE_PATH.
  base: process.env.BASE_PATH ?? '/',
  plugins: [react()],
  test: {
    environment: 'node',
    projects: [
      { extends: true, test: { name: 'unit', include: ['tests/**/*.test.ts'], exclude: ['tests/performance.test.ts'] } },
      // Timings run after the rest, so other test files working in parallel do not slow them down.
      { extends: true, test: { name: 'performance', include: ['tests/performance.test.ts'], sequence: { groupOrder: 1 } } },
    ],
  },
});
