// CalmCore public speaking scene. Two ways to open it:
//
//   https://<mac-ip>:8443/speaking           in the Quest browser: the user's
//                                              view. Press Enter VR.
//   http://localhost:8765/speaking?spectate   on the Mac (the console embeds
//                                              it): a live copy of what the
//                                              user sees.
//
// The user stands on the stage of a lecture hall, facing the seats. The
// console's intensity sets how many people are there (0 = empty room,
// 1 = MAX_AUDIENCE). The therapist also picks how the audience behaves, has
// someone stand up and ask a question, and starts the applause.
//
// Controls in the headset:
//   left stick: walk          right stick: turn (30° steps)
//   A / B: more / fewer people (only when the console allows it)
//   both grips together: pause
// On a computer: drag to look, W A S D to walk.
//
// Pausing, the calm room and the lost-link rule are in shared.js.
import * as THREE from 'three';
import { createAudience } from './audience.js';
import {
  SPECTATE, EYE_HEIGHT, box, canvas, createHands, createHubLink, createLevelFader, createPoseSender,
  createSpectator, createWalker, makeCalmRoom, makeFade, makeNoise, makeRenderer, makeTextPanel,
  mergeGeometries, mulberry32, noiseSource, requestLevel, setupPage, std, texture,
} from './shared.js';

const MAX_AUDIENCE = 60; // people at intensity 1, same as the console
const LEVELS = [0, 1, 3, 8, 15, 30, 60]; // A / B steps through these
const STAGE = { x: 4, front: -1.6, back: 2.4 }; // the stage floor is y = 0
const HALL = { x: 6, front: 3, back: -11.6, floor: -0.6, ceiling: 4.4 };
const ROWS = 6;
const ROW_Z = -3.9; // the front row
const ROW_GAP = 1.15;
const ROW_RISE = 0.24;
const LECTERN = { x: -1.3, z: -0.9 };

// --------------------------------------------------------------- renderer --

const renderer = makeRenderer();
renderer.toneMapping = THREE.NeutralToneMapping; // true-to-life skin and clothes

const hub = createHubLink({
  sceneName: 'speaking',
  isPresenting: () => renderer.xr.isPresenting,
  onMessage(type, p) {
    switch (type) {
      case 'welcome':
      case 'console.state':
        if (p.audience) applyAudience(p.audience);
        break;
      case 'audience.state':
        applyAudience(p);
        break;
      case 'audience.applaud':
        audience.applaud();
        break;
      case 'view.pose':
        spectator.onPose(p);
        break;
    }
  },
});

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x15181a);
const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 60);
camera.position.set(0, EYE_HEIGHT, 0);
const rig = new THREE.Group(); // the user's place on the stage
rig.add(camera);
scene.add(rig);

// The hall and everyone in it, hidden while paused.
const world = new THREE.Group();
scene.add(world);

const rand = mulberry32(23);
const noise = makeNoise(rand);

// ------------------------------------------------------------------- light --

{
  scene.add(new THREE.HemisphereLight(0xfff8ee, 0xa39a8e, 2.7));
  const fromStage = new THREE.DirectionalLight(0xfff1dc, 1.9); // lights the faces
  fromStage.position.set(1.5, 4.5, 3);
  fromStage.target.position.set(0, 0, -7);
  const fromBack = new THREE.DirectionalLight(0xe6efff, 0.5); // lifts hair and shoulders
  fromBack.position.set(-3, 5, -11);
  scene.add(fromStage, fromStage.target, fromBack);
}

// -------------------------------------------------------------------- hall --

const ceiling = new THREE.Group(); // hidden in the view from above
world.add(ceiling);

function plane(w, h, material, x, y, z, rx, ry, parent = world) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, 0);
  parent.add(mesh);
  return mesh;
}

const depth = HALL.front - HALL.back;
const midZ = (HALL.front + HALL.back) / 2;
const height = HALL.ceiling - HALL.floor;
const midY = (HALL.ceiling + HALL.floor) / 2;

