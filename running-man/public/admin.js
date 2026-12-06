const { $, esc } = RM;
const params = new URLSearchParams(location.search);
const ROOM = (params.get('room') || '').toUpperCase();
const KEY = new URLSearchParams(location.hash.slice(1)).get('key');
const socket = io();
let S = null;
let dirty = false;
let showCodes = false; // 빔프로젝터에 암호가 노출되지 않도록 기본은 가림

if (!ROOM || !KEY) { alert('관리자 링크가 올바르지 않습니다.'); location.href = '/'; }
$('#roomCode').textContent = ROOM;

socket.on('connect', () => {
  $('#disconnected').classList.add('hidden');
  socket.emit('admin:join', { room: ROOM, adminKey: KEY }, (res) => {
    if (!res.ok) { alert(res.msg); location.href = '/'; }
  });
});
socket.on('disconnect', () => $('#disconnected').classList.remove('hidden'));
socket.on('state', (s) => { RM.syncClock(s); S = s; render(); });

function act(type, extra = {}, okMsg) {
  return new Promise((resolve) => {
    socket.emit('admin:action', { type, ...extra }, (res) => {
      if (!res.ok) RM.toast(res.msg || '실패', 'danger');
      else if (okMsg) RM.toast(okMsg, 'good');
      resolve(res);
    });
  });
}

// ── 입장 QR ──
// 인터넷(https) 주소가 있으면 그걸 QR로 → LTE/5G로도 접속 가능 + 잠금화면 알림 가능
async function setupQr() {
  const local = ['localhost', '127.0.0.1', '::1'].includes(location.hostname);
  let info = { ips: [], publicUrl: null };
  try { info = await (await fetch('/api/info')).json(); } catch (e) {}
  const opts = [];
  if (info.publicUrl) opts.push({ base: info.publicUrl.replace(/\/$/, ''), label: '🌐 인터넷 주소 (LTE·5G 접속 + 잠금화면 알림 가능)' });
  if (!local && location.origin !== (info.publicUrl || '').replace(/\/$/, '')) {
    opts.push({ base: location.origin, label: location.protocol === 'https:' ? '🌐 이 주소' : '📶 이 주소 (같은 Wi‑Fi 전용)' });
  }
  if (local) for (const ip of info.ips) opts.push({ base: `${location.protocol}//${ip}:${location.port || info.port}`, label: `📶 ${ip} (같은 Wi‑Fi 전용, 잠금화면 알림 불가)` });
  if (!opts.length) opts.push({ base: location.origin, label: location.origin });

  const show = (i) => {
    const url = `${opts[i].base}/play.html?room=${ROOM}`;
    $('#qr').src = '/api/qr?text=' + encodeURIComponent(url);
    $('#joinUrl').textContent = url;
    $('#netMode').textContent = opts[i].label;
  };
  $('#ipPick').innerHTML = `<div class="muted" id="netMode" style="text-align:center"></div>` +
    (opts.length > 1 ? `<select style="margin-top:6px">${opts.map((o, i) => `<option value="${i}">${esc(o.label.split(' (')[0])} — ${esc(o.base)}</option>`).join('')}</select>` : '') +
    (!info.publicUrl && local ? '<div class="muted" style="margin-top:6px">💡 와이파이 없이 LTE로 접속하게 하려면 <b>npm run online</b> 으로 실행하세요.</div>' : '');
  const sel = $('#ipPick select');
  if (sel) sel.onchange = (e) => show(Number(e.target.value));
  show(0);
}
setupQr();
socket.on('publicUrl', () => setupQr()); // 인터넷 주소가 바뀌면 QR 갱신

// ── 버튼 ──
document.querySelectorAll('[data-act]').forEach((b) => (b.onclick = () => act(b.dataset.act)));
$('#resetBtn').onclick = () => confirm('모두 부활시키고 초능력·미션을 초기화할까요? (참가자·암호·팀은 유지)') && act('reset', {}, '초기화 완료');
$('#setTeamsBtn').onclick = () => confirm('팀 수를 바꾸면 전원이 다시 무작위 배정됩니다. 계속할까요?') && act('setTeams', { count: $('#teamCount').value });
$('#randomAllBtn').onclick = () => act('giveRandomAll', {}, '생존자 전원에게 랜덤 초능력 지급!');
$('#screenBtn').onclick = () => document.body.classList.toggle('screen');

