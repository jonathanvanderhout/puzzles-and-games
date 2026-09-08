// The work orders, in the order they are handed out. Each one is a drawing
// (see parse.js for the legend), a bench of parts the shop will issue for
// it, and a par time. `solution` is a machine that is known to finish the
// job: `node _leveltest.mjs` builds it on the bench, holds the keys and
// checks it gets there, so a level cannot quietly become impossible.
//
// Solution tiles are [kind, dc, dr, settings]: dc cells in from the bench's
// left edge, dr cells up from its bottom row — the same frame a saved
// blueprint uses (src/blueprint.js).
import { DOWN, UP, LEFT, RIGHT } from './parse.js';

const RIGHT_KEY = 'ArrowRight', ROCKET = 'ArrowUp';

// The usual car: two bodies over two wheels. Settings on the wheels where a
// job wants more than the stock motor.
const car = (wheel = {}) => [
  ['body', 0, 1], ['body', 1, 1],
  ['wheel', 0, 0, wheel], ['wheel', 1, 0, wheel],
];
// Three bodies over two wheels at the ends: the long wheelbase keeps the
// nose down where the short car stands on its tail under a strong motor.
const longCar = (wheel = {}, extra = []) => [
  ['body', 0, 1], ['body', 1, 1], ['body', 2, 1],
  ['wheel', 0, 0, wheel], ['wheel', 2, 0, wheel], ...extra,
];

