// CalmCore heights scene. Two ways to open it:
//
//   https://<mac-ip>:8443/heights           in the Quest browser: the user's
//                                             view. Press Enter VR.
//   http://localhost:8765/heights?spectate   on the Mac (the console embeds
//                                             it): a live copy of what the
//                                             user sees, driven by the
//                                             headset's pose.
//
// The user stands on the open roof of a tower: no railings, a plank sticking
// out over the edge, a city with traffic far below. The console's intensity
// sets the roof height (0 = street, 1 = MAX_HEIGHT metres). A height change
// fades to black and back, so the user is never "lifted".
//
// Controls in the headset:
//   left stick: walk          right stick: turn (30° steps)
//   trigger near an object: pick it up; let go to throw
//   A / B: up / down a level (only when the console allows it)
//   both grips together: pause
// On a computer: drag to look, W A S D to walk, T to throw a ball.
//
// Safety:
//   - both grips pause at once, even before the hub answers;
//   - losing the hub for 6 seconds also shows the calm room, because the
//     therapist can no longer control the session;
//   - stick walking stops at the roof edge and at the plank's end. Real
//     steps can't be stopped, so keep a clear play area (Guardian on).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const SPECTATE = new URLSearchParams(location.search).has('spectate');
const MAX_HEIGHT = 200; // metres at intensity 1, same as the console
const LEVELS = [0, 4, 10, 20, 40, 80, 120, 200]; // A / B steps through these
const WALK_SPEED = 1.3; // m/s, a calm walk
const SNAP_TURN = Math.PI / 6;
const EYE_HEIGHT = 1.6; // outside VR only
const ROOF_HALF = 12; // the roof is 24 m × 24 m
const PLANK = { x0: -0.3, x1: 0.3, z0: -ROOF_HALF - 4.2, z1: -ROOF_HALF };
const PLANK_SAG = 0.05; // metres the far end dips when you stand there
const SPAWN = new THREE.Vector3(0, 0, -8); // 4 m from the front edge
const POSE_EVERY = 50; // ms between view poses sent to the console
const MODEL_LOTS = 24; // city lots given to downloaded building models

// Building models dropped into hub/web/models/ (.glb or .gltf), if any.
const MODELS = await fetch('/models/list').then((r) => r.json()).catch(() => []);

// ---------------------------------------------------------------- hub link --

const hub = {
  socket: null,
  deviceId: null,
  connected: false,
  intensity: 0,
  paused: false,
  headsetControl: false,
  lastHeard: 0,
};
const isQuest = /OculusBrowser|Quest/i.test(navigator.userAgent);
const deviceName = isQuest ? 'Quest 3 (heights scene)' : 'Heights scene (browser)';
let localPause = false; // pause pressed here; cleared when the hub resumes

function send(type, payload = {}) {
  if (hub.socket && hub.socket.readyState === WebSocket.OPEN) {
    hub.socket.send(JSON.stringify({ type, from: hub.deviceId || deviceName, ts: Date.now(), payload }));
  }
}

function connect() {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  const socket = new WebSocket(`${scheme}://${location.host}${SPECTATE ? '/console' : '/ws'}`);
  hub.socket = socket;
  socket.onopen = () => {
    hub.lastHeard = performance.now();
    if (SPECTATE) {
      hub.connected = true;
    } else {
      send('hello', { name: deviceName, role: isQuest ? 'quest' : 'tool', platform: 'webxr', protocol: 1 });
    }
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
        hub.headsetControl = !!p.headsetControl;
        break;
      case 'ping':
        send('pong', { id: p.id });
        break;
      case 'intensity.set':
        if (typeof p.value === 'number') hub.intensity = clamp01(p.value);
        break;
      case 'session.state':
        hub.paused = !!p.paused;
        hub.headsetControl = !!p.headsetControl;
        if (!hub.paused) localPause = false; // the therapist resumed
        break;
      case 'view.pose':
        spectator.onPose(msg.from, p);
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

// --------------------------------------------------------------- renderer --

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.xr.enabled = !SPECTATE;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.xr.setFoveation(0.5);
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const fogColor = new THREE.Color(0xc9dcea);
scene.fog = new THREE.Fog(fogColor, 300, 1700);

const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 4000);
camera.position.set(0, EYE_HEIGHT, 0);

// The rig is the user's place in the world. Head tracking moves the camera
// inside it; walking, turning and height changes move the rig.
const rig = new THREE.Group();
rig.position.copy(SPAWN);
rig.add(camera);
scene.add(rig);

const SUN_DIR = new THREE.Vector3(-0.55, 0.62, -0.56).normalize();
scene.add(new THREE.HemisphereLight(0xdcebff, 0x6b6152, 0.9));
const sun = new THREE.DirectionalLight(0xfff0d8, 2.6);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -18, right: 18, top: 18, bottom: -18, near: 1, far: 120 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

const rand = mulberry32(11);
const std = (color, roughness = 0.8, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });

// -------------------------------------------------------------- sky + env --

const skyMaterial = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  fog: false,
  uniforms: {
    top: { value: new THREE.Color(0x3f7fc4) },
    horizon: { value: fogColor },
    sunDir: { value: SUN_DIR },
  },
  vertexShader: `varying vec3 vDir;
    void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 sunDir; varying vec3 vDir;
    void main() {
      vec3 d = normalize(vDir);
      float t = pow(max(d.y, 0.0), 0.45);
      vec3 c = mix(horizon, top, t);
      float s = max(dot(d, sunDir), 0.0);
      c += vec3(1.0, 0.92, 0.75) * (pow(s, 900.0) * 6.0 + pow(s, 12.0) * 0.25);
      if (d.y < 0.0) c = mix(horizon, vec3(0.42, 0.44, 0.40), min(-d.y * 4.0, 1.0));
      gl_FragColor = vec4(c, 1.0);
    }`,
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(3000, 32, 16), skyMaterial);
sky.renderOrder = -1;
scene.add(sky);

// Reflections and soft light for the shiny things come from the sky itself.
{
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), skyMaterial));
  scene.environment = pmrem.fromScene(envScene, 0.02).texture;
  scene.environmentIntensity = 0.6;
  pmrem.dispose();
}

// The whole outside world, hidden while paused.
const world = new THREE.Group();
scene.add(world);

// ----------------------------------------------------------------- ground --

