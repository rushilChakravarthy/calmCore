// What every CalmCore scene shares: the link to the hub, the safety behaviour
// (pause, calm room, lost link), walking, controllers, the VR button and the
// console's live view. A scene file only holds what is special about it.
//
// Safety, the same in every scene:
//   - both grips pause at once, even before the hub answers;
//   - losing the hub for 6 seconds also shows the calm room, because the
//     therapist can no longer control the session;
//   - only the therapist can resume.
import * as THREE from 'three';

export const SPECTATE = new URLSearchParams(location.search).has('spectate');
export const EYE_HEIGHT = 1.6; // outside VR only
const WALK_SPEED = 1.3; // m/s, a calm walk
const SNAP_TURN = Math.PI / 6;
const POSE_EVERY = 50; // ms between view poses sent to the console
const SCENE_TITLES = { heights: 'heights', speaking: 'public speaking', interview: 'job interview' };

export const clamp01 = (v) => Math.min(1, Math.max(0, v));
export const round = (v) => Math.round(v * 1000) / 1000;
export const std = (color, roughness = 0.8, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });

// ---------------------------------------------------------------- hub link --

// The connection to the hub. `sceneName` is this page's scene; when the
// therapist picks another one, the page shows the calm room and moves on to
// it as soon as it isn't in VR. `onMessage` gets every message.
export function createHubLink({ sceneName, isPresenting, onMessage = () => {} }) {
  const isQuest = /OculusBrowser|Quest/i.test(navigator.userAgent);
  const title = SCENE_TITLES[sceneName];
  const deviceName = isQuest ? `Quest 3 (${title} scene)` : `${title[0].toUpperCase()}${title.slice(1)} scene (browser)`;

  const hub = {
    sceneName,
    socket: null,
    deviceId: null,
    connected: false,
    intensity: 0,
    paused: false,
    localPause: false, // pause pressed here; cleared when the hub resumes
    headsetControl: false,
    scene: sceneName,
    lastHeard: 0,

    send(type, payload = {}) {
      if (hub.socket && hub.socket.readyState === WebSocket.OPEN) {
        hub.socket.send(JSON.stringify({ type, from: hub.deviceId || deviceName, ts: Date.now(), payload }));
      }
    },
    // The microphone's sound goes as it is, not as a message.
    sendSound(buffer) {
      if (hub.connected && hub.socket.readyState === WebSocket.OPEN) hub.socket.send(buffer);
    },
    alive: () => hub.connected && performance.now() - hub.lastHeard < 6000,
    wrongScene: () => hub.scene !== sceneName,
    // True while the user must see the calm room.
    calm: () => hub.paused || hub.localPause || !hub.alive() || hub.wrongScene(),
    calmMessage() {
      if (!hub.alive()) return 'Waiting for the therapist\u2019s console\u2026';
      if (hub.wrongScene()) return `Next: ${SCENE_TITLES[hub.scene] || hub.scene}.\nPull the trigger to leave VR,\nthen press Enter VR again.`;
      return 'Paused. Breathe slowly.\nYou are safe.';
    },
    requestPause() {
      hub.localPause = true;
      hub.send('session.pause', { reason: 'headset grip' });
    },
    // Opens the scene the therapist picked, unless the user is in VR.
    followScene() {
      if (hub.wrongScene() && SCENE_TITLES[hub.scene] && !isPresenting()) {
        location.replace(`/${hub.scene}${location.search}`);
      }
    },
    connect,
  };

  function applyState(p) {
    hub.paused = !!p.paused;
    hub.headsetControl = !!p.headsetControl;
    if (p.scene) hub.scene = p.scene;
    hub.followScene();
  }

  function connect() {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(`${scheme}://${location.host}${SPECTATE ? '/console' : '/ws'}`);
    hub.socket = socket;
    socket.onopen = () => {
      hub.lastHeard = performance.now();
      if (SPECTATE) hub.connected = true;
      else hub.send('hello', { name: deviceName, role: isQuest ? 'quest' : 'tool', platform: 'webxr', protocol: 1 });
    };
    socket.onmessage = (event) => {
      hub.lastHeard = performance.now();
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      const p = msg.payload || {};
      if (msg.type === 'view.pose' && p.scene !== sceneName) return; // still in another scene
      switch (msg.type) {
        case 'welcome':
          hub.deviceId = p.deviceId;
          hub.connected = true;
          if (typeof p.intensity === 'number') hub.intensity = clamp01(p.intensity);
          applyState(p);
          break;
        case 'ping':
          hub.send('pong', { id: p.id });
          break;
        case 'intensity.set':
          if (typeof p.value === 'number') hub.intensity = clamp01(p.value);
          break;
        case 'session.state':
          applyState(p);
          if (!hub.paused) hub.localPause = false; // the therapist resumed
          break;
        case 'console.state':
          if (p.scene) hub.scene = p.scene;
          hub.followScene();
          break;
      }
      onMessage(msg.type, p, msg);
    };
    socket.onclose = () => {
      hub.connected = false;
      hub.deviceId = null;
      setTimeout(connect, 1000);
    };
  }

  return hub;
}