{
  const planks = (base, rx, ry) => new THREE.MeshStandardMaterial({
    roughness: 0.55,
    map: texture(canvas(512, (g) => {
      g.fillStyle = base;
      g.fillRect(0, 0, 512, 512);
      for (let y = 0; y < 8; y++) {
        g.fillStyle = `rgba(${rand() < 0.5 ? '255,220,170' : '50,25,5'},${0.04 + rand() * 0.08})`;
        g.fillRect(0, y * 64, 512, 64);
        for (let i = 0; i < 22; i++) { // grain
          g.fillStyle = `rgba(60,32,12,${0.05 + rand() * 0.1})`;
          g.fillRect(rand() * 512, y * 64 + rand() * 64, 60 + rand() * 260, 1);
        }
        g.fillStyle = 'rgba(30,15,5,0.55)';
        g.fillRect(0, y * 64, 512, 1.5);
        g.fillRect((y * 197) % 512, y * 64, 1.5, 64);
      }
    }), rx, ry),
  });
  const carpet = new THREE.MeshStandardMaterial({
    roughness: 1,
    map: texture(canvas(256, (g) => {
      g.fillStyle = '#4b5560';
      g.fillRect(0, 0, 256, 256);
      noise(g, 256, 9000, [55, 105], 0.35);
    }), 4, 4),
  });

  // Stage, with a dark front edge.
  const stageD = HALL.front - STAGE.front;
  plane(HALL.x * 2, stageD, planks('#a8784a', 5, 2), 0, 0, STAGE.front + stageD / 2, -Math.PI / 2, 0);
  plane(HALL.x * 2, -HALL.floor, std(0x4a3524, 0.7), 0, HALL.floor / 2, STAGE.front, 0, Math.PI);
  const edge = new THREE.Mesh(new THREE.BoxGeometry(HALL.x * 2, 0.03, 0.06), std(0xd8cdb8, 0.6));
  edge.position.set(0, 0.002, STAGE.front + 0.03);
  world.add(edge);

  // Floor and the steps the rows stand on.
  plane(HALL.x * 2, depth, carpet, 0, HALL.floor, midZ, -Math.PI / 2, 0);
  for (let r = 1; r < ROWS; r++) {
    const front = ROW_Z - r * ROW_GAP + 0.55;
    const step = new THREE.Mesh(new THREE.BoxGeometry(HALL.x * 2, r * ROW_RISE, front - HALL.back), carpet);
    step.position.set(0, HALL.floor + (r * ROW_RISE) / 2, (front + HALL.back) / 2);
    const nosing = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.02, 0.05), std(0xc8b58a, 0.5, 0.2));
    nosing.position.set(0, HALL.floor + r * ROW_RISE + 0.005, front - 0.02); // the aisle's edge
    world.add(step, nosing);
  }

  // Walls: plaster above, wood slats below.
  const plaster = new THREE.MeshStandardMaterial({
    roughness: 0.95,
    map: texture(canvas(256, (g) => {
      g.fillStyle = '#d9d2c4';
      g.fillRect(0, 0, 256, 256);
      noise(g, 256, 2500, [190, 225], 0.18);
    }), 4, 2),
  });
  plane(depth, height, plaster, -HALL.x, midY, midZ, 0, Math.PI / 2);
  plane(depth, height, plaster, HALL.x, midY, midZ, 0, -Math.PI / 2);
  plane(HALL.x * 2, height, plaster, 0, midY, HALL.back, 0, 0);
  plane(HALL.x * 2, height, plaster, 0, midY, HALL.front, 0, Math.PI);
  const slats = [];
  for (let z = HALL.back + 0.1; z < STAGE.front; z += 0.16) {
    for (const s of [-1, 1]) slats.push(box(0.05, 2.3, 0.1, s * (HALL.x - 0.03), HALL.floor + 1.35, z));
  }
  world.add(new THREE.Mesh(mergeGeometries(slats), std(0x9a6b41, 0.6)));

  // Tall windows on the left with evening light behind blinds.
  const blinds = new THREE.MeshBasicMaterial({
    map: texture(canvas(128, (g) => {
      const sky = g.createLinearGradient(0, 0, 0, 128);
      sky.addColorStop(0, '#dfe8f0');
      sky.addColorStop(1, '#f2e3c8');
      g.fillStyle = sky;
      g.fillRect(0, 0, 128, 128);
      g.fillStyle = 'rgba(120,120,115,0.55)';
      for (let y = 0; y < 128; y += 8) g.fillRect(0, y, 128, 3);
    }), 1, 1),
  });
  for (const z of [-3.6, -6.4, -9.2]) {
    plane(1.5, 1.5, blinds, -HALL.x + 0.04, 2.95, z, 0, Math.PI / 2);
    const frame = [box(0.06, 0.08, 1.64, 0, 0.78, 0), box(0.1, 0.08, 1.7, 0, -0.78, 0), box(0.06, 1.6, 0.08, 0, 0, 0.78), box(0.06, 1.6, 0.08, 0, 0, -0.78)];
    const mesh = new THREE.Mesh(mergeGeometries(frame), std(0xf1ede4, 0.6));
    mesh.position.set(-HALL.x + 0.04, 2.95, z);
    world.add(mesh);
  }
  // Acoustic panels on the right.
  for (const [i, z] of [-3.6, -6.4, -9.2].entries()) {
    const panelMesh = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.5, 2), std([0x5a7684, 0x7c8f86, 0x5a7684][i], 1));
    panelMesh.position.set(HALL.x - 0.04, 2.95, z);
    world.add(panelMesh);
  }

  // Back wall: double door, exit sign and a clock. The top row's floor.
  const topFloor = HALL.floor + (ROWS - 1) * ROW_RISE;
  const door = std(0x6d4a2e, 0.55);
  const metal = std(0xc9ccce, 0.35, 0.5);
  for (const s of [-1, 1]) {
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.88, 2.1, 0.05), door);
    leaf.position.set(s * 0.45, topFloor + 1.05, HALL.back + 0.03);
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.3, 0.05), metal);
    handle.position.set(s * 0.1, topFloor + 1.05, HALL.back + 0.08);
    world.add(leaf, handle);
  }
  plane(0.62, 0.2, new THREE.MeshBasicMaterial({
    map: texture(canvas(256, (g) => {
      g.fillStyle = '#127a43';
      g.fillRect(0, 0, 256, 256);
      g.fillStyle = '#ffffff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.setTransform(1, 0, 0, 3.1, 0, 0);
      g.font = '700 58px sans-serif';
      g.fillText('EXIT', 128, 43);
    }), 1, 1),
  }), 0, topFloor + 2.32, HALL.back + 0.03, 0, 0);

  // Ceiling with light panels.
  plane(HALL.x * 2, depth, new THREE.MeshStandardMaterial({ color: 0xe9e6df, roughness: 1, emissive: 0x6b6862 }), 0, HALL.ceiling, midZ, Math.PI / 2, 0, ceiling);
  const lights = [];
  for (let z = 1.2; z > HALL.back + 1; z -= 2.4) {
    for (const x of [-3.4, 0, 3.4]) lights.push(box(1.5, 0.03, 0.6, x, HALL.ceiling - 0.02, z));
  }
  ceiling.add(new THREE.Mesh(mergeGeometries(lights), new THREE.MeshBasicMaterial({ color: 0xfffaf0 })));

  // Lectern with a microphone, and a glass of water.
  const wood = planks('#7c5230', 1, 1);
  const lectern = new THREE.Group();
  lectern.position.set(LECTERN.x, 0, LECTERN.z);
  const add = (geometry, material, x, y, z, rx = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.rotation.x = rx;
    lectern.add(mesh);
  };
  add(new THREE.BoxGeometry(0.6, 0.04, 0.45), wood, 0, 0.02, 0);
  add(new THREE.BoxGeometry(0.5, 1.02, 0.32), wood, 0, 0.53, -0.02);
  add(new THREE.BoxGeometry(0.66, 0.035, 0.5), wood, 0, 1.09, 0, 0.22);
  add(new THREE.BoxGeometry(0.21, 0.004, 0.29), std(0xf6f3ea, 0.9), 0.02, 1.113, 0.02, 0.22);
  const black = std(0x1c1d1f, 0.5);
  add(new THREE.CylinderGeometry(0.006, 0.006, 0.3, 8), black, -0.22, 1.28, -0.16, 0.25);
  add(new THREE.SphereGeometry(0.022, 12, 10), black, -0.22, 1.43, -0.12);
  world.add(lectern);
}