// Roads run along x = ROAD + 50k and z = ROAD + 50k (lane centres ±1.8 m).
const BLOCK = 50;
const ROAD = -21.1;
{
  const c = canvas(512, (g) => {
    g.scale(2, 2); // draw on a 256 grid
    g.fillStyle = '#6f7d63'; // lawn
    g.fillRect(0, 0, 256, 256);
    noise(g, 256, 2500, [95, 120], 0.25);
    g.fillStyle = '#a6a39a'; // pavement
    g.fillRect(0, 0, 256, 54);
    g.fillRect(0, 0, 54, 256);
    g.fillStyle = '#b9b5ab'; // paving joints
    for (let i = 54; i < 256; i += 8) { g.fillRect(i, 46, 0.6, 8); g.fillRect(46, i, 8, 0.6); }
    g.fillStyle = '#8a877f'; // curbs
    g.fillRect(0, 45, 256, 1.2);
    g.fillRect(45, 0, 1.2, 256);
    g.fillRect(0, 6, 256, 1.2);
    g.fillRect(6, 0, 1.2, 256);
    g.fillStyle = '#3a3f44'; // asphalt
    g.fillRect(0, 7.2, 256, 37.8);
    g.fillRect(7.2, 0, 37.8, 256);
    noise(g, 256, 3000, [50, 70], 0.3);
    g.fillStyle = '#e8e2cc'; // centre dashes
    for (let i = 60; i < 256; i += 22) {
      g.fillRect(i, 25.5, 11, 1);
      g.fillRect(25.5, i, 1, 11);
    }
    for (let i = 0; i < 7; i++) { // zebra crossings
      g.fillRect(48.5, 9 + i * 5.2, 5, 3);
      g.fillRect(9 + i * 5.2, 48.5, 3, 5);
    }
  });
  const tex = texture(c, 70, 70);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(3500, 3500), new THREE.MeshLambertMaterial({ map: tex }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(-25, 0, -25);
  world.add(ground);
}

// -------------------------------------------------------------- buildings --

// Three facade styles. Each texture tile is 8 windows wide and 8 floors high.
const TILE_W = 24; // metres of facade per texture repeat
const TILE_H = 28; // 8 floors of 3.5 m
const facades = [
  { // glass curtain wall
    material: (map) => new THREE.MeshStandardMaterial({ map, roughness: 0.25, metalness: 0.55 }),
    draw: (g) => {
      g.fillStyle = '#3d5568';
      g.fillRect(0, 0, 512, 512);
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          const v = rand();
          g.fillStyle = v < 0.15 ? '#8fa9b8' : v < 0.5 ? '#4a6b84' : '#557891';
          g.fillRect(x * 64 + 3, y * 64 + 3, 58, 58);
          const grd = g.createLinearGradient(0, y * 64, 0, y * 64 + 64);
          grd.addColorStop(0, 'rgba(255,255,255,0.18)');
          grd.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = grd;
          g.fillRect(x * 64 + 3, y * 64 + 3, 58, 58);
        }
      }
      g.fillStyle = '#c4ccd1'; // mullions
      for (let i = 0; i <= 512; i += 64) { g.fillRect(i - 2, 0, 4, 512); g.fillRect(0, i - 3, 512, 6); }
    },
  },
  { // concrete office
    material: (map) => new THREE.MeshStandardMaterial({ map, roughness: 0.85, metalness: 0.05 }),
    draw: (g) => {
      g.fillStyle = '#b8b1a3';
      g.fillRect(0, 0, 512, 512);
      noise(g, 512, 6000, [160, 200], 0.25);
      for (let y = 0; y < 8; y++) {
        g.fillStyle = '#a39c8f';
        g.fillRect(0, y * 64 + 54, 512, 6); // floor band
        for (let x = 0; x < 8; x++) {
          const lit = rand() < 0.18;
          g.fillStyle = '#6d6a64';
          g.fillRect(x * 64 + 8, y * 64 + 10, 48, 38);
          g.fillStyle = lit ? '#e6dcb6' : rand() < 0.5 ? '#3c4b57' : '#4d6070';
          g.fillRect(x * 64 + 10, y * 64 + 12, 44, 34);
          g.fillStyle = '#6d6a64';
          g.fillRect(x * 64 + 31, y * 64 + 12, 2, 34); // window frame
          g.fillStyle = 'rgba(255,255,255,0.15)';
          g.fillRect(x * 64 + 10, y * 64 + 12, 44, 6);
        }
      }
    },
  },
  { // brick
    material: (map) => new THREE.MeshStandardMaterial({ map, roughness: 0.9, metalness: 0 }),
    draw: (g) => {
      g.fillStyle = '#8c4f3c';
      g.fillRect(0, 0, 512, 512);
      for (let y = 0; y < 512; y += 6) { // brick courses
        g.fillStyle = 'rgba(60,30,20,0.35)';
        g.fillRect(0, y, 512, 1);
        for (let x = (y / 6) % 2 ? 0 : 7; x < 512; x += 14) g.fillRect(x, y, 1, 6);
      }
      noise(g, 512, 5000, [90, 150], 0.18);
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          g.fillStyle = '#d9d2c3'; // stone sill and lintel
          g.fillRect(x * 64 + 14, y * 64 + 12, 36, 4);
          g.fillRect(x * 64 + 14, y * 64 + 50, 36, 4);
          const lit = rand() < 0.15;
          g.fillStyle = lit ? '#e8d9a8' : '#33404a';
          g.fillRect(x * 64 + 17, y * 64 + 16, 30, 34);
          g.fillStyle = '#e8e4dc';
          g.fillRect(x * 64 + 31, y * 64 + 16, 2, 34);
          g.fillRect(x * 64 + 17, y * 64 + 31, 30, 2);
        }
      }
    },
  },
].map((style) => {
  const map = texture(canvas(512, style.draw), 1, 1);
  return { map, material: style.material(map), parts: [] };
});

function addBlock(parts, w, h, d, x, z, y0 = 0) {
  const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
  scaleBoxUVs(g, w / TILE_W, d / TILE_W, h / TILE_H);
  g.translate(x, y0 + h / 2, z);
  parts.push(g);
}

function box(w, h, d, x, y, z) {
  return new THREE.BoxGeometry(w, h, d).toNonIndexed().translate(x, y, z);
}

const modelLots = []; // { x, z } where a downloaded model stands instead
{
  const trims = [];
  for (let gx = -14; gx <= 14; gx++) {
    for (let gz = -14; gz <= 14; gz++) {
      const x = gx * BLOCK + (rand() - 0.5) * 6;
      const z = gz * BLOCK + (rand() - 0.5) * 6;
      if (Math.hypot(x, z) < 45) continue; // the plaza around our tower
      if (gx === 0 && gz < 0 && gz > -6) continue; // an open square straight ahead
      if (rand() < 0.12) continue; // parks, see trees below
      // The nearest lots, every other one, go to the downloaded models.
      if (MODELS.length && modelLots.length < MODEL_LOTS && Math.max(Math.abs(gx), Math.abs(gz)) <= 3 && (gx + gz) % 2 === 0) {
        modelLots.push({ x: gx * BLOCK, z: gz * BLOCK });
        continue;
      }
      const w = 14 + rand() * 16;
      const d = 14 + rand() * 16;
      const far = Math.min(1, Math.hypot(x, z) / 600);
      const h = Math.max(7, Math.round((8 + Math.pow(rand(), 2.2) * (150 - 90 * far)) / 3.5) * 3.5);
      const style = facades[h > 70 && rand() < 0.7 ? 0 : rand() < 0.55 ? 1 : 2];
      addBlock(style.parts, w, h, d, x, z);
      trims.push(box(w + 0.5, 0.9, d + 0.5, x, h + 0.45, z)); // parapet
      let top = h;
      // Setback: tall towers get a narrower top section.
      if (h > 60 && rand() < 0.6) {
        const k = 0.6 + rand() * 0.2;
        const h2 = Math.round((10 + rand() * 25) / 3.5) * 3.5;
        addBlock(style.parts, w * k, h2, d * k, x, z, h);
        top = h + h2;
        trims.push(box(w * k + 0.5, 0.9, d * k + 0.5, x, top + 0.45, z));
      }
      // Rooftop plant rooms and tanks on nearer buildings.
      if (far < 0.5) {
        const n = 1 + Math.floor(rand() * 3);
        for (let i = 0; i < n; i++) {
          const bw = 2 + rand() * 4;
          const bh = 1.5 + rand() * 2.5;
          trims.push(box(bw, bh, bw * (0.7 + rand() * 0.6), x + (rand() - 0.5) * (w * 0.5), top + 0.9 + bh / 2, z + (rand() - 0.5) * (d * 0.5)));
        }
      }
    }
  }
  for (const style of facades) world.add(new THREE.Mesh(mergeGeometries(style.parts), style.material));
  world.add(new THREE.Mesh(mergeGeometries(trims), std(0x8b8f92, 0.8)));
}

// Downloaded building models: each one is loaded once, then copied onto
// its lots. Models come in all sizes and units, so each is scaled to fit a
// lot (at most 32 m across) and to stand at least 15 m tall.
async function loadModels() {
  if (!MODELS.length) return;
  const loader = new GLTFLoader();
  const loaded = await Promise.all(MODELS.map((m) => loader.loadAsync(m.url).then((g) => g.scene).catch((e) => {
    console.warn('Could not load model', m.url, e);
    return null;
  })));
  const ok = loaded.map((scene, i) => scene && { scene, info: MODELS[i] }).filter(Boolean);
  if (!ok.length) return;
  const size = new THREE.Vector3();
  modelLots.forEach((lot, i) => {
    const { scene: source } = ok[i % ok.length];
    const obj = source.clone(true);
    obj.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(obj);
    bounds.getSize(size);
    let s = Math.min(1, 32 / Math.max(size.x, size.z, 0.001));
    if (size.y * s < 15) s = Math.min(15 / Math.max(size.y, 0.001), 32 / Math.max(size.x, size.z, 0.001));
    const holder = new THREE.Group();
    obj.scale.multiplyScalar(s);
    const center = bounds.getCenter(new THREE.Vector3()).multiplyScalar(s);
    obj.position.set(-center.x, -bounds.min.y * s, -center.z);
    holder.add(obj);
    holder.position.set(lot.x, 0, lot.z);
    holder.rotation.y = (Math.floor(rand() * 4) * Math.PI) / 2;
    world.add(holder);
  });
  const credits = [...new Set(ok.map((m) => m.info.credit).filter(Boolean))];
  document.getElementById('credits').textContent = credits.length ? `Building models: ${credits.join(' · ')}` : '';
}
loadModels();