// ----------------------------------------------------- calm room and fades --

// The calm room shown while paused or when the hub is lost.
export function makeCalmRoom() {
  const calm = new THREE.Group();
  calm.visible = false;
  const room = new THREE.Mesh(new THREE.SphereGeometry(6, 32, 16), new THREE.MeshBasicMaterial({ color: 0x9fb8bf, side: THREE.BackSide, fog: false }));
  room.position.y = 1.5;
  const floor = new THREE.Mesh(new THREE.CircleGeometry(6, 32), new THREE.MeshBasicMaterial({ color: 0x7d969c, fog: false }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.002;
  calm.add(room, floor);
  return calm;
}

// Black sphere around the head for fading between levels.
export function makeFade() {
  const fade = new THREE.Mesh(
    new THREE.SphereGeometry(0.3, 16, 8),
    new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.BackSide, transparent: true, opacity: 0, depthTest: false, fog: false }),
  );
  fade.renderOrder = 1000;
  return fade;
}

// Fades to black, calls `apply`, and fades back in, once `target()` has
// differed from `current()` for half a second (the slider has settled).
export function createLevelFader({ fade, differs, apply }) {
  const D = 0.6;
  let changing = null; // { phase: 'out' | 'in', t }
  let settleSince = 0;
  return (dt, t) => {
    if (!differs()) {
      settleSince = 0;
    } else if (!changing) {
      if (!settleSince) settleSince = t;
      if (t - settleSince > 500) changing = { phase: 'out', t: 0 };
    }
    if (!changing) return;
    changing.t += dt;
    if (changing.phase === 'out') {
      fade.material.opacity = Math.min(1, changing.t / D);
      if (changing.t >= D) {
        apply();
        changing = { phase: 'in', t: 0 };
      }
    } else {
      fade.material.opacity = Math.max(0, 1 - changing.t / D);
      if (changing.t >= D) changing = null;
    }
  };
}

// A message panel that follows the head.
export function makeTextPanel() {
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
  mesh.position.set(0, -0.05, -1.4);
  mesh.visible = false;
  let last = '';
  let flashText = '';
  let flashUntil = 0;
  return {
    mesh,
    // Shows a short notice for a few seconds.
    flash(text) {
      flashText = text;
      flashUntil = performance.now() + 2500;
    },
    // `text` wins over a notice; empty shows the notice, if any.
    update(text, t) {
      const next = text || (t < flashUntil ? flashText : '');
      if (next === last) return;
      last = next;
      g.clearRect(0, 0, c.width, c.height);
      mesh.visible = next.length > 0;
      if (!next) return;
      g.fillStyle = 'rgba(23, 38, 43, 0.75)';
      g.beginPath();
      g.roundRect(0, 0, c.width, c.height, 40);
      g.fill();
      g.fillStyle = '#ffffff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const lines = next.split('\n');
      const size = lines.length > 2 ? 54 : 64;
      g.font = `600 ${size}px -apple-system, Segoe UI, Roboto, sans-serif`;
      lines.forEach((line, i) => g.fillText(line, c.width / 2, c.height / 2 + (i - (lines.length - 1) / 2) * size * 1.25));
      tex.needsUpdate = true;
    },
  };
}

// ----------------------------------------------- controllers and walking --

export function controllerModel() {
  const model = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.11, 12), std(0x2b2f33, 0.6));
  handle.rotation.x = Math.PI / 2.6;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.008, 8, 24), std(0x3c4247, 0.5));
  ring.position.set(0, 0.03, -0.035);
  ring.rotation.x = Math.PI / 2.5;
  model.add(handle, ring);
  return model;
}

// The two controllers. Squeezing both grips pauses.
export function createHands({ renderer, rig, hub, onSelect = () => {}, onRelease = () => {} }) {
  if (SPECTATE) return [];
  const hands = [0, 1].map((i) => {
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
    ray.addEventListener('selectstart', () => {
      if (hub.wrongScene()) renderer.xr.getSession()?.end(); // on to the next scene
      else onSelect(hand);
    });
    ray.addEventListener('selectend', () => onRelease(hand));
    ray.addEventListener('squeezestart', () => {
      hand.squeezing = true;
      if (hands.every((h) => h.squeezing)) hub.requestPause();
    });
    ray.addEventListener('squeezeend', () => { hand.squeezing = false; });
    return hand;
  });
  return hands;
}

