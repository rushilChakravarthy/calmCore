// The front of the audience in the public speaking scene: seated people who
// breathe, blink, look at the speaker, nod, get bored, raise a hand, stand up
// to ask a question into a microphone and clap. The hundreds behind them are
// in crowd.js. The interviewers in the job interview are the same people, but
// they sit at a table, take notes and speak from their seats.
//
// Everyone is drawn with instancing (one draw call per body part, however
// many people there are), so a full room stays light enough for the Quest.
//
// Each person lives in their seat's space: x to their left, y up from the
// floor, z towards the stage.
import * as THREE from 'three';
import { box, mergeGeometries, std, tint } from './shared.js';

const HIP = 0.46; // seat height; the upper body turns and leans around it
const HEAD_Y = 0.71; // head centre above the hips
const STAND_UP = 0.42; // how far the hips rise when standing
const STAND_FORWARD = 0.2;
const HAND_UP_S = 2.5; // the hand is up this long before they stand and ask
const SPEAK_AT_S = 3.3;
const APPLAUSE_S = 6;
const AT_TABLE_SPEAK_S = 0.9; // someone at a table only has to look up

// Elbow and hand of the left arm (x > 0) for each pose, from the hips.
const ARMS = {
  lap: [[0.24, 0.22, 0.06], [0.07, 0.1, 0.26]],
  crossed: [[0.25, 0.24, 0.1], [0.0, 0.28, 0.21]],
  phone: [[0.23, 0.22, 0.1], [0.045, 0.27, 0.29]],
  chin: [[0.17, 0.3, 0.2], [0.04, 0.55, 0.14]],
  raised: [[0.27, 0.7, 0.03], [0.23, 0.95, 0.04]],
  side: [[0.26, 0.21, -0.02], [0.23, -0.02, 0.08]],
  mic: [[0.25, 0.26, 0.1], [0.055, 0.47, 0.17]],
  // At a table: forearms on it, or a pen on the notepad (the right hand).
  table: [[0.26, 0.25, 0.14], [0.09, 0.325, 0.37]],
  write: [[0.26, 0.25, 0.14], [0.06, 0.335, 0.35]],
  phoneAtTable: [[0.25, 0.26, 0.12], [0.045, 0.36, 0.33]],
  clap: [[0.24, 0.27, 0.13], [0.03, 0.36, 0.3]],
};
const SHOULDER = [0.17, 0.45, 0];

// What people do next, and how likely, for each mood.
const HABITS = {
  friendly: { watch: 6, nod: 3, chin: 1, away: 0.3 },
  neutral: { watch: 6, nod: 1, chin: 1.5, away: 1.3 },
  bored: { watch: 1.3, away: 2, phone: 4, whisper: 1.5, doze: 1.2, chin: 0.8 },
  tough: { watch: 5, shake: 1.3, chin: 1, whisper: 0.5 },
};
const TABLE_HABITS = {
  friendly: { watch: 6, nod: 3, notes: 1.2 },
  neutral: { watch: 5, nod: 0.8, notes: 3, chin: 1 },
  bored: { watch: 1.3, away: 2, phone: 3, notes: 0.7, chin: 1.2 },
  tough: { watch: 5, notes: 2.5, shake: 0.9, chin: 1 },
};
const SMILE = { friendly: 1, neutral: 0.2, bored: 0.05, tough: -0.7 };
const ARMS_CROSSED = { friendly: 0.05, neutral: 0.2, bored: 0.3, tough: 0.8 };

export const SKIN = [0xf0cdb0, 0xe2b48f, 0xc98f66, 0xb47a50, 0x95603c, 0x6f4329, 0x4d2e1d];
export const HAIR = [0x17120f, 0x1f1713, 0x2b1d14, 0x3c2718, 0x59391f, 0x8a8580, 0x9c7440];
export const TOPS = [0x2f4256, 0x5c2f33, 0x3f4a37, 0xb0aa9e, 0x26272c, 0x574a5e, 0x7a5a3c, 0x4a6468, 0xb9b9bd, 0x2f3248, 0x74474a, 0x56604c, 0x1c1d21, 0x3b3d44];
export const SUITS = [0x2a3140, 0x33363d, 0x1f2430, 0x4b4f58, 0x3b2f33, 0x2f3f47];
export const TROUSERS = [0x23262e, 0x2c3a52, 0x4a4238, 0x3a3a3c, 0x6b6355];
export const SCARVES = [0x3d5a73, 0x7d3f4f, 0x2e2e34, 0x9c8a6a, 0x4d7265];

