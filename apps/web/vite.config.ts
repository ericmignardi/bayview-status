import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    // In dev, the web app calls /api/* on its own origin and Vite forwards to the API.
    proxy: { '/api': 'http://127.0.0.1:4000' },
  },
});