// Walking with the left stick or W A S D, turning with the right stick.
// `walkable(x, z)` says where the head may go. `onLevel(±1)` is A / B.
export function createWalker({ rig, camera, hands, walkable, onLevel }) {
  const keys = new Set();
  if (!SPECTATE) {
    window.addEventListener('keydown', (e) => keys.add(e.code));
    window.addEventListener('keyup', (e) => keys.delete(e.code));
  }
  const head = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();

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

  function update(dt) {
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
          if (down && !hand.pressed[index]) onLevel(step);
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

  return { headWorld, update };
}

// Asks the hub for the next level up or down, if the therapist allows it.
export function requestLevel({ hub, step, levels, max, panel, refusal }) {
  if (!hub.headsetControl) {
    panel.flash(refusal);
    return;
  }
  const current = hub.intensity * max;
  const ordered = step > 0 ? levels : [...levels].reverse();
  const next = ordered.find((v) => (step > 0 ? v > current + 0.5 : v < current - 0.5));
  if (next !== undefined) hub.send('intensity.request', { value: next / max });
}

// ----------------------------------------------------------------- the page --

export function makeRenderer() {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.xr.enabled = !SPECTATE;
  renderer.xr.setReferenceSpaceType('local-floor');
  renderer.xr.setFoveation(0.5);
  document.body.prepend(renderer.domElement);
  return renderer;
}

// Enter VR, look around with the mouse, keep the canvas the window's size.
export function setupPage({ renderer, camera, specCam, hub, startSound, pitch: startPitch = -0.2, eyeHeight = EYE_HEIGHT }) {
  const enterButton = document.getElementById('enter');
  if (SPECTATE) {
    document.body.classList.add('spectate');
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
      camera.position.set(0, eyeHeight, 0);
      // The renderer clears isPresenting in its own 'end' handler.
      setTimeout(hub.followScene);
    });
    await renderer.xr.setSession(session);
    enterButton.textContent = 'Exit VR';
  });

  // Look around with the mouse or a finger outside VR.
  let dragging = false;
  let yaw = 0;
  let pitch = startPitch;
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

  window.addEventListener('resize', () => {
    for (const c of [camera, specCam]) {
      c.aspect = window.innerWidth / window.innerHeight;
      c.updateProjectionMatrix();
    }
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
}

// -------------------------------------------------- view pose (to console) --

const tmpP = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
export function poseOf(obj) {
  obj.getWorldPosition(tmpP);
  obj.getWorldQuaternion(tmpQ);
  return [tmpP.x, tmpP.y, tmpP.z, tmpQ.x, tmpQ.y, tmpQ.z, tmpQ.w].map(round);
}

// Sends what the user sees to the console about 20 times a second. `extra()`
// adds what is special about the scene.
export function createPoseSender({ hub, renderer, camera, hands, fade, extra }) {
  let lastSent = 0;
  const handPose = (side) => {
    const hand = hands.find((h) => h.handedness === side && h.gamepad);
    return hand ? poseOf(hand.grip) : null;
  };
  return (t, calm) => {
    if (t - lastSent < POSE_EVERY || !hub.deviceId) return;
    lastSent = t;
    hub.send('view.pose', {
      scene: hub.sceneName,
      head: poseOf(camera),
      left: handPose('left'),
      right: handPose('right'),
      calm,
      fade: round(fade.material.opacity),
      vr: renderer.xr.isPresenting,
      ...extra(),
    });
  };
}

// ------------------------------------------------------ spectator (console) --

// The live view: follows the headset's pose with a body for the views from
// outside. Call onPose for each view.pose and update once a frame.
export function createSpectator({ scene, start, above = 9 }) {
  const camera = new THREE.PerspectiveCamera(80, window.innerWidth / window.innerHeight, 0.05, 4000);
  const head = { p: start.clone(), q: new THREE.Quaternion() };
  const euler = new THREE.Euler();
  const offset = new THREE.Vector3();
  let pose = null;
  let poseAt = 0;
  let mode = 'eyes'; // 'eyes' | 'behind' | 'above'

  if (SPECTATE) {
    for (const b of document.querySelectorAll('[data-view]')) {
      b.addEventListener('click', () => {
        mode = b.dataset.view;
        for (const o of document.querySelectorAll('[data-view]')) o.classList.toggle('on', o === b);
      });
    }
  }

  // The user's body, shown in the "behind" and "above" views.
  const avatar = new THREE.Group();
  avatar.visible = false;
  scene.add(avatar);
  const avatarHead = new THREE.Group();
  const avatarHands = [controllerModel(), controllerModel()];
  const avatarBody = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.75, 6, 14), std(0x3e6b84, 0.8));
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

  return {
    camera,
    head,
    get mode() { return mode; },
    onPose(p) {
      if (!SPECTATE) return;
      pose = p;
      poseAt = performance.now();
    },
    // The latest pose, or null when the headset has gone quiet.
    pose: () => (pose && performance.now() - poseAt < 3000 ? pose : null),
    // How far to move towards the newest pose this frame: smooth at 20 Hz.
    blend: (dt) => 1 - Math.exp(-dt * 18),
    // Radians: x looks up or down, y turns.
    look: () => euler.setFromQuaternion(head.q, 'YXZ'),
    update(dt) {
      const p = this.pose();
      if (p) {
        const k = this.blend(dt);
        head.p.lerp(tmpP.set(p.head[0], p.head[1], p.head[2]), k);
        head.q.slerp(tmpQ.set(p.head[3], p.head[4], p.head[5], p.head[6]), k);
        [p.left, p.right].forEach((h, i) => {
          avatarHands[i].visible = !!h;
          if (!h) return;
          avatarHands[i].position.set(h[0], h[1], h[2]);
          avatarHands[i].quaternion.set(h[3], h[4], h[5], h[6]);
        });
      }
      const hp = head.p;
      avatarHead.position.copy(hp);
      avatarHead.quaternion.copy(head.q);
      // The body hangs below the head, turned with the head's yaw.
      const yaw = this.look().y;
      avatarBody.position.set(hp.x + Math.sin(yaw) * 0.06, hp.y - 0.62, hp.z + Math.cos(yaw) * 0.06);
      avatarBody.rotation.set(0, yaw, 0);

      avatar.visible = mode !== 'eyes';
      if (mode === 'eyes') {
        camera.position.copy(hp);
        camera.quaternion.copy(head.q);
        camera.fov = 80;
      } else {
        if (mode === 'behind') offset.set(Math.sin(yaw) * 2.6, 0.9, Math.cos(yaw) * 2.6);
        else offset.set(Math.sin(yaw) * 0.5, above, Math.cos(yaw) * 0.5 + 0.01);
        camera.position.copy(hp).add(offset);
        camera.lookAt(hp.x, hp.y - (mode === 'behind' ? 0.6 : 1.5), hp.z);
        camera.fov = 65;
      }
      camera.updateProjectionMatrix();
    },
  };
}

