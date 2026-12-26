(() => {
  const VERSION = '14';   // bump together with app.js?v= in index.html, or open apps will not reload
  const cfg = window.BELL_CONFIG;   // the same public address and push key the older app uses
  const $ = (id) => document.getElementById(id);
  const show = (id) => ['install', 'setup', 'home'].forEach((s) => { $(s).hidden = s !== id; });
  const b64 = (s) => Uint8Array.from(atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const installed = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const iPhone = /iPhone|iPad|iPod/.test(navigator.userAgent);

  // Buzzes are Bernard talking: they sit in the chat, so "done" or "push it to Monday" answers them.
  const DAY = 86400000;
  let buzzes = [];
  async function paint() {
    const cache = await caches.open('farm-buzzes');
    const hit = await cache.match('./buzzes.json');
    const items = hit ? await hit.json() : [];
    buzzes = items.filter((i) => Date.now() - i.at < DAY).sort((a, b) => a.at - b.at);
    if (!$('home').hidden && !sending) chat();
  }

  // No passphrase. Signing up only puts this device on a waiting list; nothing is sent to it until it is approved.
  async function join() {
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications were not allowed. Turn them on for Farm in Settings.');
    await navigator.serviceWorker.register('sw.js');
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(cfg.vapidPublicKey) }));
    const r = await fetch(cfg.api.replace(/\/bell$/, '/farm-join'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subscription: sub.toJSON() }) });
    if (!r.ok) throw new Error('Could not sign this phone up. Try again in a minute.');
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sub.endpoint)));
    localStorage.setItem('farm-tag', [...hash.slice(0, 2)].map((n) => n.toString(16).padStart(2, '0')).join('').toUpperCase());
  }

  // The box. Its key is made from this device's push address, which only this device and the sender know,
  // so a device approved for buzzes can be approved for the box without typing anything.
  let key = '';
  const talk = async (body) => (await fetch(cfg.api.replace(/\/bell$/, '/farm-box'), { method: 'POST', headers: { 'content-type': 'application/json', 'x-farm-key': key }, body: JSON.stringify(body) })).json();
  async function box() {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && (await reg.pushManager.getSubscription());
    if (!sub) return;
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sub.endpoint)));
    key = [...hash].map((n) => n.toString(16).padStart(2, '0')).join('');
    const me = await talk({ hello: true });
    const first = $('box').hidden && $('rec').hidden;
    $('box').hidden = !me.approved || !$('rec').hidden; $('waiting').hidden = me.approved === true;
    $('mic').hidden = !(me.voice === true && navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
    $('openTalk').hidden = !(me.approved && !$('mic').hidden && window.speechSynthesis && window.AudioContext);
    if (first) bottom();   // a hidden chat cannot scroll, so it opened on its oldest line
    $('practice').hidden = me.live !== false;
    if (me.approved) await todos();
  }
  // Today holds what is overdue, due today or has no day yet. Everything else waits under Later.
  const ymd = (today, n) => new Date(Date.parse(`${today}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
  const clockTime = (t) => new Date(`2000-01-01T${t}`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const when = (t, today) => {
    const time = t.time ? clockTime(t.time) : '';
    const day = !t.due || t.due === today ? '' : new Date(`${t.due}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    return [t.due && t.due < today ? `${day}, past due` : day, time].filter(Boolean).join(' at ');
  };
  let all = false, list = { tasks: [], today: '' };
  const SOON = 4;
  function row(t, today) {
    const li = document.createElement('li'), words = document.createElement('div'), title = document.createElement('b'), due = document.createElement('span'), done = document.createElement('button');
    title.textContent = t.title; due.textContent = when(t, today); due.hidden = !due.textContent;
    if (t.due && t.due < today) due.className = 'past';
    done.type = 'button'; done.className = 'tick'; done.setAttribute('aria-label', `Done: ${t.title}`); done.append(document.createElement('i'));
    done.addEventListener('mousedown', (e) => e.preventDefault());
    done.addEventListener('click', async () => {
      done.disabled = true;
      try {
        const said = (await talk({ done: t.id })).reply || '';
        await new Promise((r) => setTimeout(r, 350));   // long enough to see the circle fill
        await todos(); status(said, /^Done/.test(said));
      } catch { done.disabled = false; status('That did not go through.'); }
    });
    words.append(title, due); li.append(done, words);
    return li;
  }
  function tasksShown() {
    const { tasks, today } = list;
    const now = tasks.filter((t) => !t.due || t.due <= today), later = tasks.filter((t) => t.due && t.due > today);
    $('today').hidden = !now.length;
    $('count').textContent = now.length;
    $('tasks').replaceChildren(...now.slice(0, all ? 100 : SOON).map((t) => row(t, today)));
    $('more').hidden = now.length <= SOON; $('more').textContent = all ? 'Show less' : `${now.length - SOON} more`;
    $('openLater').hidden = false; $('openLater').textContent = later.length ? `Later ${later.length}` : 'Later';
    const groups = [['Tomorrow', (d) => d === ymd(today, 1)], ['This week', (d) => d > ymd(today, 1) && d <= ymd(today, 7)], ['After that', (d) => d > ymd(today, 7)]];
    const out = groups.flatMap(([name, has]) => {
      const mine = later.filter((t) => has(t.due));
      if (!mine.length) return [];
      const h = document.createElement('h2'), ul = document.createElement('ul');
      h.textContent = name; ul.append(...mine.map((t) => row(t, today)));
      return [h, ul];
    });
    if (!out.length) { const p = document.createElement('p'); p.id = 'none'; p.className = 'soft'; p.textContent = 'Nothing coming up.'; out.push(p); }
    $('coming').replaceChildren(...out);
  }
  async function todos() {
    const got = await talk({ list: true });
    if (!Array.isArray(got.tasks)) return;
    list = got; tasksShown();
  }
  let fade = 0;
  function status(text, undo) {
    clearTimeout(fade); $('reply').textContent = text; $('undo').hidden = !undo;
    if (undo) fade = setTimeout(() => status(''), 7000);
  }
  // How people type: "for tmrw" means due tomorrow. Only touches add and remind lines.
  const plain = (t) => (/^(add|remind|todo|task)/i.test(t) ? t.replace(/\b(tmrw|tmr|tmw|2moro|2morrow)\b/gi, 'tomorrow').replace(/\s+for\s+(today|tonight|tomorrow)$/i, ' $1') : t);
  // The conversation lives on this device only, like a text thread: a week of it stays on screen. Only the last six
  // hours go along with a line, so "move it to Monday" makes sense. A line Bernard refuses as private is never kept.
  const KEPT = 'farm-talk', QUIET = 6 * 3600000, WEEK = 7 * DAY, MOST = 100;
  let turns = [], sending = false, lost = {};   // lost: a line that got no answer, and its id
  const clips = new Map();   // recordings made since the app opened, to play back; never saved
  try {
    const kept = JSON.parse(localStorage.getItem(KEPT) || '{}');
    if (Array.isArray(kept.turns)) turns = kept.turns.map((t) => ({ ...t, at: t.at || kept.at || 0 }));
  } catch { /* a broken copy is the same as none */ }
  const settle = () => { turns = turns.filter((t) => Date.now() - t.at < WEEK); };
  const keep = () => { try { localStorage.setItem(KEPT, JSON.stringify({ at: Date.now(), turns })); } catch { /* full or blocked: it lasts until the app closes */ } };
  const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const bars = (levels) => levels.map((v) => { const i = document.createElement('i'); i.style.height = `${Math.round(3 + v * 21)}px`; return i; });
  const player = new Audio();
  function voice(memo) {
    const box = document.createElement('span'); box.className = 'memo';
    const clip = clips.get(memo.id), wave = document.createElement('span'), length = document.createElement('em');
    wave.className = 'wave'; wave.append(...bars(memo.levels || [])); length.textContent = mmss(memo.secs);
    if (clip) {
      const play = document.createElement('button'); play.type = 'button'; play.setAttribute('aria-label', 'Play voice memo'); play.textContent = '▶';
      play.addEventListener('click', () => {
        if (!player.paused && player.src === clip) return player.pause();
        player.src = clip; player.play().catch(() => {});
      });
      box.append(play);
    }
    box.append(wave, length);
    return box;
  }
  const bubble = (who, text, link, memo) => {
    const p = document.createElement('div');
    p.className = `b ${who}`;
    if (memo) {
      p.append(voice(memo));
      if (text) { const w = document.createElement('span'); w.className = 'words'; w.textContent = text; p.append(w); }
    } else p.textContent = text;
    if (link && String(link.href).startsWith('https://calendar.google.com/')) {
      const a = document.createElement('a'); a.href = link.href; a.target = '_blank'; a.rel = 'noopener'; a.textContent = link.label; p.append(a);
    }
    return p;
  };
  const stamp = (ms) => {
    const p = document.createElement('p'), b = document.createElement('b'), d = new Date(ms);
    const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / DAY);
    p.className = 'stamp';
    b.textContent = days === 0 ? 'Today' : days === 1 ? 'Yesterday' : d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
    p.append(b, ` ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`);
    return p;
  };
  // Only a nudge about something they have to do reads as a text from Bernard. Summaries, calendar and mail buzzes
  // stay in the notification; today's list is already on screen.
  const NUDGE = ['at', 'soon', 'late'];
  // turns and buzzes in the order they happened
  const thread = () => [...turns.map((t) => ({ at: t.at, t })), ...buzzes.map((b) => ({ at: b.at, b }))].sort((a, b) => a.at - b.at);
  const bottom = () => { $('talk').scrollTop = $('talk').scrollHeight; };
  let seen = null;   // what is already on screen does not animate again
  function chat(waiting) {
    settle();
    const items = [];
    for (const { at, t, b } of thread()) {
      if (b) { if (NUDGE.includes(b.kind)) items.push({ at, who: 'bernard', text: b.body, id: `z${b.at}` }); continue; }
      items.push({ at, who: 'me', text: t.me, memo: t.memo, id: `m${at}` });
      if (t.bernard) items.push({ at, who: 'bernard', text: t.bernard, link: t.link, id: `b${at}` });
    }
    if (waiting) {
      items.push({ at: Date.now(), who: 'me', text: waiting.text, memo: waiting.memo, id: `w${waiting.at}` });
      items.push({ at: Date.now(), who: 'bernard', dots: true, id: 'dots' });
    }
    const now = new Set(items.map((i) => i.id)), rows = [];
    // a line that was on screen while it was being sent is not new once it is answered
    const flew = seen && [...seen].some((id) => id[0] === 'w');
    const lastMine = items.map((i) => i.who).lastIndexOf('me');
    items.forEach((i, n) => {
      if (!n || i.at - items[n - 1].at > 15 * 60000) rows.push(stamp(i.at));
      let p;
      if (i.dots) { p = bubble('bernard', ''); p.classList.add('dots'); p.setAttribute('aria-label', 'Bernard is typing'); p.append(...[0, 1, 2].map(() => document.createElement('i'))); }
      else p = bubble(i.who, i.text, i.link, i.memo);
      const next = items[n + 1];
      if (!next || next.who !== i.who) p.classList.add('tail');
      if (seen && !seen.has(i.id) && !(flew && !waiting && i.id[0] === 'm')) p.classList.add('in');
      rows.push(p);
      if (n === lastMine && !waiting) { const d = document.createElement('p'); d.className = 'delivered'; d.textContent = 'Delivered'; rows.push(d); }
    });
    seen = now;
    $('talk').replaceChildren(...rows);
    $('fresh').hidden = !turns.length || !!waiting;
    bottom();
  }
  // What Bernard is told was said: the last turns, with recent buzzes in their place so "that" can mean one.
  const BUZZED = '(Your phone buzzed them.)';
  const context = () => thread().filter((x) => Date.now() - x.at < QUIET)
    .map(({ t, b }) => (b ? { me: BUZZED, bernard: b.body } : { me: t.me, bernard: t.words ?? t.bernard, did: t.did })).slice(-8);
  $('fresh').addEventListener('click', () => { turns = []; localStorage.removeItem(KEPT); status(''); $('later').hidden = true; chat(); });

  // One line to Bernard, typed or spoken. His answer, or false when there was none.
  async function say(text, id, memo) {
    const at = Date.now();
    sending = true; status(''); chat({ text, memo, at });
    let ok = false;
    try {
      const r = await talk({ text: memo ? text : plain(text), line: id, turns: context(), ...(memo ? { memo: true } : {}) });
      if (!r.reply) throw new Error(r.error);
      ok = r.reply;
      if (r.private) status(r.reply);
      else { turns = [...turns, { at, me: text, bernard: r.reply, words: r.words, did: r.did, link: r.link, memo }].slice(-MOST); keep(); }
    } catch { ok = false; }
    sending = false; chat(); todos().catch(() => {});
    return ok;
  }

  // the box grows with what is typed, and the send arrow appears once there is something to send
  function fit() {
    const line = $('line');
    line.style.height = '34px'; if (line.value) line.style.height = `${Math.min(line.scrollHeight, 122)}px`;
    line.parentElement.classList.toggle('has', !!line.value.trim());
    bottom();
  }
  $('line').addEventListener('input', fit);
  $('line').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('box').requestSubmit(); } });
  $('box').querySelector('.send').addEventListener('mousedown', (e) => e.preventDefault());   // the keyboard stays up
  $('box').addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = $('line').value.trim();
    if (!text || sending) return;
    const id = lost.text === text ? lost.id : crypto.randomUUID();   // the same words sent again are not done twice
    $('line').value = ''; fit();
    if (await say(text, id)) { lost = {}; return; }
    lost = { text, id };
    status('That did not go through. Your words are back in the box.');
    $('line').value = $('line').value ? `${text} ${$('line').value}` : text; fit();
  });

  // A voice memo: tap the mic, talk as long as you like, tap the arrow. It is typed out (Groq), then sent like a text.
  // The recording is held until its words are safely with Bernard, so a lost signal never loses a ramble.
  const LONGEST = 600, LIVE = 46;
  let take = null;   // { rec, parts, secs, levels, since, clip, words }
  const elapsed = () => take.secs + (take.since ? (Date.now() - take.since) / 1000 : 0);
  function panel(open) { $('rec').hidden = !open; $('box').hidden = open; if (!open && !take?.busy) $('clock').textContent = '0:00'; }
  function meter() {
    if (!take?.since) return;
    let v = 0;
    if (take.ear) { const a = new Uint8Array(take.ear.fftSize); take.ear.getByteTimeDomainData(a); v = Math.min(1, Math.max(...a.map((x) => Math.abs(x - 128))) / 60); }
    take.levels.push(v);
    $('live').replaceChildren(...bars(take.levels.slice(-LIVE)));
    $('clock').textContent = mmss(elapsed());
    if (elapsed() >= LONGEST) halt();
  }
  function release() {
    clearInterval(take.timer); take.stream.getTracks().forEach((t) => t.stop());
    take.audio?.close().catch(() => {}); take.lock?.release().catch(() => {});
  }
  // stops the microphone and keeps what was said
  function halt() {
    if (!take?.since) return take?.stopped;
    take.secs = elapsed(); take.since = 0; $('dot').className = 'still';
    take.rec.stop(); release();
    return take.stopped;
  }
  async function record() {
    if (take || sending) return;
    $('line').blur(); status('');
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { status('The microphone is off for Farm. Allow it in Settings.'); return; }
    const type = ['audio/mp4', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(stream, { audioBitsPerSecond: 32000, ...(type ? { mimeType: type } : {}) });
    const parts = [];
    take = { rec, parts, stream, secs: 0, since: Date.now(), levels: [] };
    take.stopped = new Promise((done) => {
      rec.onstop = () => done(new Blob(parts, { type: (rec.mimeType || type || 'audio/mp4').split(';')[0] }));
    });
    rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    try { const audio = new AudioContext(), ear = audio.createAnalyser(); ear.fftSize = 512; audio.createMediaStreamSource(stream).connect(ear); Object.assign(take, { audio, ear }); } catch { /* no meter, still records */ }
    rec.start(1000);
    navigator.wakeLock?.request('screen').then((l) => { if (take?.since) take.lock = l; else l.release(); }).catch(() => {});
    take.timer = setInterval(meter, 100);
    $('dot').className = ''; $('clock').textContent = '0:00'; $('live').replaceChildren(); panel(true);
  }
  function discard() { if (!take) return; halt(); take = null; panel(false); status(''); }
  const hear = (clip) => fetch(cfg.api.replace(/\/bell$/, '/farm-box'), { method: 'POST', headers: { 'content-type': clip.type, 'x-farm-key': key }, body: clip }).then((r) => r.json());
  async function sendMemo() {
    if (!take || take.busy || sending) return;
    const mine = take;
    mine.busy = true;
    const clip = await halt();
    if (take !== mine) return;
    if (mine.secs < 0.6) { discard(); return; }
    const n = mine.levels.length, levels = Array.from({ length: 30 }, (_, i) => Math.round((mine.levels[Math.floor((i * n) / 30)] || 0) * 100) / 100);
    const memo = { id: mine.id ||= crypto.randomUUID(), secs: mine.secs, levels };
    if (!clips.has(memo.id)) clips.set(memo.id, URL.createObjectURL(clip));
    try {
      if (!mine.words) {
        status('Typing it out...');
        const j = await hear(clip);
        if (take !== mine) return;
        if (!j.text) { mine.busy = false; status(j.why || 'That did not go through. Your recording is still here.'); return; }
        mine.words = j.text; mine.left = j.left || 0;
      }
      panel(false);
      if (!(await say(mine.words, mine.id, memo))) throw new Error('lost');
      take = null; $('clock').textContent = '0:00';
      if (mine.left) status('I left out a part that looked private.');
    } catch { mine.busy = false; panel(true); status('That did not go through. Your recording is still here.'); }
  }
  $('mic').addEventListener('click', () => record().catch(() => status('I could not start recording.')));
  $('trash').addEventListener('click', discard);
  $('recSend').addEventListener('click', sendMemo);

  // Talking with Bernard: you speak, he answers out loud, then he listens again. It is typed out like a voice memo and
  // read back in the phone's own voice, so it costs nothing extra. A pause sends what was said; so does a tap.
  const HUSH = 1500, NOBODY = 12000, LONG = 60000;
  let call = null;   // { turn, state, audio, ear, stream, rec, stopped, timer, lock, voice }
  function phase(state, words = '') {
    call.state = state; $('talking').dataset.state = state; $('said').textContent = words;
    $('phase').textContent = { off: 'Tap to talk', listening: 'Listening', thinking: 'Thinking', speaking: 'Bernard' }[state];
    $('orb').setAttribute('aria-label', { off: 'Start talking', listening: 'Send what you said', thinking: 'Bernard is thinking', speaking: 'Stop him and talk' }[state]);
    $('orb').style.transform = '';
  }
  function deaf() {
    clearInterval(call.timer);
    if (call.rec && call.rec.state !== 'inactive') call.rec.stop();
    call.stream?.getTracks().forEach((t) => t.stop()); call.stream = null;
  }
  const rest = (words) => { deaf(); phase('off', words); };
  async function listen() {
    const mine = call, turn = ++mine.turn;
    speechSynthesis.cancel(); deaf(); phase('listening');
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { if (call === mine) rest('The microphone is off for Farm. Allow it in Settings.'); return; }
    if (call !== mine || mine.turn !== turn) { stream.getTracks().forEach((t) => t.stop()); return; }
    const type = ['audio/mp4', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(stream, { audioBitsPerSecond: 32000, ...(type ? { mimeType: type } : {}) });
    const parts = [];
    Object.assign(mine, { stream, rec });
    mine.stopped = new Promise((done) => { rec.onstop = () => done(new Blob(parts, { type: (rec.mimeType || type || 'audio/mp4').split(';')[0] })); });
    rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    rec.start(500);
    const ear = mine.audio.createAnalyser(), wave = new Uint8Array(512), since = Date.now();
    ear.fftSize = 512; mine.audio.createMediaStreamSource(stream).connect(ear); mine.audio.resume().catch(() => {});
    let floor = 1, heard = 0;
    mine.timer = setInterval(() => {
      ear.getByteTimeDomainData(wave);
      const level = Math.sqrt(wave.reduce((sum, x) => sum + (x - 128) ** 2, 0) / wave.length) / 128, now = Date.now();
      floor = Math.min(level, floor + 0.0005);   // the room's own noise; it creeps up if the room gets louder
      if (level > Math.max(floor * 3, 0.02)) heard = now;
      $('orb').style.transform = `scale(${1 + Math.min(level * 2.5, 0.35)})`;
      if ((heard && now - heard > HUSH) || now - since > LONG) answer();
      else if (!heard && now - since > NOBODY) rest('I did not hear anything.');
    }, 100);
  }
  async function answer() {
    const mine = call, turn = mine.turn, current = () => call === mine && mine.turn === turn;
    if (mine.state !== 'listening' || !mine.rec) return;
    phase('thinking');
    clearInterval(mine.timer);
    const stopped = mine.stopped; deaf();
    try {
      const j = await hear(await stopped);
      if (!current()) return;
      if (!j.text) { rest(j.why || 'That did not go through.'); return; }
      const text = j.text.replace(/[.!]+$/, '');
      if (/^(bye|goodbye|stop|that'?s (all|it)|i'?m done)( bernard)?$/i.test(text)) { hangUp(); return; }
      phase('thinking', text);
      const reply = await say(text, crypto.randomUUID());
      if (!current()) return;
      if (!reply) { rest('That did not go through.'); return; }
      phase('speaking', reply);
      await aloud(reply);
      if (current()) listen();
    } catch { if (current()) rest('That did not go through.'); }
  }
  // iPhones sometimes never report that speech ended, so there is a time limit too
  const aloud = (text) => new Promise((done) => {
    const u = new SpeechSynthesisUtterance(text);
    const limit = setTimeout(done, 3000 + text.length * 100);
    u.onend = u.onerror = () => { clearTimeout(limit); done(); };
    call.voice = u;   // held, or Safari can drop it before it ends
    speechSynthesis.speak(u);
  });
  function hangUp() {
    if (!call) return;
    call.turn++; deaf(); speechSynthesis.cancel();
    call.audio.close().catch(() => {}); call.lock?.release().catch(() => {});
    call = null; $('talking').hidden = true; bottom();
  }
  $('openTalk').addEventListener('click', () => {
    if (call || take || sending) return;
    $('line').blur(); status(''); player.pause();
    call = { turn: 0, audio: new AudioContext() };
    speechSynthesis.speak(new SpeechSynthesisUtterance(' '));   // an iPhone only speaks after a tap has spoken once
    navigator.wakeLock?.request('screen').then((l) => { if (call) call.lock = l; else l.release(); }).catch(() => {});
    $('talking').hidden = false;
    listen().catch(() => call && rest('I could not start listening.'));
  });
  $('orb').addEventListener('click', () => {
    if (call?.state === 'listening') answer();
    else if (call && call.state !== 'thinking') listen().catch(() => call && rest('I could not start listening.'));
  });
  $('endTalk').addEventListener('click', hangUp);

  $('more').addEventListener('click', () => { all = !all; tasksShown(); });
  $('openLater').addEventListener('click', () => { $('line').blur(); $('later').hidden = false; });
  $('closeLater').addEventListener('click', () => { $('later').hidden = true; });
  $('undo').addEventListener('click', async () => {
    $('undo').hidden = true;
    try { status((await talk({ text: 'undo' })).reply || ''); await todos(); } catch { status('That did not go through.'); }
  });

  // The keyboard covers part of the page on an iPhone. Size the app to what is left, so the box sits on the keyboard.
  // today's list or the box appearing makes the chat shorter; keep the newest line in view
  if (window.ResizeObserver) new ResizeObserver(() => bottom()).observe($('talk'));
  const view = window.visualViewport;
  const size = () => {
    if (!view) return;
    document.documentElement.style.setProperty('--vh', `${view.height}px`);
    $('home').classList.toggle('typing-up', window.screen.height - view.height > 300 && document.activeElement === $('line'));
    window.scrollTo(0, 0); bottom();
  };
  view?.addEventListener('resize', size);
  view?.addEventListener('scroll', () => window.scrollTo(0, 0));
  $('line').addEventListener('blur', () => $('home').classList.remove('typing-up'));

  function home() {
    $('tag').textContent = localStorage.getItem('farm-tag') || ''; show('home'); paint(); chat(); box().catch(() => {});
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});   // picks up a new one; the sign-up stays
  }

  // A Home Screen app is resumed, not reloaded, so it can show an old page for days. Check each time it comes back.
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') { halt(); hangUp(); return; }   // a recording stops and waits to be sent
    try {
      const page = await (await fetch('index.html', { cache: 'no-store' })).text();
      const now = (/app\.js\?v=(\d+)/.exec(page) || [])[1];
      if (now && now !== VERSION && !$('line').value && !sending && !take && !call) { location.reload(); return; }
    } catch { return; }
    if (!$('home').hidden) { size(); paint(); if (!sending) chat(); box().catch(() => {}); }
  });

  $('on').addEventListener('click', () => {
    $('msg').textContent = 'Turning on...';
    join().then(home, (err) => { $('msg').textContent = err.message || 'Could not turn it on. Try again.'; });
  });

  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', paint);
  if (iPhone && !installed()) show('install');
  else if (!('serviceWorker' in navigator) || !('Notification' in window)) { show('setup'); $('msg').textContent = 'This browser cannot buzz. Update the phone or use Safari.'; }
  else if (localStorage.getItem('farm-tag') && Notification.permission === 'granted') home();
  else show('setup');
})();
