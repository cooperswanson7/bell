// Hold to talk. Its own file so the typed box does not depend on it. The button only shows when the farm-voice
// function says voice is on; until then this does nothing but ask. What is heard goes through the same box as typing.
(() => {
  const cfg = window.BELL_CONFIG, $ = (id) => document.getElementById(id);
  const hold = $('hold'), line = $('line'), note = $('reply');
  const MOST = 30000, LEAST = 400;   // a clip is at most 30 seconds; a tap shorter than LEAST is not talking
  const SILENCE = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQIAAACAgA==';
  const player = new Audio();
  let key = '', down = false, take = null, waiting = '';

  const call = (body, type) => fetch(cfg.api.replace(/\/bell$/, '/farm-voice'), { method: 'POST', headers: { 'content-type': type, 'x-farm-key': key }, body });
  const ask = (o) => call(JSON.stringify(o), 'application/json');

  document.addEventListener('farm-box-ready', async (e) => {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return;
    key = e.detail.key;
    try { hold.hidden = (await (await ask({ hello: true })).json()).voice !== true; } catch { hold.hidden = true; }
  });

  const quiet = () => { player.pause(); window.speechSynthesis?.cancel(); };
  // An iPhone only lets a page make sound from a tap. Letting go of the button is one, so both voices are woken then.
  function wake() {
    player.src = SILENCE; player.play().catch(() => {});
    if (window.speechSynthesis) speechSynthesis.speak(new SpeechSynthesisUtterance(''));
  }
  const idle = () => { hold.classList.remove('on'); hold.textContent = 'Hold to talk'; };

  async function start() {
    if (down || take) return;
    down = true; waiting = ''; quiet(); note.textContent = '';
    hold.classList.add('on'); hold.textContent = 'Listening. Let go to send.';
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch {
      down = false; idle(); note.textContent = 'The microphone is off for Farm. Allow it in Settings.'; return;
    }
    const close = () => stream.getTracks().forEach((t) => t.stop());   // the mic is only open while the button is held
    if (!down) { close(); idle(); note.textContent = 'Hold the button while you talk.'; return; }   // let go at the permission question
    const type = ['audio/mp4', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(stream, { audioBitsPerSecond: 32000, ...(type ? { mimeType: type } : {}) });
    const parts = [], at = Date.now();
    rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    rec.onstop = () => {
      close(); clearTimeout(take.timer);
      const { dropped } = take; take = null; idle();
      if (dropped) return;
      if (Date.now() - at < LEAST) { note.textContent = 'Hold the button while you talk.'; return; }
      hear(new Blob(parts, { type: (rec.mimeType || type || 'audio/mp4').split(';')[0] }));
    };
    take = { rec, timer: setTimeout(stop, MOST), dropped: false };
    rec.start();
  }
  function stop() {
    down = false;
    if (take && take.rec.state !== 'inactive') take.rec.stop(); else idle();
  }

  async function hear(clip) {
    hold.disabled = true; note.textContent = 'Writing it down...';
    try {
      const j = await (await call(clip, clip.type)).json();
      note.textContent = '';
      if (j.text) send(j.text); else note.textContent = j.why || 'I could not hear that just now.';
    } catch { note.textContent = 'That did not go through. Try again, or type it.'; }
    hold.disabled = false;
  }

  // Same path as typing it. Whatever was half typed stays in the box.
  function send(heard) {
    const draft = line.value;
    line.value = heard; waiting = heard;
    $('box').requestSubmit();
    if (line.value === heard) { waiting = ''; note.textContent = 'Still sending the last one. Press Send when it is done.'; return; }
    line.value = draft;
  }

  // the box says what came back; only the answer to something said out loud is read out
  document.addEventListener('farm-reply', async (e) => {
    const mine = waiting && e.detail.text === waiting;
    waiting = '';
    if (!mine || down) return;
    const words = e.detail.reply;
    try {
      const r = await ask({ say: words });
      if (!(r.headers.get('content-type') || '').startsWith('audio/')) throw new Error('phone voice');
      if (down) return;
      URL.revokeObjectURL(player.src);
      player.src = URL.createObjectURL(await r.blob());
      await player.play();
    } catch {
      if (!down && window.speechSynthesis) speechSynthesis.speak(new SpeechSynthesisUtterance(words));
    }
  });

  hold.addEventListener('pointerdown', (e) => { if (e.button) return; try { hold.setPointerCapture(e.pointerId); } catch { /* not every browser */ } start(); });
  hold.addEventListener('pointerup', () => { if (down) wake(); stop(); });
  hold.addEventListener('pointercancel', () => { if (take) take.dropped = true; stop(); });
  hold.addEventListener('contextmenu', (e) => e.preventDefault());
  hold.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); start(); } });
  hold.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); wake(); stop(); } });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') { if (take) take.dropped = true; stop(); quiet(); } });
})();
