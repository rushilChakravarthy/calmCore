// CalmCore device page. Open http://<mac-ip>:8765/device in the Quest or phone
// browser and it joins the hub as a device, like the native apps do:
// hello -> welcome, answers ping with pong, follows intensity.set.
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const ua = navigator.userAgent;
  const isQuest = /OculusBrowser|Quest/i.test(ua);
  const isPhone = !isQuest && /Android|iPhone|iPad|Mobile/i.test(ua);
  const role = isQuest ? 'quest' : isPhone ? 'phone' : 'tool';
  const platform = isQuest ? 'quest-browser'
    : /iPhone|iPad/.test(ua) ? 'ios-browser'
    : /Android/.test(ua) ? 'android-browser' : 'browser';
  const defaultName = isQuest ? 'Quest 3 (browser)' : isPhone ? 'Phone (browser)' : 'Browser device';
  let name = localStorage.getItem('calmcore.name') || defaultName;
  $('name').value = name;
  $('title').textContent = name;

  let socket = null;
  let deviceId = null;

  function send(type, payload) {
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type, from: deviceId || name, ts: Date.now(), payload }));
    }
  }

  function setLink(text, on) {
    $('link').textContent = text;
    $('link').className = `pill ${on ? 'on' : 'off'}`;
  }

  function show(v) {
    v = Math.min(1, Math.max(0, v));
    $('value').textContent = v.toFixed(2);
    const cube = $('cube');
    cube.style.background = `hsl(${190 - 180 * v}, ${45 + 30 * v}%, ${40 + 5 * v}%)`;
    cube.style.transform = `scale(${0.8 + 0.4 * v})`;
  }

  function connect() {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    socket = new WebSocket(`${scheme}://${location.host}/ws`);
    let lastHeard = Date.now();
    const watchdog = setInterval(() => {
      // Protocol: silence for 6 s means the link is dead.
      if (Date.now() - lastHeard > 6000) socket.close();
    }, 1000);
    socket.onopen = () => {
      setLink('Saying hello…', false);
      send('hello', { name, role, platform, protocol: 1 });
    };
    socket.onmessage = (event) => {
      lastHeard = Date.now();
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      const p = msg.payload || {};
      switch (msg.type) {
        case 'welcome':
          deviceId = p.deviceId;
          setLink(`Connected to ${p.hubName}`, true);
          if (typeof p.intensity === 'number') show(p.intensity);
          break;
        case 'ping':
          send('pong', { id: p.id });
          if (typeof p.lastRttMs === 'number') $('rtt').textContent = `Round trip: ${p.lastRttMs.toFixed(1)} ms`;
          break;
        case 'intensity.set':
          if (typeof p.value === 'number') show(p.value);
          break;
      }
    };
    socket.onclose = () => {
      clearInterval(watchdog);
      deviceId = null;
      setLink('Hub not reachable. Retrying…', false);
      setTimeout(connect, 1000);
    };
  }

  $('rename').addEventListener('click', () => {
    name = $('name').value.trim() || defaultName;
    localStorage.setItem('calmcore.name', name);
    $('title').textContent = name;
    if (socket) socket.close(); // reconnects with the new name
  });

  show(0);
  connect();
})();
