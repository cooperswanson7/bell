(() => {
  const cfg = window.BELL_CONFIG;
  const $ = (id) => document.getElementById(id);
  const ls = {
    get: (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  };
  const PASS = 'bell.pass', SEEN = 'plate.seen', SOUND = 'plate.sound';
  const app = $('app');

  let screen = 'setup', origin = 'home', last = 0, busy = false, started = false;
  let latest = null, heard = '', speakNext = false, cancelled = false;
  let photoData = null, photoUrl = '';
  let rec = null, stream = null, chunks = [], recTimer = null, toastTimer = null;

  // ---------- small helpers ----------
  function toast(t, ms = 5000) {
    const el = $('toast'); if (!t) { el.style.display = 'none'; return; }
    el.textContent = t; el.style.display = 'block';
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.style.display = 'none'; }, ms);
  }
  function show(name) {
    screen = name; app.dataset.screen = name;
    if (name === 'home') paintHome();
    if (name === 'reply') paintReply();
    if (name === 'settings') paintSettings();
    if (name === 'type') setTimeout(() => $('text').focus(), 60);
  }
  const seen = () => Number(ls.get(SEEN)) || 0;
  const markSeen = () => { if (latest) ls.set(SEEN, String(latest.id)); };
  const isTouch = () => !window.matchMedia('(pointer:fine)').matches;

  async function api(path, opts = {}) {
    const r = await fetch(cfg.api + path, { ...opts, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + ls.get(PASS), ...(opts.headers || {}) } });
    if (r.status === 403) { ls.set(PASS, ''); show('setup'); throw new Error('bad passphrase'); }
    if (!r.ok) { const e = new Error('error ' + r.status); e.status = r.status; throw e; }
    return r.json();
  }

  // ---------- sound ----------
  const soundOn = () => ls.get(SOUND) !== '0';
  let voice = null;
  function pickVoice() {
    if (!('speechSynthesis' in window)) return;
    const vs = speechSynthesis.getVoices().filter((v) => /^en/i.test(v.lang));
    const rank = (v) => (/premium|enhanced|siri/i.test(v.name) ? 3 : 0) + (/samantha|ava|allison|zoe|evan|nicky|aaron|serena|daniel/i.test(v.name) ? 1 : 0) + (v.localService ? 0.5 : 0) + (/en-US/i.test(v.lang) ? 0.2 : 0);
    voice = vs.sort((a, b) => rank(b) - rank(a))[0] || null;
  }
  if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
  const unlockSpeech = () => { try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch {} };
  const stopSpeak = () => { try { speechSynthesis.cancel(); } catch {} };
  function speak(t) {
    if (!('speechSynthesis' in window) || !t) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(t); if (voice) u.voice = voice; u.rate = 1.02;
    speechSynthesis.speak(u);
  }

  // ---------- screens: paint ----------
  function paintHome() {
    $('chip').hidden = !(latest && latest.id > seen());
  }
  function paintReply() {
    $('said').textContent = heard ? 'You said: ' + heard : '';
    const t = latest ? latest.text : 'Nothing yet. Tap the mic and say something.';
    const a = $('answer'); a.textContent = t; a.classList.toggle('long', t.length > 150);
    $('answer').parentElement.parentElement.scrollTop = 0;
    markSeen();
  }
  function paintSettings() {
    $('soundBtn').textContent = soundOn() ? 'On' : 'Off'; $('soundBtn').setAttribute('aria-pressed', soundOn());
    const on = 'Notification' in window && Notification.permission === 'granted';
    $('buzzBtn').textContent = on ? 'On' : 'Turn on';
  }
  function setTalk(phase) {
    const t = $('talk'); t.dataset.phase = phase;
    $('talkHead').textContent = phase === 'listen' ? "I'm listening." : 'One sec.';
    $('talkSub').textContent = phase === 'listen' ? 'Tap again to send' : 'Plate is on it';
    $('talkOrb').setAttribute('aria-label', phase === 'listen' ? 'Tap to send' : 'Working');
    $('cancelTalk').style.visibility = phase === 'listen' ? 'visible' : 'hidden';
  }

  // ---------- messages ----------
  function draw(msgs, mine) {
    let got = false;
    for (const m of msgs || []) {
      if (m.id <= last) continue;
      last = m.id;
      if (m.role === 'user') { heard = String(m.text || '').replace(/^\[photo\]\s*/, '').trim() || (String(m.text || '').startsWith('[photo]') ? 'a photo' : ''); continue; }
      latest = { id: m.id, text: m.text }; got = true;
    }
    if (!got) return;
    if (mine) { show('reply'); if (soundOn()) speak(latest.text); }
    else if (screen === 'reply') paintReply();
    else if (screen === 'home') paintHome();
  }
  async function refresh() {
    if (busy || !ls.get(PASS)) return;
    try {
      const msgs = (await api('/messages?after=' + last)).messages;
      const firstRun = last === 0 && !ls.get(SEEN);
      draw(msgs, false);
      if (firstRun && latest) ls.set(SEEN, String(latest.id));
      if (screen === 'home') paintHome();
    } catch { /* offline: stay quiet */ }
  }

  async function submit(body, from) {
    if (busy) return;
    busy = true; origin = from; unlockSpeech(); stopSpeak();
    setTalk('think'); show('talk');
    try {
      const r = await api('/message', { method: 'POST', body: JSON.stringify(body) });
      busy = false; draw(r.messages, true);
      if (screen === 'talk') show('home');
      if (from === 'type') $('text').value = '';
      if (from === 'photo') clearPhoto();
    } catch (err) {
      busy = false; if (screen !== 'setup') show(from);
      toast(err.status === 400 ? 'That one did not go through. Try again.' : 'Did not send. Check your connection and try again.');
    }
  }

  // ---------- type ----------
  function sendTyped() { const t = $('text').value.trim(); if (t) submit({ text: t }, 'type'); }
  $('sendText').onclick = sendTyped;
  $('text').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !isTouch()) { e.preventDefault(); sendTyped(); }
    else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); sendTyped(); }
  });
  $('typeHint').textContent = isTouch() ? '' : 'Return sends. Shift + Return for a new line.';

  // ---------- photo ----------
  const toB64 = (blob) => new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(String(f.result).split(',')[1] || ''); f.onerror = () => rej(new Error('read failed')); f.readAsDataURL(blob); });
  async function shrink(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('That image would not open.')); img.src = url; });
      let max = 1280, q = 0.82;
      for (let i = 0; i < 5; i++) {
        const sc = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * sc)); c.height = Math.max(1, Math.round(img.naturalHeight * sc));
        const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
        const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', q));
        const data = blob ? await toB64(blob) : '';
        if (data && data.length < 2800000) return { mime: 'image/jpeg', data };
        max = Math.round(max * 0.75); q = Math.max(0.5, q - 0.08);
      }
      throw new Error('That photo is too big.');
    } finally { URL.revokeObjectURL(url); }
  }
  function clearPhoto() {
    photoData = null; if (photoUrl) { URL.revokeObjectURL(photoUrl); photoUrl = ''; }
    $('preview').style.display = 'none'; $('preview').style.backgroundImage = '';
    $('picker').style.display = 'flex'; $('photoNote').style.display = 'none'; $('photoNote').value = '';
    $('changePhoto').style.visibility = 'hidden'; $('sendPhoto').disabled = true; $('sendPhoto').style.opacity = '.4'; $('file').value = '';
  }
  async function openPhoto(file) {
    if (!file || !/^image\//.test(file.type || 'image/')) { toast('That is not a picture.'); return; }
    show('photo'); clearPhoto();
    try {
      photoData = await shrink(file);
      photoUrl = URL.createObjectURL(file);
      $('preview').style.backgroundImage = 'url("' + photoUrl + '")';
      $('preview').style.display = 'block'; $('picker').style.display = 'none';
      $('photoNote').style.display = 'block'; $('changePhoto').style.visibility = 'visible';
      $('sendPhoto').disabled = false; $('sendPhoto').style.opacity = '1';
      if (!isTouch()) $('photoNote').focus();
    } catch (e) { clearPhoto(); toast(e.message || 'Could not use that photo.'); }
  }
  $('picker').onclick = () => $('file').click();
  $('changePhoto').onclick = () => $('file').click();
  $('file').onchange = (e) => { const f = e.target.files && e.target.files[0]; if (f) openPhoto(f); };
  $('sendPhoto').onclick = () => { if (photoData) submit({ text: $('photoNote').value.trim(), image: photoData }, 'photo'); };
  $('photoNote').addEventListener('keydown', (e) => { if (e.key === 'Enter' && photoData) { e.preventDefault(); $('sendPhoto').click(); } });

  // Mac: paste or drop a screenshot
  document.addEventListener('paste', (e) => {
    if (screen === 'setup' || busy) return;
    const items = (e.clipboardData && e.clipboardData.items) || [];
    for (const it of items) if (it.kind === 'file' && /^image\//.test(it.type)) { e.preventDefault(); openPhoto(it.getAsFile()); return; }
  });
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  document.addEventListener('dragenter', (e) => { if (!hasFiles(e) || screen === 'setup') return; dragDepth++; document.body.classList.add('dragging'); });
  document.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) document.body.classList.remove('dragging'); });
  document.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  document.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return; e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging');
    if (screen === 'setup' || busy) return;
    const f = Array.from(e.dataTransfer.files).find((x) => /^image\//.test(x.type)); if (f) openPhoto(f); else toast('Drop a picture.');
  });

  // ---------- voice: tap to start, tap again to send ----------
  const pickType = () => ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
  function endStream() { if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; } }
  async function toggleTalk() {
    if (busy && !rec) return;
    if (rec) { clearTimeout(recTimer); unlockSpeech(); rec.stop(); return; }
    if (!navigator.mediaDevices || !window.MediaRecorder) { toast('This browser cannot record. Use Type instead.'); return; }
    stopSpeak(); const from = screen === 'reply' ? 'reply' : 'home'; origin = from;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch { toast('Mic is blocked. Allow the microphone for Plate in Settings.'); return; }
    const type = pickType(); chunks = []; cancelled = false;
    rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      endStream();
      const mime = (rec && rec.mimeType) || type || 'audio/mp4'; rec = null;
      if (cancelled) { show(origin); return; }
      const blob = new Blob(chunks, { type: mime });
      if (blob.size < 2000) { show(origin); toast('Too short. Tap, then say it.'); return; }
      busy = true; setTalk('think');
      try {
        const r = await fetch(cfg.api + '/voice', { method: 'POST', headers: { authorization: 'Bearer ' + ls.get(PASS), 'content-type': mime.split(';')[0] }, body: blob });
        if (r.status === 403) { ls.set(PASS, ''); busy = false; show('setup'); return; }
        if (r.status === 503) { busy = false; show(origin); toast('Voice is not set up on the server yet.'); return; }
        if (r.status === 422) { busy = false; show(origin); toast('I heard nothing. Try again.'); return; }
        if (!r.ok) { busy = false; show(origin); toast('Voice failed (' + r.status + '). Try again or type it.'); return; }
        const j = await r.json(); busy = false; draw(j.messages, true);
        if (screen === 'talk') show('home');
      } catch { busy = false; show(origin); toast('Voice failed. Check your connection.'); }
    };
    rec.start(); setTalk('listen'); show('talk');
    recTimer = setTimeout(() => { if (rec) rec.stop(); }, 240000);
  }
  $('cancelTalk').onclick = () => { if (rec) { cancelled = true; clearTimeout(recTimer); rec.stop(); } else show(origin); };

  // ---------- buzz ----------
  const b64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0));
  async function enableBuzz() {
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) { toast('Add Plate to your Home Screen first, then open it from there.'); return; }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { toast('Buzz is blocked. Allow notifications for Plate in Settings.'); return; }
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(cfg.vapidPublicKey) }));
      await api('/subscribe', { method: 'POST', body: JSON.stringify({ subscription: sub.toJSON() }) });
      await api('/test-push', { method: 'POST', body: '{}' });
      paintSettings(); toast('Buzz is on. A test should land in a few seconds.');
    } catch (err) { toast('Buzz failed: ' + err.message); }
  }

  // ---------- wiring ----------
  $('orb').onclick = toggleTalk; $('talkOrb').onclick = () => { if (rec) toggleTalk(); };
  $('rMic').onclick = toggleTalk;
  $('goType').onclick = () => show('type'); $('rType').onclick = () => show('type');
  $('goPhoto').onclick = () => { clearPhoto(); show('photo'); }; $('rPhoto').onclick = () => { clearPhoto(); show('photo'); };
  $('closeReply').onclick = () => { stopSpeak(); show('home'); };
  $('closeType').onclick = () => show('home'); $('closePhoto').onclick = () => show('home'); $('closeSettings').onclick = () => show('home');
  $('gear').onclick = () => show('settings');
  $('chip').onclick = () => show('reply');
  $('play').onclick = () => { unlockSpeech(); if (speechSynthesis.speaking) stopSpeak(); else if (latest) speak(latest.text); };
  $('soundBtn').onclick = () => { ls.set(SOUND, soundOn() ? '0' : '1'); if (!soundOn()) stopSpeak(); paintSettings(); };
  $('buzzBtn').onclick = enableBuzz;
  $('passBtn').onclick = () => { ls.set(PASS, ''); show('setup'); };
  $('setupForm').onsubmit = (e) => { e.preventDefault(); const v = $('pass').value.trim(); if (v) { ls.set(PASS, v); $('pass').value = ''; show('home'); start(); } };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && ['reply', 'type', 'photo', 'settings'].includes(screen)) { stopSpeak(); show('home'); }
    if (e.key === ' ' && screen === 'home' && !e.target.closest('button,input,textarea')) { e.preventDefault(); toggleTalk(); }
  });

  async function start() {
    if (started) { refresh(); return; }
    started = true;
    if ('serviceWorker' in navigator) { try { await navigator.serviceWorker.register('sw.js'); } catch {} }
    await refresh();
    setInterval(() => { if (!document.hidden) refresh(); }, 5000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  }

  if (ls.get(PASS)) { show('home'); start(); } else show('setup');
})();
