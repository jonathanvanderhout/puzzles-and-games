import levelsPlugin from './tools/levels-plugin.js';

// In dev the API runs beside Vite (npm run dev starts both, see tools/dev.mjs)
// and is reached same-origin under /api, exactly like production.
const API_PORT = process.env.SPINNER_API_PORT || 5181;

export default {
  base: '/',
  build: { target: 'esnext' },
  server: { proxy: { '/api': { target: `http://127.0.0.1:${API_PORT}`, rewrite: (p) => p.replace(/^\/api/, '') } } },
  plugins: [levelsPlugin()],
};
