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
    moods: $('moods'), applaud: $('applaud'), topic: $('topic'), asking: $('asking'), answered: $('answered'), askForm: $('ask-form'), question: $('question'), askHint: $('ask-hint'),
    suggestions: $('suggestions'), said: $('said'), suggest: $('suggest'), autoAsk: $('auto-ask'), aiState: $('ai-state'), aiHint: $('ai-hint'), readAloud: $('read-aloud'),
    speechState: $('speech-state'), speechInstall: $('speech-install'), speechHint: $('speech-hint'), listen: $('listen'),
    phase: $('phase'), answerForm: $('answer-form'), answer: $('answer'), answerDone: $('answer-done'), talks: $('talks'),
  });
  Object.assign(ui, {
    theme: $('theme'), todo: $('todo'), sceneTitle: $('scene-title'), statLevel: $('stat-level'), statLevelLabel: $('stat-level-label'),
    statMood: $('stat-mood'), statSuds: $('stat-suds'), statSudsLabel: $('stat-suds-label'),
  });
  // What intensity 0..1 means in each scene. `max` is the same as in the
  // scene's own file.
  const SCENES = {
    heights: {
      name: 'Heights',
      title: 'Height',
      stat: (n) => [n, 'metres up'],
      max: 200, // metres
      text: (n) => (n === 0 ? 'Street' : `${n} m`),
      control: 'Let the person in the headset change the height (A = up, B = down)',
      levels: [
        [0, 'Street'], [4, '4 m'], [10, '10 m'], [20, '20 m'],
        [40, '40 m'], [80, '80 m'], [120, '120 m'], [200, '200 m'],
      ],
    },
    speaking: {
      name: 'Public speaking',
      title: 'Audience size',
      stat: (n) => [n, n === 1 ? 'person in the hall' : 'people in the hall'],
      max: 500, // people
      text: (n) => (n === 0 ? 'Empty' : `${n} ${n === 1 ? 'person' : 'people'}`),
      control: 'Let the person in the headset change the audience (A = more, B = fewer)',
      levels: [[0, 'Empty'], [1, '1'], [5, '5'], [15, '15'], [40, '40'], [100, '100'], [250, '250'], [500, '500']],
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
  let shownLine; // the last line seen, to play each one once
  let suggested = null; // questions the AI model wrote, or null for the ready ones
  let writing = false;
  let aiNote = ''; // what came of the last "Write questions"
  let spokenTimer = 0;
  let stopLine = () => {};
  const voice = import('./voice.js');

  const press = (button, on) => button.setAttribute('aria-pressed', on);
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
    const { max, text, stat } = SCENES[shownScene];
    const n = Math.round(v * max);
    ui.value.textContent = text(n);
    ui.slider.setAttribute('aria-valuetext', text(n));
    [ui.statLevel.textContent, ui.statLevelLabel.textContent] = stat(n);
    for (const b of ui.levels.children) press(b, Number(b.dataset.n) === n);
  }

  // Lays the page out for the scene the hub is in.
  function showScene(name) {
    if (name === shownScene) return;
    shownScene = name;
    const { name: sceneName, title, control, levels, max } = SCENES[name];
    ui.sceneTitle.textContent = sceneName;
    for (const e of document.querySelectorAll('[data-for]')) e.hidden = e.dataset.for !== name;
    for (const b of ui.scenes.children) press(b, b.dataset.scene === name);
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
    for (const b of ui.moods.children) press(b, b.dataset.mood === mood);
    ui.statMood.textContent = mood[0].toUpperCase() + mood.slice(1);
    if (document.activeElement !== ui.topic) ui.topic.value = topic;

    const people = Math.round(state.intensity * SCENES.speaking.max);
    const canAsk = isOpen() && !state.paused && people > 0;
    ui.applaud.disabled = !canAsk;
    ui.askForm.querySelector('button').disabled = !canAsk;
    ui.askHint.textContent = canAsk ? 'Someone raises a hand, stands up and asks it.'
      : state.paused ? 'Resume the session to ask a question.' : 'Add at least one person to ask a question.';
    ui.asking.hidden = !question;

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

    renderTalks(question);
    renderSpeech();

    // Play each new line once, as the person in the scene is ready to speak.
    const line = question ? `${question.id}.${question.turn}` : null;
    const pending = question && question.audio === null; // sound still being made
    if (line !== shownLine && !pending) {
      const first = shownLine === undefined; // the page just opened
      shownLine = line;
      stopLine();
      if (line && !first && ui.readAloud.checked) playLine(question);
    }
    if (state.paused) stopLine();
  }

  function playLine({ turn, audio, text, seat }) {
    stopLine();
    // Before the first line they raise a hand and stand up.
    spokenTimer = setTimeout(async () => {
      if (audio) {
        const player = new Audio(audio);
        stopLine = () => player.pause();
        player.play();
      } else {
        stopLine = (await voice).speakInBrowser(text, seat % 2 === 0);
      }
    }, turn === 1 ? 3300 : 0);
    stopLine = () => clearTimeout(spokenTimer);
  }

  const PHASES = { asking: 'Audience speaking', listening: 'Waiting for the answer', judging: 'Thinking about the answer' };
  const QUALITY = { yes: '✓ Answered', partly: '◐ Partly answered', no: '✗ Not answered' };

  // The question being asked and the earlier ones, as conversations.
  function renderTalks(question) {
    ui.asking.hidden = !question;
    ui.phase.hidden = !question;
    if (question) ui.phase.textContent = state.speech.speaking && question.phase === 'listening' ? 'Hearing the answer' : PHASES[question.phase];
    ui.answerDone.disabled = !question || question.phase !== 'listening';
    ui.answerForm.querySelector('button').disabled = !question || question.phase === 'judging';
    const key = JSON.stringify(state.conversations);
    if (ui.talks.dataset.key === key) return;
    ui.talks.dataset.key = key;
    ui.talks.replaceChildren(...state.conversations.map((talk) => {
      const box = el('div', 'talk');
      box.append(...talk.turns.map((t) => {
        const p = el('p', t.speaker ? 'turn speaker' : 'turn', t.text);
        if (t.quality) p.append(el('small', '', QUALITY[t.quality] + (t.missing && t.quality !== 'yes' ? `. Missing: ${t.missing}` : '')));
        return p;
      }));
      return box;
    }));
  }

  function renderSpeech() {
    const { speech } = state;
    const ready = speech.state === 'ready';
    const percent = Math.round(speech.progress * 100);
    ui.speechState.textContent = speech.state === 'downloading' ? `Downloading ${percent}%`
      : !ready ? { missing: 'Not downloaded', unsupported: 'Not on this computer' }[speech.state]
      : !speech.listen ? 'Voices only' : speech.speaking ? 'Hearing speech' : speech.hearing ? 'Listening' : 'Ready';
    ui.speechState.className = `pill ${ready ? 'on' : 'off'}`;
    ui.speechInstall.hidden = speech.state !== 'missing';
    ui.speechInstall.disabled = !isOpen();
    ui.speechInstall.textContent = `Download voices and listening (${speech.megabytes} MB, once)`;
    ui.listen.checked = speech.listen;
    ui.listen.disabled = !isOpen() || !ready;
    ui.speechHint.textContent = speech.problem ? speech.problem
      : speech.state === 'unsupported' ? 'This needs a Mac with an Apple chip. The audience uses the browser\u2019s own voice, and you can type the answers.'
      : speech.state === 'missing' ? 'Natural voices for the audience, and hearing what the speaker answers. Free, and it all stays on this Mac. Until then the browser\u2019s own voice is used, if it has one.'
      : speech.state === 'downloading' ? 'You can go on working.'
      : 'On the Quest, press Allow microphone before Enter VR. Speech is turned into text on this Mac, in English, and the sound isn\u2019t kept.';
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

    ui.aiHint.textContent = ai.problem ? ai.problem
      : ai.state === 'notRunning' ? 'Open the Ollama app on this Mac, or install it from ollama.com. Ready-made questions still work.'
      : ai.state === 'notDownloaded' ? `Run this once in Terminal: ollama pull ${ai.model}`
      : !hasTopic ? 'Type the topic of the talk first.'
      : ai.auto ? (paused ? 'Waiting: the session is paused.'
        : people === 0 ? 'Waiting: the room is empty.'
        : audience.question ? 'The next question comes about 8 seconds after this one is done.'
        : ai.writing ? 'Thinking of questions…' : state.speech.speaking ? 'Waiting until the speaker is quiet.' : 'Someone will ask a question soon.')
      : writing ? 'Writing questions. The first time takes longer, while the model loads.'
      : aiNote || `${ai.model} runs on this Mac: free, offline, and nothing leaves it. It writes questions, judges the answers and replies. When the audience asks by itself, you don't see a question before it is asked.`;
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
    const ratings = state.suds || [];
    ui.statSuds.textContent = ratings.length ? ratings[0].value : '–';
    ui.statSudsLabel.textContent = ratings.length > 1 && ratings.length < 50 ? `distress, started at ${ratings.at(-1).value}` : 'distress, 0 to 10';
    ui.sudsLog.replaceChildren(...ratings.map((e) => {
      const row = document.createElement('li');
      const time = new Date(e.atMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      row.append(el('span', '', time), el('span', 'v', String(e.value)), bar(e.value),
        el('span', '', levelText(e)), el('span', 'meta', e.source));
      return row;
    }));

    renderAudience();
    renderTodo();

    ui.count.textContent = state.devices.length;
    ui.empty.hidden = state.devices.length > 0;
    ui.ping.disabled = !isOpen() || state.devices.length === 0;
    ui.devices.replaceChildren(...state.devices.map(deviceRow));
  }

  // What still has to be set up, on top of the page, until it is done.
  function renderTodo() {
    const { ai, speech, devices } = state;
    const items = [];
    if (!devices.some((d) => d.role === 'quest')) items.push('Open the scene on the Quest');
    if (state.scene === 'speaking') {
      if (speech.state === 'missing') items.push('Download the voices');
      if (speech.state === 'downloading') items.push(`Voices downloading, ${Math.round(speech.progress * 100)}%`);
      if (ai.state === 'notRunning') items.push('Open the Ollama app');
      if (ai.state === 'notDownloaded') items.push('Download the AI model');
    }
    const key = items.join('|');
    if (ui.todo.dataset.key === key) return;
    ui.todo.dataset.key = key;
    ui.todo.hidden = items.length === 0;
    ui.todo.replaceChildren(...items.map((text) => {
      const a = el('a', '', text);
      a.href = text.includes('Ollama') || text.includes('AI model') ? '#question' : '#setup';
      const row = document.createElement('li');
      row.append(a);
      return row;
    }));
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
  function bar(value) {
    const e = el('span', 'bar');
    e.style.setProperty('--v', `${value * 10}%`);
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
  ui.answerForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (ui.answer.value.trim()) send('audience.answer', { text: ui.answer.value });
    ui.answer.value = '';
  });
  ui.answerDone.addEventListener('click', () => send('audience.answer'));
  ui.speechInstall.addEventListener('click', () => send('speech.install'));
  ui.listen.addEventListener('change', () => send('audience.listen', { enabled: ui.listen.checked }));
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
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => (document.documentElement.dataset.theme || (dark.matches ? 'dark' : 'light')) === 'dark';
  const showTheme = () => { ui.theme.textContent = isDark() ? 'Light mode' : 'Dark mode'; };
  ui.theme.addEventListener('click', () => {
    const next = isDark() ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('theme', next); } catch { /* private window */ }
    showTheme();
  });
  dark.addEventListener('change', showTheme);
  showTheme();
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