// The clock tells the real time.
const clockHands = [];
{
  const topFloor = HALL.floor + (ROWS - 1) * ROW_RISE;
  const face = new THREE.Group();
  face.position.set(2.2, topFloor + 2.35, HALL.back + 0.04);
  const rim = new THREE.Mesh(new THREE.CircleGeometry(0.24, 40), std(0x26282a, 0.5));
  const dial = new THREE.Mesh(new THREE.CircleGeometry(0.215, 40), std(0xfaf8f2, 0.8));
  dial.position.z = 0.005;
  face.add(rim, dial);
  const ink = std(0x1b1c1e, 0.6);
  for (let h = 0; h < 12; h++) {
    const tick = new THREE.Mesh(new THREE.PlaneGeometry(0.01, h % 3 ? 0.025 : 0.045), ink);
    const angle = (h / 12) * Math.PI * 2;
    tick.position.set(Math.sin(angle) * 0.185, Math.cos(angle) * 0.185, 0.008);
    tick.rotation.z = -angle;
    face.add(tick);
  }
  for (const [w, l] of [[0.018, 0.11], [0.012, 0.165]]) {
    const hand = new THREE.Mesh(new THREE.PlaneGeometry(w, l).translate(0, l / 2 - 0.015, 0), ink);
    hand.position.z = 0.011;
    face.add(hand);
    clockHands.push(hand);
  }
  world.add(face);
}