export const LEVELS = [
  {
    id: 'first-roll',
    title: 'First roll',
    brief: 'Two blocks, two wheels, a flat floor. Get the machine to the flag.',
    hint: 'Drag parts from the bench on the right into the marked area. A wheel hinges onto the body beside or above it. Press Play and hold → to roll.',
    par: 7,
    parts: { body: 4, wheel: 4 },
    map: `
      ..............................................
      ..bbbb........................................
      ..bbbb..................................GG....
      ..bbbb..................................GG....
      ##############################################
    `,
    solution: { tiles: car(), keys: [[0, RIGHT_KEY, true]] },
  },
  {
    id: 'the-step',
    title: 'Over the step',
    brief: 'A shallow slope up, a ledge, a drop. A stock motor will just about make it.',
    hint: 'Click a wheel to see its settings. Strength is the motor; grip is the tyre. Both are yours to set.',
    par: 8,
    parts: { body: 6, wheel: 4 },
    map: `
      ................................................
      ..bbbb..........................................
      ..bbbb..............lh#########...........GG....
      ..bbbb............lh###########\\..........GG....
      ################################################
    `,
    solution: { tiles: longCar({ torque: 14 }), keys: [[0, RIGHT_KEY, true]] },
  },
  {
    id: 'the-gap',
    title: 'The gap',
    brief: 'The floor stops. Carry enough speed off the edge to reach the far side.',
    hint: 'Drive speed is how fast the motor winds a wheel up. A heavier machine drops faster than it thinks it does.',
    par: 6,
    parts: { body: 6, wheel: 4, ballast: 2 },
    map: `
      ..............................................
      ..bbbb........................................
      ..bbbb........................................
      ..bbbb........................................
      ######################....................GGG.
      ######################....####################
      ######################....####################
    `,
    solution: { tiles: longCar({ speed: 24, torque: 14 }), keys: [[0, RIGHT_KEY, true]] },
  },
  {
    id: 'long-climb',
    title: 'The long climb',
    brief: 'A slope that goes on and on, then a steep one. Torque, grip and weight low down.',
    hint: 'Four wheels share the load. Ballast is a block of lead: put it low and the nose stays down.',
    par: 11,
    parts: { body: 8, wheel: 4, ballast: 2 },
    map: `
      ........................................................
      ..bbbb..................................................
      ..bbbb..............................................GG..
      ..bbbb............................................./###.
      ..bbbb........................................lh#######.
      ..bbbb....................................lh###########.
      ..bbbb................................lh###############.
      ..bbbb............................lh###################.
      ..bbbb........................lh#######################.
      ########################################################
    `,
    solution: {
      tiles: [
        ['body', 0, 1], ['body', 1, 1], ['body', 2, 1], ['body', 3, 1],
        ['wheel', 0, 0, { torque: 30, friction: 2 }], ['wheel', 1, 0, { torque: 30, friction: 2 }],
        ['wheel', 2, 0, { torque: 30, friction: 2 }], ['wheel', 3, 0, { torque: 30, friction: 2 }],
      ],
      keys: [[0, RIGHT_KEY, true]],
    },
  },
  {
    id: 'up-and-over',
    title: 'Up and over',
    brief: 'A wall no wheel will climb. The shop has issued rockets.',
    hint: 'A rocket pushes the way it faces, from where it sits, with the thrust you set it to. Two of them, one each side, lift straight; one alone spins the machine. A gyro holds the angle you built at.',
    par: 9,
    parts: { body: 4, wheel: 2, rocket: 2, gyro: 1 },
    map: `
      ..........................................
      ..........................................
      ..........................................
      ..........................................
      ..bbbbb.......................................
      ..bbbbb..................#....................
      ..bbbbb..................#....................
      ..bbbbb..................#..............GG....
      ..bbbbb..................#..............GG....
      ##############################################
    `,
    solution: {
      tiles: [
        ['body', 1, 1], ['body', 2, 1], ['rocket', 1, 2, { angle: UP, thrust: 70 }], ['rocket', 2, 2, { angle: UP, thrust: 70 }],
        ['wheel', 1, 0], ['wheel', 2, 0],
      ],
      keys: [[0, RIGHT_KEY, true], [1.5, ROCKET, true], [2.7, ROCKET, false]],
    },
  },
  {
    id: 'launch-belt',
    title: 'The launch belt',
    brief: 'A belt running flat out, then nothing. Ride it and let go at the right moment.',
    hint: 'The belt drags whatever rests on it up to its own speed. Wheels count. So does everything else that touches it.',
    par: 7,
    parts: { body: 6, wheel: 4, frame: 4, skid: 2 },
    legend: { '>': { kind: 'conveyor', angle: RIGHT, speed: 16 } },
    map: `
      ................................................
      ..bbbb..........................................
      ..bbbb..........................................
      ..bbbb..........................................
      ########>>>>>>>>>>>>##....................GGG...
      ####################.......#####################
      ####################.......#####################
      ####################.......#####################
    `,
    solution: { tiles: car({ speed: 30, torque: 20 }), keys: [[0, RIGHT_KEY, true]] },
  },
  {
    id: 'the-press',
    title: 'The press',
    brief: 'A low roof with rams in it. Time it, or build something that shrugs them off.',
    hint: 'A frame does not flex. Fused frames are one solid piece, so a hit on the roof is a hit on the whole machine, not a joint.',
    par: 14,
    parts: { body: 6, wheel: 4, frame: 6 },
    legend: { 'v': { kind: 'crusher', angle: DOWN, stroke: 1.5, speed: 12, dwell: 0.9 } },
    map: `
      ......................................................
      ..bbbb................................................
      ..bbbb........#############################...........
      ..bbbb........####v####v####v####v#########...........
      ..bbbb................................................
      ..bbbb..........................................GG....
      ######################################################
    `,
    solution: { tiles: longCar({ speed: 24, torque: 14 }), keys: [[0, RIGHT_KEY, true]] },
  },
  {
    id: 'the-chimney',
    title: 'The chimney',
    brief: 'The flag is at the top of a shaft, straight above the bench. Nothing drives up a shaft.',
    hint: 'A balloon pulls up from wherever it is bolted, always. One each side and the machine rises level; one alone and it rolls over. A gyro holds the angle you built at, and ballast trims the lift.',
    par: 5,
    parts: { body: 4, balloon: 3, gyro: 1, ballast: 2 },
    map: `
      ....................GG............
      ....................GG............
      ..............######..######......
      ..............######..######......
      ..............######..######......
      ..............######..######......
      ..............######..######......
      ..............######..######......
      ..............######..######......
      ..............######..######......
      ..............######..######......
      ..............######..######......
      ....................bb............
      ....................bb............
      ....................bb............
      ##################################
    `,
    solution: {
      tiles: [
        ['balloon', 0, 2], ['balloon', 1, 2],
        ['body', 0, 1], ['body', 1, 1], ['gyro', 0, 0], ['ballast', 1, 0, { density: 3 }],
      ],
      keys: [],
    },
  },
  {
    id: 'saw-field',
    title: 'The saw field',
    brief: 'The floor is blades. Stay off it.',
    hint: 'A hover pad rays down and floats a set height above whatever is below it. Three of them make a raft; a rocket on the back makes it go.',
    par: 6,
    parts: { body: 6, hover: 4, rocket: 2, gyro: 1, wheel: 2 },
    map: `
      ..............................................
      ..............................................
      ..bbbbbb......................................
      ..bbbbbb......................................
      ..bbbbbb....................................GG....
      ..bbbbbb....................................GG....
      ########..s.s.s.s.s.s.s.s.s.s.s.s.s.s.############
      ########..#.#.#.#.#.#.#.#.#.#.#.#.#.#.############
    `,
    solution: {
      tiles: [
        ['body', 1, 1], ['body', 2, 1], ['body', 3, 1], ['rocket', 0, 1, { angle: RIGHT }],
        ['hover', 1, 0], ['hover', 2, 0], ['hover', 3, 0], ['gyro', 2, 2],
      ],
      keys: [[0.5, ROCKET, true]],
    },
  },
  {
    id: 'the-swing',
    title: 'The swing',
    brief: 'Pendulums in the hall and a climb at the end. Everything the shop has, and it will take most of it.',
    hint: 'A pendulum is only ever where it is now. Watch two swings before you go.',
    par: 11,
    parts: { body: 8, wheel: 4, frame: 4, ballast: 2, rocket: 2, gyro: 1, jumper: 1 },
    legend: { 'P': { kind: 'pendulum', length: 3.4 } },
    map: `
      ..............................................................
      ..............................................................
      ..bbbb.................P.........P.........P......................
      ..bbbb......................................................GG....
      ..bbbb....................................................../#####
      ..bbbb....................................................lh######
      ..bbbb................................................lh##########
      ##################################################################
    `,
    solution: { tiles: longCar({ speed: 20, torque: 22, friction: 2 }, [['ballast', 1, 0]]), keys: [[0, RIGHT_KEY, true]] },
  },
];

export function levelById(id) { return LEVELS.find((l) => l.id === id) ?? null; }
export function levelIndex(id) { return LEVELS.findIndex((l) => l.id === id); }
