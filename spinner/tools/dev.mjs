// npm run dev: the API (uvicorn, with SPINNER_DEV=1 so upcoming levels are
// playable) and Vite, together. Ctrl+C stops both.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const api = path.join(root, 'api');
const py = fs.existsSync(path.join(api, 'venv/bin/python')) ? path.join(api, 'venv/bin/python') : 'python3';
const port = process.env.SPINNER_API_PORT || '5181';

const kids = [
  spawn(py, ['-m', 'uvicorn', 'main:app', '--port', port, '--reload', '--reload-dir', api], {
    cwd: api, stdio: 'inherit', env: { ...process.env, SPINNER_DEV: '1', DATABASE_NAME: path.join(api, 'dev.db') },
  }),
  spawn(path.join(root, 'node_modules/.bin/vite'), process.argv.slice(2), { cwd: root, stdio: 'inherit', env: { ...process.env, SPINNER_API_PORT: port } }),
];
const stop = () => { for (const k of kids) k.kill('SIGTERM'); process.exit(); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const k of kids) k.on('exit', stop);
