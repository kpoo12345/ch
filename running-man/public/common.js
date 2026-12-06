// 공통: 서버 시간 보정, 알람(소리·진동·전체화면 팝업), 토스트, 유틸
const RM = (() => {
  let offset = 0; // 서버시간 - 내 시간
  const serverNow = () => Date.now() + offset;
  const syncClock = (s) => { if (s && s.serverNow) offset = s.serverNow - Date.now(); };
  const secLeft = (until) => Math.max(0, Math.ceil((until - serverNow()) / 1000));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (sel) => document.querySelector(sel);

  // ── 소리 (첫 터치 후 재생 가능) ──
  let ctx = null;
  function unlockAudio() {
    try {
      if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') ctx.resume();
      const o = ctx.createOscillator(); const g = ctx.createGain();
      g.gain.value = 0; o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.01);
    } catch (e) { /* 소리 미지원 */ }
  }
  ['touchstart', 'click', 'keydown'].forEach((ev) => document.addEventListener(ev, unlockAudio, { passive: true }));

  function beep(pattern) {
    if (!ctx) return;
    let t = ctx.currentTime + 0.02;
    for (const [freq, dur, gap = 0.06] of pattern) {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = 'square'; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + dur + 0.02);
      t += dur + gap;
    }
  }
  const SOUNDS = {
    danger: [[880, 0.15], [660, 0.15], [880, 0.15], [660, 0.15], [440, 0.5]],
    warn: [[988, 0.18], [988, 0.18], [988, 0.18]],
    mission: [[523, 0.12], [659, 0.12], [784, 0.12], [1047, 0.35], [784, 0.12], [1047, 0.45]],
    good: [[659, 0.12], [784, 0.12], [1047, 0.4]],
    info: [[784, 0.15], [1047, 0.25]],
  };
  const VIBES = { danger: [400, 100, 400, 100, 600], warn: [300, 100, 300], mission: [200, 80, 200, 80, 500], good: [150, 80, 150], info: [200] };

  // ── 전체화면 알람 ──
  const queue = [];
  function alarm({ title, body, level = 'info', small = false }) {
    beep(SOUNDS[level] || SOUNDS.info);
    try { navigator.vibrate && navigator.vibrate(VIBES[level] || 200); } catch (e) {}
    if (small) return toast(`${title}${body ? ' — ' + body : ''}`, level, 5000);
    queue.push({ title, body, level });
    if (queue.length === 1) showNext();
  }
  function showNext() {
    const a = queue[0];
    if (!a) return;
    const el = document.createElement('div');
    el.className = `alarm alarm-${a.level}`;
    el.innerHTML = `<div class="alarm-box"><div class="alarm-title">${esc(a.title)}</div>
      <div class="alarm-body">${esc(a.body || '').replace(/\n/g, '<br>')}</div>
      <button class="btn big">확인</button></div>`;
    el.querySelector('button').onclick = () => { el.remove(); queue.shift(); showNext(); };
    document.body.appendChild(el);
  }

  function toast(msg, level = 'info', ms = 3000) {
    let wrap = $('#toasts');
    if (!wrap) { wrap = document.createElement('div'); wrap.id = 'toasts'; document.body.appendChild(wrap); }
    const el = document.createElement('div');
    el.className = `toast toast-${level}`;
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => el.classList.add('hide'), ms);
    setTimeout(() => el.remove(), ms + 400);
  }

  // 화면 꺼짐 방지 (HTTPS에서만 동작)
  async function keepAwake() {
    try { if ('wakeLock' in navigator) await navigator.wakeLock.request('screen'); } catch (e) {}
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });

  const feedHtml = (feed) =>
    feed.slice().reverse().map((f) => {
      const d = new Date(f.t);
      const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      return `<li class="feed-${f.type}"><span class="time">${hm}</span> ${esc(f.text)}</li>`;
    }).join('');

  const audioReady = () => !!ctx && ctx.state === 'running';
  return { audioReady, serverNow, syncClock, secLeft, esc, $, alarm, toast, beep, keepAwake, feedHtml, unlockAudio };
})();