function updateClock() {
  const now = new Date();
  const minutes = now.getMinutes() + now.getSeconds() / 60;
  clockHands[0].rotation.z = -((now.getHours() % 12) + minutes / 60) * (Math.PI / 6);
  clockHands[1].rotation.z = -minutes * (Math.PI / 30);
}

// The screen behind the speaker shows the talk's topic.
const slide = (() => {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 576;
  const map = texture(c, 1, 1);
  plane(4.4, 2.475, new THREE.MeshBasicMaterial({ map, toneMapped: false }), 0, 2.35, HALL.front - 0.06, 0, Math.PI);
  const frame = new THREE.Mesh(new THREE.BoxGeometry(4.56, 2.63, 0.04), std(0x202225, 0.6));
  frame.position.set(0, 2.35, HALL.front - 0.03);
  world.add(frame);
  let shown = null;
  return (topic) => {
    if (topic === shown) return;
    shown = topic;
    const g = c.getContext('2d');
    g.fillStyle = '#f7f5ef';
    g.fillRect(0, 0, 1024, 576);
    g.fillStyle = '#2e7d8c';
    g.fillRect(0, 0, 28, 576);
    g.fillStyle = '#17262b';
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    const { lines, size } = fitText(g, topic || 'Welcome', 860, 4, 92, 40);
    lines.forEach((line, i) => g.fillText(line, 90, 288 + (i - (lines.length - 1) / 2) * size * 1.2));
    map.needsUpdate = true;
  };
})();
slide('');

