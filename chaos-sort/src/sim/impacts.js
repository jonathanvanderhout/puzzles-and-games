// Turns Rapier collision events into damage. Only hostile objects (rocks)
// report contacts.
//   rock -> component        the component takes damage; the rock bounces on
//                            (once per pair per componentHitCooldown)
//   rock -> building, bin    the building takes damage; the rock is absorbed
//   rock -> floor            inside the building: as above; outside: nothing,
//                            it lies there until a turret gets it
//   rock -> object / rock    just physics
// Nothing here ever destroys a rock except the building taking the hit;
// breaking rocks in the air is the turrets' job (sim/bullets.js).
//
// Runs right after world.step: the event queue is drained into a list
// first and acted on second, because destroying bodies while iterating the
// queue is asking for trouble.
import { CONFIG } from '../gameConfig.js';
import { G } from '../state.js';
import { ownerOfCollider } from './world.js';
import { destroyObject } from './objects.js';
import { damageComponent } from './components.js';
import { damageBuilding, insideBuilding } from './building.js';

const recent = new Map();   // "rockId:compId" -> time of the last hit

export function tickImpacts() {
  const hits = [];
  G.eventQueue.drainCollisionEvents((h1, h2, started) => {
    if (!started) return;
    const a = ownerOfCollider(h1), b = ownerOfCollider(h2);
    if (!a || !b) return;
    hits.push([a, b]);
  });
  for (const [a, b] of hits) {
    const rock = isRock(a) ? a.ref : isRock(b) ? b.ref : null;
    if (!rock || rock.dead) continue;
    const other = a.ref === rock ? b : a;
    if (other.kind === 'object') continue;
    if (other.kind === 'component') {
      const comp = other.ref;
      if (comp.removed) continue;
      const key = `${rock.id}:${comp.id}`, last = recent.get(key);
      if (last !== undefined && G.time - last < CONFIG.defense.componentHitCooldown) continue;
      recent.set(key, G.time);
      damageComponent(comp, rock.type.damage);
      continue;
    }
    if (other.kind === 'floor' && !insideBuilding(rock.body.translation().x)) continue;
    damageBuilding(rock.type.damage);                   // 'building', 'bin', or the floor inside
    destroyObject(rock, 'impact');
  }
  if (recent.size > 256) for (const [k, t] of recent) if (G.time - t > 2) recent.delete(k);
}

const isRock = (o) => o.kind === 'object' && o.ref.type.hostile;