// ------------------------------------------------------------ body shapes --

function ellipsoid(rx, ry, rz, x = 0, y = 0, z = 0, ws = 16, hs = 12) {
  return new THREE.SphereGeometry(1, ws, hs).scale(rx, ry, rz).translate(x, y, z).toNonIndexed();
}

// A limb one metre long along y and one metre in radius, scaled to size
// later. It narrows towards the far end (+y).
function limbGeometry() {
  return mergeGeometries([
    new THREE.CylinderGeometry(0.75, 1, 1, 9, 1, true).toNonIndexed(),
    ellipsoid(0.75, 0.08, 0.75, 0, 0.5, 0, 9, 4),
    ellipsoid(1, 0.1, 1, 0, -0.5, 0, 9, 4),
  ]);
}

function torsoGeometry() {
  const profile = [[0.001, -0.04], [0.15, -0.03], [0.172, 0.04], [0.16, 0.16], [0.172, 0.3], [0.182, 0.38], [0.165, 0.45], [0.1, 0.5], [0.055, 0.53]];
  const curve = new THREE.SplineCurve(profile.map(([r, y]) => new THREE.Vector2(r, y)));
  return new THREE.LatheGeometry(curve.getPoints(12), 14).scale(1.08, 1, 0.66).toNonIndexed();
}

const EYE = { x: 0.03, y: 0.012, z: 0.079 };

function headGeometry() {
  const skull = new THREE.SphereGeometry(1, 20, 16);
  const p = skull.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const jaw = y < 0 ? 1 - 0.26 * y * y : 1; // narrower towards the chin
    p.setXYZ(i, p.getX(i) * 0.08 * jaw, y * 0.115, p.getZ(i) * 0.096 * (y < 0 ? 1 - 0.1 * y * y : 1));
  }
  skull.computeVertexNormals();
  const nose = new THREE.ConeGeometry(0.0135, 0.042, 10).toNonIndexed();
  nose.scale(1, 1, 1.1).rotateX(-0.28).translate(0, -0.012, 0.099);
  return mergeGeometries([
    skull.toNonIndexed(),
    nose,
    ellipsoid(0.013, 0.008, 0.009, 0, -0.03, 0.099, 10, 8),
    ellipsoid(0.009, 0.022, 0.014, 0.081, -0.002, -0.004, 10, 8),
    ellipsoid(0.009, 0.022, 0.014, -0.081, -0.002, -0.004, 10, 8),
    // Upper eyelids, so nobody stares.
    ellipsoid(0.0155, 0.0095, 0.0145, EYE.x, EYE.y + 0.008, EYE.z, 12, 8),
    ellipsoid(0.0155, 0.0095, 0.0145, -EYE.x, EYE.y + 0.008, EYE.z, 12, 8),
  ]);
}

// Eyes, eyebrows and mouth sit on their own origin, so they can be squashed
// (a blink) or flipped (a frown) in place.
function eyesGeometry() {
  const parts = [];
  for (const s of [-1, 1]) {
    parts.push(tint(ellipsoid(0.0145, 0.0105, 0.0135, s * EYE.x, 0, EYE.z, 12, 8), 0.92, 0.91, 0.89));
    parts.push(tint(ellipsoid(0.0066, 0.0066, 0.003, s * EYE.x, 0, EYE.z + 0.0122, 10, 6), 0.07, 0.035, 0.02));
  }
  return mergeGeometries(parts, false, true);
}

function browsGeometry() {
  return mergeGeometries([-1, 1].map((s) => new THREE.CapsuleGeometry(0.0028, 0.022, 4, 8).toNonIndexed()
    .rotateZ(Math.PI / 2 - s * 0.22).rotateY(s * 0.3).translate(s * 0.032, 0, 0.0885)));
}

