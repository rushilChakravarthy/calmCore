// The hall of the public speaking scene: a dark theatre with a round red
// carpet on the stage, a big screen behind the speaker and 14 curved, rising
// rows of seats. Everything is still, so it is merged into a few draw calls.
import * as THREE from 'three';
import { box, canvas, makeNoise, mergeGeometries, std, texture } from './shared.js';

// The stage floor is y = 0; the speaker starts at the origin, facing -z.
const STAGE = { x: 7, front: -2.6, back: 3.4 };
const FLOOR = -0.9;
const WALL_X = 17;
const BACK = -21.5;
const CEILING = 10;
const CENTER_Z = 4; // the rows are arcs around this point
const ROWS = 14;
const FIRST_RADIUS = 9.4;
const ROW_GAP = 1.02;
const SEAT_GAP = 0.6;
const AISLE = 0.3; // radians left and right of the middle

const radius = (row) => FIRST_RADIUS + row * ROW_GAP;
const rise = (row) => FLOOR + 0.2 * row + 0.013 * row * row;
// How far a row reaches to each side, in radians.
const reach = (row) => Math.min(0.9, Math.asin(Math.min(1, (WALL_X - 1.6) / radius(row))));

export function walkable(x, z) {
  return Math.abs(x) < STAGE.x - 1 && z > STAGE.front + 0.3 && z < STAGE.back - 0.9;
}

// All seats, the best ones first: [{ x, y, z, yaw }].
export function hallSeats(rand) {
  const seats = [];
  for (let row = 0; row < ROWS; row++) {
    const r = radius(row);
    const step = SEAT_GAP / r;
    for (let a = step / 2; a < reach(row) - step; a += step) {
      if (Math.abs(a - AISLE) < 0.62 / r) continue;
      for (const s of [-1, 1]) {
        const x = Math.sin(a) * r * s;
        const z = CENTER_Z - Math.cos(a) * r;
        seats.push({
          x, y: rise(row), z, yaw: Math.atan2(-x, -z),
          // The first people sit front and centre, the others fill the hall unevenly.
          order: row * 1.3 + Math.abs(x) * 0.5 + rand() * (row < 4 && Math.abs(x) < 5 ? 1.2 : 7),
        });
      }
    }
  }
  return seats.sort((a, b) => a.order - b.order);
}

