// CalmCore console. Talks to the hub over ws://<this host>/console:
//   hub -> console: {"type": "console.state", "payload": {...snapshot...}}
//   console -> hub: {"type": "intensity.set", "payload": {"value": 0.4}}
//                   {"type": "console.pingAll", "payload": {}}
// See protocol/README.md for the rest.
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const ui = {
    link: $('link'), status: $('status'), deviceLinks: $('device-links'),
    slider: $('slider'), value: $('value'),
    ping: $('ping'), pause: $('pause'), sessionState: $('session-state'),
    sudsButtons: $('suds-buttons'), sudsLog: $('suds-log'),
    levels: $('levels'), headsetControl: $('headset-control'), devices: $('devices'), empty: $('empty'), count: $('count'),
  };
  Object.assign(ui, {
    scenes: $('scenes'), liveLink: $('live-link'), levelTitle: $('level-title'), headsetControlText: $('headset-control-text'),
    moods: $('moods'), applaud: $('applaud'), topic: $('topic'), asking: $('asking'), askingText: $('asking-text'),
    answered: $('answered'), askForm: $('ask-form'), question: $('question'), askHint: $('ask-hint'),
    suggestions: $('suggestions'), said: $('said'), suggest: $('suggest'), autoAsk: $('auto-ask'), aiState: $('ai-state'), aiHint: $('ai-hint'), readAloud: $('read-aloud'),
  });
  // What intensity 0..1 means in each scene. `max` is the same as in the
  // scene's own file.
  const SCENES = {
    heights: {
      title: 'Height',
      max: 200, // metres
      text: (n) => (n === 0 ? 'Street' : `${n} m`),
      control: 'Let the person in the headset change the height (A = up, B = down)',
      levels: [
        [0, 'Street'], [4, '4 m · 1 floor'], [10, '10 m · 3 floors'], [20, '20 m'],
        [40, '40 m'], [80, '80 m'], [120, '120 m'], [200, '200 m'],
      ],
    },
    speaking: {
      title: 'Audience size',
      max: 60, // people
      text: (n) => (n === 0 ? 'Empty' : `${n} 👤`),
      control: 'Let the person in the headset change the audience (A = more, B = fewer)',
      levels: [[0, 'Empty'], [1, '1 person'], [3, '3'], [8, '8'], [15, '15'], [30, '30'], [60, '60 · full']],
    },
  };
  const READY_QUESTIONS = {
    friendly: ['What made you choose this topic?', 'Could you give us an example?', 'What was the most surprising thing you learned?'],
    neutral: ['Could you explain the main point once more?', 'How does this affect people in their daily lives?', 'What would you do next?'],
    bored: ['Sorry, what was the topic again?', 'Is there much more to come?', 'Can you sum that up in one sentence?'],
    tough: ['What evidence do you have for that?', 'Why should we believe this would work?', 'Hasn\u2019t this been tried before, and failed?'],
  };
  const ICONS = { quest: '🥽', phone: '📱', tool: '🛠️' };

  let socket = null;
  let state = null;
  let dragging = false;
  let receivedAt = 0;
  let shownScene = null; // the scene the page is laid out for
  let shownQuestion; // id of the last question seen, to read each one once
  let suggested = null; // questions the AI model wrote, or null for the ready ones
  let writing = false;
  let aiNote = ''; // what came of the last "Write questions"
  let spokenTimer = 0;

  const isOpen = () => socket && socket.readyState === WebSocket.OPEN;

  function send(type, payload = {}) {
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type, from: 'console', ts: Date.now(), payload }));
    }
  }

  function connect() {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    socket = new WebSocket(`${scheme}://${location.host}/console`);
    socket.onopen = () => setLink(true);
    socket.onmessage = (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (msg.type === 'console.state') {
        state = msg.payload;
        receivedAt = Date.now();
        render();
      } else if (msg.type === 'questions.suggested') {
        writing = false;
        suggested = msg.payload.questions || suggested;
        aiNote = msg.payload.error || 'Read them first, then pick one below to ask it.';
        render();
      }
    };
    socket.onclose = () => {
      setLink(false);
      writing = false;
      setTimeout(connect, 1000);
    };
  }

  function setLink(on) {
    ui.link.textContent = on ? 'Connected to hub' : 'Hub not running. Retrying…';
    ui.link.className = `pill ${on ? 'on' : 'off'}`;
    ui.slider.disabled = !on;
    ui.pause.disabled = !on;
    ui.headsetControl.disabled = !on;
    for (const group of [ui.levels, ui.scenes, ui.moods]) for (const b of group.children) b.disabled = !on;
    for (const b of ui.sudsButtons.children) b.disabled = !on;
    ui.ping.disabled = !on || !state || state.devices.length === 0;
    if (!on) ui.empty.textContent = 'Start the hub on the Mac: dart run bin/calmcore_hub.dart';
    else ui.empty.textContent = 'Waiting for the Quest and phones to connect…';
  }

  function setIntensityView(v) {
    const { max, text } = SCENES[shownScene];
    const n = Math.round(v * max);
    ui.value.textContent = text(n);
    for (const b of ui.levels.children) b.classList.toggle('on', Number(b.dataset.n) === n);
  }

  // Lays the page out for the scene the hub is in.
  function showScene(name) {
    if (name === shownScene) return;
    shownScene = name;
    const { title, control, levels, max } = SCENES[name];
    for (const e of document.querySelectorAll('[data-for]')) e.hidden = e.dataset.for !== name;
    for (const b of ui.scenes.children) b.setAttribute('aria-pressed', b.dataset.scene === name);
    ui.liveLink.href = `/${name}?spectate`; // the live view itself follows the hub
    ui.levelTitle.textContent = title;
    ui.headsetControlText.textContent = control;
    ui.levels.replaceChildren(...levels.map(([n, label]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.dataset.n = n;
      b.disabled = !isOpen();
      b.addEventListener('click', () => {
        ui.slider.value = n / max;
        setIntensityView(n / max);
        send('intensity.set', { value: n / max });
      });
      return b;
    }));
  }

  function renderAudience() {
    const { mood, topic, question } = state.audience;
    for (const b of ui.moods.children) b.classList.toggle('on', b.dataset.mood === mood);
    if (document.activeElement !== ui.topic) ui.topic.value = topic;

    const people = Math.round(state.intensity * SCENES.speaking.max);
    const canAsk = isOpen() && !state.paused && people > 0;
    ui.applaud.disabled = !canAsk;
    ui.askForm.querySelector('button').disabled = !canAsk;
    ui.askHint.textContent = canAsk ? 'Someone raises a hand, stands up and asks it.'
      : state.paused ? 'Resume the session to ask a question.' : 'Add at least one person to ask a question.';
    ui.asking.hidden = !question;
    ui.answered.disabled = !isOpen();
    ui.askingText.textContent = question ? question.text : '';

    const list = suggested || READY_QUESTIONS[mood];
    const key = JSON.stringify([list, canAsk]);
    if (ui.suggestions.dataset.key !== key) { // rebuilt only on change, so clicks aren't lost
      ui.suggestions.dataset.key = key;
      ui.suggestions.replaceChildren(...list.map((text) => {
        const b = el('button', '', text);
        b.type = 'button';
        b.disabled = !canAsk;
        b.addEventListener('click', () => ask(text));
        const row = document.createElement('li');
        row.append(b);
        return row;
      }));
    }

    renderAi(people);

    // Read each new question once, as the person in the scene stands up.
    const id = question ? question.id : null;
    if (id !== shownQuestion) {
      const first = shownQuestion === undefined; // the page just opened
      shownQuestion = id;
      clearTimeout(spokenTimer);
      window.speechSynthesis?.cancel();
      if (id && !first && ui.readAloud.checked) {
        spokenTimer = setTimeout(() => speechSynthesis.speak(new SpeechSynthesisUtterance(question.text)), 3300);
      }
    }
    if (state.paused) {
      clearTimeout(spokenTimer);
      window.speechSynthesis?.cancel();
    }
  }

  function renderAi(people) {
    const { ai, audience, paused } = state;
    const ready = isOpen() && ai.state === 'ready';
    const hasTopic = !!ui.topic.value.trim();
    ui.aiState.textContent = { ready: 'Ready', notRunning: 'Ollama not open', notDownloaded: 'Model not downloaded' }[ai.state] || 'Checking…';
    ui.aiState.className = `pill ${ready ? 'on' : 'off'}`;
    if (document.activeElement !== ui.said) ui.said.value = ai.said;
    ui.suggest.disabled = !ready || !hasTopic || writing;
    ui.suggest.textContent = writing ? 'Writing…' : 'Write questions';
    ui.autoAsk.checked = ai.auto;
    ui.autoAsk.disabled = !isOpen() || (!ai.auto && (!ready || !hasTopic));

    ui.aiHint.textContent = ai.problem ? `The audience stopped asking. ${ai.problem}`
      : ai.state === 'notRunning' ? 'Open the Ollama app on this Mac, or install it from ollama.com. Ready-made questions still work.'
      : ai.state === 'notDownloaded' ? `Run this once in Terminal: ollama pull ${ai.model}`
      : !hasTopic ? 'Type the topic of the talk first.'
      : ai.auto ? (paused ? 'Waiting: the session is paused.'
        : people === 0 ? 'Waiting: the room is empty.'
        : audience.question ? 'Press Answered when the speaker has replied. The next question comes about 8 seconds later.'
        : ai.writing ? 'Thinking of questions…' : 'Someone will ask a question soon.')
      : writing ? 'Writing questions. The first time takes longer, while the model loads.'
      : aiNote || `${ai.model} runs on this Mac: free, offline, and nothing you type here leaves it. When the audience asks by itself, you don't see a question before it is asked.`;
  }

  function ask(text) {
    const trimmed = text.trim();
    if (trimmed) send('audience.ask', { text: trimmed });
  }

  // "40 m", or "15 people, tough", for a line in the ratings log.
  function levelText(e) {
    const s = SCENES[e.scene];
    const n = Math.round(e.intensity * s.max);
    return e.scene === 'speaking' ? (n === 0 ? 'Empty room' : `${n} ${n === 1 ? 'person' : 'people'}, ${e.mood}`) : s.text(n);
  }

  function render() {
    if (!state) return;
    showScene(state.scene);
    ui.status.replaceChildren(...Object.entries(state.status).flatMap(([k, v]) => {
      const dt = document.createElement('dt'); dt.textContent = k;
      const dd = document.createElement('dd'); dd.textContent = v;
      return [dt, dd];
    }));

    ui.deviceLinks.replaceChildren(...(state.addresses.length
      ? state.addresses.flatMap((a) => [
        li(state.tlsPort ? `https://${a}:${state.tlsPort}/${state.scene}` : 'The scenes need HTTPS, which is off'),
        li(`http://${a}:${state.port}/device`),
      ])
      : [li('No network address found. Is Wi-Fi on?')]));

    if (!dragging) {
      ui.slider.value = state.intensity;
      setIntensityView(state.intensity);
    }

    ui.headsetControl.checked = !!state.headsetControl;
    const paused = !!state.paused;
    ui.pause.textContent = paused ? 'Resume' : 'Pause';
    ui.pause.classList.toggle('resume', paused);
    ui.sessionState.textContent = paused ? 'Paused' : 'Running';
    ui.sessionState.className = `pill ${paused ? 'paused-banner' : 'on'}`;
    ui.sudsLog.replaceChildren(...(state.suds || []).map((e) => {
      const row = document.createElement('li');
      const time = new Date(e.atMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      row.append(el('span', '', time), el('span', 'v', String(e.value)),
        el('span', '', levelText(e)), el('span', 'meta', e.source));
      return row;
    }));

    renderAudience();

    ui.count.textContent = state.devices.length;
    ui.empty.hidden = state.devices.length > 0;
    ui.ping.disabled = !isOpen() || state.devices.length === 0;
    ui.devices.replaceChildren(...state.devices.map(deviceRow));
  }

  function deviceRow(d) {
    const row = document.createElement('li');
    const icon = el('span', 'icon', ICONS[d.role] || ICONS.tool);
    const who = el('div', 'who');
    who.append(el('div', 'name', d.name));
    const secs = d.connectedForS + Math.floor((Date.now() - receivedAt) / 1000);
    who.append(el('div', 'meta', `${d.platform} · connected ${duration(secs)}`));
    const rtt = d.rttMs == null ? '…' : `${d.rttMs.toFixed(1)} ms`;
    const grade = d.rttMs == null ? '' : d.rttMs < 50 ? 'good' : d.rttMs < 150 ? 'warn' : 'bad';
    row.append(icon, who, el('span', `rtt ${grade}`, rtt));
    return row;
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  const li = (text) => { const e = document.createElement('li'); e.textContent = text; return e; };
  const duration = (s) => (s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`);

  ui.slider.addEventListener('input', () => {
    dragging = true;
    const v = Number(ui.slider.value);
    setIntensityView(v);
    send('intensity.set', { value: v });
  });
  ui.slider.addEventListener('change', () => { dragging = false; });
  ui.ping.addEventListener('click', () => send('console.pingAll'));
  for (const b of ui.scenes.children) b.addEventListener('click', () => send('scene.set', { scene: b.dataset.scene }));
  for (const b of ui.moods.children) b.addEventListener('click', () => send('audience.set', { mood: b.dataset.mood }));
  ui.applaud.addEventListener('click', () => send('audience.applaud'));
  ui.topic.addEventListener('change', () => send('audience.set', { topic: ui.topic.value }));
  ui.topic.addEventListener('input', () => { if (state) render(); });
  ui.askForm.addEventListener('submit', (e) => {
    e.preventDefault();
    ask(ui.question.value);
    ui.question.value = '';
  });
  ui.answered.addEventListener('click', () => send('audience.answered'));
  ui.suggest.addEventListener('click', () => {
    writing = true;
    send('questions.suggest', { topic: ui.topic.value, said: ui.said.value });
    render();
  });
  ui.said.addEventListener('change', () => send('audience.set', { said: ui.said.value }));
  ui.autoAsk.addEventListener('change', () => {
    // The topic goes along in case it was typed and not sent yet.
    if (ui.autoAsk.checked) send('audience.set', { topic: ui.topic.value, said: ui.said.value });
    send('audience.auto', { enabled: ui.autoAsk.checked });
  });
  ui.headsetControl.addEventListener('change', () => send('session.headsetControl', { enabled: ui.headsetControl.checked }));
  ui.pause.addEventListener('click', () => send(state && state.paused ? 'session.resume' : 'session.pause'));
  for (let i = 0; i <= 10; i++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = i;
    b.disabled = true;
    b.addEventListener('click', () => send('suds.report', { value: i }));
    ui.sudsButtons.append(b);
  }
  // Space bar pauses or resumes, for speed in an emergency.
  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && e.target === document.body) {
      e.preventDefault();
      ui.pause.click();
    }
  });

  // Keep "connected for" ticking between updates.
  setInterval(render, 1000);
  connect();
})();