// Splits text over lines that fit `width`, shrinking the font until at most
// `maxLines` are needed. Leaves the font set on `g`.
function fitText(g, text, width, maxLines, size, minSize) {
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

// --------------------------------------------------------- seats and people --

const seats = [];
for (let r = 0; r < ROWS; r++) {
  for (let k = 0; k < 5; k++) {
    for (const s of [-1, 1]) {
      const x = s * (0.98 + k * 0.76);
      const z = ROW_Z - r * ROW_GAP;
      seats.push({
        x, y: HALL.floor + r * ROW_RISE, z,
        yaw: Math.atan2(-x, -z) * 0.7, // turned towards the stage
        // A few people sit front and centre; more fill the hall unevenly.
        order: r * 1.1 + k * 0.7 + rand() * 1.6,
      });
    }
  }
}
seats.sort((a, b) => a.order - b.order);

{
  const chair = mergeGeometries([
    box(0.5, 0.07, 0.46, 0, 0.405, 0.03),
    box(0.48, 0.5, 0.05, 0, 0.74, -0.21).applyMatrix4(new THREE.Matrix4().makeRotationX(-0.06)),
    ...[-1, 1].flatMap((s) => [box(0.03, 0.4, 0.03, s * 0.23, 0.2, 0.2), box(0.03, 0.4, 0.03, s * 0.23, 0.2, -0.18)]),
  ]);
  const chairs = new THREE.InstancedMesh(chair, std(0x31475a, 0.85), seats.length);
  const m = new THREE.Matrix4();
  seats.forEach((seat, i) => chairs.setMatrixAt(i, m.makeRotationY(seat.yaw).setPosition(seat.x, seat.y, seat.z)));
  world.add(chairs);
  // Soft shadows under the chairs, so they stand on the floor.
  const blob = canvas(64, (g) => {
    const grd = g.createRadialGradient(32, 32, 4, 32, 32, 32);
    grd.addColorStop(0, 'rgba(0,0,0,0.55)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
  });
  const shadows = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.95, 1.1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: texture(blob, 1, 1), transparent: true, depthWrite: false }), seats.length);
  seats.forEach((seat, i) => shadows.setMatrixAt(i, m.makeRotationY(seat.yaw).setPosition(seat.x, seat.y + 0.006, seat.z + 0.05)));
  world.add(shadows);
}

const audience = createAudience({ seats, rand });
world.add(audience.group);
audience.setCount(0);

function peopleText(n) {
  return n === 0 ? 'Empty room' : n === 1 ? '1 person' : `${n} people`;
}

// ------------------------------------------------- calm, fade, controllers --

const calm = makeCalmRoom();
rig.add(calm);
const fade = makeFade();
const panel = makeTextPanel();
camera.add(fade, panel.mesh);

const hands = createHands({ renderer, rig, hub });
const walker = createWalker({
  rig,
  camera,
  hands,
  walkable: (x, z) => Math.abs(x) < STAGE.x && z > STAGE.front + 0.25 && z < STAGE.back
    && !(Math.abs(x - LECTERN.x) < 0.55 && Math.abs(z - LECTERN.z) < 0.45),
  onLevel: (step) => requestLevel({ hub, step, levels: LEVELS, max: MAX_AUDIENCE, panel, refusal: 'The therapist sets the audience' }),
});

const wantedCount = () => Math.round(hub.intensity * MAX_AUDIENCE);
const updateCount = createLevelFader({
  fade,
  differs: () => wantedCount() !== audience.count,
  apply() {
    audience.setCount(wantedCount());
    applyAudience(latest);
  },
});

// --------------------------------------------------- questions from the hall --

let latest = { mood: 'friendly', topic: '', question: null };

function applyAudience(next) {
  latest = next;
  slide(next.topic || '');
  audience.setState(next);
}

