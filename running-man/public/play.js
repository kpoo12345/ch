const { $, esc } = RM;
const params = new URLSearchParams(location.search);
const ROOM = (params.get('room') || '').toUpperCase();
const TOKEN_KEY = 'rm_token_' + ROOM;
const socket = io();
let S = null; // 최근 상태
let revealUntil = 0; // 게임 중에는 암호를 가려 두고, 누르면 5초만 보여 줌
const SEEN_KEY = 'rm_seen_' + ROOM;
const seen = new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]'));

if (!ROOM) location.href = '/';
// 홈 화면 앱으로 열면 저장소가 달라지므로, 주소에 담긴 토큰으로 같은 캐릭터에 다시 들어감
if (params.get('t')) {
  localStorage.setItem(TOKEN_KEY, params.get('t'));
  history.replaceState(null, '', `play.html?room=${ROOM}`);
}
$('#joinRoom').textContent = ROOM;

function join(name) {
  socket.emit('player:join', { room: ROOM, name, token: localStorage.getItem(TOKEN_KEY) }, (res) => {
    if (!res.ok) {
      localStorage.removeItem(TOKEN_KEY);
      showJoin();
      return RM.toast(res.msg, 'danger');
    }
    localStorage.setItem(TOKEN_KEY, res.token);
    $('#manifestLink').href = `/manifest.webmanifest?room=${ROOM}&t=${res.token}`;
    if (PUSH.isIOS && !PUSH.standalone) history.replaceState(null, '', `play.html?room=${ROOM}&t=${res.token}`);
    socket.emit('player:visibility', { visible: document.visibilityState === 'visible' });
    $('#joinView').classList.add('hidden');
    $('#gameView').classList.remove('hidden');
    RM.keepAwake();
  });
}
function showJoin() {
  $('#joinView').classList.remove('hidden');
  $('#gameView').classList.add('hidden');
}

socket.on('connect', () => {
  $('#disconnected').classList.add('hidden');
  if (localStorage.getItem(TOKEN_KEY)) join();
  else showJoin();
});
socket.on('disconnect', () => $('#disconnected').classList.remove('hidden'));
socket.on('kicked', () => {
  localStorage.removeItem(TOKEN_KEY);
  RM.alarm({ title: '🚪 퇴장', body: '관제탑에 의해 퇴장 처리되었습니다.', level: 'warn' });
  showJoin();
});

$('#joinBtn').onclick = () => {
  RM.unlockAudio();
  const n = $('#nameInput').value.trim();
  if (!n) return RM.toast('닉네임을 입력하세요.', 'warn');
  join(n);
};
$('#nameInput').onkeydown = (e) => e.key === 'Enter' && $('#joinBtn').click();

// ── 알람 / 상태 ──
socket.on('alarm', (a) => RM.alarm(a));
let prevAlive = null;
socket.on('state', (s) => {
  RM.syncClock(s);
  S = s;
  if (prevAlive === true && !s.me.alive) navigator.vibrate && navigator.vibrate([600, 100, 600]);
  prevAlive = s.me.alive;
  // 화면이 꺼져 있는 동안 놓친 알람까지 띄움
  for (const a of s.alarms || []) {
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    const late = RM.serverNow() - a.t > 10000;
    RM.alarm({ title: (late ? '(놓친 알람) ' : '') + a.title, body: a.body, level: a.level });
  }
  localStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-60)));
  render();
  if (!pushSynced) { pushSynced = true; ensurePush(true); }
});

// ── 공격 ──
$('#attackInput').addEventListener('input', (e) => (e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4)));
$('#attackInput').onkeydown = (e) => e.key === 'Enter' && $('#attackBtn').click();
$('#attackBtn').onclick = () => {
  const code = $('#attackInput').value;
  if (code.length !== 4) return RM.toast('4자리 숫자를 입력하세요.', 'warn');
  $('#attackBtn').disabled = true;
  socket.emit('player:attack', { code }, (res) => {
    $('#attackBtn').disabled = false;
    if (res.ok) {
      $('#attackInput').value = '';
      const good = res.result === 'out' || res.result === 'armor';
      RM.beep(good ? [[784, 0.1], [1047, 0.3]] : [[300, 0.3]]);
      RM.toast(res.msg, good ? 'good' : 'warn', 4000);
    } else {
      RM.beep([[200, 0.3]]);
      RM.toast(res.msg, 'danger', 3500);
    }
  });
};