// Hills on the horizon, so the city doesn't end at a flat line.
{
  const parts = [];
  for (let a = 0; a < Math.PI * 2; a += 0.12) {
    const r = 1900 + rand() * 300;
    const h = 60 + rand() * 160;
    parts.push(new THREE.ConeGeometry(260 + rand() * 200, h, 7).toNonIndexed().translate(Math.cos(a) * r, h / 2 - 5, Math.sin(a) * r));
  }
  world.add(new THREE.Mesh(mergeGeometries(parts, false), new THREE.MeshLambertMaterial({ color: 0x7f9488 })));
}

// ------------------------------------------------------------------ trees --

{
  const spots = [];
  const place = (x, z) => spots.push([x, z, 2.2 + rand() * 1.6]);
  for (let a = 0; a < Math.PI * 2; a += Math.PI / 9) place(Math.cos(a) * 34, Math.sin(a) * 34);
  for (let z = -60; z > -280; z -= 12) { place(-14, z); place(14, z); }
  for (let i = 0; i < 320; i++) {
    const x = (rand() - 0.5) * 1400;
    const z = (rand() - 0.5) * 1400;
    if (Math.hypot(x, z) > 60) place(x, z);
  }
  const trunkMesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.15, 0.25, 3, 6).translate(0, 1.5, 0),
    new THREE.MeshLambertMaterial({ color: 0x5a4632 }), spots.length);
  // A crown of three overlapping blobs reads as a tree from far away.
  const crownGeo = mergeGeometries([
    new THREE.IcosahedronGeometry(1, 1).toNonIndexed(),
    new THREE.IcosahedronGeometry(0.75, 1).toNonIndexed().translate(0.55, 0.35, 0.2),
    new THREE.IcosahedronGeometry(0.7, 1).toNonIndexed().translate(-0.45, 0.45, -0.3),
  ], false);
  const crownMesh = new THREE.InstancedMesh(crownGeo, new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), spots.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  spots.forEach(([x, z, r], i) => {
    trunkMesh.setMatrixAt(i, m.makeTranslation(x, 0, z));
    q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, rand() * 6.28);
    crownMesh.setMatrixAt(i, m.compose(new THREE.Vector3(x, 2.6 + r * 0.8, z), q, new THREE.Vector3(r, r * 1.05, r)));
    crownMesh.setColorAt(i, new THREE.Color().setHSL(0.25 + rand() * 0.08, 0.4, 0.26 + rand() * 0.1));
  });
  world.add(trunkMesh, crownMesh);
}

// ----------------------------------------------------------------- traffic --

const cars = [];
const carMesh = (() => {
  // Body, cabin with dark glass, trim and wheels. Vertex shades make the
  // instance colour tint only the paint.
  const parts = [
    [box(1.8, 0.75, 4.3, 0, 0.62, 0), 1.0],
    [box(1.6, 0.6, 2.3, 0, 1.28, 0.2), 0.12],
    [box(1.82, 0.08, 4.32, 0, 0.98, 0), 0.85],
  ];
  for (const [x, z] of [[-0.85, -1.35], [0.85, -1.35], [-0.85, 1.35], [0.85, 1.35]]) {
    parts.push([new THREE.CylinderGeometry(0.34, 0.34, 0.25, 10).toNonIndexed().rotateZ(Math.PI / 2).translate(x, 0.34, z), 0.06]);
  }
  for (const [g, shade] of parts) {
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(shade), 3));
  }
  const geo = mergeGeometries(parts.map(([g]) => g), false, true);
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.4 }), 300);
  const palette = [0xd8d8d8, 0x202020, 0x8a1c1c, 0x1d3f7a, 0xe0b020, 0x6f7a80, 0xf2f2f2, 0x2c5e3a, 0xf0f0f0, 0x3a3a3a];
  for (let i = 0; i < mesh.count; i++) {
    const alongX = rand() < 0.5;
    const road = ROAD + BLOCK * Math.round((rand() - 0.5) * 16);
    const dir = rand() < 0.5 ? 1 : -1;
    cars.push({ alongX, dir, lane: road + dir * 1.8, pos: (rand() - 0.5) * 1600, speed: 7 + rand() * 7 });
    mesh.setColorAt(i, new THREE.Color(palette[i % palette.length]));
  }
  world.add(mesh);
  return mesh;
})();

function updateCars(dt) {
  const m = new THREE.Matrix4();
  cars.forEach((car, i) => {
    car.pos += car.dir * car.speed * dt;
    if (car.pos > 800) car.pos -= 1600;
    if (car.pos < -800) car.pos += 1600;
    const x = car.alongX ? car.pos : car.lane;
    const z = car.alongX ? car.lane : car.pos;
    const yaw = car.alongX ? (car.dir > 0 ? Math.PI / 2 : -Math.PI / 2) : (car.dir > 0 ? 0 : Math.PI);
    m.makeRotationY(yaw).setPosition(x, 0, z);
    carMesh.setMatrixAt(i, m);
  });
  carMesh.instanceMatrix.needsUpdate = true;
}

// ------------------------------------------------------------------- birds --

const birds = (() => {
  const wing = new THREE.BufferGeometry();
  wing.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0.25, 0, 0, -0.2, -0.7, 0, 0,
    0, 0, 0.25, 0.7, 0, 0, 0, 0, -0.2,
  ], 3));
  wing.computeVertexNormals();
  const mesh = new THREE.InstancedMesh(wing, new THREE.MeshBasicMaterial({ color: 0x2a2f33, side: THREE.DoubleSide }), 14);
  const list = [];
  for (let i = 0; i < mesh.count; i++) {
    list.push({ r: 40 + rand() * 50, y: 30 + rand() * 120, a: rand() * Math.PI * 2, w: (0.08 + rand() * 0.08) * (rand() < 0.5 ? 1 : -1), phase: rand() * 6 });
  }
  world.add(mesh);
  return { mesh, list };
})();

function updateBirds(t, dt) {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  birds.list.forEach((b, i) => {
    b.a += b.w * dt;
    const flap = Math.sin(t * 0.008 + b.phase);
    q.setFromEuler(e.set(0, -b.a + (b.w > 0 ? 0 : Math.PI), 0));
    s.set(1, 1 + 0.3 * flap, 1);
    p.set(Math.cos(b.a) * b.r, b.y + flap * 0.3, Math.sin(b.a) * b.r);
    birds.mesh.setMatrixAt(i, m.compose(p, q, s));
  });
  birds.mesh.instanceMatrix.needsUpdate = true;
}

// ----------------------------------------------------------------- clouds --

{
  const parts = [];
  for (let i = 0; i < 26; i++) {
    const cx = (rand() - 0.5) * 2400;
    const cz = (rand() - 0.5) * 2400;
    const cy = 340 + rand() * 120;
    for (let k = 0; k < 6; k++) {
      const r = 16 + rand() * 24;
      parts.push(new THREE.IcosahedronGeometry(r, 2).toNonIndexed().scale(1.7, 0.5, 1.1)
        .translate(cx + (rand() - 0.5) * 70, cy + rand() * 8, cz + (rand() - 0.5) * 35));
    }
  }
  world.add(new THREE.Mesh(mergeGeometries(parts, false), new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xa4b1ba })));
}

// ------------------------------------------------------- our tower and roof --

