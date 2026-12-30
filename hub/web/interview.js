// CalmCore job interview scene. Two ways to open it:
//
//   https://<mac-ip>:8443/interview            in the Quest browser: the user's
//                                              view. Press Enter VR.
//   http://localhost:8765/interview?spectate   on the Mac (the console embeds
//                                              it): a live copy of what the
//                                              user sees.
//
// The user sits at a table in a meeting room, on a real chair. The console's
// intensity sets how many interviewers sit across from them (0 = none yet,
// 1 = MAX_PANEL). They welcome the user, ask questions out loud, listen to the
// answers and ask on when an answer is weak.
//
// Controls in the headset:
//   left stick: walk          right stick: turn (30° steps)
//   either stick pressed in: back to the chair
//   A / B: more / fewer interviewers (only when the console allows it)
//   both grips together: pause
// On a computer: drag to look, W A S D to walk.
//
// The room is in room.js, the people in audience.js, asking and listening in
// questions.js, voices and the microphone in voice.js.
// Pausing, the calm room and the lost-link rule are in shared.js.
import * as THREE from 'three';
import { SUITS, createAudience } from './audience.js';
import { createQuestions } from './questions.js';
import { createRoom, panelSeats, walkable } from './room.js';
import { createLoudspeaker } from './voice.js';
import {
  SPECTATE, createHands, createHubLink, createLevelFader, createPoseSender, createSpectator,
  createWalker, makeCalmRoom, makeFade, makeRenderer, makeTextPanel, moveEars, mulberry32,
  noiseSource, requestLevel, setupPage,
} from './shared.js';

const MAX_PANEL = 5; // interviewers at intensity 1, same as the console and the hub
const LEVELS = [0, 1, 2, 3, 4, 5]; // A / B steps through these
const SITTING = 1.2; // eye height outside VR

// --------------------------------------------------------------- renderer --

const renderer = makeRenderer();
renderer.toneMapping = THREE.NeutralToneMapping; // true-to-life skin and clothes

const hub = createHubLink({
  sceneName: 'interview',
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
      case 'view.pose':
        spectator.onPose(p);
        break;
    }
  },
});

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xdfe6e8);
const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 40);
camera.position.set(0, SITTING, 0);
const rig = new THREE.Group(); // the user's place in the room
rig.add(camera);
scene.add(rig);

// The room and everyone in it, hidden while paused.
const world = new THREE.Group();
scene.add(world);

{
  scene.add(new THREE.HemisphereLight(0xffffff, 0xa89f94, 1.7));
  const daylight = new THREE.DirectionalLight(0xf3f7ff, 1.5);
  daylight.position.set(-5, 3.5, 1.5);
  daylight.target.position.set(0, 0.8, -1.7);
  const lamps = new THREE.DirectionalLight(0xfff1df, 0.7);
  lamps.position.set(1.5, 5, 2.5);
  scene.add(daylight, daylight.target, lamps);
}

// --------------------------------------------------------- room and people --

const rand = mulberry32(41);
const seats = panelSeats();
const room = createRoom({ world, seats, rand });
const panelists = createAudience({ seats, rand, tops: SUITS, atTable: true });
world.add(panelists.group);
let people = 0;
setPeople(0);

function setPeople(n) {
  people = n;
  panelists.setCount(n);
  room.setCount(n);
  // Someone who just sat down may already be asking.
  panelists.setState({ question: null });
}

const peopleText = (n) => (n === 0 ? 'Nobody there yet' : n === 1 ? '1 interviewer' : `${n} interviewers`);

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
  walkable,
  onLevel: (step) => requestLevel({ hub, step, levels: LEVELS, max: MAX_PANEL, panel, refusal: 'The therapist sets the interviewers' }),
});

// Wherever the user sits in their own room, they start on the chair, facing
// the table. The headset only knows where it is after a frame or two.
let sitDownIn = 0; // frames
const gaze = new THREE.Vector3();
function sitDown() {
  rig.updateMatrixWorld(true);
  camera.getWorldDirection(gaze);
  rig.rotation.y += Math.atan2(gaze.x, -gaze.z);
  rig.updateMatrixWorld(true);
  const head = walker.headWorld();
  rig.position.x -= head.x;
  rig.position.z -= head.z;
}
renderer.xr.addEventListener('sessionstart', () => {
  sitDownIn = 5;
  // Holding the Quest's own button moves the origin.
  renderer.xr.getReferenceSpace()?.addEventListener('reset', () => { sitDownIn = 2; });
});
renderer.xr.addEventListener('sessionend', () => {
  rig.position.set(0, 0, 0);
  rig.rotation.y = 0;
});
let stickDown = false;
function checkSticks() {
  const down = hands.some((h) => h.gamepad?.buttons[3]?.pressed);
  if (down && !stickDown) sitDownIn = 1;
  stickDown = down;
  if (sitDownIn > 0 && --sitDownIn === 0) sitDown();
}

const wantedCount = () => Math.round(hub.intensity * MAX_PANEL);
const updateCount = createLevelFader({
  fade,
  differs: () => wantedCount() !== people,
  apply() {
    setPeople(wantedCount());
    applyAudience(latest);
  },
});

// --------------------------------------------------------------- questions --

