// CalmCore heights scene. Open https://<mac-ip>:8443/heights in the Quest
// browser and press Enter VR.
//
// The user stands on an open glass lift on the side of a tower. The console's
// intensity sets the height (0 = street level, 1 = MAX_HEIGHT metres) and the
// lift travels there slowly. Pause swaps the city for a calm, neutral room.
// Safety rules:
//   - squeezing both grip buttons pauses at once, even before the hub answers;
//   - losing the hub for more than a few seconds also shows the calm room,
//     because the therapist can no longer control the session.
import * as THREE from 'three';

const MAX_HEIGHT = 80; // metres at intensity 1
const LIFT_SPEED = 1.5; // metres per second, like a slow panoramic lift
const EYE_HEIGHT = 1.6; // used outside VR only

// ---------------------------------------------------------------- hub link --

const hub = {
  socket: null,
  deviceId: null,
  connected: false,
  intensity: 0,
  paused: false,
  lastHeard: 0,
};
const isQuest = /OculusBrowser|Quest/i.test(navigator.userAgent);
const deviceName = isQuest ? 'Quest 3 (heights scene)' : 'Heights scene (browser)';

function send(type, payload = {}) {
  if (hub.socket && hub.socket.readyState === WebSocket.OPEN) {
    hub.socket.send(JSON.stringify({ type, from: hub.deviceId || deviceName, ts: Date.now(), payload }));
  }
}

function connect() {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  const socket = new WebSocket(`${scheme}://${location.host}/ws`);
  hub.socket = socket;
  socket.onopen = () => {
    hub.lastHeard = performance.now();
    send('hello', { name: deviceName, role: isQuest ? 'quest' : 'tool', platform: 'webxr', protocol: 1 });
  };
  socket.onmessage = (event) => {
    hub.lastHeard = performance.now();
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    const p = msg.payload || {};
    switch (msg.type) {
      case 'welcome':
        hub.deviceId = p.deviceId;
        hub.connected = true;
        if (typeof p.intensity === 'number') hub.intensity = clamp01(p.intensity);
        hub.paused = !!p.paused;
        break;
      case 'ping':
        send('pong', { id: p.id });
        break;
      case 'intensity.set':
        if (typeof p.value === 'number') hub.intensity = clamp01(p.value);
        break;
      case 'session.state':
        hub.paused = !!p.paused;
        if (!hub.paused) localPause = false; // the therapist resumed
        break;
    }
  };
  socket.onclose = () => {
    hub.connected = false;
    hub.deviceId = null;
    setTimeout(connect, 1000);
  };
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const linkAlive = () => hub.connected && performance.now() - hub.lastHeard < 6000;

// ------------------------------------------------------------------ scene --

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const skyColor = new THREE.Color(0xa9d1ec);
const calmColor = new THREE.Color(0x9fb8bf);
scene.background = skyColor;
scene.fog = new THREE.Fog(skyColor, 150, 900);

const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 2000);
camera.position.set(0, EYE_HEIGHT, 0);

// The rig carries the user (camera and controllers) and the lift platform.
const rig = new THREE.Group();
rig.add(camera);
scene.add(rig);

scene.add(new THREE.HemisphereLight(0xdfefff, 0x5a5348, 1.6));
const sun = new THREE.DirectionalLight(0xfff3dd, 2.2);
sun.position.set(-120, 200, -80);
scene.add(sun);

const city = new THREE.Group();
scene.add(city);

// Ground with a road grid.
{
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#6f7a70';
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = '#3d4246';
  g.fillRect(0, 0, 256, 40);
  g.fillRect(0, 0, 40, 256);
  g.fillStyle = '#d8d2b8';
  for (let i = 50; i < 256; i += 30) {
    g.fillRect(i, 19, 14, 2);
    g.fillRect(19, i, 2, 14);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(60, 60);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(3000, 3000),
    new THREE.MeshLambertMaterial({ map: tex }),
  );
  ground.rotation.x = -Math.PI / 2;
  // Line the roads up with the gap in front of the tower.
  ground.position.set(-25, 0, -25);
  city.add(ground);
}