// The question in writing, over the head of the person asking.
const bubble = (() => {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 384;
  const g = c.getContext('2d');
  const map = texture(c, 1, 1);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 0.375).translate(0, 0.1875, 0),
    new THREE.MeshBasicMaterial({ map, transparent: true, depthTest: false, toneMapped: false }),
  );
  mesh.renderOrder = 900;
  mesh.visible = false;
  world.add(mesh);
  const at = new THREE.Vector3();
  let shown = null;
  return {
    show(question, viewer) {
      mesh.visible = !!question;
      if (!question) return;
      if (shown !== question.id) {
        shown = question.id;
        g.clearRect(0, 0, 1024, 384);
        const { lines, size } = fitText(g, question.text, 920, 5, 60, 34);
        const h = Math.min(350, lines.length * size * 1.22 + 50);
        const top = 352 - h;
        g.fillStyle = 'rgba(255,255,255,0.94)';
        g.beginPath();
        g.roundRect(12, top, 1000, h, 36);
        g.moveTo(486, 350);
        g.lineTo(512, 382);
        g.lineTo(538, 350);
        g.fill();
        g.fillStyle = '#17262b';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        lines.forEach((line, i) => g.fillText(line, 512, top + h / 2 + (i - (lines.length - 1) / 2) * size * 1.22));
        map.needsUpdate = true;
      }
      audience.askerHead(at);
      mesh.position.set(at.x, at.y + 0.2, at.z);
      // The same reading size from the front row to the back.
      mesh.scale.setScalar(0.42 * viewer.distanceTo(at));
      mesh.lookAt(viewer.x, mesh.position.y, viewer.z);
    },
  };
})();

const voices = () => (window.speechSynthesis ? speechSynthesis.getVoices() : []);
voices(); // some browsers only start loading the list when asked

let spokenId = null; // the question already read out
let mouthUntil = 0;

function updateQuestion(t, viewer, calmNow) {
  const ready = latest.question && audience.askerReady();
  bubble.show(ready ? latest.question : null, viewer);
  if (!latest.question || calmNow) {
    if (window.speechSynthesis && speechSynthesis.speaking && !SPECTATE) speechSynthesis.cancel();
    mouthUntil = 0;
  } else if (ready && spokenId !== latest.question.id) {
    spokenId = latest.question.id;
    // The mouth moves for about as long as it takes to say.
    mouthUntil = t + 600 + latest.question.text.split(/\s+/).length * 380;
    if (!SPECTATE) speak(latest.question.text, audience.askerVoice());
  }
  audience.setSpeaking(t < mouthUntil);
}

function speak(text, voice) {
  const all = voices();
  if (!all.length) return; // the bubble still shows the words
  const lang = navigator.language.slice(0, 2);
  const local = all.filter((v) => v.lang.startsWith(lang));
  const utterance = new SpeechSynthesisUtterance(text);
  const list = local.length ? local : all;
  utterance.voice = list[Math.floor(voice.pick * list.length)];
  utterance.pitch = voice.pitch;
  utterance.rate = 0.95;
  utterance.onend = () => { mouthUntil = 0; };
  speechSynthesis.cancel();
  speechSynthesis.speak(utterance);
}

// ------------------------------------------------------------------- sound --

let sound = null;

function startSound() {
  if (sound || SPECTATE) return;
  const ctx = new AudioContext();
  const loop = (source, type, frequency, Q = 0.7) => {
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = Q;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(filter).connect(gain).connect(ctx.destination);
    return gain;
  };
  // Many hands: thousands of short claps, mixed once into a loop.
  const claps = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
  const data = claps.getChannelData(0);
  for (let i = 0; i < 260; i++) {
    const at = Math.floor(Math.random() * data.length);
    const loud = 0.15 + Math.random() * 0.35;
    const length = ctx.sampleRate * (0.012 + Math.random() * 0.012);
    for (let j = 0; j < length * 4; j++) {
      data[(at + j) % data.length] += (Math.random() * 2 - 1) * loud * Math.exp(-j / length);
    }
  }
  const clapSource = ctx.createBufferSource();
  clapSource.buffer = claps;
  clapSource.loop = true;
  clapSource.start();
  sound = {
    ctx,
    air: loop(noiseSource(ctx, 5, true), 'lowpass', 220),
    murmur: loop(noiseSource(ctx, 7, true), 'bandpass', 420, 0.9),
    claps: loop(clapSource, 'bandpass', 1500, 0.5),
  };
}

