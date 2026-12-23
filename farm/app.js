(() => {
  const cfg = window.BELL_CONFIG;   // the same public address and push key the older app uses
  const $ = (id) => document.getElementById(id);
  const show = (id) => ['install', 'setup', 'home'].forEach((s) => { $(s).hidden = s !== id; });
  const b64 = (s) => Uint8Array.from(atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const installed = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const iPhone = /iPhone|iPad|iPod/.test(navigator.userAgent);

  async function paint() {
    const cache = await caches.open('farm-buzzes');
    const hit = await cache.match('./buzzes.json');
    const items = hit ? await hit.json() : [];
    $('none').hidden = items.length > 0;
    $('list').replaceChildren(...items.map((i) => {
      const li = document.createElement('li'), t = document.createElement('b'), body = document.createElement('div'), when = document.createElement('span');
      t.textContent = i.title; body.textContent = i.body;
      when.textContent = new Date(i.at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
      li.append(t, body, when);
      return li;
    }));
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

  function home() { $('tag').textContent = localStorage.getItem('farm-tag') || ''; show('home'); paint(); }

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
