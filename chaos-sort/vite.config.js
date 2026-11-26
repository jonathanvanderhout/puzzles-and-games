import { defineConfig } from 'vite';

// Single index.html, one ES module entry (src/main.js). Desktop-only game:
// the canvas fills the whole browser window.
export default defineConfig({
  server: { host: true },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // src/main.js uses top-level await (await RAPIER.init()).
    target: 'esnext',
  },
});