const ALARM_PRESETS = [
  ['🚧 제한구역 축소', '지금부터 활동 구역이 줄어듭니다. 진행자 안내에 따라 이동하세요!', 'danger'],
  ['🕊️ 일시 휴전', '모든 공격을 멈추고 제자리에서 대기하세요.', 'warn'],
  ['📍 전원 집결', '지금 즉시 본당(집결 장소)으로 모여주세요!', 'warn'],
  ['⏰ 종료 5분 전', '게임 종료까지 5분 남았습니다!', 'warn'],
  ['🍞 간식 타임', '간식이 준비되었습니다!', 'good'],
];
$('#alarmPresets').innerHTML = ALARM_PRESETS.map((p, i) => `<button class="btn sm preset" data-ap="${i}">${esc(p[0])}</button>`).join('');
document.querySelectorAll('[data-ap]').forEach((b) => (b.onclick = () => {
  const [t, body, lv] = ALARM_PRESETS[b.dataset.ap];
  $('#alarmTitle').value = t; $('#alarmBody').value = body; $('#alarmLevel').value = lv;
}));
$('#alarmBtn').onclick = async () => {
  if (!$('#alarmTitle').value.trim()) return RM.toast('알람 제목을 입력하세요.', 'warn');
  const r = await act('alarm', { title: $('#alarmTitle').value, body: $('#alarmBody').value, level: $('#alarmLevel').value, teamId: $('#alarmTarget').value || null }, '알람 전송 완료!');
  if (r.ok) { $('#alarmTitle').value = ''; $('#alarmBody').value = ''; }
};

const MISSION_PRESETS = [
  ['찬양 릴레이', '팀원 전원이 진행자 앞에서 찬양 한 소절씩 이어 부르기!'],
  ['성경 구절 암송', '요한복음 3장 16절을 팀원 전원이 함께 암송하기'],
  ['보물찾기', '교회 어딘가에 숨겨진 십자가 스티커를 찾아 관제탑으로 가져오기'],
  ['인증샷', '목사님(또는 전도사님)과 팀 단체 사진을 찍어 보여주기'],
  ['단체 줄넘기', '팀원 전원이 함께 단체 줄넘기 5회 성공'],
  ['몸으로 말해요', '진행자가 내는 성경 인물 3개를 몸으로 설명해 맞히기'],
];
$('#missionPresets').innerHTML = MISSION_PRESETS.map((p, i) => `<button class="btn sm preset" data-mp="${i}">${esc(p[0])}</button>`).join('');
document.querySelectorAll('[data-mp]').forEach((b) => (b.onclick = () => {
  const [t, d] = MISSION_PRESETS[b.dataset.mp];
  $('#mTitle').value = t; $('#mDesc').value = d;
}));
const rewardOptions = (includeRevive = true) =>
  `<option value="random">⚡ 달성 팀 전원 랜덤 초능력</option>` +
  (includeRevive ? `<option value="revive">✨ 달성 팀 아웃자 전원 부활</option>` : '') +
  Object.entries(ABILITIES).map(([k, a]) => `<option value="${k}">${a.icon} 달성 팀 전원 ${esc(a.name)}</option>`).join('') +
  `<option value="none">보상 없음</option>`;
$('#mReward').innerHTML = rewardOptions();
$('#missionBtn').onclick = async () => {
  const r = await act('createMission', { title: $('#mTitle').value, desc: $('#mDesc').value, reward: $('#mReward').value }, '미션 하달 완료! 전원 폰에 알람이 떴습니다.');
  if (r.ok) { $('#mTitle').value = ''; $('#mDesc').value = ''; }
};

$('#dexBtn').onclick = () => {
  const el = document.createElement('div');
  el.className = 'modal';
  el.innerHTML = `<div class="modal-box"><h2>⚡ 초능력 도감</h2>${Object.values(ABILITIES).map((a) =>
    `<div class="ability"><div class="icon">${a.icon}</div><div><div class="name">${esc(a.name)} <span class="tag">${a.type === 'active' ? '액티브' : '패시브'}</span></div><div class="desc">${esc(a.desc)}</div></div></div>`).join('')}
    <button class="btn big">닫기</button></div>`;
  el.onclick = (e) => { if (e.target === el || e.target.tagName === 'BUTTON') el.remove(); };
  document.body.appendChild(el);
};

// ── 렌더링 ──
const STATUS = { lobby: '대기 중', playing: '진행 중', paused: '휴전', ended: '종료' };
const team = (id) => (S.teams.find((t) => t.id === id) || { name: '?', color: '#555' });

