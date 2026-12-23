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

  async function subscribe(pass) {
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications were not allowed. Turn them on for Farm in Settings.');
    await navigator.serviceWorker.register('sw.js');
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(cfg.vapidPublicKey) }));
    const r = await fetch(cfg.api + '/subscribe', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + pass }, body: JSON.stringify({ subscription: sub.toJSON() }) });
    if (r.status === 403) throw new Error('That passphrase did not work.');
    if (!r.ok) throw new Error('Could not turn it on. Try again in a minute.');
  }

  $('setup').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('msg').textContent = 'Turning on...';
    try {
      await subscribe($('pass').value.trim());
      localStorage.setItem('farm-on', '1');
      show('home'); paint();
    } catch (err) { $('msg').textContent = err.message; }
  });

  if (iPhone && !installed()) show('install');
  else if (!('serviceWorker' in navigator) || !('Notification' in window)) { show('setup'); $('msg').textContent = 'This browser cannot buzz. Update the phone or use Safari.'; }
  else if (localStorage.getItem('farm-on') && Notification.permission === 'granted') { show('home'); paint(); navigator.serviceWorker.addEventListener('message', paint); }
  else show('setup');
})();
