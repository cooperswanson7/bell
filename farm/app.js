(() => {
  const VERSION = '23';   // bump together with app.js?v= in index.html, or open apps will not reload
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

  // Voice only (their call, Dec 26). true brings the typing box back; it also shows when the phone cannot record.
  const TYPING = false;

  // The box. Its key is made from this device's push address, which only this device and the sender know,
  // so a device approved for buzzes can be approved for the box without typing anything.
  let key = '';
  const talk = async (body) => (await fetch(cfg.api.replace(/\/bell$/, '/farm-box'), { method: 'POST', headers: { 'content-type': 'application/json', 'x-farm-key': key }, body: JSON.stringify(body) })).json();
  // What the last visit found is kept, so an approved phone opens straight into the real screen.
  const KNOWN = 'farm-phone';
  function shape(me) {
    $('box').hidden = !me.approved || !$('rec').hidden; $('waiting').hidden = me.approved;
    $('mic').hidden = !(me.voice && navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
    $('box').classList.toggle('voice', !(TYPING || localStorage.getItem('farm-typing') === '1' || $('mic').hidden));
    $('photo').hidden = $('paste').hidden = !(me.approved && $('box').classList.contains('voice'));
    $('sound').hidden = !(me.approved && window.speechSynthesis);
    $('openLater').hidden = !me.approved;
  }
  async function box() {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && (await reg.pushManager.getSubscription());
    if (!sub) return;
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sub.endpoint)));
    key = [...hash].map((n) => n.toString(16).padStart(2, '0')).join('');
    const me = await talk({ hello: true });
    if (typeof me.approved !== 'boolean') return;   // no real answer: leave the screen as it is
    const first = $('box').hidden && $('rec').hidden;
    localStorage.setItem(KNOWN, JSON.stringify({ approved: me.approved, voice: me.voice === true }));
    shape({ approved: me.approved, voice: me.voice === true });
    if (first) bottom();   // a hidden chat cannot scroll, so it opened on its oldest line
    if (me.approved && photos.length) postPhotos().catch(notYet);
    $('practice').hidden = me.live !== false;
    $('copyKey').hidden = !me.approved;
    if (me.approved) await todos();
  }
  // The reminders view. Today holds what is overdue, due today or has no day yet.
  const ymd = (today, n) => new Date(Date.parse(`${today}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
  const clockTime = (t) => new Date(`2000-01-01T${t}`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const when = (t, today) => {
    const time = t.time ? clockTime(t.time) : '';
    const day = !t.due || t.due === today ? '' : new Date(`${t.due}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    return [t.due && t.due < today ? `${day}, past due` : day, time].filter(Boolean).join(' at ');
  };
  let list = { tasks: [], today: '' };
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
    const due = tasks.filter((t) => !t.due || t.due <= today).length;
    $('count').hidden = !due; $('count').textContent = due;   // how many are for today, without opening it
    $('openLater').hidden = false;
    const groups = [['Today', (d) => !d || d <= today], ['Tomorrow', (d) => d === ymd(today, 1)], ['This week', (d) => d > ymd(today, 1) && d <= ymd(today, 7)], ['After that', (d) => d > ymd(today, 7)]];
    const out = groups.flatMap(([name, has]) => {
      const mine = tasks.filter((t) => has(t.due));
      if (!mine.length) return [];
      const h = document.createElement('h2'), ul = document.createElement('ul');
      h.textContent = name; if (name === 'Today') ul.id = 'tasks'; ul.append(...mine.map((t) => row(t, today)));
      return [h, ul];
    });
    if (!out.length) { const p = document.createElement('p'); p.id = 'none'; p.className = 'soft'; p.textContent = 'No reminders.'; out.push(p); }
    // what they said matters now sits above the list, so they can see it took
    if (list.focus) {
      const p = document.createElement('p'); p.id = 'focus'; p.className = 'soft';
      p.textContent = list.focus.replace(/^(this week|right now):\s*/i, (m, w) => `${w[0].toUpperCase()}${w.slice(1).toLowerCase()}: `);
      out.unshift(p);
    }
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
  try {
    const kept = JSON.parse(localStorage.getItem(KEPT) || '{}');
    if (Array.isArray(kept.turns)) turns = kept.turns.map((t) => ({ ...t, at: t.at || kept.at || 0 }));
  } catch { /* a broken copy is the same as none */ }
  const settle = () => { turns = turns.filter((t) => Date.now() - t.at < WEEK); };
  const keep = () => { try { localStorage.setItem(KEPT, JSON.stringify({ at: Date.now(), turns })); } catch { /* full or blocked: it lasts until the app closes */ } };
  const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const bars = (levels) => levels.map((v) => { const i = document.createElement('i'); i.style.height = `${Math.round(3 + v * 21)}px`; return i; });
  const bubble = (who, text, link) => {
    const p = document.createElement('div');
    p.className = `b ${who}`;
    p.textContent = text;
    if (link && String(link.href).startsWith('https://calendar.google.com/')) {
      const a = document.createElement('a'); a.href = link.href; a.target = '_blank'; a.rel = 'noopener'; a.textContent = link.label; p.append(a);
    }
    return p;
  };
  // a new answer appears word by word
  function spell(p) {
    const words = p.firstChild;
    if (!words) return;
    p.classList.add('spell');
    words.replaceWith(...words.textContent.split(/(\s+)/).map((w, n) => { const s = document.createElement('span'); s.textContent = w; s.style.animationDelay = `${n * 30}ms`; return s; }));
  }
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
  const NUDGE = ['at', 'soon', 'late', 'missed'];
  // turns and buzzes in the order they happened
  const thread = () => [...turns.map((t) => ({ at: t.at, t })), ...buzzes.map((b) => ({ at: b.at, b }))].sort((a, b) => a.at - b.at);
  const bottom = () => { $('talk').scrollTop = $('talk').scrollHeight; };
  let seen = null;   // what is already on screen does not animate again
  function chat(waiting) {
    settle();
    const items = [];
    for (const { at, t, b } of thread()) {
      if (b) { if (NUDGE.includes(b.kind)) items.push({ at, who: 'bernard', text: b.body, id: `z${b.at}` }); continue; }
      items.push({ at, who: 'me', text: t.me, id: `m${at}` });
      if (t.bernard) items.push({ at, who: 'bernard', text: t.bernard, link: t.link, id: `b${at}` });
    }
    if (waiting) {
      items.push({ at: Date.now(), who: 'me', text: waiting.text, id: `w${waiting.at}` });
      items.push({ at: Date.now(), who: 'bernard', dots: true, id: 'dots' });
    } else if (take) items.push({ at: Date.now(), who: 'me', text: take.words.join(' ') || 'Listening...', draft: true, id: 'draft' });
    const now = new Set(items.map((i) => i.id)), rows = [];
    // a line that was on screen while it was being sent is not new once it is answered
    const flew = seen && [...seen].some((id) => id[0] === 'w');
    const lastMine = items.map((i) => i.who).lastIndexOf('me');
    items.forEach((i, n) => {
      if (!n || i.at - items[n - 1].at > 15 * 60000) rows.push(stamp(i.at));
      let p;
      if (i.dots) { p = bubble('bernard', ''); p.classList.add('dots'); p.setAttribute('aria-label', 'Bernard is typing'); p.append(...[0, 1, 2].map(() => document.createElement('i'))); }
      else p = bubble(i.who, i.text, i.link);
      if (i.draft) p.classList.add('draft');
      const next = items[n + 1];
      if (!next || next.who !== i.who) p.classList.add('tail');
      if (seen && !seen.has(i.id) && !(flew && !waiting && i.id[0] === 'm')) p.classList.add('in');
      if (seen && !seen.has(i.id) && i.who === 'bernard' && i.id[0] === 'b') spell(p);
      rows.push(p);
      if (n === lastMine && !waiting && !i.draft) { const d = document.createElement('p'); d.className = 'delivered'; d.textContent = 'Delivered'; rows.push(d); }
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
  $('fresh').addEventListener('click', () => { turns = []; localStorage.removeItem(KEPT); status(''); showList(false); chat(); });

  // One line to Bernard, typed or spoken. His answer, or false when there was none.
  async function say(text, id) {
    const at = Date.now();
    sending = true; status(''); chat({ text, at });
    // a ramble (long, or a command with more after it): Bernard reads all of it, and no plain rule guesses at it
    const memo = text.length > 300 || (/[.?!]\s+\S/.test(text) && /^(add|remind|todo|task|done|finish|move|remove|delete)\b/i.test(text));
    let ok = false;
    const idea = text.replace(IDEA, '');
    if (idea !== text && idea.trim()) {
      try {
        const no = await pile(idea.trim(), id);
        if (no) status(no); else inPile(text);
        ok = no || KEPT_IT;
        if (sound) aloud(ok);
      } catch { ok = false; }
      sending = false; chat();
      return ok;
    }
    try {
      const r = await talk({ text: memo ? text : plain(text.replace(/[.!]+$/, '')), line: id, turns: context(), ...(memo ? { memo: true } : {}) });
      if (!r.reply) throw new Error(r.error);
      ok = r.reply;
      if (sound) aloud(r.reply);
      if (r.private) status(r.reply);
      else { turns = [...turns, { at, me: text, bernard: r.reply, words: r.words, did: r.did, link: r.link }].slice(-MOST); keep(); }
    } catch { ok = false; }
    sending = false; chat(); todos().catch(() => {});
    return ok;
  }

  // Content: a thought that starts with "content idea", a copied link, or a photo joins one pile on the Mac. Nothing
  // is posted and Bernard does not answer it as a chat line.
  const IDEA = /^\s*(?:(?:new )?content idea|idea for (?:the )?content|save (?:this|that) (?:for|as) content|content\s*:)[\s:,.!-]*/i;
  const KEPT_IT = 'Saved to your content pile.';
  const inPile = (me) => { turns = [...turns, { at: Date.now(), me, bernard: KEPT_IT }].slice(-MOST); keep(); };
  async function pile(text, id) {
    const parts = text.match(/[\s\S]{1,1900}(?=\s|$)|[\s\S]{1,1900}/g);
    for (let n = 0; n < parts.length; n++) {
      const r = await talk({ text: `drop: content: ${parts[n].trim()}`, line: n ? `${id}-${n}` : id });
      if (!r.reply) throw new Error(r.error);
      if (r.private || !/^Saved/.test(r.reply)) return r.reply;   // refused, so say why
    }
    return '';
  }
  $('paste').addEventListener('click', async () => {
    if (sending) return;
    let link = '';
    try { link = (/https?:\/\/\S+/.exec(await navigator.clipboard.readText()) || [''])[0]; } catch { /* not allowed, or nothing there */ }
    if (!link) { status('Copy a link first, then press this.'); return; }
    status('Saving...');
    try {
      const no = await pile(link, crypto.randomUUID());
      if (!no) { inPile(link); chat(); }
      status(no);
    } catch { status('That did not go through. The link is still copied.'); }
  });

  // A photo is made smaller here, then waits in the cloud until the Mac collects it. One that did not get through is
  // kept on the phone and sent the next time, since the camera does not keep a copy.
  const WAITING = 'farm-photos';
  let photos = [], posting = null, picking = false;
  try { photos = JSON.parse(localStorage.getItem(WAITING)) || []; } catch { /* a broken copy is the same as none */ }
  const hold = () => { try { localStorage.setItem(WAITING, JSON.stringify(photos)); } catch { /* too big: held until the app closes */ } };
  async function shrink(file) {
    const url = URL.createObjectURL(file), img = new Image();
    try {
      img.src = url; await img.decode();
      for (const [side, q] of [[1600, 0.8], [1280, 0.7], [1000, 0.6]]) {
        const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        const data = c.toDataURL('image/jpeg', q).split(',')[1];
        if (data.length < 1400000) return data;
      }
      throw new Error('too big');
    } finally { URL.revokeObjectURL(url); }
  }
  function postPhotos() {
    posting ||= (async () => {
      while (photos.length && key) {
        const r = await (await fetch(cfg.api.replace(/\/bell$/, '/farm-photo'), { method: 'POST', headers: { 'content-type': 'application/json', 'x-farm-key': key }, body: JSON.stringify(photos[0]) })).json();
        if (!r.kept) throw new Error(r.reply || r.error);
        photos.shift(); hold(); inPile('Sent a photo'); if (!sending) chat(); status('');
      }
    })().finally(() => { posting = null; });
    return posting;
  }
  const notYet = (err) => status(/photo|Mac/i.test(err.message) ? err.message : 'That photo did not go through. I kept it and will send it next time.');
  $('photo').addEventListener('click', () => { picking = true; $('pick').click(); });
  $('pick').addEventListener('cancel', () => { picking = false; });
  $('pick').addEventListener('change', async () => {
    const file = $('pick').files[0];
    $('pick').value = ''; picking = false;
    if (!file) return;
    status('Saving the photo...');
    let photo;
    try { photo = await shrink(file); } catch { status('I could not read that photo.'); return; }
    photos.push({ id: crypto.randomUUID(), photo }); hold();
    postPhotos().catch(notYet);
  });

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

  // Voice: tap the mic and talk. At each pause the last stretch is typed out (Groq), so the words build up on screen;
  // the send arrow sends them. Nothing recorded is dropped until the words are safely with Bernard.
  const LONGEST = 600, LIVE = 46, PAUSE = 800, STRETCH = 20000;
  // farm-box takes 60 pieces an hour; near that, stop cutting and let the rest be typed out on send
  const PIECES = 45;
  let pieces = [];
  let take = null;   // { words, waiting, rec, stream, secs, since, levels, heard, began, typing }
  const elapsed = () => take.secs + (take.since ? (Date.now() - take.since) / 1000 : 0);
  function panel(open) { $('rec').hidden = !open; $('box').hidden = open; if (!open && !take?.busy) $('clock').textContent = '0:00'; }
  const hear = (clip) => fetch(cfg.api.replace(/\/bell$/, '/farm-box'), { method: 'POST', headers: { 'content-type': clip.type, 'x-farm-key': key }, body: clip }).then((r) => r.json());
  // one stretch of talking, as its own file
  function stretch(mine) {
    const type = ['audio/mp4', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(mine.stream, { audioBitsPerSecond: 32000, ...(type ? { mimeType: type } : {}) });
    const parts = [], piece = { rec, heard: 0, began: Date.now() };
    piece.stopped = new Promise((done) => {
      rec.onstop = () => done(new Blob(parts, { type: (rec.mimeType || type || 'audio/mp4').split(';')[0] }));
    });
    rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    rec.start(500);
    mine.piece = piece;
  }
  function close(mine) {
    const piece = mine.piece;
    if (!piece) return;
    mine.piece = null;
    if (piece.rec.state !== 'inactive') piece.rec.stop();
    mine.waiting.push({ clip: piece.stopped, heard: !!piece.heard });
  }
  // types out what is waiting, in order. False when something could not be typed yet (it stays waiting).
  function typeOut(mine) {
    mine.typing = (mine.typing || Promise.resolve()).then(async () => {
      while (take === mine && mine.waiting.length) {
        const next = mine.waiting[0], clip = await next.clip;
        // a silent tail after words is not worth sending
        if (clip.size && (next.heard || !mine.words.length)) {
          let j;
          try { pieces.push(Date.now()); j = await hear(clip); } catch { return false; }
          if (take !== mine) return false;
          if (j.text) { mine.words.push(j.text); if (j.left) mine.left = true; chat(); }
          else if (/private/i.test(j.why || '')) mine.left = true;
          else if (!/did not catch/i.test(j.why || '')) { status(j.why || 'That did not go through. Your recording is still here.'); return false; }
          else mine.why = j.why;
        }
        mine.waiting.shift();
      }
      return true;
    }).catch(() => false);
    return mine.typing;
  }
  function meter() {
    const mine = take;
    if (!mine?.since) return;
    let v = 0;
    if (mine.ear) { const a = new Uint8Array(mine.ear.fftSize); mine.ear.getByteTimeDomainData(a); v = Math.min(1, Math.max(...a.map((x) => Math.abs(x - 128))) / 60); }
    mine.levels.push(v);
    $('live').replaceChildren(...bars(mine.levels.slice(-LIVE)));
    $('clock').textContent = mmss(elapsed());
    mine.floor = Math.min(v, mine.floor + 0.002);   // the room's own noise; it creeps up if the room gets louder
    const piece = mine.piece, now = Date.now();
    if (v > Math.max(mine.floor * 3, 0.06)) piece.heard = now;
    pieces = pieces.filter((t) => now - t < 3600000);
    if (piece.heard && pieces.length < PIECES && (now - piece.heard > PAUSE || now - piece.began > STRETCH)) { close(mine); stretch(mine); typeOut(mine); }
    if (elapsed() >= LONGEST) halt();
  }
  function release() {
    clearInterval(take.timer); take.stream.getTracks().forEach((t) => t.stop());
    take.audio?.close().catch(() => {}); take.lock?.release().catch(() => {});
  }
  // stops the microphone and keeps what was said
  function halt() {
    if (!take?.since) return;
    take.secs = elapsed(); take.since = 0; $('dot').className = 'still';
    close(take); release(); typeOut(take);
  }
  async function record() {
    if (take || sending) return;
    $('line').blur(); status(''); window.speechSynthesis?.cancel();
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { status('The microphone is off for Farm. Allow it in Settings.'); return; }
    take = { words: [], waiting: [], stream, secs: 0, since: Date.now(), levels: [], floor: 1 };
    try { const audio = new AudioContext(), ear = audio.createAnalyser(); ear.fftSize = 512; audio.createMediaStreamSource(stream).connect(ear); audio.resume().catch(() => {}); Object.assign(take, { audio, ear }); } catch { /* no meter: it is all typed out on send */ }
    stretch(take);
    navigator.wakeLock?.request('screen').then((l) => { if (take?.since) take.lock = l; else l.release(); }).catch(() => {});
    take.timer = setInterval(meter, 100);
    $('dot').className = ''; $('clock').textContent = '0:00'; $('live').replaceChildren(); panel(true); chat();
  }
  function discard() { if (!take) return; halt(); take = null; panel(false); status(''); chat(); }
  async function send() {
    if (!take || take.busy || sending) return;
    const mine = take;
    mine.busy = true;
    if (sound) speechSynthesis.speak(new SpeechSynthesisUtterance(' '));   // an iPhone only speaks after a tap has spoken once
    halt(); status('');
    try {
      const typed = await typeOut(mine);
      if (take !== mine) return;
      if (!typed) { mine.busy = false; if (!$('reply').textContent) status('That did not go through. Your recording is still here.'); return; }
      const text = mine.words.join(' ');
      if (!text) {
        take = null; panel(false); chat();
        status(mine.left ? 'All of that looked private, so it stays off the Farm. Put it in on your Mac.' : mine.why || '');
        return;
      }
      mine.id ||= crypto.randomUUID();   // the same words sent again are not done twice
      take = null; panel(false);
      if (!(await say(text, mine.id))) { take = mine; throw new Error('lost'); }
      $('clock').textContent = '0:00';
      if (mine.left) status('I left out a part that looked private.');
    } catch { mine.busy = false; panel(true); chat(); status('That did not go through. Your recording is still here.'); }
  }
  $('mic').addEventListener('click', () => record().catch(() => status('I could not start recording.')));
  $('trash').addEventListener('click', discard);
  $('recSend').addEventListener('click', send);

  // Bernard is silent unless sound is switched on; then he reads answers in the phone's own voice.
  let sound = localStorage.getItem('farm-sound') === 'on' && !!window.speechSynthesis;
  const aloud = (text) => { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(text)); };
  function speaker() { $('sound').setAttribute('aria-label', sound ? 'Sound on' : 'Sound off'); $('sound').setAttribute('aria-pressed', String(sound)); $('sound').classList.toggle('off', !sound); }
  $('sound').addEventListener('click', () => {
    sound = !sound; localStorage.setItem('farm-sound', sound ? 'on' : 'off'); speaker();
    speechSynthesis.cancel(); if (sound) aloud('Sound is on.');
  });
  speaker();

  // what was just ticked, and its Undo, show wherever you are
  const showList = (open) => { $('later').hidden = !open; if (open) $('later').insertBefore($('status'), $('fresh')); else $('home').insertBefore($('status'), $('box')); };
  // For the iPhone Shortcut behind the Action button (plan 2.3): it talks to Bernard as this phone.
  $('copyKey').addEventListener('click', () => {
    navigator.clipboard.writeText(key).then(() => status('Copied. Paste it into the shortcut, and do not share that shortcut.'), () => status('Could not copy. Try once more.'));
  });
  $('openLater').addEventListener('click', () => { $('line').blur(); showList(true); });
  $('closeLater').addEventListener('click', () => showList(false));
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
    $('tag').textContent = localStorage.getItem('farm-tag') || ''; show('home'); try { const known = JSON.parse(localStorage.getItem(KNOWN)); if (known?.approved) shape(known); } catch { /* ask again */ } paint(); chat(); box().catch(() => {});
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});   // picks up a new one; the sign-up stays
  }

  // A Home Screen app is resumed, not reloaded, so it can show an old page for days. Check each time it comes back.
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') { halt(); window.speechSynthesis?.cancel(); return; }   // a recording stops and waits to be sent
    try {
      const page = await (await fetch('index.html', { cache: 'no-store' })).text();
      const now = (/app\.js\?v=(\d+)/.exec(page) || [])[1];
      if (now && now !== VERSION && !$('line').value && !sending && !take && !picking && !posting) { location.reload(); return; }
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
