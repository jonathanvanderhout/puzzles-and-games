// Where scripts write screenshots and audio: test-output/ in the project
// (gitignored), or $OUT if set.
import { mkdirSync } from 'fs';
export const OUT = process.env.OUT || new URL('../test-output', import.meta.url).pathname;
mkdirSync(OUT, {recursive: true});
