(() => {
  const cfg = window.BELL_CONFIG;
  const $ = (id) => document.getElementById(id);
  const KEY = 'bell.pass';
  const get = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
  const set = (v) => { try { localStorage.setItem(KEY, v); } catch {} };
  let last = 0, first = true;
  const voiceOn = () => { try { return localStorage.getItem('bell.voice') === '1'; } catch { return false; } };
  function speak(t) {
    if (!('speechSynthesis' in window)) return;
    speechSynthesis.cancel();
    speechSynthesis.speak(new SpeechSynthesisUtterance(t));
  }
  function paintVoice() { $('voice').textContent = voiceOn() ? 'Voice: on' : 'Voice: off'; }
  $('voice').onclick = () => { try { localStorage.setItem('bell.voice', voiceOn() ? '0' : '1'); } catch {} paintVoice(); if (voiceOn()) speak('Voice is on.'); };
  paintVoice();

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
      if (m.role === 'assistant') {
        const p = document.createElement('button');
        p.className = 'play'; p.textContent = '\u25B6'; p.setAttribute('aria-label', 'Play it');
        p.onclick = () => speak(m.text);
        d.appendChild(p);
        if (!first && voiceOn()) speak(m.text);
      }
      el.appendChild(d);
    }
    el.scrollTop = el.scrollHeight;
  }

  async function refresh() {
    try { draw((await api('/messages?after=' + last)).messages); first = false; $('status').textContent = 'Plate'; }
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

  // Voice notes: tap the mic to start, tap again to stop and send. The audio goes to the server, which turns it into text.
  let rec = null, chunks = [], recTimer = null;
  const pickType = () => ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
  async function toggleMic() {
    if (rec) { clearTimeout(recTimer); rec.stop(); return; }
    if (!navigator.mediaDevices || !window.MediaRecorder) { note('This browser cannot record. Use the keyboard mic instead.'); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { note('Mic is blocked. Allow the microphone for Plate in Settings.'); return; }
    const type = pickType();
    chunks = [];
    rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const mime = (rec && rec.mimeType) || type || 'audio/mp4';
      rec = null;
      $('mic').classList.remove('live'); $('mic').textContent = 'Mic';
      const blob = new Blob(chunks, { type: mime });
      if (blob.size < 2000) { note('Too short. Hold the thought a little longer.'); return; }
      note('Sending your voice note...');
      try {
        const r = await fetch(cfg.api + '/voice', { method: 'POST', headers: { authorization: 'Bearer ' + get(), 'content-type': mime.split(';')[0] }, body: blob });
        if (r.status === 503) { note('Voice is not set up on the server yet.'); return; }
        if (r.status === 422) { note('I heard nothing. Try again.'); return; }
        if (!r.ok) { note('Voice failed (' + r.status + '). Try again or type it.'); return; }
        note(''); draw((await r.json()).messages);
      } catch { note('Voice failed. Check your connection.'); }
    };
    rec.start();
    $('mic').classList.add('live'); $('mic').textContent = 'Stop';
    note('Listening. Tap Stop when done.');
    recTimer = setTimeout(() => { if (rec) rec.stop(); }, 240000); // 4 minute cap, under the 5 MB server limit
  }
  $('mic').onclick = toggleMic;

  // Push. iPhone only allows the prompt after a tap, inside the installed Home Screen app.
  const b64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0));

  async function enableBuzz() {
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) { note('Add Plate to your Home Screen first (Share, then Add to Home Screen), then open it from there.'); return; }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { note('Buzz is blocked. Allow notifications for Plate in Settings.'); return; }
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
