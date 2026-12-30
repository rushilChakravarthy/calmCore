// Speaking and listening in the browser: plays the audience's lines, and
// sends the microphone to the hub.
//
// The voices come from the hub as sound files. Without them the browser's own
// voices are used, which is a gamble: a Mac also lists joke voices and robots,
// and the Quest's browser may have none at all.

const JOKES = /^(albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|deranged|hysterical|pipe organ|fred|junior|kathy|ralph|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;
const WOMEN = /\b(samantha|ava|allison|susan|zoe|karen|moira|tessa|veena|isha|serena|kate|fiona|zira|aria|jenny|female)\b/i;
const MEN = /\b(daniel|rishi|aman|tom|evan|nathan|oliver|lee|aaron|david|mark|guy|ryan|male)\b/i;

const browserVoices = () => window.speechSynthesis?.getVoices() ?? [];
browserVoices(); // some browsers only start loading the list when asked

// The browser's best voice for a woman or a man, or null.
export function pickVoice(woman, all = browserVoices()) {
  const lang = navigator.language.slice(0, 2);
  const real = all.filter((v) => !JOKES.test(v.name) && v.lang.toLowerCase().startsWith(lang));
  const fits = real.filter((v) => (woman ? WOMEN : MEN).test(v.name));
  const better = (v) => (/premium|enhanced|natural|neural/i.test(v.name) ? 2 : 0) + (v.default ? 1 : 0);
  return [...(fits.length ? fits : real)].sort((a, b) => better(b) - better(a))[0] ?? null;
}

// Says `text` with the browser's own voice. Calls `done` when finished, or
// after about as long as it takes to read, if there is no voice.
// Returns a function that stops it.
export function speakInBrowser(text, woman, done = () => {}) {
  const reading = 600 + text.split(/\s+/).length * 380;
  const voice = pickVoice(woman);
  let over = false;
  const finish = () => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    done();
  };
  // Some browsers never say they are done.
  const timer = setTimeout(finish, voice ? reading * 2 + 3000 : reading);
  if (voice) {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.onend = finish;
    speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
  }
  return () => {
    over = true;
    clearTimeout(timer);
    window.speechSynthesis?.cancel();
  };
}

// Plays a line from where the person is, with the echo of the room: by
// default that of a large hall.
export function createLoudspeaker(ctx, { seconds = 1.6, echoLevel = 0.16 } = {}) {
  const echo = ctx.createBuffer(2, ctx.sampleRate * seconds, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const data = echo.getChannelData(c);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-4.5 * (i / data.length)) * 0.5;
  }
  const room = ctx.createConvolver();
  room.buffer = echo;
  const wet = ctx.createGain();
  wet.gain.value = echoLevel;
  room.connect(wet).connect(ctx.destination);

  const loading = new Map(); // url -> promise of the decoded sound
  function load(url) {
    if (!loading.has(url)) {
      loading.set(url, fetch(url).then((r) => {
        if (!r.ok) throw new Error(`${r.status}`);
        return r.arrayBuffer();
      }).then((data) => ctx.decodeAudioData(data)));
      loading.get(url).catch(() => loading.delete(url));
      if (loading.size > 6) loading.delete(loading.keys().next().value);
    }
    return loading.get(url);
  }

  return {
    load,
    // Plays `url` at `position`. `done` is called at the end, `failed` if it
    // can't be played. Returns { stop, level }; level is 0 to 1, for the mouth.
    play(url, position, done, failed) {
      const panner = new PannerNode(ctx, {
        panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 6, rolloffFactor: 0.5,
        positionX: position.x, positionY: position.y, positionZ: position.z,
      });
      const meter = ctx.createAnalyser();
      meter.fftSize = 512;
      const wave = new Float32Array(meter.fftSize);
      let source = null;
      let over = false;
      load(url).then((buffer) => {
        if (over) return;
        source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(meter).connect(panner);
        panner.connect(ctx.destination);
        panner.connect(room);
        source.onended = () => {
          if (over) return;
          over = true;
          done();
        };
        source.start();
      }).catch(() => {
        if (over) return;
        over = true;
        failed();
      });
      return {
        stop() {
          over = true;
          source?.stop();
        },
        level() {
          if (!source || over) return 0;
          meter.getFloatTimeDomainData(wave);
          let sum = 0;
          for (const v of wave) sum += v * v;
          return Math.min(1, Math.sqrt(sum / wave.length) * 6);
        },
      };
    },
  };
}

const MIC_RATE = 16000; // what the hub expects: 16-bit samples, one channel

// The microphone. `wanted()` says whether to send sound right now; `send`
// gets it in pieces of 50 ms. `changed` is called when the state does.
export function createMicrophone({ wanted, send, changed }) {
  const mic = {
    state: navigator.mediaDevices ? 'off' : 'unavailable', // 'off' | 'on' | 'blocked' | 'unavailable'
    async start() {
      if (mic.state === 'on' || !navigator.mediaDevices) return;
      try {
        // No echo cancelling: it can turn the headset's sound into a phone
        // call, and nothing is sent while the audience talks.
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true },
        });
        const ctx = new AudioContext({ sampleRate: MIC_RATE });
        await ctx.audioWorklet.addModule('mic-worklet.js');
        const node = new AudioWorkletNode(ctx, 'mic', { numberOfOutputs: 0 });
        node.port.onmessage = (e) => { if (wanted()) send(e.data); };
        ctx.createMediaStreamSource(stream).connect(node);
        await ctx.resume();
        stream.getAudioTracks()[0].onended = () => set('off');
        set('on');
      } catch (e) {
        set(e.name === 'NotAllowedError' ? 'blocked' : 'unavailable');
      }
    },
    // Without asking, if it was allowed before.
    async startIfAllowed() {
      try {
        const permission = await navigator.permissions.query({ name: 'microphone' });
        if (permission.state === 'granted') await mic.start();
      } catch { /* this browser can't tell: the button is there */ }
    },
  };
  function set(state) {
    mic.state = state;
    changed(state);
  }
  return mic;
}
