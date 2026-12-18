// CalmCore heights scene. Open https://<mac-ip>:8443/heights in the Quest
// browser and press Enter VR.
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

const MAX_HEIGHT = 200; // metres at intensity 1, same as the console
const LEVELS = [0, 4, 10, 20, 40, 80, 120, 200]; // A / B steps through these
const WALK_SPEED = 1.3; // m/s, a calm walk
const SNAP_TURN = Math.PI / 6;
const EYE_HEIGHT = 1.6; // outside VR only
const ROOF_HALF = 12; // the roof is 24 m × 24 m
const PLANK = { x0: -0.3, x1: 0.3, z0: -ROOF_HALF - 4.2, z1: -ROOF_HALF };
const SPAWN = new THREE.Vector3(0, 0, -8); // 4 m from the front edge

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
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.xr.setFoveation(0.5);
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const fogColor = new THREE.Color(0xc4dced);
scene.fog = new THREE.Fog(fogColor, 250, 1400);

const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 3000);
camera.position.set(0, EYE_HEIGHT, 0);

// The rig is the user's place in the world. Head tracking moves the camera
// inside it; walking, turning and height changes move the rig.
const rig = new THREE.Group();
rig.position.copy(SPAWN);
rig.add(camera);
scene.add(rig);

scene.add(new THREE.HemisphereLight(0xe4f1ff, 0x5d5648, 1.5));
const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
sun.position.set(-300, 400, -200);
scene.add(sun);

const rand = mulberry32(11);

// -------------------------------------------------------------------- sky --

{
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(2500, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        top: { value: new THREE.Color(0x4f8fd0) },
        horizon: { value: fogColor },
      },
      vertexShader: 'varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform vec3 top; uniform vec3 horizon; varying vec3 vDir; void main() { float t = pow(max(vDir.y, 0.0), 0.5); gl_FragColor = vec4(mix(horizon, top, t), 1.0); }',
    }),
  );
  sky.renderOrder = -1;
  scene.add(sky);
}

// The whole outside world, hidden while paused.
const world = new THREE.Group();
scene.add(world);

// ----------------------------------------------------------------- ground --

// Roads run along x = ROAD + 50k and z = ROAD + 50k (lane centres ±1.8 m).
const BLOCK = 50;
const ROAD = -21.1;
{
  const c = canvas(256, (g) => {
    g.fillStyle = '#707a6c';
    g.fillRect(0, 0, 256, 256);
    // Pavement, then road.
    g.fillStyle = '#9b9a92';
    g.fillRect(0, 0, 256, 52);
    g.fillRect(0, 0, 52, 256);
    g.fillStyle = '#383d42';
    g.fillRect(0, 6, 256, 40);
    g.fillRect(6, 0, 40, 256);
    g.fillStyle = '#e2dcc4';
    for (let i = 56; i < 256; i += 26) {
      g.fillRect(i, 25, 13, 2);
      g.fillRect(25, i, 2, 13);
    }
    // Zebra crossings next to each junction.
    for (let i = 0; i < 6; i++) {
      g.fillRect(48, 8 + i * 6.5, 6, 3.5);
      g.fillRect(8 + i * 6.5, 48, 3.5, 6);
    }
  });
  const tex = texture(c, 70, 70);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(3500, 3500), new THREE.MeshLambertMaterial({ map: tex }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(-25, 0, -25);
  world.add(ground);
}

// -------------------------------------------------------------- buildings --

const windowTex = (() => {
  const c = canvas(256, (g) => {
    g.fillStyle = '#8f979c';
    g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 8; y++) {
      g.fillStyle = '#7c8489';
      g.fillRect(0, y * 32 + 28, 256, 3); // floor line
      for (let x = 0; x < 8; x++) {
        const r = rand();
        g.fillStyle = r < 0.2 ? '#e9dfb4' : r < 0.6 ? '#3e4d59' : '#566a7c';
        g.fillRect(x * 32 + 5, y * 32 + 7, 22, 18);
        g.fillStyle = 'rgba(255,255,255,0.12)';
        g.fillRect(x * 32 + 5, y * 32 + 7, 22, 4); // sky reflection
      }
    }
  });
  return texture(c, 1, 1);
})();
const TILE_W = 24; // metres of facade per texture repeat (8 windows)
const TILE_H = 28; // 8 floors of 3.5 m