$('#secret').onclick = () => { revealUntil = revealUntil > Date.now() ? 0 : Date.now() + 5000; renderCode(); };
function renderCode() {
  if (!S) return;
  const lobby = S.status === 'lobby';
  const hidden = !lobby && revealUntil < Date.now();
  $('#secret').textContent = S.me.code;
  $('#secret').classList.toggle('blur', hidden);
  $('#codeHint').textContent = lobby
    ? '이 숫자를 이름표 안쪽에 적어 등에 붙이세요. 게임이 시작되면 자동으로 가려집니다.'
    : hidden ? '🙈 다른 사람이 못 보게 가려 두었어요. 누르면 5초간 보입니다.' : `${Math.ceil((revealUntil - Date.now()) / 1000)}초 후 다시 가려집니다.`;
}

// ── 렌더링 ──
const STATUS = { lobby: '대기 중', playing: '진행 중', paused: '휴전', ended: '종료' };
const team = (id) => (S.teams.find((t) => t.id === id) || { name: '?', color: '#555' });

function attackBlockedReason() {
  const me = S.me; const now = RM.serverNow();
  if (S.status === 'lobby') return '게임 시작을 기다리는 중…';
  if (S.status === 'paused') return '🕊️ 일시 휴전 중';
  if (S.status === 'ended') return '게임 종료';
  if (!me.alive) return '아웃된 상태입니다';
  if (S.timeStop && S.timeStop.until > now && S.timeStop.by !== me.id) return `⏳ 시간 정지 (${RM.secLeft(S.timeStop.until)}초)`;
  if ((S.silence[me.teamId] || 0) > now) return `🤐 침묵의 저주 (${RM.secLeft(S.silence[me.teamId])}초)`;
  if (me.lockUntil > now) return `🔒 잠금 (${RM.secLeft(me.lockUntil)}초)`;
  return '';
}

function renderEffects() {
  if (!S) return;
  const me = S.me; const now = RM.serverNow(); const out = [];
  if (me.bomb && me.bomb.until > now) out.push(`<div class="effect bomb">💣 시한폭탄 ${RM.secLeft(me.bomb.until)}초! 누군가를 아웃시켜 해체하세요!</div>`);
  if (me.invisibleUntil > now) out.push(`<div class="effect inv">👻 투명인간 ${RM.secLeft(me.invisibleUntil)}초 남음 — 공격 무효</div>`);
  if (S.timeStop && S.timeStop.until > now) {
    out.push(S.timeStop.by === me.id
      ? `<div class="effect inv">⏳ 내가 시간을 멈췄다! ${RM.secLeft(S.timeStop.until)}초 동안 나만 움직일 수 있음</div>`
      : `<div class="effect warn">⏳ ${esc(S.timeStop.byName)} 님이 시간을 멈춤 — ${RM.secLeft(S.timeStop.until)}초</div>`);
  }
  for (const [tid, until] of Object.entries(S.silence || {})) {
    if (until > now) out.push(`<div class="effect warn">🤐 ${esc(team(tid).name)} 침묵 — ${RM.secLeft(until)}초</div>`);
  }
  for (const l of S.links || []) {
    if (l.a === me.name || l.b === me.name) out.push(`<div class="effect warn">💞 운명 공동체: ${esc(l.a)} ♥ ${esc(l.b)}</div>`);
  }
  $('#effects').innerHTML = out.join('');

  const reason = attackBlockedReason();
  $('#attackBtn').disabled = !!reason;
  $('#attackInput').disabled = !!reason && !(me.lockUntil > now);
  $('#attackBlocked').textContent = reason;

  if (S.reveal && me.clairUntil > now) {
    $('#revealCard').classList.remove('hidden');
    $('#revealCard').innerHTML = `<h2>👁️ 천리안 투시 (${RM.secLeft(me.clairUntil)}초)</h2>` +
      (S.reveal.length ? S.reveal.map((r) => `<div class="row" style="padding:4px 0"><span class="team-badge" style="background:${team(r.teamId).color}">${esc(team(r.teamId).name)}</span>
        <b class="grow">${esc(r.name)}</b><span class="mono">${esc(r.prefix)}**</span>
        <span>${r.abilities.map((k) => ABILITIES[k].icon).join(' ') || '-'}</span></div>`).join('') : '<p class="muted">투시할 상대가 없습니다.</p>');
  } else $('#revealCard').classList.add('hidden');
}

