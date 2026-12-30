// CalmCore public speaking scene. Two ways to open it:
//
//   https://<mac-ip>:8443/speaking           in the Quest browser: the user's
//                                              view. Press Enter VR.
//   http://localhost:8765/speaking?spectate   on the Mac (the console embeds
//                                              it): a live copy of what the
//                                              user sees.
//
// The user stands on the stage of a large theatre, facing the seats. The
// console's intensity sets how many people are there (0 = empty hall,
// 1 = MAX_AUDIENCE). The therapist also picks how the audience behaves and
// starts the applause. Someone in the front rows can stand up and ask a
// question; the user's answer goes to the hub through the microphone, and the
// person replies to it.
//
// Controls in the headset:
//   left stick: walk          right stick: turn (30° steps)
//   A / B: more / fewer people (only when the console allows it)
//   both grips together: pause
// On a computer: drag to look, W A S D to walk.
//
// The hall is in hall.js, the people in audience.js (the front) and crowd.js
// (everyone else), asking and listening in questions.js, voices and the
// microphone in voice.js.
// Pausing, the calm room and the lost-link rule are in shared.js.
import * as THREE from 'three';
import { createAudience } from './audience.js';
import { createCrowd } from './crowd.js';
import { createHall, hallSeats, walkable } from './hall.js';
import { createQuestions } from './questions.js';
import { createLoudspeaker } from './voice.js';
import {
  SPECTATE, EYE_HEIGHT, createHands, createHubLink, createLevelFader, createPoseSender,
  createSpectator, createWalker, makeCalmRoom, makeFade, makeRenderer, makeTextPanel,
  moveEars, mulberry32, noiseSource, requestLevel, setupPage,
} from './shared.js';

const MAX_AUDIENCE = 500; // people at intensity 1, same as the console and the hub
const FRONT = 44; // drawn in full and able to ask, same as the hub's kAskers
const LEVELS = [0, 1, 5, 15, 40, 100, 250, 500]; // A / B steps through these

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
scene.background = new THREE.Color(0x0b0a0e);
scene.fog = new THREE.Fog(0x0b0a0e, 9, 46); // the back rows fade into the dark
const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 80);
camera.position.set(0, EYE_HEIGHT, 0);
const rig = new THREE.Group(); // the user's place on the stage
rig.add(camera);
scene.add(rig);

// The hall and everyone in it, hidden while paused.
const world = new THREE.Group();
scene.add(world);

const rand = mulberry32(23);

// ------------------------------------------------------------------- light --

{
  scene.add(new THREE.HemisphereLight(0xf4ebe6, 0x55505a, 1.5));
  const fromStage = new THREE.DirectionalLight(0xfff0de, 1.9); // lights the faces
  fromStage.position.set(1.5, 5, 6);
  fromStage.target.position.set(0, 0, -9);
  const fromBack = new THREE.DirectionalLight(0xffe2c0, 0.8); // the spotlights, on the stage and on hair
  fromBack.position.set(-3, 7, -12);
  scene.add(fromStage, fromStage.target, fromBack);
}

// --------------------------------------------------------- hall and people --

const seats = hallSeats(rand);
const hall = createHall({ world, seats, rand });
const audience = createAudience({ seats: seats.slice(0, FRONT), rand });
const crowd = createCrowd({ seats: seats.slice(FRONT, MAX_AUDIENCE), rand });
world.add(audience.group, crowd.group);
let people = 0;
setPeople(0);

function setPeople(n) {
  people = n;
  audience.setCount(n);
  crowd.setCount(n - FRONT);
}

function updatePeople(dt, speaker) {
  audience.update(dt, speaker);
  crowd.update(dt, { mood: audience.mood, applause: audience.clapping() });
}

function peopleText(n) {
  return n === 0 ? 'Empty hall' : n === 1 ? '1 person' : `${n} people`;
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
  walkable,
  onLevel: (step) => requestLevel({ hub, step, levels: LEVELS, max: MAX_AUDIENCE, panel, refusal: 'The therapist sets the audience' }),
});