{
  const parts = [];
  const roofParts = [];
  for (let gx = -14; gx <= 14; gx++) {
    for (let gz = -14; gz <= 14; gz++) {
      const x = gx * BLOCK + (rand() - 0.5) * 6;
      const z = gz * BLOCK + (rand() - 0.5) * 6;
      if (Math.hypot(x, z) < 45) continue; // the plaza around our tower
      if (gx === 0 && gz < 0 && gz > -6) continue; // an open square straight ahead
      if (rand() < 0.12) continue; // parks, see trees below
      const w = 14 + rand() * 16;
      const d = 14 + rand() * 16;
      const far = Math.min(1, Math.hypot(x, z) / 600);
      const h = 8 + Math.pow(rand(), 2.2) * (150 - 90 * far);
      const box = new THREE.BoxGeometry(w, h, d).toNonIndexed();
      scaleBoxUVs(box, w / TILE_W, d / TILE_W, h / TILE_H);
      box.translate(x, h / 2, z);
      parts.push(box);
      // Rooftop clutter on nearer buildings: plant rooms and water tanks.
      if (far < 0.5) {
        const n = 1 + Math.floor(rand() * 3);
        for (let i = 0; i < n; i++) {
          const bw = 2 + rand() * 5;
          const bh = 1.5 + rand() * 3;
          const b = new THREE.BoxGeometry(bw, bh, bw).toNonIndexed();
          b.translate(x + (rand() - 0.5) * (w - bw), h + bh / 2, z + (rand() - 0.5) * (d - bw));
          roofParts.push(b);
        }
      }
    }
  }
  world.add(new THREE.Mesh(mergeGeometries(parts), new THREE.MeshLambertMaterial({ map: windowTex })));
  world.add(new THREE.Mesh(mergeGeometries(roofParts), new THREE.MeshLambertMaterial({ color: 0x7b8085 })));
}

// ------------------------------------------------------------------ trees --

{
  const spots = [];
  const place = (x, z) => spots.push([x, z, 2.5 + rand() * 1.5]);
  // Around the plaza and along the open square ahead.
  for (let a = 0; a < Math.PI * 2; a += Math.PI / 9) place(Math.cos(a) * 34, Math.sin(a) * 34);
  for (let z = -60; z > -280; z -= 14) { place(-14, z); place(14, z); }
  for (let i = 0; i < 260; i++) {
    const x = (rand() - 0.5) * 1400;
    const z = (rand() - 0.5) * 1400;
    if (Math.hypot(x, z) > 60) place(x, z);
  }
  const trunkMesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.18, 0.25, 3, 6).translate(0, 1.5, 0),
    new THREE.MeshLambertMaterial({ color: 0x5a4632 }), spots.length);
  const crownMesh = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 1),
    new THREE.MeshLambertMaterial({ color: 0xffffff }), spots.length);
  const m = new THREE.Matrix4();
  spots.forEach(([x, z, r], i) => {
    trunkMesh.setMatrixAt(i, m.makeTranslation(x, 0, z));
    crownMesh.setMatrixAt(i, m.compose(new THREE.Vector3(x, 3 + r * 0.7, z), new THREE.Quaternion(), new THREE.Vector3(r, r * 1.1, r)));
    crownMesh.setColorAt(i, new THREE.Color().setHSL(0.27 + rand() * 0.06, 0.35, 0.28 + rand() * 0.1));
  });
  world.add(trunkMesh, crownMesh);
}

// ----------------------------------------------------------------- traffic --

const cars = [];
const carMesh = (() => {
  const body = new THREE.BoxGeometry(1.8, 1.3, 4.3).translate(0, 0.75, 0);
  const mesh = new THREE.InstancedMesh(body, new THREE.MeshLambertMaterial({ color: 0xffffff }), 260);
  const palette = [0xd8d8d8, 0x222222, 0x8a1c1c, 0x1d3f7a, 0xe0b020, 0x6f7a80, 0xf2f2f2, 0x2c5e3a];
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
    0, 0, 0.25, 0, 0, -0.2, -0.7, 0, 0, // left wing
    0, 0, 0.25, 0.7, 0, 0, 0, 0, -0.2, // right wing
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
    const cy = 320 + rand() * 120;
    for (let k = 0; k < 5; k++) {
      const r = 18 + rand() * 22;
      parts.push(new THREE.IcosahedronGeometry(r, 1).toNonIndexed().scale(1.6, 0.45, 1)
        .translate(cx + (rand() - 0.5) * 60, cy, cz + (rand() - 0.5) * 30));
    }
  }
  world.add(new THREE.Mesh(mergeGeometries(parts, false), new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x9aa7b0 })));
}

// ------------------------------------------------------- our tower and roof --

const towerTex = windowTex.clone();
towerTex.needsUpdate = true;
const towerSide = new THREE.MeshLambertMaterial({ map: towerTex });
const towerCap = new THREE.MeshLambertMaterial({ color: 0x777b7e });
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

