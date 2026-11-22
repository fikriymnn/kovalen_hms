import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// Dev: semua /api (REST + Socket.IO) diteruskan ke hms_api, jadi web dan API satu origin.
// Di produksi, Caddy di server hotel menyajikan hasil build dan meneruskan /api ke API.
const apiTarget = process.env.VITE_API_TARGET ?? 'http://localhost:3000';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  server: {
    host: true,
    port: 5173,
    // Docker di Windows tidak meneruskan event file; pakai polling
    watch: process.env.VITE_POLLING === 'true' ? { usePolling: true, interval: 300 } : undefined,
    proxy: {
      '/api': { target: apiTarget, ws: true },
    },
  },
  build: { sourcemap: true },
});