const towerTex = facades[0].map.clone();
towerTex.needsUpdate = true;
const towerSide = new THREE.MeshStandardMaterial({ map: towerTex, roughness: 0.22, metalness: 0.6 });
const towerCap = std(0x777b7e, 0.9);
const tower = new THREE.Mesh(
  new THREE.BoxGeometry(ROOF_HALF * 2, 1, ROOF_HALF * 2).translate(0, 0.5, 0),
  [towerSide, towerSide, towerCap, towerCap, towerSide, towerSide],
);
world.add(tower);

// Everything on the roof moves up and down with it.
const roof = new THREE.Group();
world.add(roof);
const roofDetails = new THREE.Group(); // hidden at street level
roof.add(roofDetails);

// Roof surface: pale membrane with seams, and a metal coping on the edge.
{
  const membrane = texture(canvas(512, (g) => {
    g.fillStyle = '#9d9d98';
    g.fillRect(0, 0, 512, 512);
    noise(g, 512, 20000, [130, 175], 0.35);
    g.fillStyle = 'rgba(60,60,60,0.25)';
    for (let i = 0; i < 512; i += 128) { g.fillRect(i, 0, 2, 512); g.fillRect(0, i, 512, 2); }
    for (let i = 0; i < 14; i++) { // weathering stains
      const x = rand() * 512;
      const y = rand() * 512;
      const grd = g.createRadialGradient(x, y, 0, x, y, 40 + rand() * 60);
      grd.addColorStop(0, 'rgba(70,70,60,0.14)');
      grd.addColorStop(1, 'rgba(70,70,60,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, 512, 512);
    }
  }), 6, 6);
  const surface = new THREE.Mesh(new THREE.PlaneGeometry(ROOF_HALF * 2, ROOF_HALF * 2), new THREE.MeshStandardMaterial({ map: membrane, roughness: 0.95 }));
  surface.rotation.x = -Math.PI / 2;
  surface.position.y = 0.01;
  surface.receiveShadow = true;
  roofDetails.add(surface);
  const metal = std(0xb3b9bd, 0.4, 0.7);
  for (const [w, d, x, z] of [
    [ROOF_HALF * 2 + 0.3, 0.3, 0, -ROOF_HALF], [ROOF_HALF * 2 + 0.3, 0.3, 0, ROOF_HALF],
    [0.3, ROOF_HALF * 2 + 0.3, -ROOF_HALF, 0], [0.3, ROOF_HALF * 2 + 0.3, ROOF_HALF, 0],
  ]) {
    const edge = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, d), metal);
    edge.position.set(x, 0.03, z);
    edge.receiveShadow = true;
    roofDetails.add(edge);
  }
}

// Obstacles you can't walk through, in roof coordinates: [x0, x1, z0, z1].
const obstacles = [];
function roofBox(w, h, d, x, z, material, solid = true, y = 0) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y + h / 2, z);
  mesh.castShadow = mesh.receiveShadow = true;
  roofDetails.add(mesh);
  if (solid) obstacles.push([x - w / 2, x + w / 2, z - d / 2, z + d / 2]);
  return mesh;
}
function roofMesh(geo, material, x, y, z) {
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  roofDetails.add(mesh);
  return mesh;
}

{
  // Stair hut with a door, a light and a little roof.
  roofBox(4, 3, 3.2, 7.5, 8, std(0xb0aa9e));
  roofBox(4.3, 0.15, 3.5, 7.5, 8, std(0x6b6f72, 0.6), false, 3);
  roofMesh(new THREE.BoxGeometry(1, 2.1, 0.05), std(0x46545c, 0.5, 0.4), 7.5, 1.05, 8 - 1.62).castShadow = false;
  roofMesh(new THREE.SphereGeometry(0.08, 10, 8), new THREE.MeshBasicMaterial({ color: 0xfff1c9 }), 7.5, 2.4, 8 - 1.66);
  // Air-conditioning units with grilles and fans.
  const grille = texture(canvas(128, (g) => {
    g.fillStyle = '#c9cccd';
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#7d8285';
    for (let y = 8; y < 120; y += 6) g.fillRect(8, y, 112, 3);
  }), 1, 1);
  const acMat = new THREE.MeshStandardMaterial({ map: grille, roughness: 0.5, metalness: 0.4 });
  for (const z of [3, 6.2]) {
    roofBox(2.6, 1.4, 2.2, -7.5, z, acMat);
    roofMesh(new THREE.CylinderGeometry(0.8, 0.8, 0.06, 24), std(0x2f3336, 0.5, 0.5), -7.5, 1.43, z);
    roofMesh(new THREE.CylinderGeometry(0.12, 0.12, 0.08, 10), std(0x8a8f92, 0.4, 0.6), -7.5, 1.46, z);
  }
  // Water tank on legs, with hoops.
  const tankMat = new THREE.MeshStandardMaterial({
    map: texture(canvas(128, (g) => {
      g.fillStyle = '#86603f';
      g.fillRect(0, 0, 128, 128);
      for (let x = 0; x < 128; x += 8) { g.fillStyle = 'rgba(40,25,10,0.35)'; g.fillRect(x, 0, 1, 128); }
      g.fillStyle = '#3c3f41';
      for (const y of [20, 64, 108]) g.fillRect(0, y, 128, 4);
    }), 4, 1),
    roughness: 0.9,
  });
  roofMesh(new THREE.CylinderGeometry(1.4, 1.4, 2.6, 24), tankMat, 8, 2.6, -1);
  roofMesh(new THREE.ConeGeometry(1.5, 0.8, 24), std(0x4f3725, 0.9), 8, 4.3, -1);
  for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    roofMesh(new THREE.CylinderGeometry(0.07, 0.07, 1.3, 8), std(0x3b3f42, 0.5, 0.6), 8 + dx, 0.65, -1 + dz);
  }
  obstacles.push([6.4, 9.6, -2.6, 0.6]);
  // Skylight: metal frame with glass.
  roofBox(3, 0.45, 2, 0, 7, std(0x7a8084, 0.5, 0.5));
  roofBox(2.8, 0.06, 1.8, 0, 7, std(0x9fc3d6, 0.05, 0.3), false, 0.45);
  // Solar panels in two rows, tilted towards the sun.
  const solar = new THREE.MeshStandardMaterial({
    map: texture(canvas(128, (g) => {
      g.fillStyle = '#1d2c4a';
      g.fillRect(0, 0, 128, 128);
      g.fillStyle = '#9aa6b5';
      for (let i = 0; i <= 128; i += 32) { g.fillRect(i - 1, 0, 2, 128); g.fillRect(0, i - 1, 128, 2); }
    }), 1, 1),
    roughness: 0.2,
    metalness: 0.5,
  });
  const frame = std(0x777b7e, 0.5, 0.6);
  for (const x of [-3.2, -1.1]) {
    for (const z of [1.5, 3.6]) {
      roofMesh(new THREE.BoxGeometry(1.9, 0.04, 1.4), solar, x, 0.7, z).rotation.x = 0.45;
      roofMesh(new THREE.BoxGeometry(0.05, 0.7, 0.05), frame, x - 0.9, 0.35, z + 0.4);
      roofMesh(new THREE.BoxGeometry(0.05, 0.7, 0.05), frame, x + 0.9, 0.35, z + 0.4);
    }
  }
  obstacles.push([-4.3, 0, 0.7, 4.4]);
  // Antenna mast with a red light on top.
  roofMesh(new THREE.CylinderGeometry(0.06, 0.1, 9, 8), std(0xb0b4b7, 0.4, 0.7), -10, 4.5, -10);
  obstacles.push([-10.3, -9.7, -10.3, -9.7]);
  roofMesh(new THREE.SphereGeometry(0.15, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff3020 }), -10, 9.05, -10);
  // Pipes along the back, vents.
  for (const z of [10.5, 10.9]) {
    roofMesh(new THREE.CylinderGeometry(0.12, 0.12, 14, 12), std(0x8c9296, 0.4, 0.6), -2, 0.25, z).rotation.z = Math.PI / 2;
  }
  for (const [x, z] of [[4, -3], [-4, -5], [10, 4], [-2, 9]]) {
    roofMesh(new THREE.CylinderGeometry(0.1, 0.1, 0.6, 10), std(0x9aa0a3, 0.4, 0.6), x, 0.3, z);
    roofMesh(new THREE.CylinderGeometry(0.16, 0.16, 0.08, 10), std(0x9aa0a3, 0.4, 0.6), x, 0.62, z);
  }
}