function render() {
  if (!S) return;
  const me = S.me; const myTeam = team(me.teamId);
  $('#statusPill').textContent = STATUS[S.status];
  $('#statusPill').className = 'pill ' + S.status;
  $('#roomLabel').textContent = '방 ' + S.code;
  $('#teamBadge').textContent = myTeam.name;
  $('#teamBadge').style.background = myTeam.color;
  $('#myName').textContent = me.name;
  $('#outBanner').classList.toggle('hidden', me.alive);
  document.body.style.boxShadow = `inset 0 6px 0 ${myTeam.color}`;

  // 초능력
  $('#abilities').innerHTML = me.abilities.length
    ? me.abilities.map((a) => {
        const ab = ABILITIES[a.key];
        const btn = ab.type === 'active' ? `<button class="btn primary sm" data-use="${a.uid}">발동</button>` : '<span class="tag">자동 발동</span>';
        return `<div class="ability"><div class="icon">${ab.icon}</div><div class="grow"><div class="name">${esc(ab.name)}<span class="tag">${ab.type === 'active' ? '액티브' : '패시브'}</span></div><div class="desc">${esc(ab.desc)}</div></div>${btn}</div>`;
      }).join('')
    : '<p class="muted">아직 초능력이 없습니다. 미션을 성공해 각성하세요!</p>';
  document.querySelectorAll('[data-use]').forEach((b) => (b.onclick = () => startAbility(b.dataset.use)));

  // 미션
  const REPORT = { pending: '⏳ 승인 대기 중', approved: '✅ 성공!', rejected: '❌ 반려됨 (재도전 가능)' };
  $('#missions').innerHTML = S.missions.length
    ? S.missions.slice().reverse().map((m) => {
        const canReport = m.status === 'active' && (!m.myReport || m.myReport === 'rejected');
        return `<div class="mission"><div class="title">${m.status === 'active' ? '🚨' : '🏁'} ${esc(m.title)}</div>
          ${m.desc ? `<div style="margin:4px 0">${esc(m.desc)}</div>` : ''}
          <div class="muted">보상: ${esc(rewardText(m.reward))}${m.status !== 'active' ? ' · 종료된 미션' : ''}</div>
          <div class="row" style="margin-top:8px">${m.myReport ? `<b class="grow">${REPORT[m.myReport]}</b>` : '<span class="grow"></span>'}
          ${canReport ? `<button class="btn good sm" data-report="${m.id}">우리 팀 완료 보고</button>` : ''}</div></div>`;
      }).join('')
    : '<p class="muted">진행 중인 미션이 없습니다.</p>';
  document.querySelectorAll('[data-report]').forEach((b) => (b.onclick = () => {
    if (!confirm('정말 미션을 완료했나요? 관제탑에 보고합니다.')) return;
    socket.emit('player:report', { missionId: b.dataset.report }, (r) => RM.toast(r.msg || '보고 완료', r.ok ? 'good' : 'danger'));
  }));

  // 팀 현황
  $('#teams').innerHTML = S.teams.map((t) => {
    const ps = S.players.filter((p) => p.teamId === t.id);
    const alive = ps.filter((p) => p.alive).length;
    return `<div class="team-col" style="border-color:${t.color}"><b>${esc(t.name)}</b>${t.id === me.teamId ? ' (우리팀)' : ''}
      <div class="count">${alive}<span class="muted" style="font-size:14px"> / ${ps.length}명 생존</span></div>
      <ul class="plist">${ps.map((p) => `<li class="${p.alive ? '' : 'dead'}"><span class="dot ${p.connected ? '' : 'off'}"></span>${esc(p.name)}${p.kills ? ` 🎯${p.kills}` : ''}</li>`).join('')}</ul></div>`;
  }).join('');
  if (S.status === 'ended' && S.winner) {
    $('#teams').insertAdjacentHTML('afterbegin', `<div style="grid-column:1/-1;text-align:center;font-size:22px;font-weight:900">🏆 ${esc(team(S.winner).name)} 승리!</div>`);
  }

  $('#feed').innerHTML = RM.feedHtml(S.feed);
  renderEffects();
  renderCode();
}
setInterval(() => {
  renderEffects();
  renderCode();
  $('#soundBtn').classList.toggle('hidden', RM.audioReady() || $('#gameView').classList.contains('hidden'));
}, 500);
$('#soundBtn').onclick = () => { RM.unlockAudio(); RM.beep([[784, 0.1], [1047, 0.2]]); };