// Buildings: one merged mesh with a shared window texture.
{
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#8e969c';
  g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const lit = Math.random() < 0.25;
      g.fillStyle = lit ? '#e8dfb8' : Math.random() < 0.5 ? '#41505c' : '#56687a';
      g.fillRect(x * 32 + 6, y * 32 + 8, 20, 16);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;

  const TILE_W = 24; // metres of facade per texture repeat (8 windows)
  const TILE_H = 28; // 8 floors of 3.5 m
  const parts = [];
  const rand = mulberry32(7);
  for (let gx = -12; gx <= 12; gx++) {
    for (let gz = -12; gz <= 12; gz++) {
      const x = gx * 50 + (rand() - 0.5) * 6;
      const z = gz * 50 + (rand() - 0.5) * 6;
      if (Math.hypot(x, z) < 45) continue; // keep the view from the lift open
      if (gx === 0 && gz < 0 && gz > -6) continue; // an open square straight ahead
      if (rand() < 0.15) continue; // parks and gaps
      const w = 14 + rand() * 16;
      const d = 14 + rand() * 16;
      const far = Math.min(1, Math.hypot(x, z) / 500);
      const h = 10 + Math.pow(rand(), 2) * (110 - 60 * far);
      const box = new THREE.BoxGeometry(w, h, d).toNonIndexed();
      scaleBoxUVs(box, w / TILE_W, d / TILE_W, h / TILE_H);
      box.translate(x, h / 2, z);
      parts.push(box);
    }
  }
  const buildings = new THREE.Mesh(
    mergeGeometries(parts),
    new THREE.MeshLambertMaterial({ map: tex }),
  );
  city.add(buildings);
}

// The tower the lift runs up, behind the user, and the lift's rails.
{
  const towerMat = new THREE.MeshLambertMaterial({ color: 0x9aa3a8 });
  const tower = new THREE.Mesh(new THREE.BoxGeometry(18, 100, 14), towerMat);
  tower.position.set(0, 50, 1.6 + 7);
  city.add(tower);
  const railMat = new THREE.MeshLambertMaterial({ color: 0x40484d });
  for (const x of [-1.1, 1.1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.15, 100, 0.15), railMat);
    rail.position.set(x, 50, 1.45);
    city.add(rail);
  }
}

// The lift platform travels with the rig: glass floor, frame and railings.
const lift = new THREE.Group();
rig.add(lift);
{
  const steel = new THREE.MeshLambertMaterial({ color: 0x5c6870 });
  const glass = new THREE.MeshLambertMaterial({
    color: 0xbfe3f0, transparent: true, opacity: 0.28, depthWrite: false,
  });
  const floor = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.04, 2.2), glass);
  floor.position.y = -0.02;
  lift.add(floor);
  // Frame around the glass, and a cross brace underneath.
  for (const [w, d, x, z] of [
    [2.3, 0.08, 0, -1.1], [2.3, 0.08, 0, 1.1], [0.08, 2.3, -1.1, 0], [0.08, 2.3, 1.1, 0],
    [0.06, 2.2, 0, 0], [2.2, 0.06, 0, 0],
  ]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(w, 0.08, d), steel);
    bar.position.set(x, -0.06, z);
    lift.add(bar);
  }
  // Railings on the three open sides, 1.1 m high.
  const post = new THREE.CylinderGeometry(0.025, 0.025, 1.1, 8);
  for (const [x, z] of [[-1.1, -1.1], [0, -1.1], [1.1, -1.1], [-1.1, 0], [1.1, 0], [-1.1, 1.1], [1.1, 1.1]]) {
    const p = new THREE.Mesh(post, steel);
    p.position.set(x, 0.55, z);
    lift.add(p);
  }
  for (const [len, x, z, rotY] of [[2.2, 0, -1.1, 0], [2.2, -1.1, 0, Math.PI / 2], [2.2, 1.1, 0, Math.PI / 2]]) {
    for (const y of [0.55, 1.1]) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, len, 8), steel);
      bar.rotation.z = Math.PI / 2;
      bar.rotation.y = rotY;
      bar.position.set(x, y, z);
      lift.add(bar);
    }
  }
}