// The plank: a scaffold board on a steel beam, sticking out past the edge.
// It pivots at the roof edge and dips a little when you stand at the end.
const plank = new THREE.Group();
roof.add(plank);
const plankBoard = new THREE.Group();
plankBoard.position.z = PLANK.z1;
plank.add(plankBoard);
{
  const wood = texture(canvas(128, (g) => {
    g.fillStyle = '#a17d50';
    g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 70; i++) {
      g.strokeStyle = `rgba(80,50,22,${0.12 + rand() * 0.2})`;
      g.lineWidth = 0.5 + rand();
      g.beginPath();
      const x = rand() * 128;
      g.moveTo(x, 0);
      g.bezierCurveTo(x + rand() * 6 - 3, 40, x + rand() * 6 - 3, 90, x + rand() * 4 - 2, 128);
      g.stroke();
    }
    g.fillStyle = 'rgba(70,40,15,0.5)'; // a knot
    g.beginPath();
    g.ellipse(80, 60, 3, 7, 0, 0, 6.3);
    g.fill();
  }), 1, 3);
  const len = PLANK.z1 - PLANK.z0 + 2;
  const board = new THREE.Mesh(new THREE.BoxGeometry(PLANK.x1 - PLANK.x0, 0.05, len), new THREE.MeshStandardMaterial({ map: wood, roughness: 0.85 }));
  board.position.set(0, 0.085, 2 - len / 2);
  board.castShadow = board.receiveShadow = true;
  plankBoard.add(board);
  const beam = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, len), std(0x4a5258, 0.45, 0.7));
  beam.position.set(0, 0.03, board.position.z);
  beam.castShadow = true;
  plankBoard.add(beam);
  for (const z of [1.5, 0.3]) { // clamps holding it to the roof
    const clamp = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.035, 0.08), std(0x2f3437, 0.4, 0.7));
    clamp.position.set(0, 0.128, z);
    clamp.castShadow = true;
    plankBoard.add(clamp);
  }
}

// A crate near the start with things to drop over the edge.
const CRATE = { x: 1.4, z: -7.5, size: 0.7 };
roofBox(CRATE.size, CRATE.size, CRATE.size, CRATE.x, CRATE.z, new THREE.MeshStandardMaterial({
  map: texture(canvas(128, (g) => {
    g.fillStyle = '#93714a';
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = 'rgba(60,40,20,0.45)';
    for (let y = 0; y < 128; y += 21) g.fillRect(0, y, 128, 2);
    g.fillStyle = '#6e5233';
    g.fillRect(0, 0, 10, 128);
    g.fillRect(118, 0, 10, 128);
  }), 1, 1),
  roughness: 0.9,
}));

// --------------------------------------------------------------- throwables --

const GRAVITY = 9.81;
const throwables = [];
{
  const kinds = [
    { geo: new THREE.SphereGeometry(0.11, 24, 16), mat: std(0xe0582a, 0.45), r: 0.11, name: 'orange ball' },
    { geo: new THREE.SphereGeometry(0.11, 24, 16), mat: std(0x2d8bd8, 0.45), r: 0.11, name: 'blue ball' },
    { geo: new THREE.CylinderGeometry(0.035, 0.035, 0.12, 20), mat: std(0xc8202a, 0.25, 0.8), r: 0.06, name: 'can' },
    { geo: new THREE.BoxGeometry(0.16, 0.1, 0.12), mat: std(0xd9c28c, 0.9), r: 0.06, name: 'box' },
  ];
  kinds.forEach((k, i) => {
    const mesh = new THREE.Mesh(k.geo, k.mat);
    mesh.castShadow = true;
    world.add(mesh);
    throwables.push({ mesh, r: k.r, slot: i, name: k.name, vel: new THREE.Vector3(), held: null, resting: true, landedAt: 0 });
  });
}

function crateSlot(i) {
  const off = [[-0.17, -0.17], [0.17, -0.17], [-0.17, 0.17], [0.17, 0.17]][i];
  return new THREE.Vector3(CRATE.x + off[0], roofY + CRATE.size, CRATE.z + off[1]);
}

function resetThrowable(o) {
  o.held = null;
  o.vel.set(0, 0, 0);
  o.resting = true;
  o.landedAt = 0;
  o.mesh.position.copy(crateSlot(o.slot));
  o.mesh.position.y += o.r;
  o.mesh.rotation.set(0, 0, 0);
}

function onRoof(x, z) {
  return Math.abs(x) <= ROOF_HALF && Math.abs(z) <= ROOF_HALF;
}

function onPlank(x, z) {
  return x >= PLANK.x0 && x <= PLANK.x1 && z >= PLANK.z0 && z <= PLANK.z1;
}

function updateThrowables(t, dt) {
  for (const o of throwables) {
    if (o.held || o.resting) {
      // Something that fell to the street goes back to the crate.
      if (o.landedAt && t - o.landedAt > 4000) resetThrowable(o);
      continue;
    }
    o.vel.y -= GRAVITY * dt;
    o.vel.multiplyScalar(1 - 0.02 * dt); // air drag
    const p = o.mesh.position;
    p.addScaledVector(o.vel, dt);
    o.mesh.rotation.x += o.vel.z * dt * 2;
    o.mesh.rotation.z -= o.vel.x * dt * 2;

    // Surfaces it can land on: crate top, plank, roof, then the street.
    let floor = 0;
    const onCrate = Math.abs(p.x - CRATE.x) < CRATE.size / 2 && Math.abs(p.z - CRATE.z) < CRATE.size / 2;
    if (roofY > 0.5) {
      if (onCrate && p.y > roofY + CRATE.size - 0.2) floor = roofY + CRATE.size;
      else if (onPlank(p.x, p.z) && p.y > roofY) floor = roofY + 0.11;
      else if (onRoof(p.x, p.z) && p.y > roofY - 0.5) floor = roofY;
    }
    if (p.y - o.r < floor) {
      p.y = floor + o.r;
      if (Math.abs(o.vel.y) > 1.2) {
        o.vel.y *= -0.35;
        o.vel.x *= 0.7;
        o.vel.z *= 0.7;
      } else {
        o.vel.set(0, 0, 0);
        o.resting = true;
        if (floor === 0 && roofY > 0.5) o.landedAt = t;
      }
    }
  }
}

// ----------------------------------------------------------- calm and fade --

// The calm room shown while paused or when the hub is lost.
const calm = new THREE.Group();
calm.visible = false;
rig.add(calm);
{
  const room = new THREE.Mesh(new THREE.SphereGeometry(6, 32, 16), new THREE.MeshBasicMaterial({ color: 0x9fb8bf, side: THREE.BackSide, fog: false }));
  room.position.y = 1.5;
  calm.add(room);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(6, 32), new THREE.MeshBasicMaterial({ color: 0x7d969c, fog: false }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.002;
  calm.add(floor);
}

// Black sphere around the head for fading between heights.
const fade = new THREE.Mesh(
  new THREE.SphereGeometry(0.3, 16, 8),
  new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.BackSide, transparent: true, opacity: 0, depthTest: false, fog: false }),
);
fade.renderOrder = 1000;
camera.add(fade);

// A message panel that follows the head.
const panel = makeTextPanel();
panel.mesh.position.set(0, -0.05, -1.4);
camera.add(panel.mesh);

// ------------------------------------------------------------- controllers --

function controllerModel() {
  const model = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.11, 12), std(0x2b2f33, 0.6));
  handle.rotation.x = Math.PI / 2.6;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.008, 8, 24), std(0x3c4247, 0.5));
  ring.position.set(0, 0.03, -0.035);
  ring.rotation.x = Math.PI / 2.5;
  model.add(handle, ring);
  return model;
}

