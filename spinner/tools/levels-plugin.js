// Dev-server plugin: lets the in-game editor write official levels straight
// into levels/*.json, and tells the page when level files change so it can
// refresh without a reload. Only active under `npm run dev`.
//
//   POST /__levels/save  {slug|null, level} → writes levels/<slug>.json and
//                         appends the slug to schedule.json if it's new
//   POST /__levels/move  {slug, delta} → swaps a level with its neighbour in
//                         schedule.json (refuses to move released levels)
//   POST /__levels/today {slug} → puts an upcoming level in today's slot; the
//                         rest from today's on move a day later
//   POST /__levels/remove {slug} → takes an upcoming level out of the schedule
// (the same as the live site's /admin/... endpoints in api/main.py)
import fs from 'node:fs';
import path from 'node:path';
import { formatLevel, normalize, slugify } from '../src/level.js';

export default function levelsPlugin() {
  let dir;
  const schedFile = () => path.join(dir, 'schedule.json');
  const readSched = () => JSON.parse(fs.readFileSync(schedFile(), 'utf8'));
  const writeSched = (m) => fs.writeFileSync(schedFile(), JSON.stringify(m, null, 2) + '\n');
  const validSlug = (s) => typeof s === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s) && s.length <= 40;
  // index of the last released level (New York date), so released order stays put
  const releasedCount = (sch) => {
    const ny = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
    const days = Math.floor((Date.parse(ny) - Date.parse(sch.start)) / 86400000);
    return Math.max(0, days + 1);
  };

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let b = '';
      req.on('data', (c) => (b += c));
      req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch (e) { reject(e); } });
    });
  }
  function send(res, code, obj) {
    res.statusCode = code;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(obj));
  }

  return {
    name: 'spinner-levels',
    apply: 'serve',
    configResolved(cfg) { dir = path.join(cfg.root, 'levels'); },
    configureServer(server) {
      server.middlewares.use('/__levels', async (req, res) => {
        try {
          if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
          const body = await readBody(req);
          const sch = readSched();
          if (req.url === '/save') {
            let slug = body.slug;
            if (slug != null && !validSlug(slug)) return send(res, 400, { error: 'bad slug' });
            if (slug == null) {
              const base = slugify(body.level?.name || 'level');
              slug = base;
              for (let n = 2; fs.existsSync(path.join(dir, slug + '.json')); n++) slug = `${base}-${n}`;
            }
            fs.writeFileSync(path.join(dir, slug + '.json'), formatLevel(normalize(body.level)));
            // the winning run from the editor's test, if this version was beaten
            // (a proof for an older version would be stale, so it goes)
            const proof = path.join(dir, 'proofs', slug + '.json');
            if (Array.isArray(body.proof) && body.proof.length) {
              fs.mkdirSync(path.dirname(proof), { recursive: true });
              fs.writeFileSync(proof, JSON.stringify({ inputs: body.proof }) + '\n');
            } else if (fs.existsSync(proof)) fs.unlinkSync(proof);
            if (!sch.levels.includes(slug)) { sch.levels.push(slug); writeSched(sch); }
            return send(res, 200, { slug, number: sch.levels.indexOf(slug) + 1 });
          }
          if (req.url === '/move') {
            const i = sch.levels.indexOf(body.slug), j = i + Math.sign(body.delta || 0);
            const fixed = releasedCount(sch);
            if (i < 0 || j < 0 || j >= sch.levels.length) return send(res, 400, { error: 'cannot move' });
            if (Math.min(i, j) < fixed) return send(res, 400, { error: 'released levels keep their place' });
            [sch.levels[i], sch.levels[j]] = [sch.levels[j], sch.levels[i]];
            writeSched(sch);
            return send(res, 200, { ok: true });
          }
          if (req.url === '/today' || req.url === '/remove') {
            const i = sch.levels.indexOf(body.slug), fixed = releasedCount(sch);
            if (i < 0) return send(res, 400, { error: 'not in the schedule' });
            if (i < fixed) return send(res, 400, { error: 'released levels keep their place' });
            sch.levels.splice(i, 1);
            if (req.url === '/today') sch.levels.splice(fixed - 1, 0, body.slug);
            writeSched(sch);
            return send(res, 200, { ok: true, number: fixed });
          }
          send(res, 404, { error: 'unknown' });
        } catch (e) {
          send(res, 500, { error: String(e.message || e) });
        }
      });
    },
    // a level file changed: tell the page to refetch rather than reloading it
    handleHotUpdate({ file, server }) {
      if (file.startsWith(dir + path.sep)) {
        server.ws.send({ type: 'custom', event: 'spinner:levels' });
        return [];
      }
    },
  };
}
