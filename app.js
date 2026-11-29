(() => {
  const cfg = window.BELL_CONFIG;
  const $ = (id) => document.getElementById(id);
  const KEY = 'bell.pass';
  const get = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
  const set = (v) => { try { localStorage.setItem(KEY, v); } catch {} };
  let last = 0;

  const note = (t) => { $('note').textContent = t || ''; };

  async function api(path, opts = {}) {
    const r = await fetch(cfg.api + path, {
      ...opts,
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + get(), ...(opts.headers || {}) },
    });
    if (r.status === 403) { set(''); showSetup(); throw new Error('bad passphrase'); }
    if (!r.ok) throw new Error('error ' + r.status);
    return r.json();
  }

  function draw(msgs) {
    const el = $('thread');
    for (const m of msgs) {
      if (m.id <= last) continue;
      last = m.id;
      const d = document.createElement('div');
      d.className = 'm ' + m.role;
      d.textContent = m.text;
      el.appendChild(d);
    }
    el.scrollTop = el.scrollHeight;
  }

  async function refresh() {
    try { draw((await api('/messages?after=' + last)).messages); $('status').textContent = 'Bell'; }
    catch { $('status').textContent = 'Offline'; }
  }

  function showSetup() { $('setup').style.display = 'flex'; $('thread').style.display = 'none'; $('send').style.display = 'none'; }
  function hideSetup() { $('setup').style.display = 'none'; $('thread').style.display = 'flex'; $('send').style.display = 'flex'; }

  $('save').onclick = () => { const v = $('pass').value.trim(); if (v) { set(v); hideSetup(); start(); } };

  $('send').onsubmit = async (e) => {
    e.preventDefault();
    const t = $('text').value.trim();
    if (!t) return;
    $('text').value = '';
    try { draw((await api('/message', { method: 'POST', body: JSON.stringify({ text: t }) })).messages); }
    catch (err) { note('Did not send: ' + err.message); }
  };

  // Push. iPhone only allows the prompt after a tap, inside the installed Home Screen app.
  const b64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0));

  async function enableBuzz() {
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) { note('Add Bell to your Home Screen first (Share, then Add to Home Screen), then open it from there.'); return; }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { note('Buzz is blocked. Allow notifications for Bell in Settings.'); return; }
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ||
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(cfg.vapidPublicKey) }));
      await api('/subscribe', { method: 'POST', body: JSON.stringify({ subscription: sub.toJSON() }) });
      await api('/test-push', { method: 'POST', body: '{}' });
      $('buzz').hidden = true;
      note('Buzz is on. A test should land in a few seconds.');
    } catch (err) { note('Buzz failed: ' + err.message); }
  }
  $('buzz').onclick = enableBuzz;

  async function start() {
    if ('serviceWorker' in navigator) { try { await navigator.serviceWorker.register('sw.js'); } catch {} }
    if ('Notification' in window && Notification.permission !== 'granted') $('buzz').hidden = false;
    await refresh();
    setInterval(() => { if (!document.hidden) refresh(); }, 5000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  }

  if (get()) { hideSetup(); start(); } else showSetup();
})();