// --------------------------------------------------------- drawing helpers --

export function canvas(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'));
  return c;
}

// Speckles of grey between lo and hi, for a less flat look.
export function makeNoise(rand) {
  return (g, size, count, [lo, hi], alpha) => {
    for (let i = 0; i < count; i++) {
      const v = lo + Math.floor(rand() * (hi - lo));
      g.fillStyle = `rgba(${v},${v},${v - 4},${alpha})`;
      g.fillRect(rand() * size, rand() * size, 1 + rand() * 1.5, 1 + rand() * 1.5);
    }
  };
}

export function texture(c, rx, ry) {
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(rx, ry);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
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

export function box(w, h, d, x, y, z) {
  return new THREE.BoxGeometry(w, h, d).toNonIndexed().translate(x, y, z);
}

// Gives every vertex of `geo` the same colour, for mergeGeometries.
export function tint(geo, r, g = r, b = r) {
  const n = geo.attributes.position.count;
  const array = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) array.set([r, g, b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(array, 3));
  return geo;
}

// Joins non-indexed geometries into one, so they draw in one call.
export function mergeGeometries(geos, withUV = true, withColor = false) {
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

export function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ear = new THREE.Vector3();
const facing = new THREE.Vector3();
const up = new THREE.Vector3();
const turn = new THREE.Quaternion();
// Puts the ears where the user's head is, so voices come from their place.
export function moveEars(ctx, camera) {
  const { listener } = ctx;
  if (!listener.positionX) return;
  camera.getWorldPosition(ear);
  camera.getWorldDirection(facing);
  up.set(0, 1, 0).applyQuaternion(camera.getWorldQuaternion(turn));
  [listener.positionX.value, listener.positionY.value, listener.positionZ.value] = ear.toArray();
  [listener.forwardX.value, listener.forwardY.value, listener.forwardZ.value] = facing.toArray();
  [listener.upX.value, listener.upY.value, listener.upZ.value] = up.toArray();
}

// A looping noise source: white, or brown for low rumbles like wind.
export function noiseSource(ctx, seconds, brown) {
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
}