// The calm room shown while paused or when the hub is lost.
const calm = new THREE.Group();
calm.visible = false;
rig.add(calm);
{
  const room = new THREE.Mesh(
    new THREE.SphereGeometry(6, 32, 16),
    new THREE.MeshBasicMaterial({ color: 0x9fb8bf, side: THREE.BackSide, fog: false }),
  );
  room.position.y = 1.5;
  calm.add(room);
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(6, 32),
    new THREE.MeshBasicMaterial({ color: 0x7d969c, fog: false }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.001;
  calm.add(floor);
}

// A message panel that follows the head (used in the calm room).
const panel = makeTextPanel();
panel.mesh.position.set(0, -0.05, -1.4);
camera.add(panel.mesh);

// ------------------------------------------------------------- controllers --

const grips = [renderer.xr.getController(0), renderer.xr.getController(1)];
const squeezing = new Set();
for (const c of grips) {
  rig.add(c);
  c.addEventListener('squeezestart', () => {
    squeezing.add(c);
    if (squeezing.size === 2) requestPause();
  });
  c.addEventListener('squeezeend', () => squeezing.delete(c));
}

let localPause = false; // pause pressed here; cleared when the hub resumes

function requestPause() {
  localPause = true;
  send('session.pause', { reason: 'headset grip' });
}

// --------------------------------------------------------------- VR button --

const enterButton = document.getElementById('enter');
if (navigator.xr) {
  navigator.xr.isSessionSupported('immersive-vr').then((ok) => {
    enterButton.disabled = !ok;
    enterButton.textContent = ok ? 'Enter VR' : 'VR not available in this browser';
  });
} else {
  enterButton.textContent = window.isSecureContext
    ? 'VR not available in this browser'
    : 'VR needs the https:// address';
}
enterButton.addEventListener('click', async () => {
  startWind();
  const current = renderer.xr.getSession();
  if (current) {
    await current.end();
    return;
  }
  const session = await navigator.xr.requestSession('immersive-vr', {
    optionalFeatures: ['local-floor', 'bounded-floor'],
  });
  session.addEventListener('end', () => { enterButton.textContent = 'Enter VR'; });
  await renderer.xr.setSession(session);
  enterButton.textContent = 'Exit VR';
});

// Look around with the mouse or a finger outside VR.
{
  let dragging = false;
  let yaw = 0;
  let pitch = 0;
  const el = renderer.domElement;
  el.addEventListener('pointerdown', (e) => { dragging = true; el.setPointerCapture(e.pointerId); startWind(); });
  el.addEventListener('pointerup', () => { dragging = false; });
  el.addEventListener('pointermove', (e) => {
    if (!dragging || renderer.xr.isPresenting) return;
    yaw -= e.movementX * 0.004;
    pitch = Math.max(-1.4, Math.min(1.4, pitch - e.movementY * 0.004));
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
  });
  // Start looking out over the edge a little.
  pitch = -0.25;
  camera.rotation.set(pitch, yaw, 0, 'YXZ');
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ------------------------------------------------------------------- wind --

let wind = null;

function startWind() {
  if (wind) return;
  const ctx = new AudioContext();
  // Brown noise, low-passed: a soft wind that grows with height.
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < data.length; i++) {
    last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
    data[i] = last * 3.5;
  }
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 500;
  const gain = ctx.createGain();
  gain.gain.value = 0;
  source.connect(filter).connect(gain).connect(ctx.destination);
  source.start();
  wind = { ctx, gain, filter };
}

// ------------------------------------------------------------------- loop --

const info = document.getElementById('info');
const link = document.getElementById('link');
let height = 0;
let lastT = performance.now();
let lastPanel = '';

renderer.setAnimationLoop((t) => {
  const dt = Math.min(0.1, (t - lastT) / 1000);
  lastT = t;

  const alive = linkAlive();
  const showCalm = hub.paused || localPause || !alive;

  // Move the lift toward the target height at a steady, gentle speed.
  const target = hub.intensity * MAX_HEIGHT;
  const step = LIFT_SPEED * dt;
  height += Math.max(-step, Math.min(step, target - height));
  rig.position.y = height;

  city.visible = !showCalm;
  lift.visible = !showCalm;
  calm.visible = showCalm;
  scene.background = showCalm ? calmColor : skyColor;

  const message = !alive
    ? 'Waiting for the therapist\u2019s console\u2026'
    : showCalm
      ? 'Paused. Breathe slowly.\nYou are safe.'
      : '';
  if (message !== lastPanel) {
    panel.set(message);
    lastPanel = message;
  }

  if (wind) {
    const level = showCalm ? 0 : 0.05 + 0.5 * (height / MAX_HEIGHT);
    wind.gain.gain.setTargetAtTime(level, wind.ctx.currentTime, 0.5);
    wind.filter.frequency.setTargetAtTime(350 + 900 * (height / MAX_HEIGHT), wind.ctx.currentTime, 0.5);
  }

  if (!renderer.xr.isPresenting) camera.position.y = EYE_HEIGHT;

  info.textContent = showCalm ? 'Paused' : `Height ${height.toFixed(0)} m`;
  link.textContent = alive ? 'Connected to hub' : 'Hub not reachable';
  link.className = `pill ${alive ? 'on' : 'off'}`;

  renderer.render(scene, camera);
});

connect();

// ---------------------------------------------------------------- helpers --

function makeTextPanel() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const g = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1.0, 0.25),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, fog: false }),
  );
  mesh.renderOrder = 10;
  return {
    mesh,
    set(text) {
      g.clearRect(0, 0, canvas.width, canvas.height);
      mesh.visible = text.length > 0;
      if (!text) return;
      g.fillStyle = 'rgba(23, 38, 43, 0.75)';
      g.beginPath();
      g.roundRect(0, 0, canvas.width, canvas.height, 40);
      g.fill();
      g.fillStyle = '#ffffff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = '600 64px -apple-system, Segoe UI, Roboto, sans-serif';
      const lines = text.split('\n');
      lines.forEach((line, i) => {
        g.fillText(line, canvas.width / 2, canvas.height / 2 + (i - (lines.length - 1) / 2) * 80);
      });
      tex.needsUpdate = true;
    },
  };
}

