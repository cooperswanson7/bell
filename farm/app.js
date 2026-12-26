(() => {
  const VERSION = '11';   // bump together with app.js?v= in index.html, or open apps will not reload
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
    const first = $('box').hidden;
    $('box').hidden = !me.approved; $('waiting').hidden = me.approved === true;
    if (first) $('talk').scrollTop = $('talk').scrollHeight;   // a hidden chat cannot scroll, so it opened on its oldest line
    $('practice').hidden = me.live !== false;
    if (me.approved) await todos();
  }
  // The to-do list, soonest first. The same tasks Bernard works from.
  const when = (t, today) => {
    const time = t.time ? new Date(`2000-01-01T${t.time}`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
    const day = !t.due ? '' : t.due === today ? 'Today' : new Date(`${t.due}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    return [t.due && t.due < today ? `${day}, past due` : day, time].filter(Boolean).join(' at ');
  };
  let all = false;
  async function todos() {
    const got = await talk({ list: true });
    if (!Array.isArray(got.tasks)) return;
    $('todo').hidden = false; $('clear').hidden = got.tasks.length > 0;
    $('more').hidden = got.tasks.length <= 6 || all;
    $('tasks').replaceChildren(...got.tasks.slice(0, all ? 100 : 6).map((t) => {
      const li = document.createElement('li'), words = document.createElement('div'), title = document.createElement('b'), due = document.createElement('span'), done = document.createElement('button');
      title.textContent = t.title; due.textContent = when(t, got.today);
      done.type = 'button'; done.textContent = 'Done'; done.setAttribute('aria-label', `Done: ${t.title}`);
      done.addEventListener('click', async () => {
        done.disabled = true;
        try { $('reply').textContent = (await talk({ done: t.id })).reply || ''; await todos(); }
        catch { done.disabled = false; $('reply').textContent = 'That did not go through.'; }
      });
      words.append(title, due); li.append(words, done);
      return li;
    }));
  }
  // How people type: "for tmrw" means due tomorrow. Only touches add and remind lines.
  const plain = (t) => (/^(add|remind|todo|task)/i.test(t) ? t.replace(/\b(tmrw|tmr|tmw|2moro|2morrow)\b/gi, 'tomorrow').replace(/\s+for\s+(today|tonight|tomorrow)$/i, ' $1') : t);
  // The conversation lives on this device only. The last turns go along with each line so "move it to Monday" makes
  // sense. It clears itself after six quiet hours. A line Bernard refuses as private is never kept.
  const KEPT = 'farm-talk', QUIET = 6 * 3600000, MOST = 30;
  let turns = [], sending = false, last = 0, lost = {};   // lost: a line that got no answer, and its id
  try {
    const kept = JSON.parse(localStorage.getItem(KEPT) || '{}');
    if (Array.isArray(kept.turns)) { turns = kept.turns; last = kept.at || 0; }
  } catch { /* a broken copy is the same as none */ }
  const settle = () => { if (Date.now() - last >= QUIET) turns = []; };   // checked often: an installed app stays open for days
  const keep = () => { last = Date.now(); try { localStorage.setItem(KEPT, JSON.stringify({ at: last, turns })); } catch { /* full or blocked: it lasts until the app closes */ } };
  const bubble = (who, text, note, link) => {
    const p = document.createElement('p');
    p.className = who; p.textContent = text;
    if (link && String(link.href).startsWith('https://calendar.google.com/')) {
      const a = document.createElement('a'); a.href = link.href; a.target = '_blank'; a.rel = 'noopener'; a.textContent = link.label; p.append(a);
    }
    if (note) { const s = document.createElement('span'); s.className = 'note'; s.textContent = note; p.append(s); }
    return p;
  };
  const at = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  // turns and buzzes in the order they happened; a turn kept from before had no time of its own
  const thread = () => [...turns.map((t) => ({ at: t.at || last, t })), ...buzzes.map((b) => ({ at: b.at, b }))].sort((a, b) => a.at - b.at);
  function chat(waiting) {
    settle();
    const rows = thread().flatMap(({ t, b }) => (b ? [bubble('bernard', b.body, at(b.at))] : [bubble('me', t.me), bubble('bernard', t.bernard, t.note, t.link)]));
    if (waiting) rows.push(bubble('me', waiting), bubble('bernard', '...'));
    $('talk').replaceChildren(...rows);
    $('talk').hidden = !rows.length; $('fresh').hidden = !turns.length || !!waiting;
    $('talk').scrollTop = $('talk').scrollHeight;
  }
  // What Bernard is told was said: the last turns, with recent buzzes in their place so "that" can mean one.
  const BUZZED = '(Your phone buzzed them.)';
  const context = () => thread().filter(({ b }) => !b || Date.now() - b.at < QUIET)
    .map(({ t, b }) => (b ? { me: BUZZED, bernard: b.body } : { me: t.me, bernard: t.words ?? t.bernard, did: t.did })).slice(-8);
  $('fresh').addEventListener('click', () => { turns = []; localStorage.removeItem(KEPT); $('reply').textContent = ''; chat(); $('line').focus(); });
  $('box').addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = $('line').value.trim();
    if (!text || sending) return;
    const line = lost.text === text ? lost.id : crypto.randomUUID();   // the same words sent again are not done twice
    sending = true; $('line').value = ''; $('reply').textContent = ''; chat(text);
    try {
      const r = await talk({ text: plain(text), line, turns: context() });
      if (!r.reply) throw new Error(r.error);
      lost = {};
      if (r.private) $('reply').textContent = r.reply;
      else { turns = [...turns, { at: Date.now(), me: text, bernard: r.reply, words: r.words, did: r.did, note: r.note || '', link: r.link }].slice(-MOST); keep(); }
    } catch {
      lost = { text, id: line };
      $('reply').textContent = 'That did not go through. Your words are back in the box.';
      $('line').value = $('line').value ? `${text} ${$('line').value}` : text;
    }
    sending = false; chat(); todos().catch(() => {});
  });
  $('more').addEventListener('click', () => { all = true; todos().catch(() => {}); });

  function home() {
    $('tag').textContent = localStorage.getItem('farm-tag') || ''; show('home'); paint(); chat(); box().catch(() => {});
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});   // picks up a new one; the sign-up stays
  }

  // A Home Screen app is resumed, not reloaded, so it can show an old page for days. Check each time it comes back.
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') return;
    try {
      const page = await (await fetch('index.html', { cache: 'no-store' })).text();
      const now = (/app\.js\?v=(\d+)/.exec(page) || [])[1];
      if (now && now !== VERSION && !$('line').value && !sending) { location.reload(); return; }
    } catch { return; }
    if (!$('home').hidden) { paint(); if (!sending) chat(); box().catch(() => {}); }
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