function render() {
  if (!S) return;
  $('#statusPill').textContent = STATUS[S.status];
  $('#statusPill').className = 'pill ' + S.status;
  $('#startBtn').textContent = S.status === 'paused' ? '▶ 휴전 해제 (재개)' : S.status === 'ended' ? '▶ 게임 재개' : '▶ 게임 시작';
  $('#teamCount').value = String(S.teams.length);
  $('#pCount').textContent = S.players.length;
  $('#pushCount').textContent = S.players.filter((p) => p.push).length;

  // 팀 현황판
  $('#teamsBoard').innerHTML = S.teams.map((t) => {
    const ps = S.players.filter((p) => p.teamId === t.id);
    const alive = ps.filter((p) => p.alive);
    return `<div class="team-col" style="border-color:${t.color}"><b>${esc(t.name)}</b>${S.winner === t.id ? ' 🏆' : ''}
      <div class="count">${alive.length}<span class="muted" style="font-size:14px"> / ${ps.length}명</span></div>
      <ul class="plist">${ps.map((p) => `<li class="${p.alive ? '' : 'dead'}"><span class="dot ${p.connected ? '' : 'off'}"></span>${esc(p.name)}${p.kills ? ` 🎯${p.kills}` : ''}</li>`).join('')}</ul></div>`;
  }).join('');

  // 입력 중인 요소는 덮어쓰지 않음
  const active = document.activeElement;
  const editing = (id) => active && $(id) && $(id).contains(active);

  if (!editing('#teamNames')) {
    $('#teamNames').innerHTML = S.teams.map((t) => `<div class="row" style="margin-top:4px"><span class="team-badge" style="background:${t.color};width:14px;height:24px;padding:0"></span>
      <input class="grow" data-rename="${t.id}" value="${esc(t.name)}" maxlength="12" style="padding:6px"/></div>`).join('');
    document.querySelectorAll('[data-rename]').forEach((i) => (i.onchange = () => act('renameTeam', { teamId: i.dataset.rename, name: i.value })));
  }
  $('#randomTeamBtns').innerHTML = S.teams.map((t) => `<button class="btn sm grow" data-rteam="${t.id}" style="border-color:${t.color}">🎲 ${esc(t.name)}만</button>`).join('');
  document.querySelectorAll('[data-rteam]').forEach((b) => (b.onclick = () => act('giveRandomAll', { teamId: b.dataset.rteam }, '지급 완료!')));

  const prevTarget = $('#alarmTarget').value;
  $('#alarmTarget').innerHTML = '<option value="">📱 전체 참가자</option>' + S.teams.map((t) => `<option value="${t.id}">${esc(t.name)}만</option>`).join('');
  $('#alarmTarget').value = prevTarget;

  if (editing('#pTable')) dirty = true; else renderTable();
  if (!editing('#missionList')) renderMissions();
  $('#feed').innerHTML = RM.feedHtml(S.feed);
}