// Roof surface: gravel, with a thin metal edge (not a railing).
{
  const gravel = texture(canvas(256, (g) => {
    g.fillStyle = '#8a8a86';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 9000; i++) {
      const v = 100 + Math.floor(rand() * 90);
      g.fillStyle = `rgb(${v},${v},${v - 6})`;
      g.fillRect(rand() * 256, rand() * 256, 1 + rand() * 2, 1 + rand() * 2);
    }
  }), 16, 16);
  const surface = new THREE.Mesh(new THREE.PlaneGeometry(ROOF_HALF * 2, ROOF_HALF * 2), new THREE.MeshLambertMaterial({ map: gravel }));
  surface.rotation.x = -Math.PI / 2;
  surface.position.y = 0.01;
  roofDetails.add(surface);
  const metal = new THREE.MeshLambertMaterial({ color: 0xa7adb1 });
  for (const [w, d, x, z] of [
    [ROOF_HALF * 2 + 0.3, 0.3, 0, -ROOF_HALF], [ROOF_HALF * 2 + 0.3, 0.3, 0, ROOF_HALF],
    [0.3, ROOF_HALF * 2 + 0.3, -ROOF_HALF, 0], [0.3, ROOF_HALF * 2 + 0.3, ROOF_HALF, 0],
  ]) {
    const edge = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, d), metal);
    edge.position.set(x, 0.03, z);
    roofDetails.add(edge);
  }
}

// Obstacles you can't walk through, in roof coordinates: [x0, x1, z0, z1].
const obstacles = [];
function roofBox(w, h, d, x, z, color, solid = true) {
  const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color }));
  box.position.set(x, h / 2, z);
  roofDetails.add(box);
  if (solid) obstacles.push([x - w / 2, x + w / 2, z - d / 2, z + d / 2]);
  return box;
}

{
  // Stair hut with a door.
  roofBox(4, 3, 3.2, 7.5, 8, 0xa39e93);
  const door = new THREE.Mesh(new THREE.PlaneGeometry(1, 2.1), new THREE.MeshLambertMaterial({ color: 0x4c5a63 }));
  door.position.set(7.5, 1.05, 8 - 1.61);
  door.rotation.y = Math.PI;
  roofDetails.add(door);
  // Air-conditioning units with fan tops.
  for (const z of [3, 6.2]) {
    roofBox(2.6, 1.4, 2.2, -7.5, z, 0xc5c8c9);
    const fan = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 0.08, 20), new THREE.MeshLambertMaterial({ color: 0x2f3336 }));
    fan.position.set(-7.5, 1.44, z);
    roofDetails.add(fan);
  }
  // Water tank on legs.
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 2.6, 20), new THREE.MeshLambertMaterial({ color: 0x8b5e3c }));
  tank.position.set(8, 2.6, -1);
  roofDetails.add(tank);
  const tankRoof = new THREE.Mesh(new THREE.ConeGeometry(1.5, 0.8, 20), new THREE.MeshLambertMaterial({ color: 0x5b3f2a }));
  tankRoof.position.set(8, 4.3, -1);
  roofDetails.add(tankRoof);
  for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.3, 6), new THREE.MeshLambertMaterial({ color: 0x3b3f42 }));
    leg.position.set(8 + dx, 0.65, -1 + dz);
    roofDetails.add(leg);
  }
  obstacles.push([6.4, 9.6, -2.6, 0.6]);
  // Skylight.
  roofBox(3, 0.5, 2, 0, 7, 0x9db7c4);
  // Antenna mast with a red light on top.
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.1, 9, 8), new THREE.MeshLambertMaterial({ color: 0xb0b4b7 }));
  mast.position.set(-10, 4.5, -10);
  roofDetails.add(mast);
  obstacles.push([-10.3, -9.7, -10.3, -9.7]);
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff3020 }));
  lamp.position.set(-10, 9.05, -10);
  roofDetails.add(lamp);
  // Pipes along the back of the roof.
  for (const z of [10.5, 10.9]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 14, 10), new THREE.MeshLambertMaterial({ color: 0x8c9296 }));
    pipe.rotation.z = Math.PI / 2;
    pipe.position.set(-2, 0.25, z);
    roofDetails.add(pipe);
  }
}

// The plank: a scaffold board on a steel beam, sticking out past the edge.
const plank = new THREE.Group();
roof.add(plank);
{
  const wood = texture(canvas(64, (g) => {
    g.fillStyle = '#9c7a4f';
    g.fillRect(0, 0, 64, 64);
    for (let i = 0; i < 40; i++) {
      g.fillStyle = `rgba(70,45,20,${0.15 + rand() * 0.2})`;
      g.fillRect(rand() * 64, 0, 1, 64);
    }
  }), 1, 4);
  const len = PLANK.z1 - PLANK.z0 + 2;
  const board = new THREE.Mesh(new THREE.BoxGeometry(PLANK.x1 - PLANK.x0, 0.05, len), new THREE.MeshLambertMaterial({ map: wood }));
  board.position.set(0, 0.085, (PLANK.z0 + PLANK.z1 + 2) / 2);
  plank.add(board);
  const beam = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, len), new THREE.MeshLambertMaterial({ color: 0x4a5258 }));
  beam.position.set(0, 0.03, board.position.z);
  plank.add(beam);
}