let latest = { mood: 'friendly', topic: '', listen: false, question: null };
let sound = null; // once the page may play sound
const questions = createQuestions({ world, people: panelists, hub, state: () => latest, loudspeaker: () => sound?.loudspeaker });

function applyAudience(next) {
  latest = next;
  panelists.setState(next);
  questions.prepare();
}

// ------------------------------------------------------------------- sound --

// Quiet enough to hear yourself: the ventilation and the clock.
function startSound() {
  if (sound || SPECTATE) return;
  const ctx = new AudioContext();
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 260;
  const air = ctx.createGain();
  air.gain.value = 0;
  noiseSource(ctx, 5, true).connect(filter).connect(air).connect(ctx.destination);
  const second = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = second.getChannelData(0);
  for (let i = 0; i < ctx.sampleRate * 0.02; i++) data[i] = Math.sin(i * 0.33) * Math.exp(-i / (ctx.sampleRate * 0.003));
  const ticking = ctx.createBufferSource();
  ticking.buffer = second;
  ticking.loop = true;
  const clock = ctx.createGain();
  clock.gain.value = 0;
  ticking.connect(clock).connect(ctx.destination);
  ticking.start();
  sound = { ctx, air, clock, loudspeaker: createLoudspeaker(ctx, { seconds: 0.4, echoLevel: 0.1 }) };
}

function updateSound(calmNow) {
  if (!sound) return;
  moveEars(sound.ctx, camera);
  const now = sound.ctx.currentTime;
  sound.air.gain.setTargetAtTime(calmNow ? 0 : 0.06, now, 0.4);
  sound.clock.gain.setTargetAtTime(calmNow ? 0 : 0.025, now, 0.1);
}

// --------------------------------------------------- the console's live view --

const sendPose = createPoseSender({
  hub, renderer, camera, hands, fade,
  extra: () => ({ count: people, mic: questions.micState(), sound: !!sound }),
});
const spectator = createSpectator({ scene, start: new THREE.Vector3(0, SITTING, 0), above: 4.6 });

function updateSpectator(dt, t) {
  const p = spectator.pose();
  if (p) {
    if (p.count !== people) {
      setPeople(p.count);
      panelists.setState(latest);
    }
    fade.material.opacity = p.fade;
  }
  spectator.update(dt);
  const calmNow = !!p && p.calm;
  if (!calmNow) panelists.update(dt, spectator.head.p);
  questions.update(t, spectator.camera.position, calmNow);
  world.visible = !calmNow;
  room.ceiling.visible = spectator.mode !== 'above';
  calm.visible = calmNow;
  if (calm.parent !== scene) scene.attach(calm);
  calm.position.set(spectator.head.p.x, 0, spectator.head.p.z);
  return p;
}

// One line for the therapist: who is there and what the user is doing.
function describe(p) {
  if (!p) return hub.connected ? 'Waiting for the headset to open the job interview scene' : 'Hub not reachable';
  if (p.calm) return 'Paused: the user sees the calm room';
  const line = [peopleText(p.count)];
  const look = spectator.look();
  const away = Math.abs(Math.atan2(Math.sin(look.y), Math.cos(look.y)));
  line.push(look.x < -0.5 ? 'looking down' : away > 0.9 ? 'looking away from the table' : 'facing the table');
  const q = latest.question;
  if (q) line.push({ asking: 'an interviewer is speaking', listening: 'the interviewer waits for the answer', judging: 'the interviewer thinks about the answer' }[q.phase]);
  if (p.vr && spectator.head.p.y > 1.45) line.push('standing: ask them to sit on a chair');
  if (!p.sound) line.push('tap the page once for sound');
  if (latest.listen && p.mic !== 'on') line.push({ off: 'microphone not allowed yet', blocked: 'microphone blocked in the browser' }[p.mic] || 'no microphone');
  if (!p.vr) line.push('not in VR yet');
  return line.join(' · ');
}

setupPage({ renderer, camera, specCam: spectator.camera, hub, startSound, pitch: -0.08, eyeHeight: SITTING });

// -------------------------------------------------------------------- loop --

const info = document.getElementById('info');
const link = document.getElementById('link');
let lastT = performance.now();

renderer.setAnimationLoop((t) => {
  const dt = Math.min(0.1, (t - lastT) / 1000);
  lastT = t;
  room.update();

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
  if (renderer.xr.isPresenting) checkSticks();
  if (!calmNow) walker.update(dt);

  const viewer = walker.headWorld();
  // Nobody moves on while paused: a question waits for the session to resume.
  if (!calmNow) panelists.update(dt, viewer);
  questions.update(t, viewer, calmNow);
  updateSound(calmNow);

  world.visible = !calmNow;
  calm.visible = calmNow;
  panel.update(calmNow ? hub.calmMessage() : '', t);

  if (!renderer.xr.isPresenting) camera.position.set(0, SITTING, 0);
  sendPose(t, calmNow);

  info.textContent = calmNow ? 'Paused' : peopleText(people);
  link.textContent = alive ? 'Connected to hub' : 'Hub not reachable';
  link.className = `pill ${alive ? 'on' : 'off'}`;
  renderer.render(scene, camera);
});

hub.connect();
