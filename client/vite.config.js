import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiTarget = process.env.VITE_API_TARGET || 'http://127.0.0.1:5000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // Everything under /api is proxied to Express. The browser therefore
      // only ever sees http://localhost:5173/api/videos/:lessonId/stream —
      // never a drive.google.com URL.
      '/api': {
        target: apiTarget,
        changeOrigin: true,
      },
      // Real-time notifications (Socket.IO) — needs the websocket upgrade proxied too.
      '/socket.io': {
        target: apiTarget,
        changeOrigin: true,
        ws: true,
      },
      // Admin-uploaded course thumbnails live on the API's disk and are
      // served from /uploads. Without this they 404 against the dev server
      // and every uploaded thumbnail renders as a broken image.
      '/uploads': {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
});