// A crate near the start with things to drop over the edge.
const CRATE = { x: 1.4, z: -7.5, size: 0.7 };
roofBox(CRATE.size, CRATE.size, CRATE.size, CRATE.x, CRATE.z, 0x8a6a3e);

// --------------------------------------------------------------- throwables --

const GRAVITY = 9.81;
const throwables = [];
{
  const kinds = [
    { geo: new THREE.SphereGeometry(0.11, 20, 14), color: 0xe0582a, r: 0.11 }, // ball
    { geo: new THREE.SphereGeometry(0.11, 20, 14), color: 0x2d8bd8, r: 0.11 },
    { geo: new THREE.CylinderGeometry(0.035, 0.035, 0.12, 14), color: 0xc8202a, r: 0.06 }, // drink can
    { geo: new THREE.BoxGeometry(0.16, 0.1, 0.12), color: 0xd9c28c, r: 0.06 }, // small box
  ];
  kinds.forEach((k, i) => {
    const mesh = new THREE.Mesh(k.geo, new THREE.MeshLambertMaterial({ color: k.color }));
    world.add(mesh);
    throwables.push({ mesh, r: k.r, slot: i, vel: new THREE.Vector3(), held: null, resting: true, landedAt: 0 });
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
  room.renderOrder = 5;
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

const hands = [0, 1].map((i) => {
  const ray = renderer.xr.getController(i); // pointing pose: events
  const grip = renderer.xr.getControllerGrip(i); // holding pose: models
  rig.add(ray, grip);
  const model = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.11, 12), new THREE.MeshLambertMaterial({ color: 0x2b2f33 }));
  handle.rotation.x = Math.PI / 2.6;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.008, 8, 24), new THREE.MeshLambertMaterial({ color: 0x3c4247 }));
  ring.position.set(0, 0.03, -0.035);
  ring.rotation.x = Math.PI / 2.5;
  model.add(handle, ring);
  grip.add(model);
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
window.addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (e.code === 'KeyT') throwFromCamera();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));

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
      // Snap turn on a flick of the right stick.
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

// --------------------------------------------------------------- VR button --

const enterButton = document.getElementById('enter');
if (navigator.xr) {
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
    if (!dragging || renderer.xr.isPresenting) return;
    yaw -= e.movementX * 0.004;
    pitch = Math.max(-1.5, Math.min(1.4, pitch - e.movementY * 0.004));
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
  });
  window.lookAt = (p, y) => { pitch = p; yaw = y; camera.rotation.set(pitch, yaw, 0, 'YXZ'); }; // for tests
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ------------------------------------------------------------------- sound --

let sound = null;

function startSound() {
  if (sound) return;
  const ctx = new AudioContext();
  const noise = (seconds, brown) => {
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
  // Wind: grows and brightens with height, with slow gusts.
  const windFilter = ctx.createBiquadFilter();
  windFilter.type = 'lowpass';
  const windGain = ctx.createGain();
  windGain.gain.value = 0;
  noise(5, true).connect(windFilter).connect(windGain).connect(ctx.destination);
  // City: a low traffic rumble, loudest at street level.
  const cityFilter = ctx.createBiquadFilter();
  cityFilter.type = 'lowpass';
  cityFilter.frequency.value = 260;
  const cityGain = ctx.createGain();
  cityGain.gain.value = 0;
  noise(4, false).connect(cityFilter).connect(cityGain).connect(ctx.destination);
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

  const alive = linkAlive();
  const calmNow = hub.paused || localPause || !alive;

  updateHeight(dt, t);
  if (!calmNow) moveInput(dt);

  // Hand speed, for throwing.
  for (const hand of hands) {
    const p = hand.grip.getWorldPosition(new THREE.Vector3());
    if (dt > 0) hand.vel.copy(p).sub(hand.last).divideScalar(dt);
    hand.last.copy(p);
  }

  updateThrowables(t, dt);
  updateCars(dt);
  updateBirds(t, dt);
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
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, fog: false }),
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
      // Roofs sample a plain wall pixel.
      uv.setXY(i, su ? uv.getX(i) * su : 0.01, sv ? uv.getY(i) * sv : 0.01);
    }
  }
}

function mergeGeometries(geos, withUV = true) {
  const total = geos.reduce((n, g) => n + g.attributes.position.count, 0);
  const merged = new THREE.BufferGeometry();
  for (const name of withUV ? ['position', 'normal', 'uv'] : ['position', 'normal']) {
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