function mouthGeometry() {
  const arc = 1.5;
  return new THREE.TorusGeometry(0.028, 0.0034, 8, 16, arc).toNonIndexed()
    .rotateZ(-Math.PI / 2 - arc / 2).translate(0, 0.0235, 0.0855);
}

function hairGeometries() {
  const cap = (grow, theta, tilt) => new THREE.SphereGeometry(1, 18, 9, 0, Math.PI * 2, 0, theta)
    .rotateX(-tilt).scale(0.08 * grow, 0.115 * grow, 0.096 * grow).toNonIndexed();
  return [
    mergeGeometries([cap(1.07, 1.62, 0.5)]), // short
    mergeGeometries([cap(1.035, 1.5, 0.42)]), // cropped
    mergeGeometries([cap(1.1, 1.6, 0.5), ellipsoid(0.094, 0.125, 0.078, 0, -0.03, -0.038)]), // bob
    mergeGeometries([cap(1.09, 1.6, 0.5), ellipsoid(0.092, 0.2, 0.06, 0, -0.1, -0.058)]), // long
    mergeGeometries([cap(1.06, 1.62, 0.5), ellipsoid(0.042, 0.04, 0.038, 0, 0.055, -0.115)]), // bun
    mergeGeometries([ // headscarf
      ellipsoid(0.099, 0.135, 0.108, 0, 0.004, -0.027),
      new THREE.CylinderGeometry(0.075, 0.15, 0.17, 18, 1, true).scale(1, 1, 0.75).translate(0, -0.165, -0.015).toNonIndexed(),
    ]),
  ];
}
const HEADSCARF = 5;

function glassesGeometry() {
  const parts = [];
  for (const s of [-1, 1]) {
    parts.push(new THREE.TorusGeometry(0.0195, 0.0018, 4, 16).toNonIndexed().translate(s * EYE.x, EYE.y, EYE.z + 0.022));
    parts.push(box(0.002, 0.003, 0.095, s * 0.077, EYE.y + 0.006, 0.05));
    parts.push(box(0.03, 0.002, 0.002, s * 0.063, EYE.y + 0.006, EYE.z + 0.019));
  }
  parts.push(box(0.022, 0.002, 0.002, 0, EYE.y + 0.003, EYE.z + 0.022));
  return mergeGeometries(parts);
}

// ---------------------------------------------------------------- audience --