function renderTable() {
  dirty = false;
  const now = RM.serverNow();
  const abilityOpts = `<option value="">⚡ 능력 지급…</option><option value="random">🎲 랜덤</option>` +
    Object.entries(ABILITIES).map(([k, a]) => `<option value="${k}">${a.icon} ${esc(a.name)}</option>`).join('');
  $('#pTable').innerHTML = `<tr><th>이름</th><th>팀</th><th><button class="btn sm" id="codeToggle">${showCodes ? '🙈 암호 가리기' : '👁 암호 보기'}</button></th><th>상태</th><th>초능력</th><th>관리</th></tr>` +
    S.players.map((p) => {
      const fx = [];
      if (p.bomb) fx.push(`💣${RM.secLeft(p.bomb.until)}s`);
      if (p.invisibleUntil > now) fx.push('👻');
      return `<tr class="${p.alive ? '' : 'dead'}">
        <td style="white-space:nowrap"><span class="dot ${p.connected ? '' : 'off'}"></span>${esc(p.name)}${p.push ? ' <span title="잠금화면 알림 켜짐">🔔</span>' : ''}${p.kills ? ` 🎯${p.kills}` : ''}</td>
        <td><select data-move="${p.id}" style="padding:4px;font-size:13px;width:auto;border-left:4px solid ${team(p.teamId).color}">
          ${S.teams.map((t) => `<option value="${t.id}" ${t.id === p.teamId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></td>
        <td class="mono">${showCodes ? esc(p.code) : '••••'}</td>
        <td style="white-space:nowrap">${p.alive ? "🟢 생존" : "💀 아웃"} ${fx.join(" ")}</td>
        <td>${p.abilities.map((a) => `<span title="${esc(ABILITIES[a.key].name)} (눌러서 회수)" data-take="${p.id}:${a.uid}" style="cursor:pointer;font-size:18px">${ABILITIES[a.key].icon}</span>`).join('') || '<span class="muted">-</span>'}</td>
        <td style="white-space:nowrap">
          ${p.alive ? `<button class="btn sm" data-out="${p.id}">아웃</button>` : `<button class="btn sm good" data-revive="${p.id}">부활</button>`}
          <select data-give="${p.id}" style="padding:4px;font-size:13px;width:auto">${abilityOpts}</select>
          <button class="btn sm" data-newcode="${p.id}" title="암호 재발급">🔑</button>
          <button class="btn sm" data-kick="${p.id}" title="퇴장">🚪</button>
        </td></tr>`;
    }).join('');
  $('#codeToggle').onclick = () => { showCodes = !showCodes; renderTable(); };
  const name = (id) => (S.players.find((p) => p.id === id) || {}).name;
  document.querySelectorAll('[data-move]').forEach((s) => (s.onchange = () => { act('movePlayer', { pid: s.dataset.move, teamId: s.value }); s.blur(); }));
  document.querySelectorAll('[data-give]').forEach((s) => (s.onchange = () => {
    if (s.value) act('giveAbility', { pid: s.dataset.give, key: s.value }, `${name(s.dataset.give)} 님에게 지급!`);
    s.blur();
  }));
  document.querySelectorAll('[data-out]').forEach((b) => (b.onclick = () => confirm(`${name(b.dataset.out)} 님을 아웃시킬까요?`) && act('eliminate', { pid: b.dataset.out })));
  document.querySelectorAll('[data-revive]').forEach((b) => (b.onclick = () => act('revive', { pid: b.dataset.revive })));
  document.querySelectorAll('[data-newcode]').forEach((b) => (b.onclick = () => confirm(`${name(b.dataset.newcode)} 님의 암호를 새로 발급할까요?`) && act('newCode', { pid: b.dataset.newcode })));
  document.querySelectorAll('[data-kick]').forEach((b) => (b.onclick = () => confirm(`${name(b.dataset.kick)} 님을 퇴장시킬까요?`) && act('kick', { pid: b.dataset.kick })));
  document.querySelectorAll('[data-take]').forEach((b) => (b.onclick = () => {
    const [pid, uid] = b.dataset.take.split(':');
    confirm('이 초능력을 회수할까요?') && act('takeAbility', { pid, uid });
  }));
}
document.addEventListener('focusout', () => setTimeout(() => { if (dirty && S && !$('#pTable').contains(document.activeElement)) renderTable(); }, 50));
setInterval(() => { if (S && S.players.some((p) => p.bomb) && !$('#pTable').contains(document.activeElement)) renderTable(); }, 1000);

function rewardText(r) {
  if (r === 'none') return '보상 없음';
  if (r === 'random') return '랜덤 초능력';
  if (r === 'revive') return '팀 전원 부활';
  return ABILITIES[r] ? `${ABILITIES[r].icon} ${ABILITIES[r].name}` : r;
}

function renderMissions() {
  const REP = { pending: '⏳ 대기', approved: '✅ 승인', rejected: '❌ 반려' };
  $('#missionList').innerHTML = S.missions.slice().reverse().map((m) => `
    <div class="mission" style="${m.status === 'active' ? '' : 'opacity:.55;border-left-color:#555'}">
      <div class="row"><div class="title grow">${m.status === 'active' ? '🚨' : '🏁'} ${esc(m.title)}</div>
        ${m.status === 'active' ? `<button class="btn sm" data-close="${m.id}">마감</button>` : '<span class="muted">마감됨</span>'}</div>
      <div class="muted">보상: ${esc(rewardText(m.reward))}</div>
      ${m.reports.map((r) => `<div class="report"><span class="team-badge" style="background:${team(r.teamId).color}">${esc(team(r.teamId).name)}</span>
        <span class="grow muted">${esc(r.byName)} 보고 · ${REP[r.status]}</span>
        ${r.status === 'pending' ? `<button class="btn sm good" data-approve="${m.id}:${r.teamId}">승인</button>
        <button class="btn sm" data-approve1="${m.id}:${r.teamId}" title="승인하고 미션 마감 (선착순 1팀)">승인+마감</button>
        <button class="btn sm" data-reject="${m.id}:${r.teamId}">반려</button>` : ''}</div>`).join('') || '<div class="muted">아직 보고한 팀이 없습니다.</div>'}
    </div>`).join('');
  const split = (v) => { const [missionId, teamId] = v.split(':'); return { missionId, teamId }; };
  document.querySelectorAll('[data-approve]').forEach((b) => (b.onclick = () => act('approveReport', split(b.dataset.approve), '승인! 보상이 지급되었습니다.')));
  document.querySelectorAll('[data-approve1]').forEach((b) => (b.onclick = () => act('approveReport', { ...split(b.dataset.approve1), closeAfter: true }, '승인 후 마감!')));
  document.querySelectorAll('[data-reject]').forEach((b) => (b.onclick = () => act('rejectReport', split(b.dataset.reject))));
  document.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => act('closeMission', { missionId: b.dataset.close })));
}

// 미션 보고가 들어오면 관제탑에도 소리로 알림
let lastPending = 0;
socket.on('state', (s) => {
  const pending = s.missions.reduce((n, m) => n + m.reports.filter((r) => r.status === 'pending').length, 0);
  if (pending > lastPending) RM.alarm({ title: '📨 미션 완료 보고', body: '승인 대기 중인 보고가 있습니다.', level: 'info', small: true });
  lastPending = pending;
});
