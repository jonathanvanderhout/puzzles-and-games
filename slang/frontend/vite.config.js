import { defineConfig } from 'vite';

// The game is a single index.html that loads one ES module entry point
// (src/main.js), which imports the rest of the game (render/art.js,
// render/tree.js, net/api.js, designer.js) via explicit import/export. Vite
// bundles the whole graph.
//
// The API (see ../api) is a separate process. The frontend always talks to it
// same-origin under /api (see src/net/api.js); in dev we proxy that to the local
// uvicorn process here — the one place the port is configured. Override the
// target with API_TARGET when the backend isn't on the default port.
const API_TARGET = process.env.API_TARGET || 'http://localhost:8000';

export default defineConfig({
  server: {
    host: true,   
    proxy: {
      // /api/users → <API_TARGET>/users (strip the prefix, matching prod).
      '^/api/': {
        target: API_TARGET,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // The game module uses top-level await (await RAPIER.init()).
    target: 'esnext',
  },
});