function rewardText(r) {
  if (r === 'none') return '없음';
  if (r === 'random') return '팀 전원 랜덤 초능력 ⚡';
  if (r === 'revive') return '팀 아웃자 전원 부활 ✨';
  return ABILITIES[r] ? `팀 전원 ${ABILITIES[r].icon} ${ABILITIES[r].name}` : r;
}

// ── 초능력 사용 (대상 선택 모달) ──
function modal(title, html) {
  const el = document.createElement('div');
  el.className = 'modal';
  el.innerHTML = `<div class="modal-box"><h2>${title}</h2>${html}<button class="btn big" data-close style="margin-top:10px">취소</button></div>`;
  el.onclick = (e) => { if (e.target === el || e.target.dataset.close !== undefined) el.remove(); };
  document.body.appendChild(el);
  return el;
}

function choose(title, options) {
  return new Promise((resolve) => {
    if (!options.length) { RM.toast('선택할 수 있는 대상이 없습니다.', 'warn'); return resolve(null); }
    const el = modal(title, options.map((o, i) => `<button class="btn choice" data-i="${i}">${o.html}</button>`).join(''));
    el.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => { el.remove(); resolve(options[b.dataset.i].value); }));
  });
}

const playerOpt = (p) => ({ value: p.id, html: `<span class="team-badge" style="background:${team(p.teamId).color}">${esc(team(p.teamId).name)}</span> ${esc(p.name)}` });

async function startAbility(uid) {
  const a = S.me.abilities.find((x) => x.uid === uid);
  if (!a) return;
  const ab = ABILITIES[a.key];
  const me = S.me;
  const args = { uid };
  const enemies = S.players.filter((p) => p.alive && p.teamId !== me.teamId);

  if (ab.target === 'enemy') {
    args.target = await choose(`${ab.icon} ${ab.name}: 대상 선택`, enemies.map(playerOpt));
    if (!args.target) return;
  } else if (ab.target === 'deadTeammate') {
    args.target = await choose(`${ab.icon} 부활시킬 팀원`, S.players.filter((p) => !p.alive && p.teamId === me.teamId).map(playerOpt));
    if (!args.target) return;
  } else if (ab.target === 'enemyTeam') {
    args.team = await choose(`${ab.icon} 침묵시킬 팀`, S.teams.filter((t) => t.id !== me.teamId).map((t) => ({ value: t.id, html: `<span class="team-badge" style="background:${t.color}">${esc(t.name)}</span>` })));
    if (!args.team) return;
  } else if (ab.target === 'twoPlayers') {
    const alive = S.players.filter((p) => p.alive);
    args.target = await choose('💞 첫 번째 사람', alive.map(playerOpt));
    if (!args.target) return;
    args.target2 = await choose('💞 두 번째 사람', alive.filter((p) => p.id !== args.target).map(playerOpt));
    if (!args.target2) return;
  } else if (!confirm(`${ab.icon} ${ab.name}을(를) 발동할까요?\n\n${ab.desc}`)) return;

  socket.emit('player:ability', args, (res) => {
    if (res.ok) {
      RM.beep([[523, 0.08], [784, 0.08], [1047, 0.25]]);
      RM.alarm({ title: `${ab.icon} ${ab.name} 발동!`, body: res.msg, level: 'good' });
    } else RM.toast(res.msg, 'danger');
  });
}

// ── 도감 ──
$('#dexBtn').onclick = () => {
  const list = (type) => Object.values(ABILITIES).filter((a) => a.type === type)
    .map((a) => `<div class="ability"><div class="icon">${a.icon}</div><div><div class="name">${esc(a.name)}</div><div class="desc">${esc(a.desc)}</div></div></div>`).join('');
  modal('⚡ 초능력 도감', `<h3>패시브 (위기 시 자동 발동)</h3>${list('passive')}<h3>액티브 (직접 발동)</h3>${list('active')}`);
};


