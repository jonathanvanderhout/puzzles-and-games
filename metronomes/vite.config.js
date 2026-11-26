import { defineConfig } from 'vite';

// Same shape as slang/frontend: one index.html, one ES module entry
// (src/main.js). Top-level await (RAPIER.init()) needs an esnext target.
export default defineConfig({
  base: './',            // relative asset paths: works at the site root or in any subfolder
  server: { host: true },
  build: { outDir: 'dist', emptyOutDir: true, target: 'esnext' },
});
