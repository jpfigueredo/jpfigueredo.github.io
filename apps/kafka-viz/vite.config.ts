import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  base: '/apps/kafka-viz/',
  // Fixed port: the site's iframe points here in `yarn start:dev`
  // (apps.kafkaViz.devUrl in packages/config).
  server: { port: 5175, strictPort: true },
  css: {
    preprocessorOptions: {
      scss: {
        loadPaths: [path.resolve(__dirname, '../../packages/ui/src')],
      },
    },
  },
});