export function createHall({ world, seats, rand }) {
  const noise = makeNoise(rand);
  const add = (geometry, material, parent = world) => {
    const mesh = new THREE.Mesh(geometry, material);
    parent.add(mesh);
    return mesh;
  };
  const plane = (w, h, x, y, z, rx = 0, ry = 0) => new THREE.PlaneGeometry(w, h).rotateX(rx).rotateY(ry).translate(x, y, z).toNonIndexed();
  const speckled = (base, range, alpha, repeat) => new THREE.MeshStandardMaterial({
    roughness: 1,
    map: texture(canvas(256, (g) => {
      g.fillStyle = base;
      g.fillRect(0, 0, 256, 256);
      noise(g, 256, 9000, range, alpha);
    }), repeat, repeat),
  });
  const glow = (color) => new THREE.MeshBasicMaterial({ color, fog: false });
  const midZ = (STAGE.back + BACK) / 2;
  const depth = STAGE.back - BACK;

  // ----------------------------------------------------------------- stage --
  const boards = new THREE.MeshStandardMaterial({
    roughness: 0.7,
    map: texture(canvas(512, (g) => {
      g.fillStyle = '#2a211c';
      g.fillRect(0, 0, 512, 512);
      for (let y = 0; y < 8; y++) {
        g.fillStyle = `rgba(255,220,180,${rand() * 0.05})`;
        g.fillRect(0, y * 64, 512, 64);
        g.fillStyle = 'rgba(0,0,0,0.6)';
        g.fillRect(0, y * 64, 512, 2);
      }
    }), 6, 3),
  });
  const stageD = STAGE.back - STAGE.front;
  add(plane(STAGE.x * 2, stageD, 0, 0, STAGE.front + stageD / 2, -Math.PI / 2), boards);
  add(mergeGeometries([
    plane(STAGE.x * 2, -FLOOR, 0, FLOOR / 2, STAGE.front, 0, Math.PI),
    plane(stageD, -FLOOR, STAGE.x, FLOOR / 2, STAGE.front + stageD / 2, 0, Math.PI / 2),
    plane(stageD, -FLOOR, -STAGE.x, FLOOR / 2, STAGE.front + stageD / 2, 0, -Math.PI / 2),
  ]), std(0x14110f, 0.8));
  add(box(STAGE.x * 2, 0.03, 0.05, 0, -0.02, STAGE.front), glow(0xffb978)); // so nobody walks off the edge
  add(new THREE.CircleGeometry(2.3, 64).rotateX(-Math.PI / 2).translate(0, 0.012, -0.3), speckled('#8c1418', [90, 170], 0.18, 3));
  // The pool of light the speaker stands in.
  const pool = canvas(256, (g) => {
    const light = g.createRadialGradient(128, 128, 10, 128, 128, 128);
    light.addColorStop(0, 'rgba(255,236,208,0.2)');
    light.addColorStop(0.6, 'rgba(255,226,190,0.1)');
    light.addColorStop(1, 'rgba(255,220,180,0)');
    g.fillStyle = light;
    g.fillRect(0, 0, 256, 256);
  });
  add(plane(7.5, 6, 0, 0.02, -0.1, -Math.PI / 2), new THREE.MeshBasicMaterial({
    map: texture(pool, 1, 1), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  // A stool with a glass of water.
  add(mergeGeometries([
    new THREE.CylinderGeometry(0.17, 0.17, 0.035, 24).translate(2.7, 0.66, 0.9).toNonIndexed(),
    ...[0, 1, 2].map((i) => new THREE.CylinderGeometry(0.012, 0.012, 0.66, 8)
      .translate(2.7 + 0.12 * Math.cos(i * 2.1), 0.33, 0.9 + 0.12 * Math.sin(i * 2.1)).toNonIndexed()),
  ]), std(0x8a6a4a, 0.5));
  add(new THREE.CylinderGeometry(0.032, 0.028, 0.11, 16).translate(2.7, 0.735, 0.9),
    new THREE.MeshStandardMaterial({ color: 0xbfdcea, roughness: 0.05, transparent: true, opacity: 0.5 }));

  // ------------------------------------------------------- floor and steps --
  const carpet = speckled('#23262e', [25, 60], 0.35, 5);
  add(plane(WALL_X * 2, depth, 0, FLOOR, midZ, -Math.PI / 2), carpet);
  const tops = [];
  const risers = [];
  const lights = [];
  for (let row = 1; row < ROWS; row++) {
    const inner = radius(row) - 0.5;
    const outer = row === ROWS - 1 ? 30 : inner + ROW_GAP;
    const side = reach(row) + 0.03;
    const y = rise(row);
    const drop = y - rise(row - 1);
    // Ring and cylinder angles, turned so that 0 points at the back wall.
    tops.push(new THREE.RingGeometry(inner, outer, 40, 1, Math.PI / 2 - side, side * 2)
      .rotateX(-Math.PI / 2).translate(0, y, CENTER_Z).toNonIndexed());
    risers.push(new THREE.CylinderGeometry(inner, inner, drop, 40, 1, true, Math.PI - side, side * 2)
      .translate(0, y - drop / 2, CENTER_Z).toNonIndexed());
    for (const s of [-1, 1]) {
      const mid = (inner + outer) / 2;
      risers.push(new THREE.PlaneGeometry(outer - inner, y - FLOOR).rotateY(Math.PI / 2 - s * side)
        .translate(Math.sin(side) * mid * s, (y + FLOOR) / 2, CENTER_Z - Math.cos(side) * mid).toNonIndexed());
      // Small lights on the aisle steps.
      lights.push(box(0.5, 0.02, 0.02, 0, 0, 0).rotateY(-s * AISLE)
        .translate(Math.sin(AISLE) * inner * s, y - 0.05, CENTER_Z - Math.cos(AISLE) * inner + 0.02));
    }
  }
  add(mergeGeometries(tops), carpet);
  const riser = std(0x1a1c22, 1);
  riser.side = THREE.DoubleSide;
  add(mergeGeometries(risers), riser);
  add(mergeGeometries(lights), glow(0x8a6a3c));

  // --------------------------------------------------------- walls, ceiling --
  const height = CEILING - FLOOR;
  const midY = (CEILING + FLOOR) / 2;
  add(mergeGeometries([
    plane(depth, height, -WALL_X, midY, midZ, 0, Math.PI / 2),
    plane(depth, height, WALL_X, midY, midZ, 0, -Math.PI / 2),
    plane(WALL_X * 2, height, 0, midY, BACK),
    plane(WALL_X * 2, height, 0, midY, STAGE.back, 0, Math.PI),
  ]), std(0x2b2430, 1));
  const panels = [];
  const strips = [];
  for (let i = 0; i < 8; i++) {
    const z = -1.5 - i * 2.55;
    for (const s of [-1, 1]) {
      panels.push(box(0.16, 6.2, 1.9, s * (WALL_X - 0.08), 4.6, z));
      strips.push(box(0.05, 6.2, 0.05, s * (WALL_X - 0.04), 4.6, z - 1.27));
    }
  }
  add(mergeGeometries(panels), std(0x5a3b2a, 0.8));
  add(mergeGeometries(strips), glow(0xc98a4a));
  const exit = new THREE.MeshBasicMaterial({
    map: texture(canvas(128, (g) => {
      g.fillStyle = '#127a43';
      g.fillRect(0, 0, 128, 128);
      g.fillStyle = '#ffffff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.setTransform(1, 0, 0, 3, 0, 0);
      g.font = '700 30px sans-serif';
      g.fillText('EXIT', 64, 22);
    }), 1, 1),
  });
  add(mergeGeometries([-9, 9].map((x) => plane(0.9, 0.3, x, 7, BACK + 0.05))), exit);
  add(mergeGeometries([-9, 9].map((x) => box(1.8, 2.2, 0.06, x, rise(ROWS - 1) + 1.1, BACK + 0.03))), std(0x4a3022, 0.7));
  // The control booth at the back.
  add(box(5, 1, 0.1, 0, 7.6, BACK + 0.05), glow(0x40586b));

  const ceiling = new THREE.Group(); // hidden in the view from above
  world.add(ceiling);
  add(plane(WALL_X * 2, depth, 0, CEILING, midZ, Math.PI / 2), std(0x15151a, 1), ceiling);
  const truss = [];
  const lamps = [];
  for (const [z, y] of [[-6.5, 7.6], [-12, 8.2]]) {
    for (const dy of [0, 0.35]) truss.push(box(18, 0.05, 0.05, 0, y + dy, z));
    for (let x = -9; x <= 9; x += 0.75) truss.push(box(0.03, 0.35, 0.03, x, y + 0.17, z));
    for (const x of [-7, -4.6, -2.2, 2.2, 4.6, 7]) {
      truss.push(new THREE.CylinderGeometry(0.13, 0.17, 0.4, 12).rotateX(1).translate(x, y - 0.25, z).toNonIndexed());
      lamps.push(new THREE.Vector3(x, y - 0.36, z + 0.2));
    }
  }
  add(mergeGeometries(truss), std(0x1d1e22, 0.6), ceiling);
  // The glare of the spotlights, as a speaker sees it.
  const flare = texture(canvas(128, (g) => {
    const light = g.createRadialGradient(64, 64, 1, 64, 64, 64);
    light.addColorStop(0, 'rgba(255,250,240,1)');
    light.addColorStop(0.14, 'rgba(255,240,215,0.75)');
    light.addColorStop(0.4, 'rgba(255,225,180,0.14)');
    light.addColorStop(1, 'rgba(255,220,170,0)');
    g.fillStyle = light;
    g.fillRect(0, 0, 128, 128);
  }), 1, 1);
  for (const at of lamps) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: flare, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    sprite.position.copy(at);
    sprite.scale.setScalar(1.5);
    ceiling.add(sprite);
  }

  // ----------------------------------------------------------------- seats --
  const chair = mergeGeometries([
    box(0.5, 0.09, 0.44, 0, 0.4, 0.03),
    box(0.5, 0.56, 0.07, 0, 0.72, -0.22),
    box(0.44, 0.36, 0.06, 0, 0.18, -0.12),
  ]);
  const chairs = new THREE.InstancedMesh(chair, std(0x4f1a1e, 0.95), seats.length);
  const m = new THREE.Matrix4();
  seats.forEach((seat, i) => chairs.setMatrixAt(i, m.makeRotationY(seat.yaw).setPosition(seat.x, seat.y, seat.z)));
  world.add(chairs);

  // --------------------------------------------------------------- screens --
  // The big one behind the speaker, and a small one at their feet with the
  // topic and the time, as speakers have.
  const screen = (w, h, pixels) => {
    const c = document.createElement('canvas');
    c.width = pixels;
    c.height = Math.round(pixels * h / w);
    const map = texture(c, 1, 1);
    return { c, map, material: new THREE.MeshBasicMaterial({ map, toneMapped: false, fog: false }) };
  };
  const big = screen(7.6, 4.275, 1024);
  add(plane(7.6, 4.275, 0, 3.4, STAGE.back - 0.1, 0, Math.PI), big.material);
  add(box(7.8, 4.475, 0.06, 0, 3.4, STAGE.back - 0.04), std(0x0c0d0f, 0.6));
  const small = screen(1.2, 0.675, 512);
  const monitor = new THREE.Group();
  monitor.position.set(0, 0.17, STAGE.front + 0.3);
  monitor.scale.setScalar(0.72);
  monitor.rotation.x = -0.75;
  add(plane(1.2, 0.675, 0, 0, 0.041), small.material, monitor);
  add(box(1.3, 0.77, 0.08, 0, 0, 0), std(0x0c0d0f, 0.6), monitor);
  world.add(monitor);

  let shown = '';
  // Call every frame; it only draws when something changed.
  function showTopic(topic) {
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (shown === `${time}|${topic}`) return;
    shown = `${time}|${topic}`;
    const write = ({ c, map }, background, color, text, { maxLines, size, top = 0 }) => {
      const g = c.getContext('2d');
      g.fillStyle = background;
      g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = color;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const fitted = fitText(g, text, c.width * 0.84, maxLines, size, size * 0.4);
      fitted.lines.forEach((line, i) => g.fillText(line, c.width / 2, (c.height + top) / 2 + (i - (fitted.lines.length - 1) / 2) * fitted.size * 1.2));
      map.needsUpdate = true;
      return g;
    };
    const g = write(big, '#101216', '#f4f1ea', topic || 'Welcome', { maxLines: 4, size: 96 });
    g.fillStyle = '#c4242b';
    g.fillRect(big.c.width / 2 - 60, big.c.height - 60, 120, 8);
    const s = write(small, '#0a0c0e', '#cfd8dc', topic || 'Welcome', { maxLines: 2, size: 44, top: 110 });
    s.fillStyle = '#7ee0a1';
    s.font = '700 84px ui-monospace, monospace';
    s.fillText(time, small.c.width / 2, 74);
  }

  return { ceiling, showTopic };
}

// Splits text over lines that fit `width`, shrinking the font until at most
// `maxLines` are needed. Leaves the font set on `g`.
export function fitText(g, text, width, maxLines, size, minSize) {
  for (;;) {
    g.font = `600 ${size}px -apple-system, Segoe UI, Roboto, sans-serif`;
    const lines = [''];
    for (const word of text.split(/\s+/)) {
      const line = lines[lines.length - 1];
      const longer = line ? `${line} ${word}` : word;
      if (!line || g.measureText(longer).width <= width) lines[lines.length - 1] = longer;
      else lines.push(word);
    }
    if ((lines.length <= maxLines && lines.every((l) => g.measureText(l).width <= width)) || size <= minSize) return { lines, size };
    size -= 4;
  }
}
