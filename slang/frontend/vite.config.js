import { defineConfig } from 'vite';

// The game is a single index.html that loads a few classic scripts (api.js,
// art.js, tree.js, designer.js) which share state via browser globals
// (window.Tree, window.Designer, SlangAPI, and bare functions like
// drawAxolotl). They must stay classic scripts — see index.html.
//
// The API (see ../api) is a separate process. The frontend always talks to it
// same-origin under /api (see public/api.js); in dev we proxy that to the local
// uvicorn process here — the one place the port is configured. Override the
// target with API_TARGET when the backend isn't on the default port.
const API_TARGET = process.env.API_TARGET || 'http://localhost:8000';

export default defineConfig({
  server: {
    proxy: {
      // /api/users → <API_TARGET>/users (strip the prefix, matching prod).
      // Note the trailing slash / regex anchor: a bare '/api' prefix would
      // also swallow the classic script request for '/api.js'.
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
