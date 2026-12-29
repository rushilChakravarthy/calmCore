// The rest of a big audience: hundreds of simple people behind the ones in
// audience.js. From the stage they are small and in half-darkness, so they
// have few polygons and move a little: they sway, turn their heads, look down
// when bored, and clap.
import * as THREE from 'three';
import { HAIR, SKIN, SCARVES, TOPS, TROUSERS } from './audience.js';
import { box, mergeGeometries, std } from './shared.js';

const HEAD_Y = 1.19; // head centre above the floor, seated

const ball = (rx, ry, rz, x, y, z, ws = 8, hs = 6) => new THREE.SphereGeometry(1, ws, hs).scale(rx, ry, rz).translate(x, y, z).toNonIndexed();

// A tube from a to b, for an arm or a leg.
function limb(a, b, r) {
  const from = new THREE.Vector3(...a);
  const to = new THREE.Vector3(...b);
  const along = to.clone().sub(from);
  return new THREE.CylinderGeometry(r * 0.8, r, along.length(), 6, 1, true)
    .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.clone().normalize()))
    .translate(...from.add(to).multiplyScalar(0.5).toArray()).toNonIndexed();
}
const both = (make) => [make(1), make(-1)];

export function createCrowd({ seats, rand }) {
  const group = new THREE.Group();
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const part = (geometry, color = 0xffffff, roughness = 0.9) => {
    const mesh = new THREE.InstancedMesh(geometry, std(color, roughness), seats.length);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  };
  const torso = new THREE.CylinderGeometry(0.15, 0.17, 0.46, 9, 1).scale(1.15, 1, 0.72).translate(0, 0.69, 0).toNonIndexed();
  const shoulders = ball(0.2, 0.09, 0.115, 0, 0.92, 0, 8, 4);
  const parts = {
    resting: part(mergeGeometries([torso, shoulders,
      ...both((s) => limb([s * 0.19, 0.91, 0], [s * 0.24, 0.68, 0.06], 0.052)),
      ...both((s) => limb([s * 0.24, 0.68, 0.06], [s * 0.07, 0.56, 0.26], 0.043))])),
    clapping: part(mergeGeometries([torso, shoulders,
      ...both((s) => limb([s * 0.19, 0.91, 0], [s * 0.25, 0.72, 0.12], 0.052)),
      ...both((s) => limb([s * 0.25, 0.72, 0.12], [s * 0.05, 0.85, 0.32], 0.043))])),
    handsResting: part(ball(0.075, 0.04, 0.05, 0, 0.555, 0.28, 6, 4)),
    handsClapping: part(mergeGeometries(both((s) => ball(0.022, 0.06, 0.04, s * 0.03, 0.88, 0.35, 5, 4)))),
    legs: part(mergeGeometries([
      ...both((s) => limb([s * 0.085, 0.49, 0.03], [s * 0.1, 0.49, 0.44], 0.075)),
      ...both((s) => limb([s * 0.1, 0.49, 0.44], [s * 0.1, 0.03, 0.42], 0.058))])),
    // The head's own origin is its centre.
    head: part(mergeGeometries([ball(0.079, 0.112, 0.093, 0, 0, 0, 10, 7), limb([0, -0.24, -0.02], [0, -0.06, -0.01], 0.05)]), 0xffffff, 0.65),
    face: part(mergeGeometries([
      ...both((s) => box(0.02, 0.008, 0.004, s * 0.03, 0.013, 0.09)),
      ...both((s) => box(0.026, 0.005, 0.004, s * 0.031, 0.036, 0.089)),
      box(0.04, 0.007, 0.004, 0, -0.052, 0.083)]), 0x2a1712),
    short: part(new THREE.SphereGeometry(1, 9, 4, 0, Math.PI * 2, 0, 1.6).rotateX(-0.5).scale(0.086, 0.123, 0.102).toNonIndexed()),
    long: part(mergeGeometries([
      new THREE.SphereGeometry(1, 9, 4, 0, Math.PI * 2, 0, 1.6).rotateX(-0.5).scale(0.088, 0.125, 0.104).toNonIndexed(),
      ball(0.093, 0.17, 0.06, 0, -0.08, -0.055, 7, 5)])),
  };

  const people = seats.map((seat) => {
    const long = rand() < 0.5;
    return {
      long,
      base: new THREE.Matrix4().makeRotationY(seat.yaw).setPosition(seat.x, seat.y, seat.z),
      size: 0.93 + rand() * 0.12,
      skin: new THREE.Color(pick(SKIN)),
      top: new THREE.Color(pick(TOPS)),
      trousers: new THREE.Color(pick(TROUSERS)),
      hair: new THREE.Color(long && rand() < 0.2 ? pick(SCARVES) : pick(HAIR)),
      phase: rand() * 100,
      kind: rand(), // who does what in each mood
      yaw: 0, pitch: 0, until: rand() * 8, turn: 0,
    };
  });

  let count = 0;
  let clock = 0;
  let clapping = false;
  let next = 0; // whose turn it is to move

  const color = (mesh, i, c) => mesh.setColorAt(i, c);
  function setCount(n) {
    count = Math.max(0, Math.min(seats.length, n));
    let shorts = 0;
    let longs = 0;
    for (let i = 0; i < count; i++) {
      const p = people[i];
      for (const mesh of [parts.resting, parts.clapping]) color(mesh, i, p.top);
      for (const mesh of [parts.handsResting, parts.handsClapping, parts.head]) color(mesh, i, p.skin);
      color(parts.legs, i, p.trousers);
      p.slot = p.long ? longs++ : shorts++;
      color(p.long ? parts.long : parts.short, p.slot, p.hair);
      place(p, i);
    }
    for (const mesh of Object.values(parts)) {
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    parts.short.count = shorts;
    parts.long.count = longs;
    showArms();
  }

  function showArms() {
    parts.resting.visible = parts.handsResting.visible = !clapping;
    parts.clapping.visible = parts.handsClapping.visible = clapping;
  }

  const m = new THREE.Matrix4();
  const body = new THREE.Matrix4();
  const e = new THREE.Euler(0, 0, 0, 'YXZ');
  const v = new THREE.Vector3();

  function place(p, i) {
    const s = p.size;
    e.set(0.02 * Math.sin(clock * 0.5 + p.phase), 0, 0.015 * Math.sin(clock * 0.37 + p.phase * 2));
    body.makeRotationFromEuler(e).scale(v.set(s, s, s)).premultiply(p.base);
    if (clapping) {
      parts.clapping.setMatrixAt(i, body);
      m.makeTranslation(0, 0.012 * Math.sin(clock * 18 + p.phase), 0).premultiply(body);
      parts.handsClapping.setMatrixAt(i, m);
    } else {
      parts.resting.setMatrixAt(i, body);
      parts.handsResting.setMatrixAt(i, body);
    }
    parts.legs.setMatrixAt(i, m.makeScale(s, s, s).premultiply(p.base));
    e.set(p.pitch, p.yaw, 0);
    m.makeRotationFromEuler(e).setPosition(0, HEAD_Y, 0.01).premultiply(body);
    parts.head.setMatrixAt(i, m);
    parts.face.setMatrixAt(i, m);
    (p.long ? parts.long : parts.short).setMatrixAt(p.slot, m);
  }

  // A quarter of them each frame: at this distance nobody can tell.
  function update(dt, { mood, applause }) {
    clock += dt;
    if (applause !== clapping) {
      clapping = applause;
      showArms();
      for (let i = 0; i < count; i++) place(people[i], i);
    }
    const share = Math.ceil(count / 4);
    const k = 1 - Math.exp(-dt * 4 * 3);
    for (let j = 0; j < share; j++) {
      const i = (next + j) % count;
      const p = people[i];
      if (clock > p.until) {
        p.until = clock + 3 + rand() * 9;
        const away = { friendly: 0.08, neutral: 0.15, bored: 0.45, tough: 0.12 }[mood];
        p.turn = rand() < away ? (rand() < 0.5 ? -1 : 1) * (0.4 + rand() * 0.7) : 0;
      }
      const down = mood === 'bored' && p.kind < 0.45 ? 0.5 : 0; // on their phones
      const nod = mood === 'friendly' && p.kind < 0.3 ? 0.05 * Math.sin(clock * 5 + p.phase) : 0;
      const shake = mood === 'tough' && p.kind < 0.15 ? 0.12 * Math.sin(clock * 4 + p.phase) : 0;
      p.yaw += ((down ? 0 : p.turn) + shake - p.yaw) * k;
      p.pitch += (down + nod - p.pitch) * k;
      place(p, i);
    }
    next = count ? (next + share) % count : 0;
    for (const mesh of Object.values(parts)) if (mesh.visible) mesh.instanceMatrix.needsUpdate = true;
  }

  return { group, setCount, update };
}