// `seats`: [{ x, y, z, yaw }], best seats first; they fill up in that order.
// `atTable`: they sit at a table 74 cm high, 30 cm in front of their hips.
export function createAudience({ seats, rand, tops = TOPS, atTable = false }) {
  const HABITS_HERE = atTable ? TABLE_HABITS : HABITS;
  const REST = atTable ? 'table' : 'lap';
  const speakAt = atTable ? AT_TABLE_SPEAK_S : SPEAK_AT_S;
  const MAX = seats.length;
  const group = new THREE.Group();
  const pick = (list) => list[Math.floor(rand() * list.length)];

  const part = (geometry, material, perPerson = 1) => {
    const mesh = new THREE.InstancedMesh(geometry, material, MAX * perPerson);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false; // people move; the bounds would be stale
    group.add(mesh);
    return mesh;
  };
  const cloth = std(0xffffff, 0.9);
  const skin = std(0xffffff, 0.62);
  const flippable = new THREE.MeshStandardMaterial({ roughness: 0.7, side: THREE.DoubleSide });
  const limb = limbGeometry();
  const parts = {
    torso: part(torsoGeometry(), cloth),
    arms: part(limb, cloth, 4),
    legs: part(limb, cloth, 4),
    neck: part(limb, skin),
    hands: part(ellipsoid(0.036, 0.046, 0.03, 0, 0, 0, 10, 8), skin, 2),
    head: part(headGeometry(), skin),
    eyes: part(eyesGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.25 })),
    brows: part(browsGeometry(), flippable),
    mouth: part(mouthGeometry(), flippable),
    glasses: part(glassesGeometry(), std(0x1b1b1e, 0.35)),
    shoes: part(ellipsoid(0.045, 0.04, 0.115, 0, 0, 0, 10, 8), std(0x1d1a19, 0.5), 2),
    mic: part(mergeGeometries([
      new THREE.CylinderGeometry(0.012, 0.009, 0.14, 8).translate(0, -0.03, 0).toNonIndexed(),
      ellipsoid(0.022, 0.026, 0.022, 0, 0.055, 0, 10, 8),
    ]), std(0x17181a, 0.4)),
    phone: part(box(0.07, 0.14, 0.008, 0, 0, 0), new THREE.MeshStandardMaterial({ color: 0x15171a, emissive: 0x33506e, roughness: 0.2 })),
  };
  const hair = hairGeometries().map((g) => part(g, std(0xffffff, 0.85)));

  const people = seats.map((seat, i) => {
    // A woman, a man, a woman...: the hub picks the voice by the same rule.
    const style = pick(i % 2 ? [0, 0, 1] : [2, 2, 3, 3, 3, 4, HEADSCARF]);
    const crossed = rand();
    const base = new THREE.Matrix4().makeRotationY(seat.yaw).setPosition(seat.x, seat.y, seat.z);
    return {
      i, seat, base, style, crossed,
      size: 0.94 + rand() * 0.1,
      skin: new THREE.Color(pick(SKIN)),
      hair: new THREE.Color(style === HEADSCARF ? pick(SCARVES) : pick(HAIR)),
      brow: new THREE.Color(pick(HAIR.slice(0, 4))),
      top: new THREE.Color(pick(tops)),
      trousers: new THREE.Color(pick(TROUSERS)),
      glasses: rand() < 0.25,
      phase: rand() * 100,
      knees: 0.09 + rand() * 0.05,
      // What they're doing, and where each moving part is right now.
      doing: 'watch', until: rand() * 4, side: 1, awayYaw: 0,
      yaw: 0, pitch: 0, roll: 0, lean: 0, stand: 0, smile: 0, lids: 1, blinkAt: rand() * 5,
      points: [REST, REST].flatMap((name, s) => ARMS[name].map(([x, y, z]) => new THREE.Vector3(s ? -x : x, y, z))),
    };
  });

  const state = { count: 0, mood: 'friendly', question: null, askedAt: 0, asker: null, applauseUntil: 0, voice: 0, listening: false };
  let clock = 0; // seconds

  function setCount(n) {
    state.count = Math.max(0, Math.min(MAX, n));
    const perPerson = { arms: 4, legs: 4, hands: 2, shoes: 2 };
    for (const [name, mesh] of Object.entries(parts)) mesh.count = state.count * (perPerson[name] || 1);
    for (const mesh of hair) mesh.count = 0;
    for (const p of people.slice(0, state.count)) {
      const paint = (mesh, color, n2 = 1) => { for (let k = 0; k < n2; k++) mesh.setColorAt(p.i * n2 + k, color); };
      paint(parts.torso, p.top);
      paint(parts.arms, p.top, 4);
      paint(parts.legs, p.trousers, 4);
      paint(parts.neck, p.skin);
      paint(parts.hands, p.skin, 2);
      paint(parts.head, p.skin);
      paint(parts.brows, p.brow);
      paint(parts.mouth, p.lip ||= p.skin.clone().multiply(new THREE.Color(0.72, 0.42, 0.42)));
      p.hairSlot = hair[p.style].count++;
      hair[p.style].setColorAt(p.hairSlot, p.hair);
    }
    for (const mesh of [...Object.values(parts), ...hair]) if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    // Someone who left can't be asking.
    if (state.asker && state.asker.i >= state.count) state.asker = null;
  }

  // `question` is { id, seat, phase } or null.
  function setState({ mood, question }) {
    if (mood && HABITS_HERE[mood] && mood !== state.mood) {
      state.mood = mood;
      // A new mood shows within a couple of seconds, not all at once.
      for (const p of people) p.until = Math.min(p.until, clock + rand() * 2);
    }
    state.listening = !!question && question.phase !== 'asking';
    const id = question ? question.id : null;
    if (id === (state.question ? state.question.id : null)) return;
    state.question = question;
    state.askedAt = clock;
    state.voice = 0;
    state.asker = question && state.count ? people[question.seat % state.count] : null;
  }

  function applaud() {
    state.applauseUntil = clock + APPLAUSE_S;
  }

  function decide(p) {
    const habits = HABITS_HERE[state.mood];
    let r = rand() * Object.values(habits).reduce((a, b) => a + b);
    for (const [name, weight] of Object.entries(habits)) {
      r -= weight;
      if (r <= 0) { p.doing = name; break; }
    }
    p.side = rand() < 0.5 ? -1 : 1;
    p.awayYaw = p.side * (0.5 + rand() * 0.7);
    p.until = clock + (p.doing === 'nod' || p.doing === 'shake' ? 1.6 + rand() : 3 + rand() * 6);
  }

  // Scratch objects, reused so nothing is allocated per frame.
  const m = new THREE.Matrix4();
  const body = new THREE.Matrix4();
  const headM = new THREE.Matrix4();
  const local = new THREE.Matrix4();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler(0, 0, 0, 'YXZ');
  const UP = new THREE.Vector3(0, 1, 0);
  const target = new THREE.Vector3();
  const headAt = new THREE.Vector3();

  function placeLimb(mesh, index, parent, from, to, radius) {
    mid.addVectors(from, to).multiplyScalar(0.5);
    dir.subVectors(to, from);
    const length = dir.length();
    q.setFromUnitVectors(UP, dir.divideScalar(length));
    m.compose(mid, q, scale.set(radius, length, radius)).premultiply(parent);
    mesh.setMatrixAt(index, m);
  }

  function placeAt(mesh, index, parent, x, y, z, sx = 1, sy = 1, sz = 1) {
    m.makeScale(sx, sy, sz).setPosition(x, y, z).premultiply(parent);
    mesh.setMatrixAt(index, m);
  }

  // Where the head of person p is, in the room.
  function headPosition(p, out) {
    return out.set(0, (HIP + STAND_UP * p.stand + HEAD_Y) * p.size, STAND_FORWARD * p.stand).applyMatrix4(p.base);
  }

  function updatePerson(p, dt, speaker) {
    if (clock > p.until) decide(p);
    const asking = state.asker === p;
    const askedFor = clock - state.askedAt;
    const clapping = clock < state.applauseUntil && !asking;
    const doing = asking || clapping ? 'watch' : p.doing;
    const other = state.asker && !asking && askedFor > (atTable ? 0.3 : HAND_UP_S) && !state.listening && p.crossed < 0.65 ? state.asker : null;

    // Where to look: the speaker, the person asking, or somewhere else.
    headPosition(p, headAt);
    if (other) headPosition(other, target);
    else target.copy(speaker);
    target.sub(headAt);
    let yaw = Math.atan2(target.x, target.z) - p.seat.yaw;
    yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
    let pitch = -Math.atan2(target.y, Math.hypot(target.x, target.z));
    let roll = 0;
    let lean = -0.04;
    let lids = 1;
    let left = p.crossed < ARMS_CROSSED[state.mood] ? 'crossed' : REST;
    let right = left;
    if (left === 'crossed') lean = -0.12;
    switch (doing) {
      case 'nod': pitch += 0.1 * Math.sin(clock * 7 + p.phase); break;
      case 'shake': yaw += 0.13 * Math.sin(clock * 6 + p.phase); break;
      case 'chin':
        if (p.side > 0) left = 'chin'; else right = 'chin';
        lean = 0.08;
        roll = p.side * 0.08;
        break;
      case 'away': if (!other) { yaw = p.awayYaw; pitch = -0.05; } break;
      case 'phone': left = right = atTable ? 'phoneAtTable' : 'phone'; yaw = 0; pitch = 0.6; lean = 0.06; break;
      case 'notes': left = 'table'; right = 'write'; yaw *= 0.3; pitch = 0.55; lean = 0.09; break;
      case 'whisper': yaw = p.side * 1.15; pitch = 0.05; roll = -p.side * 0.12; break;
      case 'doze': yaw = p.side * 0.1; pitch = 0.42 + 0.06 * Math.sin(clock * 0.8 + p.phase); lids = 0.05; lean = 0.03; break;
    }
    let stand = 0;
    if (asking && atTable) {
      left = right = REST;
      lean = 0.05;
      if (state.listening && Math.sin(clock * 0.9) > 0.4) pitch += 0.06 * Math.sin(clock * 6);
    } else if (asking) {
      if (askedFor < SPEAK_AT_S) right = 'raised';
      if (askedFor > HAND_UP_S) stand = 1;
      if (askedFor < HAND_UP_S) left = 'lap';
      else if (askedFor >= SPEAK_AT_S) {
        left = 'side';
        right = state.listening ? 'side' : 'mic';
      }
      else left = 'side';
      lean = 0.02;
      // Small nods now and then while the speaker answers.
      if (state.listening && Math.sin(clock * 0.9) > 0.4) pitch += 0.06 * Math.sin(clock * 6);
    }
    if (clapping) left = right = 'clap';

    const k = 1 - Math.exp(-dt * 4.5);
    p.yaw += (Math.max(-1.25, Math.min(1.25, yaw)) - p.yaw) * k;
    p.pitch += (pitch - p.pitch) * (doing === 'nod' ? 1 - Math.exp(-dt * 12) : k);
    p.roll += (roll - p.roll) * k;
    p.lean += (lean - p.lean) * k;
    p.stand += (stand - p.stand) * (1 - Math.exp(-dt * 3.5));
    const smile = clapping ? Math.max(0.5, SMILE[state.mood]) : SMILE[state.mood] * (0.6 + 0.4 * p.crossed);
    p.smile += (smile - p.smile) * (1 - Math.exp(-dt * 2));
    if (clock > p.blinkAt) p.blinkAt = clock + 2 + rand() * 4;
    p.lids += ((p.blinkAt - clock < 0.12 ? 0.05 : lids) - p.lids) * (1 - Math.exp(-dt * 30));

    [left, right].forEach((name, s) => {
      ARMS[name].forEach(([x, y, z], j) => {
        target.set(s ? -x : x, y, z);
        if (name === 'crossed' && s && j) target.z += 0.035; // one arm over the other
        if (name === 'write' && s && j) { // the pen moves along the lines
          target.x += 0.045 * Math.sin(clock * 0.9 + p.phase);
          target.z += 0.008 * Math.sin(clock * 13 + p.phase);
        }
        if (name === 'clap' && j) target.x += (s ? -1 : 1) * 0.05 * (1 + Math.sin(clock * (17 + p.crossed * 5) + p.phase));
        p.points[s * 2 + j].lerp(target, name === 'clap' ? 1 - Math.exp(-dt * 25) : k);
      });
    });

    // Upper body: leans around the hips, rises when standing, breathes.
    const breath = Math.sin(clock * 1.5 + p.phase);
    const hipY = HIP + STAND_UP * p.stand;
    const hipZ = STAND_FORWARD * p.stand;
    local.makeScale(p.size, p.size, p.size).premultiply(p.base);
    e.set(p.lean, p.yaw * 0.18, 0.01 * Math.sin(clock * 0.4 + p.phase));
    body.makeRotationFromEuler(e).setPosition(0, hipY, hipZ).premultiply(local);
    placeAt(parts.torso, p.i, body, 0, 0, 0, 1, 1, 1 + 0.02 * breath);
    for (let s = 0; s < 2; s++) {
      a.set(s ? -SHOULDER[0] : SHOULDER[0], SHOULDER[1] + 0.003 * breath, SHOULDER[2]);
      const elbow = p.points[s * 2];
      const hand = p.points[s * 2 + 1];
      placeLimb(parts.arms, p.i * 4 + s * 2, body, a, elbow, 0.052);
      placeLimb(parts.arms, p.i * 4 + s * 2 + 1, body, elbow, hand, 0.041);
      dir.subVectors(hand, elbow).normalize(); // the palm, just past the sleeve
      placeAt(parts.hands, p.i * 2 + s, body, hand.x + dir.x * 0.035, hand.y + dir.y * 0.035, hand.z + dir.z * 0.035);
    }
    placeLimb(parts.neck, p.i, body, a.set(0, 0.48, -0.005), b.set(0, 0.64, 0.005), 0.047);

    // Head. Only part of the turn is in the shoulders, so take that off.
    e.set(p.pitch - p.lean, p.yaw * 0.82, p.roll);
    headM.makeRotationFromEuler(e).setPosition(0, HEAD_Y, 0.012).premultiply(body);
    parts.head.setMatrixAt(p.i, headM);
    hair[p.style].setMatrixAt(p.hairSlot, headM);
    placeAt(parts.eyes, p.i, headM, 0, EYE.y, 0, 1, p.lids, p.lids < 0.5 ? 0.9 : 1);
    placeAt(parts.brows, p.i, headM, 0, 0.036, 0, 1, p.smile < -0.2 ? -1 : 0.6, 1);
    const talking = asking ? state.voice : 0;
    placeAt(parts.mouth, p.i, headM, 0, -0.052, 0, 1 - 0.2 * talking, (Math.abs(p.smile) < 0.15 ? 0.15 : p.smile) + 1.6 * talking, 1);
    const g = p.glasses ? 1 : 0;
    placeAt(parts.glasses, p.i, headM, 0, 0, 0, g, g, g);

    // The microphone, in the hand of the person asking.
    const mic = asking && p.stand > 0.5 ? 1 : 0;
    m.makeRotationX(-0.5).scale(scale.setScalar(mic)).setPosition(p.points[3].x, p.points[3].y + 0.05, p.points[3].z + 0.05).premultiply(body);
    parts.mic.setMatrixAt(p.i, m);

    // The phone sits between the hands, only while they look at it.
    const holding = doing === 'phone' && p.points[1].distanceTo(p.points[3]) < 0.14 ? 1 : 0;
    m.makeRotationX(-0.75).setPosition((p.points[1].x + p.points[3].x) / 2, p.points[1].y + 0.04, p.points[1].z + 0.02).premultiply(body);
    if (!holding) m.multiply(local.makeScale(0, 0, 0));
    parts.phone.setMatrixAt(p.i, m);

    // Legs: from sitting to standing.
    local.makeScale(p.size, p.size, p.size).premultiply(p.base);
    const mix = (sit, up) => sit + (up - sit) * p.stand;
    for (let s = 0; s < 2; s++) {
      const x = s ? -1 : 1;
      const hip = a.set(x * 0.085, hipY + 0.03, mix(0.04, hipZ));
      const knee = b.set(x * mix(p.knees, 0.09), mix(0.5, 0.49), mix(0.44, 0.23));
      placeLimb(parts.legs, p.i * 4 + s * 2, local, hip, knee, 0.076);
      const ankle = a.set(x * mix(p.knees, 0.09), 0.08, mix(0.42, 0.2));
      placeLimb(parts.legs, p.i * 4 + s * 2 + 1, local, knee, ankle, 0.058);
      placeAt(parts.shoes, p.i * 2 + s, local, ankle.x, 0.04, ankle.z + 0.05);
    }
  }

  // `speaker` is the user's head, in the room.
  function update(dt, speaker) {
    clock += dt;
    for (let i = 0; i < state.count; i++) updatePerson(people[i], dt, speaker);
    for (const mesh of Object.values(parts)) mesh.instanceMatrix.needsUpdate = true;
    for (const mesh of hair) mesh.instanceMatrix.needsUpdate = true;
  }

  return {
    group,
    setCount,
    setState,
    applaud,
    update,
    get count() { return state.count; },
    get mood() { return state.mood; },
    // The person asking, once they are on their feet and ready to speak.
    askerReady: () => !!state.asker && clock - state.askedAt >= speakAt,
    askerHead: (out) => headPosition(state.asker, out),
    // How far the asker's mouth is open, 0 to 1.
    setVoice(value) { state.voice = value; },
    clapping: () => clock < state.applauseUntil && state.count > 0,
  };
}
