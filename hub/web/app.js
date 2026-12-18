// CalmCore console. Talks to the hub over ws://<this host>/console:
//   hub -> console: {"type": "console.state", "payload": {...snapshot...}}
//   console -> hub: {"type": "intensity.set", "payload": {"value": 0.4}}
//                   {"type": "console.pingAll", "payload": {}}
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const ui = {
    link: $('link'), status: $('status'), addresses: $('addresses'), deviceLinks: $('device-links'),
    slider: $('slider'), value: $('value'), preview: $('preview'),
    ping: $('ping'), devices: $('devices'), empty: $('empty'), count: $('count'),
  };
  const ICONS = { quest: '🥽', phone: '📱', tool: '🛠️' };

  let socket = null;
  let state = null;
  let dragging = false;
  let receivedAt = 0;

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
      }
    };
    socket.onclose = () => {
      setLink(false);
      setTimeout(connect, 1000);
    };
  }

  function setLink(on) {
    ui.link.textContent = on ? 'Connected to hub' : 'Hub not running. Retrying…';
    ui.link.className = `pill ${on ? 'on' : 'off'}`;
    ui.slider.disabled = !on;
    ui.ping.disabled = !on || !state || state.devices.length === 0;
    if (!on) ui.empty.textContent = 'Start the hub on the Mac: dart run bin/calmcore_hub.dart';
    else ui.empty.textContent = 'Waiting for the Quest and phones to connect…';
  }

  function setIntensityView(v) {
    ui.value.textContent = v.toFixed(2);
    // Same idea as the cube: calm teal at 0, warm red at 1.
    const hue = 190 - 180 * v;
    ui.preview.style.background = `hsl(${hue}, ${45 + 30 * v}%, ${40 + 5 * v}%)`;
  }

  function render() {
    if (!state) return;
    ui.status.replaceChildren(...Object.entries(state.status).flatMap(([k, v]) => {
      const dt = document.createElement('dt'); dt.textContent = k;
      const dd = document.createElement('dd'); dd.textContent = v;
      return [dt, dd];
    }));
    ui.addresses.replaceChildren(...(state.addresses.length
      ? state.addresses.map((a) => li(`${a}:${state.port}`))
      : [li('No network address found. Is Wi-Fi on?')]));

    ui.deviceLinks.replaceChildren(...(state.addresses.length
      ? state.addresses.map((a) => li(`http://${a}:${state.port}/device`))
      : [li('No network address found. Is Wi-Fi on?')]));

    if (!dragging) {
      ui.slider.value = state.intensity;
      setIntensityView(state.intensity);
    }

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

  // Keep "connected for" ticking between updates.
  setInterval(render, 1000);
  connect();
})();