// ───────────── 잠금화면 알림 (Web Push) ─────────────
const PUSH = {
  isIOS: /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1),
  standalone: navigator.standalone === true || matchMedia('(display-mode: standalone)').matches,
  supported: window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
  reg: null,
  busy: false,
};
let pushSynced = false;
if (window.isSecureContext && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').then((r) => { PUSH.reg = r; renderPush(); }).catch(() => {});
}
document.addEventListener('visibilitychange', () => socket.emit('player:visibility', { visible: document.visibilityState === 'visible' }));

function b64ToUint8(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

// silent=true: 이미 허락된 경우에만 조용히 다시 등록 (서버 재시작·재접속 대비)
async function ensurePush(silent) {
  if (!PUSH.supported || PUSH.busy) return;
  if (silent && Notification.permission !== 'granted') return renderPush();
  PUSH.busy = true; renderPush();
  try {
    if (Notification.permission !== 'granted') {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { RM.toast('알림이 허용되지 않았습니다.', 'warn'); return; }
    }
    const reg = PUSH.reg || (await navigator.serviceWorker.ready);
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const { key } = await (await fetch('/api/push-key')).json();
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToUint8(key) });
    }
    await new Promise((res) => socket.emit('player:push', { sub: sub.toJSON() }, (r) => {
      if (!r.ok) RM.toast(r.msg, 'danger'); else if (!silent) RM.toast('🔔 잠금화면 알림이 켜졌습니다!', 'good');
      res();
    }));
  } catch (e) {
    if (!silent) RM.toast('알림 등록 실패: ' + e.message, 'danger');
  } finally { PUSH.busy = false; renderPush(); }
}

function renderPush() {
  const el = $('#pushCard');
  if (!el) return;
  const on = S && S.me.push && PUSH.supported && Notification.permission === 'granted';
  let html;
  if (on) {
    html = `<div class="row"><b class="grow">🔔 잠금화면 알림 켜짐</b><button class="btn sm" id="pushTest">테스트</button></div>`;
  } else if (!window.isSecureContext) {
    html = `<b>🔕 잠금화면 알림 꺼짐</b><div class="muted">인터넷 주소(https)로 접속했을 때만 쓸 수 있습니다. 게임 중에는 이 화면을 켜 두세요.</div>`;
  } else if (PUSH.isIOS && !PUSH.standalone) {
    html = `<b>🔔 아이폰 잠금화면 알림 받기</b>
      <ol style="margin:8px 0 0;padding-left:20px;line-height:1.7">
        <li>Safari 아래쪽 <b>공유 버튼(□↑)</b>을 누르세요</li>
        <li><b>「홈 화면에 추가」</b>를 누르세요</li>
        <li>홈 화면에 생긴 <b>🏃 런닝맨</b> 아이콘으로 다시 여세요</li>
        <li>거기서 <b>「알림 켜기」</b>를 누르면 끝!</li></ol>
      <div class="muted" style="margin-top:6px">iOS 16.4 이상, Safari에서만 됩니다. 내 캐릭터는 그대로 이어집니다.</div>`;
  } else if (!PUSH.supported) {
    html = `<b>🔕 이 브라우저는 잠금화면 알림을 지원하지 않습니다</b><div class="muted">크롬이나 삼성 인터넷으로 열어 주세요. 카카오톡 등 앱 안에서 열었다면 「다른 브라우저로 열기」를 누르세요.</div>`;
  } else if (Notification.permission === 'denied') {
    html = `<b>🔕 알림이 차단되어 있습니다</b><div class="muted">주소창 옆 자물쇠(또는 브라우저 설정) → 사이트 설정 → 알림 → 허용으로 바꾼 뒤 새로고침하세요.</div>`;
  } else {
    html = `<button class="btn primary big" id="pushOn" ${PUSH.busy ? 'disabled' : ''}>🔔 잠금화면 알림 켜기</button>
      <div class="muted" style="margin-top:6px">화면이 꺼져 있어도 미션·집결·아웃 알람이 휴대폰에 뜹니다.</div>`;
  }
  if (el.dataset.html !== html) {
    el.dataset.html = html;
    el.innerHTML = html;
    const onBtn = $('#pushOn');
    if (onBtn) onBtn.onclick = () => ensurePush(false);
    const test = $('#pushTest');
    if (test) test.onclick = () => socket.emit('player:pushTest', {}, (r) => RM.toast(r.msg, r.ok ? 'good' : 'danger', 5000));
  }
}
setInterval(renderPush, 1000);
