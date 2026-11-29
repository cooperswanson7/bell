(() => {
  const cfg = window.BELL_CONFIG;
  const $ = (id) => document.getElementById(id);
  const KEY = 'bell.pass';
  const get = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
  const set = (v) => { try { localStorage.setItem(KEY, v); } catch {} };
  const app = $('app');
  let last = 0, first = true, busy = false, replyFromMe = false, latest = '', heardText = '';

  // ---------- sound ----------
  const soundOn = () => { try { return localStorage.getItem('plate.sound') !== '0'; } catch { return true; } };
  function paintSound() { $('sound').textContent = soundOn() ? 'Sound on' : 'Sound off'; $('sound').setAttribute('aria-pressed', soundOn()); }
  $('sound').onclick = () => { try { localStorage.setItem('plate.sound', soundOn() ? '0' : '1'); } catch {} if (!soundOn()) stopSpeak(); paintSound(); };
  paintSound();
  let voice = null;
  function pickVoice() {
    if (!('speechSynthesis' in window)) return;
    const vs = speechSynthesis.getVoices().filter((v) => /^en/i.test(v.lang));
    const rank = (v) => (/premium|enhanced|siri/i.test(v.name) ? 3 : 0) + (/samantha|ava|allison|zoe|evan|nicky|aaron|serena|daniel/i.test(v.name) ? 1 : 0) + (v.localService ? 0.5 : 0) + (/en-US/i.test(v.lang) ? 0.2 : 0);
    voice = vs.sort((a, b) => rank(b) - rank(a))[0] || null;
  }
  if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
  function unlockSpeech() { try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch {} }
  function stopSpeak() { try { speechSynthesis.cancel(); } catch {} $('pill').classList.remove('speaking'); }
  function speak(t) {
    if (!('speechSynthesis' in window) || !t) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(t);
    if (voice) u.voice = voice;
    u.rate = 1.02;
    u.onstart = () => $('pill').classList.add('speaking');
    u.onend = u.onerror = () => $('pill').classList.remove('speaking');
    speechSynthesis.speak(u);
  }

  // ---------- helpers ----------
  const note = (t) => { $('note').textContent = t || ''; };
  const setPhase = (p) => { app.className = p; $('label').textContent = p === 'listening' ? 'Tap to send' : p === 'thinking' ? 'Sending' : 'Tap to talk'; $('plate').setAttribute('aria-label', p === 'listening' ? 'Stop and send' : 'Tap to talk'); };
  const wave = $('wave');
  [8, 14, 22, 12, 26, 18, 9, 24, 16, 28, 12, 20, 9, 17, 23, 11, 19, 8].forEach((h, i) => { const b = document.createElement('i'); b.style.height = h + 'px'; b.style.animationDelay = (i % 6) * 0.08 + 's'; wave.appendChild(b); });
  $('date').textContent = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'America/Chicago' });

  async function api(path, opts = {}) {
    const r = await fetch(cfg.api + path, { ...opts, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + get(), ...(opts.headers || {}) } });
    if (r.status === 403) { set(''); showSetup(); throw new Error('bad passphrase'); }
    if (!r.ok) throw new Error('error ' + r.status);
    return r.json();
  }

  // ---------- your plate (open tasks) ----------
  const ymd = (d) => d.toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  function dueInfo(due) {
    if (!due) return { label: '', late: false };
    const day = String(due).slice(0, 10), today = ymd(new Date()), tomorrow = ymd(new Date(Date.now() + 864e5));
    if (day < today) return { label: 'Overdue', late: true };
    if (day === today) return { label: 'Today', late: false };
    if (day === tomorrow) return { label: 'Tomorrow', late: false };
    const d = new Date(day + 'T12:00:00');
    return { label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), late: false };
  }
  async function loadPlate() {
    try {
      const tasks = ((await api('/tasks')).tasks || []).slice().sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999')));
      const list = $('list'); list.textContent = '';
      if (!tasks.length) { $('next').textContent = 'Nothing open. Enjoy it.'; $('nl').textContent = 'On your plate'; return; }
      $('nl').textContent = 'Next on your plate';
      $('next').textContent = tasks[0].title;
      tasks.slice(1, 4).forEach((t) => {
        const row = document.createElement('div'); row.className = 'row';
        const s = document.createElement('span'); s.className = 't'; s.textContent = t.title;
        const d = dueInfo(t.due), chip = document.createElement('span'); chip.className = 'due' + (d.late ? ' late' : ''); chip.textContent = d.label;
        row.appendChild(s); if (d.label) row.appendChild(chip); list.appendChild(row);
      });
    } catch { /* keep whatever is showing */ }
  }

  // ---------- reply pill ----------
  const firstSentence = (t) => { const m = t.match(/^[^.!?\n]{4,110}[.!?]?/); return (m ? m[0] : t.slice(0, 110)).trim(); };
  const dur = (t) => { const s = Math.max(2, Math.round(t.split(/\s+/).length / 2.6)); return '0:' + String(s).padStart(2, '0'); };
  let wordsOpen = false;
  function showReply(text) {
    latest = text;
    $('hint').style.display = 'none';
    $('pill').style.display = 'flex';
    $('dur').textContent = dur(text);
    paintWords();
  }
  function paintWords() {
    const cap = $('cap'), heard = $('heard');
    cap.style.display = 'block';
    cap.textContent = wordsOpen ? latest : firstSentence(latest);
    heard.style.display = wordsOpen && heardText ? 'block' : 'none';
    heard.textContent = heardText ? 'You said: ' + heardText : '';
    $('words').textContent = wordsOpen ? 'Hide words' : 'Words';
  }
  $('words').onclick = () => { wordsOpen = !wordsOpen; paintWords(); };
  $('play').onclick = () => { unlockSpeech(); if ($('pill').classList.contains('speaking')) stopSpeak(); else speak(latest); };

  function draw(msgs) {
    for (const m of msgs) {
      if (m.id <= last) continue;
      last = m.id;
      if (m.role === 'user') { heardText = m.text; continue; }
      const mine = replyFromMe; replyFromMe = false;
      wordsOpen = false;
      showReply(m.text);
      if (mine && soundOn()) speak(m.text);
    }
    first = false;
  }
  async function refresh() {
    try { draw((await api('/messages?after=' + last)).messages); }
    catch { /* offline: stay quiet */ }
  }

  // ---------- setup ----------
  function showSetup() { $('setup').style.display = 'flex'; ['board', 'reply', 'stage', 'typeToggle', 'typebar'].forEach((i) => ($(i).style.display = 'none')); }
  function hideSetup() { $('setup').style.display = 'none'; $('board').style.display = ''; $('reply').style.display = 'flex'; $('stage').style.display = 'flex'; $('typeToggle').style.display = ''; }
  $('save').onclick = () => { const v = $('pass').value.trim(); if (v) { set(v); hideSetup(); start(); } };

  // ---------- typing ----------
  $('typeToggle').onclick = () => { const b = $('typebar'); const open = b.style.display === 'flex'; b.style.display = open ? 'none' : 'flex'; $('typeToggle').textContent = open ? 'Type instead' : 'Hide keyboard'; if (!open) $('text').focus(); };
  $('typebar').onsubmit = async (e) => {
    e.preventDefault();
    const t = $('text').value.trim(); if (!t || busy) return;
    $('text').value = ''; unlockSpeech(); busy = true; replyFromMe = true; setPhase('thinking');
    try { draw((await api('/message', { method: 'POST', body: JSON.stringify({ text: t }) })).messages); note(''); }
    catch (err) { note('Did not send: ' + err.message); }
    busy = false; setPhase('idle');
  };

  // ---------- voice: tap the plate to start, tap again to stop and send ----------
  let rec = null, chunks = [], recTimer = null;
  const pickType = () => ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
  async function onPlate() {
    if (busy) return;
    if (rec) { clearTimeout(recTimer); unlockSpeech(); rec.stop(); return; }
    if (!navigator.mediaDevices || !window.MediaRecorder) { note('This browser cannot record. Use Type instead.'); return; }
    stopSpeak();
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch { note('Mic is blocked. Allow the microphone for Plate in Settings.'); return; }
    const type = pickType(); chunks = [];
    rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const mime = (rec && rec.mimeType) || type || 'audio/mp4';
      rec = null;
      const blob = new Blob(chunks, { type: mime });
      if (blob.size < 2000) { setPhase('idle'); note('Too short. Tap, then say it.'); return; }
      busy = true; replyFromMe = true; setPhase('thinking'); note('');
      try {
        const r = await fetch(cfg.api + '/voice', { method: 'POST', headers: { authorization: 'Bearer ' + get(), 'content-type': mime.split(';')[0] }, body: blob });
        if (r.status === 503) note('Voice is not set up on the server yet.');
        else if (r.status === 422) note('I heard nothing. Try again.');
        else if (!r.ok) note('Voice failed (' + r.status + '). Try again or type it.');
        else draw((await r.json()).messages);
      } catch { note('Voice failed. Check your connection.'); }
      busy = false; replyFromMe = false; setPhase('idle');
    };
    rec.start(); setPhase('listening'); note('');
    recTimer = setTimeout(() => { if (rec) rec.stop(); }, 240000);
  }
  $('plate').onclick = onPlate;

  // ---------- push ----------
  const b64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0));
  async function enableBuzz() {
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) { note('Add Plate to your Home Screen first (Share, then Add to Home Screen), then open it from there.'); return; }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { note('Buzz is blocked. Allow notifications for Plate in Settings.'); return; }
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(cfg.vapidPublicKey) }));
      await api('/subscribe', { method: 'POST', body: JSON.stringify({ subscription: sub.toJSON() }) });
      await api('/test-push', { method: 'POST', body: '{}' });
      $('buzz').hidden = true; note('Buzz is on. A test should land in a few seconds.');
    } catch (err) { note('Buzz failed: ' + err.message); }
  }
  $('buzz').onclick = enableBuzz;

  async function start() {
    if ('serviceWorker' in navigator) { try { await navigator.serviceWorker.register('sw.js'); } catch {} }
    if ('Notification' in window && Notification.permission !== 'granted') $('buzz').hidden = false;
    loadPlate(); await refresh();
    setInterval(() => { if (!document.hidden) refresh(); }, 5000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { refresh(); loadPlate(); } });
  }

  if (get()) { hideSetup(); start(); } else showSetup();
})();
