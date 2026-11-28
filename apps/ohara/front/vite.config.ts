import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// base './' mantém os assets relativos ao index.html — desacopla do path de deploy
// (o path final /apps/ohara/front/ vira problema do compose:pages, não do build).
// No `vite dev` o app é servido no mesmo path em que é publicado, como o
// kafka-viz (apps.ohara em packages/config); com './' o dev server o serviria em /.
export default defineConfig(({ command }) => ({
  plugins: [react()],
  base: command === 'serve' ? '/apps/ohara/front/' : './',
  // Fixed port: the site's iframe points here in `yarn start:dev`
  // (apps.ohara.devUrl in packages/config).
  server: { port: 5174, strictPort: true },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
  },
}));
