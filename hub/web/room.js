// The room of the job interview scene: a bright meeting room with a long
// table, a window on the city, and chairs for the panel and the candidate.
// Everything is still, so it is merged into a few draw calls.
import * as THREE from 'three';
import { box, canvas, makeNoise, mergeGeometries, std, texture, tint } from './shared.js';

// The candidate sits at the origin, facing -z. The floor is y = 0.
const WALL_X = 3.3;
const FAR = -4.1; // the wall behind the panel
const NEAR = 3.1; // the wall behind the candidate, with the door
const HEIGHT = 2.7;
const TABLE = { w: 4.3, near: -0.42, far: -1.42, y: 0.74 };
const PANEL_Z = TABLE.far - 0.3; // audience.js puts the table 30 cm in front

// The candidate's side of the table, up to the door.
export function walkable(x, z) {
  return Math.abs(x) < WALL_X - 0.35 && z > TABLE.near + 0.25 && z < NEAR - 0.35;
}

// The panel's seats, the lead interviewer's first: [{ x, y, z, yaw }].
export function panelSeats() {
  return [0, -0.82, 0.82, -1.62, 1.62].map((x) => ({
    x, y: 0, z: PANEL_Z, yaw: Math.atan2(-x, -PANEL_Z) * 0.3, // turned a little towards the candidate
  }));
}