const hands = SPECTATE ? [] : [0, 1].map((i) => {
  const ray = renderer.xr.getController(i); // pointing pose: events
  const grip = renderer.xr.getControllerGrip(i); // holding pose: models
  rig.add(ray, grip);
  grip.add(controllerModel());
  const hand = {
    ray, grip, gamepad: null, handedness: '', held: null, squeezing: false, turned: false,
    last: new THREE.Vector3(), vel: new THREE.Vector3(), pressed: {},
  };
  ray.addEventListener('connected', (e) => {
    hand.gamepad = e.data.gamepad;
    hand.handedness = e.data.handedness;
  });
  ray.addEventListener('disconnected', () => { hand.gamepad = null; });
  ray.addEventListener('selectstart', () => grab(hand));
  ray.addEventListener('selectend', () => release(hand));
  ray.addEventListener('squeezestart', () => {
    hand.squeezing = true;
    if (hands.every((h) => h.squeezing)) requestPause();
  });
  ray.addEventListener('squeezeend', () => { hand.squeezing = false; });
  return hand;
});

function requestPause() {
  localPause = true;
  send('session.pause', { reason: 'headset grip' });
}

function grab(hand) {
  const p = hand.grip.getWorldPosition(new THREE.Vector3());
  let best = null;
  let bestD = 0.3; // reach, metres
  for (const o of throwables) {
    if (o.held) continue;
    const d = o.mesh.position.distanceTo(p);
    if (d < bestD) { best = o; bestD = d; }
  }
  if (!best) return;
  best.held = hand;
  best.resting = false;
  best.landedAt = 0;
  hand.held = best;
  hand.grip.attach(best.mesh);
  pulse(hand, 0.3, 40);
}

function release(hand) {
  const o = hand.held;
  if (!o) return;
  hand.held = null;
  o.held = null;
  world.attach(o.mesh);
  o.vel.copy(hand.vel).multiplyScalar(1.1);
  o.resting = false;
}

function pulse(hand, strength, ms) {
  const actuator = hand.gamepad && hand.gamepad.hapticActuators && hand.gamepad.hapticActuators[0];
  if (actuator && actuator.pulse) actuator.pulse(strength, ms);
}

// ---------------------------------------------------------------- walking --

const keys = new Set();
if (!SPECTATE) {
  window.addEventListener('keydown', (e) => {
    keys.add(e.code);
    if (e.code === 'KeyT') throwFromCamera();
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
}

function walkable(x, z) {
  if (roofY < 0.5) return Math.hypot(x, z) < 40; // the street-level plaza
  if (onPlank(x, z)) return true;
  if (!onRoof(x, z)) return false;
  for (const [x0, x1, z0, z1] of obstacles) {
    if (x > x0 - 0.25 && x < x1 + 0.25 && z > z0 - 0.25 && z < z1 + 0.25) return false;
  }
  return true;
}

const head = new THREE.Vector3();
function headWorld() {
  camera.getWorldPosition(head);
  return head;
}

// Moves the rig so the head goes by (dx, dz), one axis at a time, so the
// user slides along an edge instead of stopping dead.
function walk(dx, dz) {
  const h = headWorld().clone();
  if (walkable(h.x + dx, h.z)) {
    rig.position.x += dx;
    h.x += dx;
  }
  if (walkable(h.x, h.z + dz)) rig.position.z += dz;
}

function snapTurn(angle) {
  const before = headWorld().clone();
  rig.rotation.y += angle;
  rig.updateMatrixWorld(true);
  const after = headWorld();
  rig.position.x += before.x - after.x;
  rig.position.z += before.z - after.z;
}

const forward = new THREE.Vector3();
const right = new THREE.Vector3();
function moveInput(dt) {
  let mx = 0;
  let mz = 0;
  for (const hand of hands) {
    const gp = hand.gamepad;
    if (!gp) continue;
    const ax = gp.axes[2] || 0;
    const ay = gp.axes[3] || 0;
    if (hand.handedness === 'left') {
      if (Math.hypot(ax, ay) > 0.15) { mx += ax; mz += ay; }
    } else if (hand.handedness === 'right') {
      if (Math.abs(ax) > 0.7 && !hand.turned) {
        snapTurn(ax > 0 ? -SNAP_TURN : SNAP_TURN);
        hand.turned = true;
      } else if (Math.abs(ax) < 0.3) {
        hand.turned = false;
      }
      // A (button 4) up a level, B (button 5) down.
      for (const [index, step] of [[4, 1], [5, -1]]) {
        const down = !!(gp.buttons[index] && gp.buttons[index].pressed);
        if (down && !hand.pressed[index]) stepLevel(step);
        hand.pressed[index] = down;
      }
    }
  }
  if (keys.has('KeyW') || keys.has('ArrowUp')) mz -= 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) mz += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) mx -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) mx += 1;
  if (!mx && !mz) return;

  camera.getWorldDirection(forward);
  forward.y = 0;
  forward.normalize();
  right.crossVectors(forward, THREE.Object3D.DEFAULT_UP).normalize();
  const len = Math.min(1, Math.hypot(mx, mz));
  const dirX = forward.x * -mz + right.x * mx;
  const dirZ = forward.z * -mz + right.z * mx;
  const n = Math.hypot(dirX, dirZ) || 1;
  const step = WALK_SPEED * len * dt;
  walk((dirX / n) * step, (dirZ / n) * step);
}

function stepLevel(step) {
  if (!hub.headsetControl) {
    flash('The therapist sets the height');
    return;
  }
  const current = hub.intensity * MAX_HEIGHT;
  const ordered = step > 0 ? LEVELS : [...LEVELS].reverse();
  const next = ordered.find((h) => (step > 0 ? h > current + 0.5 : h < current - 0.5));
  if (next === undefined) return;
  send('intensity.request', { value: next / MAX_HEIGHT });
}

function throwFromCamera() {
  const o = throwables.find((x) => !x.held && x.resting && !x.landedAt) || throwables[0];
  const dir = camera.getWorldDirection(new THREE.Vector3());
  o.held = null;
  o.resting = false;
  o.landedAt = 0;
  o.mesh.position.copy(headWorld()).addScaledVector(dir, 0.5);
  o.vel.copy(dir).multiplyScalar(6).add(new THREE.Vector3(0, 2, 0));
}

// The further out on the plank you stand, the more it dips.
function plankSag(x, z) {
  if (roofY < 0.5 || !onPlank(x, z)) return 0;
  const out = (PLANK.z1 - z) / (PLANK.z1 - PLANK.z0);
  return PLANK_SAG * out * out;
}

// ----------------------------------------------------------- height change --

let roofY = 0; // the height the roof is at now
let changing = null; // { phase: 'out' | 'in', t }
let settleSince = 0;

function setRoof(h) {
  roofY = h;
  tower.visible = h > 0.5;
  tower.scale.y = Math.max(0.01, h);
  towerTex.repeat.set(1, h / TILE_H);
  towerTex.offset.set(0, -h / TILE_H); // a whole floor line meets the roof
  roof.position.y = h;
  roofDetails.visible = h > 0.5;
  plank.visible = h > 0.5;
  rig.position.y = h;
  // The sun's shadow box follows the roof.
  sun.target.position.set(0, h, -4);
  sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, 60);
  for (const o of throwables) if (!o.held) resetThrowable(o);
}

function updateHeight(dt, t) {
  const target = hub.intensity * MAX_HEIGHT;
  if (Math.abs(target - roofY) <= 0.05) {
    settleSince = 0;
  } else if (!changing) {
    // Wait for the slider to settle before fading.
    if (!settleSince) settleSince = t;
    if (t - settleSince > 500) changing = { phase: 'out', t: 0 };
  }
  if (!changing) return;
  changing.t += dt;
  const D = 0.6;
  if (changing.phase === 'out') {
    fade.material.opacity = Math.min(1, changing.t / D);
    if (changing.t >= D) {
      const to = hub.intensity * MAX_HEIGHT;
      setRoof(to);
      // Back to the start spot if you were on the plank or off the roof.
      const h = headWorld();
      if (!walkable(h.x, h.z) || onPlank(h.x, h.z)) {
        rig.position.x += SPAWN.x - h.x;
        rig.position.z += SPAWN.z - h.z;
      }
      flash(to < 0.5 ? 'Street level' : `${Math.round(to)} m up`);
      changing = { phase: 'in', t: 0 };
    }
  } else {
    fade.material.opacity = Math.max(0, 1 - changing.t / D);
    if (changing.t >= D) changing = null;
  }
}