function updateSound(t, calmNow) {
  if (!sound) return;
  const now = sound.ctx.currentTime;
  const crowd = Math.sqrt(audience.count / MAX_AUDIENCE);
  const restless = { friendly: 0.25, neutral: 0.3, bored: 1, tough: 0.5 }[audience.mood];
  const swell = 0.7 + 0.3 * Math.sin(t * 0.0011) * Math.sin(t * 0.00037);
  sound.air.gain.setTargetAtTime(calmNow ? 0 : 0.05, now, 0.4);
  sound.murmur.gain.setTargetAtTime(calmNow ? 0 : 0.35 * crowd * restless * swell, now, 0.6);
  sound.claps.gain.setTargetAtTime(!calmNow && audience.clapping() ? 0.2 + 0.6 * crowd : 0, now, calmNow ? 0.05 : 0.35);
}

// --------------------------------------------------- the console's live view --

const sendPose = createPoseSender({
  hub, renderer, camera, hands, fade,
  extra: () => ({ count: audience.count, voice: voices().length > 0 }),
});
const spectator = createSpectator({ scene, start: new THREE.Vector3(0, EYE_HEIGHT, 0), above: 7 });

function updateSpectator(dt, t) {
  const p = spectator.pose();
  if (p) {
    if (p.count !== audience.count) {
      audience.setCount(p.count);
      audience.setState(latest);
    }
    fade.material.opacity = p.fade;
  }
  spectator.update(dt);
  const calmNow = !!p && p.calm;
  audience.update(dt, spectator.head.p);
  updateQuestion(t, spectator.camera.position, calmNow);
  world.visible = !calmNow;
  ceiling.visible = spectator.mode !== 'above';
  calm.visible = calmNow;
  if (calm.parent !== scene) scene.attach(calm);
  calm.position.set(spectator.head.p.x, 0, spectator.head.p.z);
  return p;
}

// One line for the therapist: what the user faces and what they're doing.
function describe(p) {
  if (!p) return hub.connected ? 'Waiting for the headset to open the public speaking scene' : 'Hub not reachable';
  if (p.calm) return 'Paused: the user sees the calm room';
  const line = [peopleText(p.count)];
  const look = spectator.look();
  const away = Math.abs(Math.atan2(Math.sin(look.y), Math.cos(look.y)));
  line.push(look.x < -0.45 ? 'looking down' : away > 1 ? 'turned away from the seats' : 'facing the audience');
  if (latest.question) line.push(audience.askerReady() ? 'someone is asking a question' : 'someone has a hand up');
  if (!p.voice) line.push('no voice on this device, questions show as text');
  if (!p.vr) line.push('not in VR yet');
  return line.join(' · ');
}

setupPage({ renderer, camera, specCam: spectator.camera, hub, startSound, pitch: -0.08 });

// -------------------------------------------------------------------- loop --

const info = document.getElementById('info');
const link = document.getElementById('link');
let lastT = performance.now();

renderer.setAnimationLoop((t) => {
  const dt = Math.min(0.1, (t - lastT) / 1000);
  lastT = t;
  updateClock();

  if (SPECTATE) {
    const p = updateSpectator(dt, t);
    info.textContent = describe(p);
    link.textContent = p ? 'Live' : 'No headset';
    link.className = `pill ${p ? 'on' : 'off'}`;
    renderer.render(scene, spectator.camera);
    return;
  }

  const alive = hub.alive();
  const calmNow = hub.calm();
  updateCount(dt, t);
  if (!calmNow) walker.update(dt);

  const viewer = walker.headWorld();
  // Nobody moves on while paused: a question waits for the session to resume.
  if (!calmNow) audience.update(dt, viewer);
  updateQuestion(t, viewer, calmNow);
  updateSound(t, calmNow);

  world.visible = !calmNow;
  calm.visible = calmNow;
  panel.update(calmNow ? hub.calmMessage() : '', t);

  if (!renderer.xr.isPresenting) camera.position.set(0, EYE_HEIGHT, 0);
  sendPose(t, calmNow);

  info.textContent = calmNow ? 'Paused' : peopleText(audience.count);
  link.textContent = alive ? 'Connected to hub' : 'Hub not reachable';
  link.className = `pill ${alive ? 'on' : 'off'}`;
  renderer.render(scene, camera);
});

hub.connect();
