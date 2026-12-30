// Someone asks the user something and hears the answer: the question in
// writing over their head, their voice, and the user's microphone. Used by the
// public speaking and job interview scenes.
//
// The hub decides what is said and when (see audience.state in
// protocol/README.md); this file says it and reports when it has been said.
import * as THREE from 'three';
import { createMicrophone, speakInBrowser } from './voice.js';
import { SPECTATE, fitText, texture } from './shared.js';

// `people` is from audience.js. `state()` is the hub's latest audience state,
// `loudspeaker()` is from voice.js, or undefined until the page may play sound.
export function createQuestions({ world, people, hub, state, loudspeaker }) {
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
        const line = `${question.id}.${question.turn}`;
        if (shown !== line) {
          shown = line;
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
        people.askerHead(at);
        mesh.position.set(at.x, at.y + 0.2, at.z);
        // The same reading size from the front row to the back.
        mesh.scale.setScalar(0.36 * viewer.distanceTo(at));
        mesh.lookAt(viewer.x, mesh.position.y, viewer.z);
      },
    };
  })();

  let line = null; // the line being said: { key, stop, level }
  let saidKey = ''; // the last line that was said to the end
  const seated = new THREE.Vector3();

  function stopLine() {
    line?.stop();
    line = null;
  }

  function update(t, viewer, calmNow) {
    const q = state().question;
    const ready = q && people.askerReady();
    bubble.show(ready ? q : null, viewer);
    const key = q ? `${q.id}.${q.turn}` : '';
    // A line cut off by a pause is said again from the start.
    if (line && (calmNow || line.key !== key || q.phase !== 'asking')) stopLine();
    // `audio` is null while the hub is still making the sound.
    if (ready && !calmNow && !line && key !== saidKey && q.phase === 'asking' && q.audio !== null) {
      line = say(q, key, t);
    }
    people.setVoice(line ? line.level(t) : 0);
  }

  function say(q, key, t0) {
    const mouth = (t) => 0.55 + 0.45 * Math.sin(t * 0.017) * Math.sin(t * 0.0053);
    if (SPECTATE) { // only shows it: the headset has the sound
      const until = t0 + 600 + q.text.split(/\s+/).length * 330;
      return { key, stop() {}, level: (t) => (t < until ? mouth(t) : 0) };
    }
    const done = () => {
      saidKey = key;
      line = null;
      hub.send('audience.said', { id: q.id, turn: q.turn });
    };
    const inBrowser = () => ({ key, stop: speakInBrowser(q.text, q.seat % 2 === 0, done), level: mouth });
    if (!q.audio || !loudspeaker()) return inBrowser();
    people.askerHead(seated);
    return { key, ...loudspeaker().play(q.audio, seated, done, () => { line = inBrowser(); }) };
  }

  const mic = createMicrophone({
    // Not while paused, and not while someone in the audience is talking.
    wanted: () => state().listen && !hub.calm() && state().question?.phase !== 'asking',
    send: hub.sendSound,
    changed: showMic,
  });
  const micButton = document.getElementById('mic');
  function showMic(state) {
    micButton.textContent = {
      off: 'Allow microphone', on: 'Microphone on', blocked: 'Microphone blocked in the browser', unavailable: 'No microphone here',
    }[state];
    micButton.disabled = state === 'on' || state === 'unavailable';
  }
  if (!SPECTATE) {
    micButton.addEventListener('click', () => mic.start());
    showMic(mic.state);
    mic.startIfAllowed();
  }

  return {
    // Loads the sound while the person is still getting ready to speak.
    prepare() {
      const audio = state().question?.audio;
      if (audio) loudspeaker()?.load(audio);
    },
    // Once a frame. `viewer` is where the user's head is.
    update,
    micState: () => mic.state,
  };
}