// -------------------------------------------------- view pose (to console) --

const tmpQ = new THREE.Quaternion();
const tmpP = new THREE.Vector3();
const round = (v) => Math.round(v * 1000) / 1000;
function poseOf(obj) {
  obj.getWorldPosition(tmpP);
  obj.getWorldQuaternion(tmpQ);
  return [tmpP.x, tmpP.y, tmpP.z, tmpQ.x, tmpQ.y, tmpQ.z, tmpQ.w].map(round);
}

let lastPoseSent = 0;
function sendPose(t, calmNow) {
  if (t - lastPoseSent < POSE_EVERY || !hub.deviceId) return;
  lastPoseSent = t;
  const handPose = (side) => {
    const hand = hands.find((h) => h.handedness === side && h.gamepad);
    return hand ? poseOf(hand.grip) : null;
  };
  send('view.pose', {
    head: poseOf(camera),
    left: handPose('left'),
    right: handPose('right'),
    roof: round(roofY),
    calm: calmNow,
    fade: round(fade.material.opacity),
    vr: renderer.xr.isPresenting,
    objects: throwables.map((o) => [...o.mesh.getWorldPosition(tmpP).toArray().map(round), o.held ? 1 : 0]),
  });
}

// ------------------------------------------------------ spectator (console) --

const spectator = {
  pose: null,
  poseAt: 0,
  mode: 'eyes', // 'eyes' | 'behind' | 'above'
  head: { p: new THREE.Vector3(0, EYE_HEIGHT, -8), q: new THREE.Quaternion() },
  onPose(from, p) {
    if (!SPECTATE) return;
    this.pose = p;
    this.poseAt = performance.now();
  },
};

// The user's body, shown in the "behind" and "above" views.
const avatar = new THREE.Group();
avatar.visible = false;
scene.add(avatar);
const avatarHead = new THREE.Group();
const avatarHands = [controllerModel(), controllerModel()];
const avatarBody = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.75, 6, 14), std(0x3e6b84, 0.8));
{
  const skin = std(0xd9b49a, 0.7);
  const shell = std(0xf2f2f2, 0.4);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.11, 20, 14), skin);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.09, 0.11), shell);
  visor.position.set(0, 0.01, -0.08);
  const lens = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.07, 0.01), std(0x111111, 0.2));
  lens.position.set(0, 0.01, -0.136);
  const strap = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.012, 6, 24), shell);
  strap.rotation.x = Math.PI / 2;
  avatarHead.add(skull, visor, lens, strap);
  for (const hm of avatarHands) hm.add(new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 10), skin));
  avatar.add(avatarHead, avatarBody, ...avatarHands);
  avatar.traverse((o) => { o.castShadow = true; });
}

const specCam = new THREE.PerspectiveCamera(80, window.innerWidth / window.innerHeight, 0.05, 4000);

function applyPose(arr, obj) {
  obj.position.set(arr[0], arr[1], arr[2]);
  obj.quaternion.set(arr[3], arr[4], arr[5], arr[6]);
}

function updateSpectator(dt) {
  const p = spectator.pose;
  const live = !!p && performance.now() - spectator.poseAt < 3000;
  if (live) {
    if (Math.abs(p.roof - roofY) > 0.01) setRoof(p.roof);
    fade.material.opacity = p.fade;
    // Smooth between 20 Hz updates.
    const k = 1 - Math.exp(-dt * 18);
    spectator.head.p.lerp(tmpP.set(p.head[0], p.head[1], p.head[2]), k);
    spectator.head.q.slerp(tmpQ.set(p.head[3], p.head[4], p.head[5], p.head[6]), k);
    p.objects.forEach((o, i) => {
      if (throwables[i]) throwables[i].mesh.position.lerp(tmpP.set(o[0], o[1], o[2]), k);
    });
    [p.left, p.right].forEach((hp, i) => {
      avatarHands[i].visible = !!hp;
      if (hp) applyPose(hp, avatarHands[i]);
    });
  }
  const hp = spectator.head.p;
  avatarHead.position.copy(hp);
  avatarHead.quaternion.copy(spectator.head.q);
  // The body hangs below the head, turned with the head's yaw.
  const yaw = new THREE.Euler().setFromQuaternion(spectator.head.q, 'YXZ').y;
  avatarBody.position.set(hp.x + Math.sin(yaw) * 0.06, hp.y - 0.62, hp.z + Math.cos(yaw) * 0.06);
  avatarBody.rotation.set(0, yaw, 0);

  if (spectator.mode === 'eyes') {
    avatar.visible = false;
    specCam.position.copy(hp);
    specCam.quaternion.copy(spectator.head.q);
    specCam.fov = 80;
  } else {
    avatar.visible = true;
    const offset = spectator.mode === 'behind'
      ? new THREE.Vector3(Math.sin(yaw) * 2.6, 0.9, Math.cos(yaw) * 2.6)
      : new THREE.Vector3(Math.sin(yaw) * 0.5, 9, Math.cos(yaw) * 0.5 + 0.01);
    specCam.position.copy(hp).add(offset);
    specCam.lookAt(hp.x, hp.y - (spectator.mode === 'behind' ? 0.6 : 1.5), hp.z);
    specCam.fov = 65;
  }
  specCam.updateProjectionMatrix();

  const calmNow = live && p.calm;
  world.visible = !calmNow;
  calm.visible = calmNow;
  if (calm.parent !== scene) scene.attach(calm);
  calm.position.set(hp.x, roofY, hp.z);
  return { live, p };
}

// One line for the therapist: where the user is and what they're doing.
function describe(p, hp) {
  if (!p) return hub.connected ? 'Waiting for the headset to open the heights scene' : 'Hub not reachable';
  if (p.calm) return 'Paused: the user sees the calm room';
  const parts = [p.roof < 0.5 ? 'Street level' : `${Math.round(p.roof)} m up`];
  if (p.roof >= 0.5) {
    if (onPlank(hp.x, hp.z)) {
      parts.push(`on the plank, ${(PLANK.z1 - hp.z).toFixed(1)} m out`);
    } else if (onRoof(hp.x, hp.z)) {
      const edge = Math.min(ROOF_HALF - Math.abs(hp.x), ROOF_HALF - Math.abs(hp.z));
      parts.push(`${edge.toFixed(1)} m from the edge`);
    } else {
      parts.push('stepped past the edge with real steps');
    }
  }
  const pitch = new THREE.Euler().setFromQuaternion(spectator.head.q, 'YXZ').x;
  const deg = Math.round((pitch * 180) / Math.PI);
  parts.push(deg < -25 ? `looking down ${-deg}°` : deg > 15 ? 'looking up' : 'looking ahead');
  const held = (p.objects || []).map((o, i) => (o[3] ? throwables[i].name : null)).filter(Boolean);
  if (held.length) parts.push(`holding the ${held.join(' and ')}`);
  if (!p.vr) parts.push('not in VR yet');
  return parts.join(' · ');
}

// --------------------------------------------------------------- VR button --

const enterButton = document.getElementById('enter');
if (SPECTATE) {
  document.body.classList.add('spectate');
  for (const b of document.querySelectorAll('[data-view]')) {
    b.addEventListener('click', () => {
      spectator.mode = b.dataset.view;
      for (const o of document.querySelectorAll('[data-view]')) o.classList.toggle('on', o === b);
    });
  }
} else if (navigator.xr) {
  navigator.xr.isSessionSupported('immersive-vr').then((ok) => {
    enterButton.disabled = !ok;
    enterButton.textContent = ok ? 'Enter VR' : 'VR not available in this browser';
  });
} else {
  enterButton.textContent = window.isSecureContext ? 'VR not available in this browser' : 'VR needs the https:// address';
}
enterButton.addEventListener('click', async () => {
  startSound();
  const current = renderer.xr.getSession();
  if (current) {
    await current.end();
    return;
  }
  const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'] });
  session.addEventListener('end', () => {
    enterButton.textContent = 'Enter VR';
    camera.position.set(0, EYE_HEIGHT, 0);
  });
  await renderer.xr.setSession(session);
  enterButton.textContent = 'Exit VR';
});