// BoxGeometry faces, in order: +x, -x, +y, -y, +z, -z (6 vertices each once
// non-indexed). Scale each face's UVs so windows keep a real-world size.
function scaleBoxUVs(geo, wRepeat, dRepeat, hRepeat) {
  const uv = geo.attributes.uv;
  const faces = [
    [dRepeat, hRepeat], [dRepeat, hRepeat], // sides facing x
    [0, 0], [0, 0], // roof and bottom: plain wall colour
    [wRepeat, hRepeat], [wRepeat, hRepeat], // sides facing z
  ];
  for (let f = 0; f < 6; f++) {
    const [su, sv] = faces[f];
    for (let i = f * 6; i < f * 6 + 6; i++) {
      uv.setXY(i, uv.getX(i) * su + (su ? 0 : 0.01), uv.getY(i) * sv + (sv ? 0 : 0.01));
    }
  }
}

function mergeGeometries(geos) {
  const total = geos.reduce((n, g) => n + g.attributes.position.count, 0);
  const merged = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const size = geos[0].attributes[name].itemSize;
    const array = new Float32Array(total * size);
    let offset = 0;
    for (const g of geos) {
      array.set(g.attributes[name].array, offset);
      offset += g.attributes[name].array.length;
    }
    merged.setAttribute(name, new THREE.BufferAttribute(array, size));
  }
  return merged;
}

function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
