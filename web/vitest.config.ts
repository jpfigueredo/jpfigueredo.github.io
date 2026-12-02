import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Component tests only. Kept apart from vite.config.ts so the site build
// config stays as it is.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