// Look around with the mouse or a finger outside VR.
{
  let dragging = false;
  let yaw = 0;
  let pitch = -0.2;
  const el = renderer.domElement;
  camera.rotation.set(pitch, yaw, 0, 'YXZ');
  el.addEventListener('pointerdown', (e) => { dragging = true; el.setPointerCapture(e.pointerId); startSound(); });
  el.addEventListener('pointerup', () => { dragging = false; });
  el.addEventListener('pointermove', (e) => {
    if (!dragging || renderer.xr.isPresenting || SPECTATE) return;
    yaw -= e.movementX * 0.004;
    pitch = Math.max(-1.5, Math.min(1.4, pitch - e.movementY * 0.004));
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
  });
  window.lookAt = (p, y) => { pitch = p; yaw = y; camera.rotation.set(pitch, yaw, 0, 'YXZ'); }; // for tests
}

window.addEventListener('resize', () => {
  for (const c of [camera, specCam]) {
    c.aspect = window.innerWidth / window.innerHeight;
    c.updateProjectionMatrix();
  }
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ------------------------------------------------------------------- sound --

let sound = null;

function startSound() {
  if (sound || SPECTATE) return;
  const ctx = new AudioContext();
  const noiseSource = (seconds, brown) => {
    const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = brown ? last * 3.5 : white;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.start();
    return src;
  };
  const windFilter = ctx.createBiquadFilter();
  windFilter.type = 'lowpass';
  const windGain = ctx.createGain();
  windGain.gain.value = 0;
  noiseSource(5, true).connect(windFilter).connect(windGain).connect(ctx.destination);
  const cityFilter = ctx.createBiquadFilter();
  cityFilter.type = 'lowpass';
  cityFilter.frequency.value = 260;
  const cityGain = ctx.createGain();
  cityGain.gain.value = 0;
  noiseSource(4, false).connect(cityFilter).connect(cityGain).connect(ctx.destination);
  sound = { ctx, windFilter, windGain, cityGain };
}

function updateSound(t, calmNow) {
  if (!sound) return;
  const k = roofY / MAX_HEIGHT;
  const gust = 0.75 + 0.25 * Math.sin(t * 0.0007) * Math.sin(t * 0.00023);
  const now = sound.ctx.currentTime;
  sound.windGain.gain.setTargetAtTime(calmNow ? 0 : (0.04 + 0.55 * k) * gust, now, 0.4);
  sound.windFilter.frequency.setTargetAtTime(300 + 1100 * k * gust, now, 0.4);
  sound.cityGain.gain.setTargetAtTime(calmNow ? 0 : 0.05 * (1 - k) + 0.008, now, 0.4);
}

// -------------------------------------------------------------------- loop --

const info = document.getElementById('info');
const link = document.getElementById('link');
let lastT = performance.now();
let lastPanel = '';
let flashText = '';
let flashUntil = 0;

function flash(text) {
  flashText = text;
  flashUntil = performance.now() + 2500;
}

setRoof(0);

renderer.setAnimationLoop((t) => {
  const dt = Math.min(0.1, (t - lastT) / 1000);
  lastT = t;
  updateCars(dt);
  updateBirds(t, dt);

  if (SPECTATE) {
    const { live, p } = updateSpectator(dt);
    info.textContent = describe(live ? p : null, spectator.head.p);
    link.textContent = live ? 'Live' : 'No headset';
    link.className = `pill ${live ? 'on' : 'off'}`;
    renderer.render(scene, specCam);
    return;
  }

  const alive = linkAlive();
  const calmNow = hub.paused || localPause || !alive;

  updateHeight(dt, t);
  if (!calmNow) moveInput(dt);

  // Stand a little lower at the far end of the plank, and bend it.
  const h = headWorld();
  const sag = plankSag(h.x, h.z) * (1 + 0.08 * Math.sin(t * 0.004));
  plankBoard.rotation.x = Math.atan2(-sag, PLANK.z1 - PLANK.z0);
  rig.position.y = roofY - sag;

  // Hand speed, for throwing.
  for (const hand of hands) {
    const p = hand.grip.getWorldPosition(new THREE.Vector3());
    if (dt > 0) hand.vel.copy(p).sub(hand.last).divideScalar(dt);
    hand.last.copy(p);
  }

  updateThrowables(t, dt);
  updateSound(t, calmNow);

  world.visible = !calmNow;
  calm.visible = calmNow;
  if (calmNow) for (const hand of hands) release(hand);

  const message = !alive
    ? 'Waiting for the therapist\u2019s console\u2026'
    : calmNow
      ? 'Paused. Breathe slowly.\nYou are safe.'
      : t < flashUntil ? flashText : '';
  if (message !== lastPanel) {
    panel.set(message);
    lastPanel = message;
  }

  if (!renderer.xr.isPresenting) camera.position.set(0, EYE_HEIGHT, 0);

  sendPose(t, calmNow);

  info.textContent = calmNow ? 'Paused' : roofY < 0.5 ? 'Street level' : `${Math.round(roofY)} m up`;
  link.textContent = alive ? 'Connected to hub' : 'Hub not reachable';
  link.className = `pill ${alive ? 'on' : 'off'}`;

  renderer.render(scene, camera);
});

connect();

// ----------------------------------------------------------------- helpers --

function canvas(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'));
  return c;
}

// Speckles of grey between lo and hi, for a less flat look.
function noise(g, size, count, [lo, hi], alpha) {
  for (let i = 0; i < count; i++) {
    const v = lo + Math.floor(rand() * (hi - lo));
    g.fillStyle = `rgba(${v},${v},${v - 4},${alpha})`;
    g.fillRect(rand() * size, rand() * size, 1 + rand() * 1.5, 1 + rand() * 1.5);
  }
}

function texture(c, rx, ry) {
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(rx, ry);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeTextPanel() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const g = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1.0, 0.25),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, fog: false, toneMapped: false }),
  );
  mesh.renderOrder = 1001;
  return {
    mesh,
    set(text) {
      g.clearRect(0, 0, c.width, c.height);
      mesh.visible = text.length > 0;
      if (!text) return;
      g.fillStyle = 'rgba(23, 38, 43, 0.75)';
      g.beginPath();
      g.roundRect(0, 0, c.width, c.height, 40);
      g.fill();
      g.fillStyle = '#ffffff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = '600 64px -apple-system, Segoe UI, Roboto, sans-serif';
      const lines = text.split('\n');
      lines.forEach((line, i) => g.fillText(line, c.width / 2, c.height / 2 + (i - (lines.length - 1) / 2) * 80));
      tex.needsUpdate = true;
    },
  };
}

// BoxGeometry faces, in order: +x, -x, +y, -y, +z, -z (6 vertices each once
// non-indexed). Scale each face's UVs so windows keep a real-world size.
function scaleBoxUVs(geo, wRepeat, dRepeat, hRepeat) {
  const uv = geo.attributes.uv;
  const faces = [[dRepeat, hRepeat], [dRepeat, hRepeat], [0, 0], [0, 0], [wRepeat, hRepeat], [wRepeat, hRepeat]];
  for (let f = 0; f < 6; f++) {
    const [su, sv] = faces[f];
    for (let i = f * 6; i < f * 6 + 6; i++) {
      uv.setXY(i, su ? uv.getX(i) * su : 0.01, sv ? uv.getY(i) * sv : 0.01);
    }
  }
}

function mergeGeometries(geos, withUV = true, withColor = false) {
  const total = geos.reduce((n, g) => n + g.attributes.position.count, 0);
  const merged = new THREE.BufferGeometry();
  const names = ['position', 'normal'];
  if (withUV) names.push('uv');
  if (withColor) names.push('color');
  for (const name of names) {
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