export function createRoom({ world, seats, rand }) {
  const noise = makeNoise(rand);
  const add = (geometry, material, parent = world) => {
    const mesh = new THREE.Mesh(geometry, material);
    parent.add(mesh);
    return mesh;
  };
  const plane = (w, h, x, y, z, rx = 0, ry = 0) => new THREE.PlaneGeometry(w, h).rotateX(rx).rotateY(ry).translate(x, y, z).toNonIndexed();
  const cylinder = (top, bottom, h, x, y, z, sides = 16) => new THREE.CylinderGeometry(top, bottom, h, sides).translate(x, y, z).toNonIndexed();
  const coloured = (roughness) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness });
  const midZ = (FAR + NEAR) / 2;
  const depth = NEAR - FAR;

  // ------------------------------------------------------- floor and walls --
  add(plane(WALL_X * 2, depth, 0, 0, midZ, -Math.PI / 2), new THREE.MeshStandardMaterial({
    roughness: 1,
    map: texture(canvas(256, (g) => {
      g.fillStyle = '#6c747b';
      g.fillRect(0, 0, 256, 256);
      noise(g, 256, 14000, [70, 150], 0.25);
      g.fillStyle = 'rgba(0,0,0,0.08)'; // carpet tiles
      g.fillRect(0, 0, 256, 2);
      g.fillRect(0, 0, 2, 256);
    }), WALL_X * 4, depth * 2),
  }));
  add(mergeGeometries([
    plane(WALL_X * 2, HEIGHT, 0, HEIGHT / 2, NEAR, 0, Math.PI),
    plane(depth, HEIGHT, WALL_X, HEIGHT / 2, midZ, 0, -Math.PI / 2),
  ]), std(0xe9e4da, 1));
  add(plane(WALL_X * 2, HEIGHT, 0, HEIGHT / 2, FAR), std(0x7f9793, 1)); // so faces stand out
  add(mergeGeometries([
    box(WALL_X * 2, 0.09, 0.02, 0, 0.045, FAR + 0.01),
    box(WALL_X * 2, 0.09, 0.02, 0, 0.045, NEAR - 0.01),
    box(0.02, 0.09, depth, WALL_X - 0.01, 0.045, midZ),
  ]), std(0xf4f1ea, 0.8));

  // The window side: a low wall, the view, and frames in front of it.
  const sill = 0.75;
  const lintel = 0.25;
  const glassH = HEIGHT - sill - lintel;
  add(mergeGeometries([
    plane(depth, sill, -WALL_X, sill / 2, midZ, 0, Math.PI / 2),
    plane(depth, lintel, -WALL_X, HEIGHT - lintel / 2, midZ, 0, Math.PI / 2),
  ]), std(0xe9e4da, 1));
  const view = texture(canvas(1024, (g) => {
    const sky = g.createLinearGradient(0, 0, 0, 1024);
    sky.addColorStop(0, '#a9cbe6');
    sky.addColorStop(0.7, '#e8f0f4');
    g.fillStyle = sky;
    g.fillRect(0, 0, 1024, 1024);
    for (const [base, spread, color, lit] of [[560, 170, '#b9c8d2', 0.1], [680, 150, '#98abb8', 0.16], [800, 110, '#7b8f9c', 0.22]]) {
      for (let x = -20; x < 1024;) {
        const w = 40 + rand() * 60;
        const top = base - rand() * spread;
        g.fillStyle = color;
        g.fillRect(x, top, w, 1024 - top);
        g.fillStyle = `rgba(255,255,255,${lit})`;
        for (let y = top + 12; y < 1010; y += 20) for (let i = 6; i < w - 8; i += 12) g.fillRect(x + i, y, 6, 10);
        x += w + rand() * 14;
      }
    }
  }), 1, 1);
  add(plane(depth + 4, 5.4, -WALL_X - 1.6, 1.6, midZ, 0, Math.PI / 2), new THREE.MeshBasicMaterial({ map: view, toneMapped: false }));
  const frames = [box(0.12, 0.05, depth, -WALL_X, sill, midZ), box(0.12, 0.05, depth, -WALL_X, HEIGHT - lintel, midZ), box(0.24, 0.03, depth, -WALL_X + 0.08, sill + 0.03, midZ)];
  for (let i = 0; i <= 4; i++) frames.push(box(0.1, glassH, 0.06, -WALL_X, sill + glassH / 2, FAR + 0.03 + (i * (depth - 0.06)) / 4));
  add(mergeGeometries(frames), std(0xf7f7f5, 0.6));

  const ceiling = new THREE.Group(); // hidden in the view from above
  world.add(ceiling);
  add(plane(WALL_X * 2, depth, 0, HEIGHT, midZ, Math.PI / 2), std(0xf6f4ef, 1), ceiling);
  add(mergeGeometries([-2.6, 0.6].flatMap((z) => [-1.5, 1.5].map((x) => plane(1.2, 0.3, x, HEIGHT - 0.01, z, Math.PI / 2)))),
    new THREE.MeshBasicMaterial({ color: 0xffffff }), ceiling);

  // --------------------------------------------------- door, picture, plant --
  add(mergeGeometries([
    tint(box(0.92, 2.08, 0.05, 1.7, 1.04, NEAR - 0.02), 0.42, 0.29, 0.2),
    tint(box(1.04, 0.06, 0.07, 1.7, 2.11, NEAR - 0.02), 0.85, 0.83, 0.79),
    ...[-0.49, 0.49].map((x) => tint(box(0.06, 2.1, 0.07, 1.7 + x, 1.05, NEAR - 0.02), 0.85, 0.83, 0.79)),
    tint(box(0.13, 0.025, 0.05, 1.36, 1.02, NEAR - 0.07), 0.6, 0.6, 0.6),
    // A plant in the corner.
    tint(cylinder(0.19, 0.15, 0.4, 2.8, 0.2, -3.6), 0.86, 0.85, 0.82),
    ...Array.from({ length: 26 }, (_, i) => {
      const lean = 0.25 + rand() * 0.75;
      const length = 0.5 + rand() * 0.5;
      const green = 0.17 + rand() * 0.16;
      return tint(new THREE.SphereGeometry(1, 6, 5).scale(0.055, length / 2, 0.012).translate(0, length / 2, 0)
        .rotateX(lean).rotateY(i * 2.4).translate(2.8, 0.4, -3.6).toNonIndexed(), green * 0.55, green, green * 0.5);
    }),
  ], true, true), coloured(0.8));
  const picture = texture(canvas(256, (g) => {
    g.fillStyle = '#f2ece0';
    g.fillRect(0, 0, 256, 256);
    for (const [y, color] of [[120, '#d8a878'], [160, '#8fb0ae'], [200, '#3f6470']]) {
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(24, 232);
      for (let x = 24; x <= 232; x += 8) g.lineTo(x, y + 18 * Math.sin(x * 0.03 + y));
      g.lineTo(232, 232);
      g.fill();
    }
  }), 1, 1);
  add(box(1.3, 0.95, 0.03, -1.85, 1.65, FAR + 0.015), std(0x2f3436, 0.6));
  add(plane(1.22, 0.87, -1.85, 1.65, FAR + 0.032), new THREE.MeshStandardMaterial({ map: picture, roughness: 0.9 }));

  // A clock that tells the right time.
  const clockAt = new THREE.Vector3(1.5, 2.05, FAR + 0.03);
  const face = texture(canvas(256, (g) => {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 256, 256);
    g.fillStyle = '#22282b';
    g.translate(128, 128);
    for (let i = 0; i < 12; i++) {
      g.fillRect(-3, -114, 6, i % 3 ? 14 : 26);
      g.rotate(Math.PI / 6);
    }
  }), 1, 1);
  add(new THREE.CylinderGeometry(0.19, 0.19, 0.04, 40).rotateX(Math.PI / 2).translate(...clockAt.toArray()), std(0x22282b, 0.5));
  add(new THREE.CircleGeometry(0.175, 40).translate(clockAt.x, clockAt.y, clockAt.z + 0.022), new THREE.MeshStandardMaterial({ map: face, roughness: 0.6 }));
  const hand = (w, h, z) => {
    const mesh = add(box(w, h, 0.004, 0, h / 2 - 0.015, 0), std(0x22282b, 0.5));
    mesh.position.set(clockAt.x, clockAt.y, clockAt.z + z);
    return mesh;
  };
  const hours = hand(0.012, 0.1, 0.027);
  const minutes = hand(0.008, 0.15, 0.032);

  // ----------------------------------------------------------------- table --
  const tableD = TABLE.near - TABLE.far;
  const tableZ = (TABLE.near + TABLE.far) / 2;
  add(new THREE.BoxGeometry(TABLE.w, 0.04, tableD).translate(0, TABLE.y - 0.02, tableZ), new THREE.MeshStandardMaterial({
    roughness: 0.45,
    map: texture(canvas(512, (g) => {
      g.fillStyle = '#b98d62';
      g.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 240; i++) {
        g.fillStyle = `rgba(${90 + rand() * 60},${50 + rand() * 40},25,${rand() * 0.14})`;
        g.fillRect(0, rand() * 512, 512, 1 + rand() * 3);
      }
    }), 2, 1),
  }));
  add(mergeGeometries([
    box(TABLE.w - 0.5, 0.4, 0.03, 0, 0.5, tableZ), // hides the legs behind it
    ...[-1, 1].map((s) => box(0.07, TABLE.y - 0.04, tableD - 0.2, s * (TABLE.w / 2 - 0.2), (TABLE.y - 0.04) / 2, tableZ)),
  ]), std(0x3a3f43, 0.6));
  // Soft shade under the table, where the light doesn't reach.
  const shade = canvas(128, (g) => {
    const dark = g.createRadialGradient(64, 64, 8, 64, 64, 64);
    dark.addColorStop(0, 'rgba(0,0,0,0.5)');
    dark.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = dark;
    g.fillRect(0, 0, 128, 128);
  });
  add(plane(TABLE.w + 1.2, tableD + 1.8, 0, 0.006, tableZ, -Math.PI / 2), new THREE.MeshBasicMaterial({ map: texture(shade, 1, 1), transparent: true, depthWrite: false }));

  // ---------------------------------------------------------------- chairs --
  const officeChair = [
    box(0.48, 0.07, 0.46, 0, 0.42, 0),
    box(0.44, 0.5, 0.05, 0, 0.74, -0.24),
    box(0.06, 0.25, 0.03, 0, 0.5, -0.25),
    cylinder(0.03, 0.03, 0.34, 0, 0.23, 0, 10),
    ...[0, 1, 2, 3, 4].map((i) => box(0.05, 0.03, 0.28, 0, 0.05, 0.14).rotateY((i * Math.PI * 2) / 5)),
  ];
  const chairs = new THREE.InstancedMesh(mergeGeometries(officeChair), std(0x2c3135, 0.8), seats.length + 1);
  const m = new THREE.Matrix4();
  seats.forEach((seat, i) => chairs.setMatrixAt(i, m.makeRotationY(seat.yaw).setPosition(seat.x, seat.y, seat.z)));
  // The candidate's, a little back so it isn't in the way.
  chairs.setMatrixAt(seats.length, m.makeRotationY(Math.PI).setPosition(0, 0, 0.06));
  world.add(chairs);

  // ---------------------------------------------------------- on the table --
  // What each interviewer has in front of them: the candidate's CV, a notepad
  // and a glass of water. It comes and goes with them.
  const page = texture(canvas(256, (g) => {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 256, 256);
    g.fillStyle = '#3b4a52';
    g.fillRect(20, 16, 110, 12);
    g.fillStyle = '#a5b0b5';
    for (let y = 44; y < 240; y += 13) g.fillRect(20, y, y % 4 ? 214 : 130, 4);
  }), 1, 1);
  const paper = new THREE.MeshStandardMaterial({ map: page, roughness: 0.95 });
  const glass = new THREE.MeshStandardMaterial({ color: 0xcfe6f0, roughness: 0.05, transparent: true, opacity: 0.4 });
  const top = TABLE.y + 0.002;
  const places = seats.map((seat) => {
    const place = new THREE.Group();
    place.position.set(seat.x, 0, seat.z);
    place.rotation.y = seat.yaw;
    add(plane(0.21, 0.297, 0.2, top + 0.002, 0.52, -Math.PI / 2, Math.PI + 0.12), paper, place);
    add(box(0.15, 0.012, 0.21, -0.08, top + 0.006, 0.44), std(0xf3e9c8, 0.9), place);
    add(cylinder(0.033, 0.028, 0.12, -0.3, top + 0.06, 0.55), glass, place);
    world.add(place);
    return place;
  });
  add(cylinder(0.033, 0.028, 0.12, 0.42, top + 0.06, TABLE.near - 0.2), glass); // the candidate's
  add(plane(0.21, 0.297, -0.3, top + 0.002, TABLE.near - 0.22, -Math.PI / 2, 0.1), paper);

  return {
    ceiling,
    setCount(n) {
      places.forEach((place, i) => { place.visible = i < n; });
    },
    // Call every frame.
    update() {
      const now = new Date();
      const m2 = now.getMinutes() + now.getSeconds() / 60;
      minutes.rotation.z = (-m2 / 60) * Math.PI * 2;
      hours.rotation.z = (-(now.getHours() % 12 + m2 / 60) / 12) * Math.PI * 2;
    },
  };
}