const wantedCount = () => Math.round(hub.intensity * MAX_AUDIENCE);
const updateCount = createLevelFader({
  fade,
  differs: () => wantedCount() !== people,
  apply() {
    setPeople(wantedCount());
    applyAudience(latest);
  },
});

// --------------------------------------------------- questions from the hall --

let latest = { mood: 'friendly', topic: '', listen: false, question: null };
let sound = null; // once the page may play sound
const questions = createQuestions({ world, people: audience, hub, state: () => latest, loudspeaker: () => sound?.loudspeaker });

function applyAudience(next) {
  latest = next;
  audience.setState(next);
  questions.prepare();
}

// ------------------------------------------------------------------- sound --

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
    loudspeaker: createLoudspeaker(ctx),
    air: loop(noiseSource(ctx, 5, true), 'lowpass', 220),
    murmur: loop(noiseSource(ctx, 7, true), 'bandpass', 420, 0.9),
    claps: loop(clapSource, 'bandpass', 1500, 0.5),
  };
}

function updateSound(t, calmNow) {
  if (!sound) return;
  moveEars(sound.ctx, camera);
  const now = sound.ctx.currentTime;
  const full = Math.sqrt(people / MAX_AUDIENCE);
  const restless = { friendly: 0.25, neutral: 0.3, bored: 1, tough: 0.5 }[audience.mood];
  const swell = 0.7 + 0.3 * Math.sin(t * 0.0011) * Math.sin(t * 0.00037);
  sound.air.gain.setTargetAtTime(calmNow ? 0 : 0.05, now, 0.4);
  sound.murmur.gain.setTargetAtTime(calmNow ? 0 : 0.35 * full * restless * swell * (latest.question ? 0.3 : 1), now, 0.6);
  sound.claps.gain.setTargetAtTime(!calmNow && audience.clapping() ? 0.2 + 0.7 * full : 0, now, calmNow ? 0.05 : 0.35);
}

// --------------------------------------------------- the console's live view --

const sendPose = createPoseSender({
  hub, renderer, camera, hands, fade,
  extra: () => ({ count: people, mic: questions.micState(), sound: !!sound }),
});
const spectator = createSpectator({ scene, start: new THREE.Vector3(0, EYE_HEIGHT, 0), above: 17 });

function updateSpectator(dt, t) {
  const p = spectator.pose();
  if (p) {
    if (p.count !== people) {
      setPeople(p.count);
      audience.setState(latest);
    }
    fade.material.opacity = p.fade;
  }
  spectator.update(dt);
  const calmNow = !!p && p.calm;
  updatePeople(dt, spectator.head.p);
  questions.update(t, spectator.camera.position, calmNow);
  world.visible = !calmNow;
  hall.ceiling.visible = spectator.mode !== 'above';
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
  const q = latest.question;
  if (q) line.push(!audience.askerReady() ? 'someone has a hand up' : { asking: 'someone is speaking', listening: 'someone waits for the answer', judging: 'someone thinks about the answer' }[q.phase]);
  if (!p.sound) line.push('tap the page once for sound');
  if (latest.listen && p.mic !== 'on') line.push({ off: 'microphone not allowed yet', blocked: 'microphone blocked in the browser' }[p.mic] || 'no microphone');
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
  hall.showTopic(latest.topic);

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
  if (!calmNow) updatePeople(dt, viewer);
  questions.update(t, viewer, calmNow);
  updateSound(t, calmNow);

  world.visible = !calmNow;
  calm.visible = calmNow;
  panel.update(calmNow ? hub.calmMessage() : '', t);

  if (!renderer.xr.isPresenting) camera.position.set(0, EYE_HEIGHT, 0);
  sendPose(t, calmNow);

  info.textContent = calmNow ? 'Paused' : peopleText(people);
  link.textContent = alive ? 'Connected to hub' : 'Hub not reachable';
  link.className = `pill ${alive ? 'on' : 'off'}`;
  renderer.render(scene, camera);
});

hub.connect();
