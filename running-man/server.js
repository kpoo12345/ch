// 교회 스마트 런닝맨 - 실시간 게임 서버
const express = require('express');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { Server } = require('socket.io');
const webpush = require('web-push');
const ABILITIES = require('./public/abilities.js');

const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'rooms.json');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { pingInterval: 10000, pingTimeout: 20000 });

app.set('trust proxy', true);
app.use(express.static(path.join(__dirname, 'public')));

// ───────────────────────── 인터넷 주소 / 잠금화면 푸시 ─────────────────────────
// 인터넷(HTTPS) 주소: npm run online 이 자동으로 채움. Render 에서는 RENDER_EXTERNAL_URL 사용
let publicUrl = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || null;
const setPublicUrl = (u) => { publicUrl = u; io.emit('publicUrl', u); };

// VAPID 키: 환경변수가 없으면 처음 실행 때 만들어 data/vapid.json 에 저장
function loadVapid() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  }
  const file = path.join(DATA_DIR, 'vapid.json');
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {}
  const keys = webpush.generateVAPIDKeys();
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(file, JSON.stringify(keys)); } catch (e) {}
  return keys;
}
const VAPID = loadVapid();
webpush.setVapidDetails('mailto:running-man@example.com', VAPID.publicKey, VAPID.privateKey);

let sendPush = (sub, payload, opts) => webpush.sendNotification(sub, payload, opts);
const setPushSender = (fn) => { sendPush = fn; }; // 테스트용

app.get('/api/push-key', (req, res) => res.json({ key: VAPID.publicKey }));

// 홈 화면에 추가했을 때 이 방·이 플레이어로 바로 열리도록 방마다 manifest 를 만듦
app.get('/manifest.webmanifest', (req, res) => {
  const room = String(req.query.room || '').replace(/[^A-Za-z]/g, '').slice(0, 4).toUpperCase();
  const t = String(req.query.t || '').replace(/[^a-f0-9]/g, '').slice(0, 64);
  res.type('application/manifest+json').send(JSON.stringify({
    name: '교회 스마트 런닝맨',
    short_name: '런닝맨',
    start_url: room ? `/play.html?room=${room}${t ? '&t=' + t : ''}` : '/',
    scope: '/',
    display: 'standalone',
    background_color: '#0f1117',
    theme_color: '#0f1117',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    ],
  }));
});

// 같은 Wi‑Fi의 폰이 접속할 수 있는 이 컴퓨터의 내부 IP 목록
app.get('/api/info', (req, res) => {
  const ips = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) {
      if (ni.family === 'IPv4' && !ni.internal) ips.push(ni.address);
    }
  }
  res.json({ ips, port: Number(PORT), publicUrl });
});

app.get('/api/qr', async (req, res) => {
  const text = String(req.query.text || '').slice(0, 500);
  if (!text) return res.status(400).end();
  try {
    const png = await QRCode.toBuffer(text, { width: 600, margin: 2, errorCorrectionLevel: 'M' });
    res.type('png').send(png);
  } catch (e) {
    res.status(500).end();
  }
});

// ───────────────────────── 게임 상태 ─────────────────────────
const TEAM_PRESETS = [
  { name: '레드팀', color: '#ef4444' },
  { name: '블루팀', color: '#3b82f6' },
  { name: '그린팀', color: '#22c55e' },
  { name: '옐로팀', color: '#eab308' },
  { name: '퍼플팀', color: '#a855f7' },
  { name: '오렌지팀', color: '#f97316' },
];
const ABILITY_KEYS = Object.keys(ABILITIES);

/** @type {Record<string, any>} */
let rooms = {};

const now = () => Date.now();
const rid = (n = 8) => crypto.randomBytes(n).toString('hex');
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

function newRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code;
  do {
    code = Array.from({ length: 4 }, () => pick(chars)).join('');
  } while (rooms[code]);
  return code;
}

function makeTeams(count) {
  return TEAM_PRESETS.slice(0, count).map((t, i) => ({ id: 't' + (i + 1), name: t.name, color: t.color }));
}

function newSecretCode(room) {
  for (let i = 0; i < 10000; i++) {
    const c = String(1000 + Math.floor(Math.random() * 9000));
    if (!room.usedCodes.includes(c)) {
      room.usedCodes.push(c);
      return c;
    }
  }
  throw new Error('암호가 모두 소진되었습니다');
}

function createRoom() {
  const code = newRoomCode();
  rooms[code] = {
    code,
    adminKey: rid(12),
    createdAt: now(),
    status: 'lobby', // lobby | playing | paused | ended
    pausedAt: null,
    teams: makeTeams(2),
    players: {},
    usedCodes: [],
    timeStop: null, // { by, until }
    silence: {}, // teamId -> until
    links: [], // 큐피드 [{a,b}]
    missions: [],
    alarms: [],
    feed: [],
    winner: null,
  };
  addFeed(rooms[code], '🏁 방이 개설되었습니다. QR코드로 입장하세요!', 'system');
  save();
  return rooms[code];
}

function addFeed(room, text, type = 'info') {
  room.feed.push({ id: rid(4), t: now(), text, type });
  if (room.feed.length > 200) room.feed.splice(0, room.feed.length - 200);
}

const alivePlayers = (room) => Object.values(room.players).filter((p) => p.alive);
const teamOf = (room, teamId) => room.teams.find((t) => t.id === teamId);
const teamName = (room, teamId) => (teamOf(room, teamId) || { name: '무소속' }).name;
const label = (room, p) => `[${teamName(room, p.teamId)}] ${p.name}`;

function smallestTeam(room) {
  const counts = Object.fromEntries(room.teams.map((t) => [t.id, 0]));
  for (const p of Object.values(room.players)) if (counts[p.teamId] !== undefined) counts[p.teamId]++;
  return room.teams.reduce((a, b) => (counts[b.id] < counts[a.id] ? b : a)).id;
}

function autoAssign(room) {
  const list = shuffle(Object.values(room.players));
  list.forEach((p, i) => (p.teamId = room.teams[i % room.teams.length].id));
}

function giveAbility(room, p, key) {
  if (key === 'random') key = pick(ABILITY_KEYS);
  if (!ABILITIES[key]) return null;
  p.abilities.push({ uid: rid(4), key });
  return key;
}

// ─── 이름표 공격 처리 (패시브 능력 순서대로 판정) ───
// 반환: { result: 'out'|'blocked'|'reflected'|'armor'|'invisible'|'none', text }
function hit(room, target, attacker, via) {
  if (!target.alive) return { result: 'none', text: '이미 아웃된 상대입니다.' };
  const t = now();

  if (target.invisibleUntil > t) {
    addFeed(room, `👻 ${label(room, target)} 님은 투명인간 상태! 공격이 무효화되었습니다.`, 'ability');
    notify(room, target.id, '👻 투명 방어', '누군가 당신을 공격했지만 투명 상태라 무효!');
    return { result: 'invisible', text: '상대가 투명인간 상태입니다! 공격 무효 👻' };
  }

  const take = (key) => {
    const i = target.abilities.findIndex((a) => a.key === key);
    if (i < 0) return false;
    target.abilities.splice(i, 1);
    return true;
  };

  if (via !== 'mirror' && attacker && attacker.alive && attacker.id !== target.id && take('mirror')) {
    addFeed(room, `🪞 반사 거울 발동! ${label(room, attacker)} 님의 공격이 튕겨나갑니다!`, 'ability');
    notify(room, target.id, '🪞 반사 거울 발동!', `${attacker.name} 님의 공격을 반사했습니다!`);
    hit(room, attacker, target, 'mirror');
    return { result: 'reflected', text: '🪞 상대의 반사 거울에 공격이 튕겨 나왔습니다!' };
  }
  if (take('shield')) {
    addFeed(room, `🛡️ 불사조 발동! ${label(room, target)} 님이 공격을 막아냈습니다.`, 'ability');
    notify(room, target.id, '🛡️ 불사조 발동!', '공격을 1회 막아냈습니다. 이제 방패가 없습니다!');
    return { result: 'blocked', text: '🛡️ 상대의 불사조 방패에 막혔습니다!' };
  }
  if (take('armor')) {
    addFeed(room, `👑 ${label(room, target)} 님의 철갑 이름표가 부서졌습니다!`, 'ability');
    notify(room, target.id, '👑 철갑 파괴!', '철갑 이름표가 부서졌습니다. 다음 공격엔 아웃됩니다!');
    return { result: 'armor', text: '👑 철갑 이름표를 부쉈습니다! 한 번 더 입력하면 아웃!' };
  }
  eliminate(room, target, attacker, via);
  return { result: 'out', text: `🎯 ${target.name} 님을 아웃시켰습니다!` };
}

const VIA_TEXT = {
  attack: '이름표 암호 입력',
  deathnote: '📓 데스노트',
  mirror: '🪞 반사 거울',
  magnet: '🧲 자석 동반 탈락',
  cupid: '💞 큐피드 연쇄',
  bomb: '💣 시한폭탄 폭발',
  admin: '관제탑',
};

function eliminate(room, target, killer, via, seen = new Set()) {
  if (!target.alive || seen.has(target.id)) return;
  seen.add(target.id);
  target.alive = false;
  target.bomb = null;
  target.invisibleUntil = 0;

  const how = VIA_TEXT[via] || via;
  if (killer && killer.id !== target.id) {
    addFeed(room, `💥 ${label(room, target)} OUT! (${how} · by ${killer.name})`, 'out');
    if (['attack', 'deathnote', 'mirror'].includes(via)) {
      killer.kills++;
      if (killer.bomb) {
        killer.bomb = null;
        addFeed(room, `✂️ ${label(room, killer)} 님이 시한폭탄을 해체했습니다!`, 'ability');
        notify(room, killer.id, '✂️ 폭탄 해체 성공!', '누군가를 아웃시켜 시한폭탄이 해체되었습니다.');
      }
    }
  } else {
    addFeed(room, `💥 ${label(room, target)} OUT! (${how})`, 'out');
  }
  notify(room, target.id, '💥 아웃!', killer ? `${killer.name} 님에 의해 아웃되었습니다. (${how})` : `아웃되었습니다. (${how})`, 'danger');

  // 🧲 자석 인간: 나를 아웃시킨 사람도 동반 탈락
  if (killer && killer.alive && killer.id !== target.id && via !== 'admin') {
    const i = target.abilities.findIndex((a) => a.key === 'magnet');
    if (i >= 0) {
      target.abilities.splice(i, 1);
      addFeed(room, `🧲 자석 인간 발동! ${label(room, killer)} 님도 끌려갑니다!`, 'ability');
      eliminate(room, killer, target, 'magnet', seen);
    }
  }

  // 💞 큐피드 연쇄 아웃
  const linked = room.links.filter((l) => l.a === target.id || l.b === target.id);
  room.links = room.links.filter((l) => !linked.includes(l));
  for (const l of linked) {
    const partner = room.players[l.a === target.id ? l.b : l.a];
    if (partner && partner.alive) {
      addFeed(room, `💞 운명 공동체! ${label(room, partner)} 님도 함께 쓰러집니다.`, 'ability');
      eliminate(room, partner, null, 'cupid', seen);
    }
  }
  checkWin(room);
}

function revive(room, p, by) {
  if (p.alive) return false;
  p.alive = true;
  p.wrongTries = 0;
  p.lockUntil = 0;
  addFeed(room, `✨ ${label(room, p)} 부활!${by ? ` (${by})` : ''}`, 'revive');
  notify(room, p.id, '✨ 부활!', '다시 게임에 참여하세요!', 'good');
  return true;
}

function checkWin(room) {
  if (room.status !== 'playing') return;
  const aliveTeams = new Set(alivePlayers(room).map((p) => p.teamId));
  const teamsWithPlayers = new Set(Object.values(room.players).map((p) => p.teamId));
  if (teamsWithPlayers.size < 2) return;
  if (aliveTeams.size <= 1) {
    room.status = 'ended';
    const winId = [...aliveTeams][0] || null;
    room.winner = winId;
    const msg = winId ? `🏆 ${teamName(room, winId)} 최종 승리!` : '모든 플레이어가 아웃되었습니다. 무승부!';
    addFeed(room, msg, 'system');
    broadcastAlarm(room, { title: '🏁 게임 종료', body: msg, level: 'good' });
  }
}

// ───────────────────────── 초능력 사용 ─────────────────────────
function useAbility(room, p, uid, args) {
  const idx = p.abilities.findIndex((a) => a.uid === uid);
  if (idx < 0) return { ok: false, msg: '보유하지 않은 능력입니다.' };
  const key = p.abilities[idx].key;
  const ab = ABILITIES[key];
  if (ab.type !== 'active') return { ok: false, msg: '패시브 능력은 위기 시 자동 발동됩니다.' };
  const t = now();
  const consume = () => p.abilities.splice(p.abilities.findIndex((a) => a.uid === uid), 1);
  const P = (id) => room.players[id];
  const enemyAlive = (id) => {
    const x = P(id);
    if (!x || !x.alive) return { err: '살아있는 대상을 선택하세요.' };
    if (x.teamId === p.teamId) return { err: '상대 팀만 선택할 수 있습니다.' };
    return { x };
  };

  switch (key) {
    case 'deathnote': {
      const { x, err } = enemyAlive(args.target);
      if (err) return { ok: false, msg: err };
      consume();
      addFeed(room, `📓 ${label(room, p)} 님이 데스노트에 ${x.name} 님의 이름을 적었습니다…`, 'ability');
      const r = hit(room, x, p, 'deathnote');
      return { ok: true, msg: r.text };
    }
    case 'timestop': {
      consume();
      room.timeStop = { by: p.id, until: t + ab.duration * 1000 };
      addFeed(room, `⏳ ${label(room, p)} 님이 시간을 멈췄습니다! (20초간 다른 사람 공격·능력 봉인)`, 'ability');
      broadcastAlarm(room, { title: '⏳ 시간 정지!', body: `${p.name} 님이 20초간 시간을 멈췄습니다. 공격과 능력이 봉인됩니다!`, level: 'warn' }, p.id);
      return { ok: true, msg: '⏳ 20초간 당신만 움직일 수 있습니다!' };
    }
    case 'invisible': {
      consume();
      p.invisibleUntil = t + ab.duration * 1000;
      return { ok: true, msg: '👻 30초간 투명인간! 공격이 무효화됩니다.' };
    }
    case 'clone': {
      consume();
      p.code = newSecretCode(room);
      addFeed(room, `🎭 ${label(room, p)} 님이 분신술로 암호를 바꿨습니다!`, 'ability');
      return { ok: true, msg: `🎭 새 암호: ${p.code}  — 이름표를 새로 써서 붙이세요!` };
    }
    case 'angel': {
      const x = P(args.target);
      if (!x || x.alive || x.teamId !== p.teamId) return { ok: false, msg: '아웃된 우리 팀원을 선택하세요.' };
      consume();
      revive(room, x, `👼 ${p.name} 님의 부활의 천사`);
      return { ok: true, msg: `👼 ${x.name} 님을 부활시켰습니다!` };
    }
    case 'clairvoyance': {
      consume();
      p.clairUntil = t + ab.duration * 1000;
      return { ok: true, msg: '👁️ 20초간 상대 팀을 투시합니다!' };
    }
    case 'silence': {
      const team = teamOf(room, args.team);
      if (!team || team.id === p.teamId) return { ok: false, msg: '상대 팀을 선택하세요.' };
      consume();
      room.silence[team.id] = t + ab.duration * 1000;
      addFeed(room, `🤐 ${label(room, p)} 님이 ${team.name}에 침묵의 저주를 걸었습니다! (30초 공격 봉인)`, 'ability');
      for (const x of Object.values(room.players)) {
        if (x.teamId === team.id) notify(room, x.id, '🤐 침묵의 저주!', '30초간 우리 팀의 공격이 봉인됩니다!', 'warn');
      }
      return { ok: true, msg: `🤐 ${team.name} 30초 침묵!` };
    }
    case 'cupid': {
      const a = P(args.target);
      const b = P(args.target2);
      if (!a || !b || a.id === b.id || !a.alive || !b.alive) return { ok: false, msg: '서로 다른 생존자 2명을 선택하세요.' };
      consume();
      room.links.push({ a: a.id, b: b.id });
      addFeed(room, `💞 큐피드의 화살! ${a.name} ♥ ${b.name} 운명 공동체가 되었습니다.`, 'ability');
      notify(room, a.id, '💞 운명 공동체', `${b.name} 님과 연결되었습니다. 한 명이 아웃되면 함께 아웃!`, 'warn');
      notify(room, b.id, '💞 운명 공동체', `${a.name} 님과 연결되었습니다. 한 명이 아웃되면 함께 아웃!`, 'warn');
      return { ok: true, msg: `💞 ${a.name} ♥ ${b.name} 연결 완료!` };
    }
    case 'bomb': {
      const { x, err } = enemyAlive(args.target);
      if (err) return { ok: false, msg: err };
      if (x.bomb) return { ok: false, msg: '이미 폭탄이 설치된 상대입니다.' };
      consume();
      x.bomb = { by: p.id, until: t + ab.duration * 1000 };
      addFeed(room, `💣 ${label(room, x)} 님에게 시한폭탄이 설치되었습니다! 40초 안에 누군가를 아웃시켜야 합니다!`, 'ability');
      notify(room, x.id, '💣 시한폭탄 부착!', '40초 안에 누군가를 아웃시키지 못하면 폭발합니다!', 'danger');
      return { ok: true, msg: `💣 ${x.name} 님에게 폭탄 설치!` };
    }
    case 'roulette': {
      const cands = alivePlayers(room).filter((x) => x.id !== p.id);
      if (!cands.length) return { ok: false, msg: '폭로할 대상이 없습니다.' };
      consume();
      const x = pick(cands);
      addFeed(room, `🎲 운명의 룰렛! ${label(room, x)} 님의 암호 앞자리는 【${x.code.slice(0, 2)}**】`, 'ability');
      notify(room, x.id, '🎲 암호 폭로!', `당신의 암호 앞 2자리(${x.code.slice(0, 2)})가 전체에 공개되었습니다!`, 'warn');
      return { ok: true, msg: `🎲 ${x.name} 님의 암호 앞자리를 폭로했습니다!` };
    }
  }
  return { ok: false, msg: '알 수 없는 능력입니다.' };
}

// 플레이어가 지금 공격·능력을 쓸 수 있는지
function blockedReason(room, p, forAttack) {
  const t = now();
  if (room.status === 'lobby') return '아직 게임이 시작되지 않았습니다.';
  if (room.status === 'paused') return '🕊️ 일시 휴전 중입니다.';
  if (room.status === 'ended') return '게임이 종료되었습니다.';
  if (!p.alive) return '아웃된 상태입니다.';
  if (room.timeStop && room.timeStop.until > t && room.timeStop.by !== p.id) return '⏳ 시간이 멈춰 있습니다!';
  if (forAttack && (room.silence[p.teamId] || 0) > t) return '🤐 침묵의 저주로 공격이 봉인되었습니다!';
  if (forAttack && p.lockUntil > t) return `🔒 오입력 잠금 중 (${Math.ceil((p.lockUntil - t) / 1000)}초)`;
  return null;
}

const WRONG_LOCK_SEC = [5, 15, 60];
const WRONG_RESET_MS = 2 * 60 * 1000;
function attack(room, p, codeRaw) {
  const code = String(codeRaw || '').replace(/\D/g, '');
  const blocked = blockedReason(room, p, true);
  if (blocked) return { ok: false, msg: blocked };
  if (code.length !== 4) return { ok: false, msg: '4자리 숫자를 입력하세요.' };
  if (code === p.code) return { ok: false, msg: '자기 자신의 암호입니다 😅' };

  const target = Object.values(room.players).find((x) => x.code === code);
  if (!target) {
    // 무작위로 숫자를 찍어 맞히는 것을 막기 위해 틀릴수록 잠금이 길어짐
    if (now() - (p.lastWrongAt || 0) > WRONG_RESET_MS) p.wrongTries = 0;
    p.wrongTries = (p.wrongTries || 0) + 1;
    p.lastWrongAt = now();
    const sec = WRONG_LOCK_SEC[Math.min(p.wrongTries, WRONG_LOCK_SEC.length) - 1];
    p.lockUntil = now() + sec * 1000;
    const why = room.usedCodes.includes(code) ? '🎭 분신술 등으로 무효화된 암호입니다!' : '❌ 없는 암호입니다.';
    return { ok: false, msg: `${why} ${sec}초간 잠깁니다.${p.wrongTries >= 2 ? ' (계속 틀리면 더 길게 잠겨요)' : ''}` };
  }
  if (!target.alive) return { ok: false, msg: '이미 아웃된 사람의 이름표입니다.' };
  if (target.teamId === p.teamId) return { ok: false, msg: '같은 팀입니다! 🤝' };
  p.wrongTries = 0;
  const r = hit(room, target, p, 'attack');
  return { ok: true, msg: r.text, result: r.result };
}

// ───────────────────────── 매초 타이머 처리 ─────────────────────────
setInterval(() => {
  const t = now();
  for (const room of Object.values(rooms)) {
    if (room.status !== 'playing') continue;
    let changed = false;
    if (room.timeStop && room.timeStop.until <= t) {
      room.timeStop = null;
      addFeed(room, '⏳ 시간이 다시 흐릅니다!', 'ability');
      changed = true;
    }
    for (const [tid, until] of Object.entries(room.silence)) {
      if (until <= t) {
        delete room.silence[tid];
        addFeed(room, `🗣️ ${teamName(room, tid)}의 침묵이 풀렸습니다.`, 'ability');
        changed = true;
      }
    }
    for (const p of Object.values(room.players)) {
      if (p.bomb && p.bomb.until <= t) {
        const bomber = room.players[p.bomb.by];
        p.bomb = null;
        changed = true;
        if (p.alive) {
          addFeed(room, `💣 콰광! ${label(room, p)} 님의 시한폭탄이 폭발했습니다!`, 'out');
          eliminate(room, p, bomber && bomber.alive ? bomber : null, 'bomb');
          if (room.status !== 'playing') break;
        }
      }
      if (p.invisibleUntil && p.invisibleUntil <= t) { p.invisibleUntil = 0; changed = true; }
      if (p.clairUntil && p.clairUntil <= t) { p.clairUntil = 0; changed = true; }
    }
    if (changed) sync(room);
  }
}, 1000);

// 휴전 동안 멈춘 시간만큼 모든 타이머를 뒤로 미룸
function shiftTimers(room, delta) {
  if (room.timeStop) room.timeStop.until += delta;
  for (const k of Object.keys(room.silence)) room.silence[k] += delta;
  for (const p of Object.values(room.players)) {
    if (p.bomb) p.bomb.until += delta;
    if (p.invisibleUntil) p.invisibleUntil += delta;
    if (p.clairUntil) p.clairUntil += delta;
    if (p.lockUntil) p.lockUntil += delta;
  }
}

// ───────────────────────── 화면 데이터 ─────────────────────────
function publicPlayers(room) {
  return Object.values(room.players)
    .sort((a, b) => a.joinedAt - b.joinedAt)
    .map((p) => ({ id: p.id, name: p.name, teamId: p.teamId, alive: p.alive, connected: p.connected, kills: p.kills }));
}

function roomBase(room) {
  return {
    code: room.code,
    status: room.status,
    teams: room.teams,
    winner: room.winner,
    timeStop: room.timeStop ? { byName: (room.players[room.timeStop.by] || {}).name, by: room.timeStop.by, until: room.timeStop.until } : null,
    silence: room.silence,
    links: room.links.map((l) => ({ a: (room.players[l.a] || {}).name, b: (room.players[l.b] || {}).name })),
    feed: room.feed.slice(-40),
    serverNow: now(),
  };
}

function playerView(room, p) {
  const t = now();
  const reveal =
    p.clairUntil > t
      ? alivePlayers(room)
          .filter((x) => x.teamId !== p.teamId)
          .map((x) => ({ name: x.name, teamId: x.teamId, prefix: x.code.slice(0, 2), abilities: x.abilities.map((a) => a.key) }))
      : null;
  const myTeamMissions = room.missions
    .filter((m) => m.status === 'active' || m.reports.some((r) => r.teamId === p.teamId))
    .slice(-10)
    .map((m) => {
      const rep = m.reports.find((r) => r.teamId === p.teamId);
      return { id: m.id, title: m.title, desc: m.desc, reward: m.reward, status: m.status, myReport: rep ? rep.status : null };
    });
  return {
    ...roomBase(room),
    me: {
      id: p.id,
      name: p.name,
      code: p.code,
      teamId: p.teamId,
      alive: p.alive,
      kills: p.kills,
      abilities: p.abilities,
      lockUntil: p.lockUntil,
      invisibleUntil: p.invisibleUntil,
      clairUntil: p.clairUntil,
      bomb: p.bomb ? { until: p.bomb.until } : null,
      push: !!p.push,
    },
    players: publicPlayers(room),
    missions: myTeamMissions,
    alarms: (room.alarms || [])
      .filter((a) => t - a.t < ALARM_REPLAY_MS && a.t >= p.joinedAt - 1000 && (!a.teamId || a.teamId === p.teamId) && a.except !== p.id)
      .map(({ id, t: at, title, body, level }) => ({ id, t: at, title, body, level })),
    reveal,
  };
}

function adminView(room) {
  return {
    ...roomBase(room),
    players: Object.values(room.players)
      .sort((a, b) => a.joinedAt - b.joinedAt)
      .map((p) => ({
        id: p.id, name: p.name, code: p.code, teamId: p.teamId, alive: p.alive, connected: p.connected, kills: p.kills,
        abilities: p.abilities, invisibleUntil: p.invisibleUntil, bomb: p.bomb, lockUntil: p.lockUntil, push: !!p.push,
      })),
    missions: room.missions,
  };
}

// 변경 사항을 같은 틱에 모아 한 번만 전송
const pendingSync = new Set();
function sync(room) {
  if (pendingSync.has(room.code)) return;
  pendingSync.add(room.code);
  setImmediate(() => {
    pendingSync.delete(room.code);
    for (const s of io.sockets.sockets.values()) {
      if (s.data.room !== room.code) continue;
      if (s.data.role === 'admin') s.emit('state', adminView(room));
      else if (s.data.role === 'player' && room.players[s.data.pid]) s.emit('state', playerView(room, room.players[s.data.pid]));
    }
    save();
  });
}

function socketsOf(room, pid) {
  return [...io.sockets.sockets.values()].filter((s) => s.data.room === room.code && s.data.pid === pid);
}
function notify(room, pid, title, body, level = 'info') {
  for (const s of socketsOf(room, pid)) s.emit('alarm', { title, body, level, small: true });
  const p = room.players[pid];
  if (p) pushTo(room, p, { title, body, level });
}

// 화면을 보고 있는 폰이 없을 때만 잠금화면 알림을 보냄 (보고 있으면 화면 팝업으로 충분)
function pushTo(room, p, { title, body, level, id }, force = false) {
  if (!p.push) return;
  if (!force && socketsOf(room, p.id).some((s) => s.data.visible)) return;
  const payload = JSON.stringify({
    title, body: body || '', level: level || 'info', tag: id || rid(4),
    url: `/play.html?room=${room.code}`,
  });
  Promise.resolve()
    .then(() => sendPush(p.push, payload, { TTL: 180, urgency: 'high' }))
    .catch((err) => {
      if (err.statusCode === 404 || err.statusCode === 410) { p.push = null; save(); }
      else console.error('푸시 실패:', err.statusCode || '', err.body || err.message);
    });
}
// 전체 알람은 방에 기록해 두고 상태와 함께 보냄 → 화면이 꺼져 있던 폰도 다시 켜면 놓친 알람을 봄
function broadcastAlarm(room, alarm, exceptPid, teamId) {
  room.alarms = room.alarms || [];
  room.alarms.push({ id: rid(4), t: now(), title: alarm.title, body: alarm.body || '', level: alarm.level || 'info', teamId: teamId || null, except: exceptPid || null });
  if (room.alarms.length > 30) room.alarms.splice(0, room.alarms.length - 30);
  const rec = room.alarms[room.alarms.length - 1];
  for (const p of Object.values(room.players)) {
    if ((teamId && p.teamId !== teamId) || p.id === exceptPid) continue;
    pushTo(room, p, rec);
  }
  sync(room);
}
const ALARM_REPLAY_MS = 3 * 60 * 1000;

// ───────────────────────── 저장/복구 ─────────────────────────
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(DATA_FILE + '.tmp', JSON.stringify(rooms));
      fs.renameSync(DATA_FILE + '.tmp', DATA_FILE);
    } catch (e) {
      console.error('저장 실패:', e.message);
    }
  }, 500);
}
try {
  if (fs.existsSync(DATA_FILE)) {
    rooms = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    for (const r of Object.values(rooms)) for (const p of Object.values(r.players)) p.connected = false;
    console.log(`저장된 방 ${Object.keys(rooms).length}개를 불러왔습니다.`);
  }
} catch (e) {
  console.error('저장 파일을 읽지 못했습니다:', e.message);
}

// 3일 지난 방은 자동 정리
function cleanupRooms() {
  const limit = now() - 3 * 24 * 60 * 60 * 1000;
  for (const [code, r] of Object.entries(rooms)) if (r.createdAt < limit) delete rooms[code];
  save();
}
cleanupRooms();
setInterval(cleanupRooms, 60 * 60 * 1000).unref();

// ───────────────────────── 소켓 이벤트 ─────────────────────────
const safe = (fn) => (...args) => {
  const cb = typeof args[args.length - 1] === 'function' ? args.pop() : () => {};
  try {
    cb(fn(...args) || { ok: true });
  } catch (e) {
    console.error(e);
    cb({ ok: false, msg: '서버 오류: ' + e.message });
  }
};
const clean = (s, n) => String(s || '').replace(/[<>]/g, '').trim().slice(0, n);

io.on('connection', (socket) => {
  socket.on('admin:create', safe(() => {
    const room = createRoom();
    return { ok: true, room: room.code, adminKey: room.adminKey };
  }));

  socket.on('admin:join', safe(({ room: code, adminKey } = {}) => {
    const room = rooms[String(code || '').toUpperCase()];
    if (!room || room.adminKey !== adminKey) return { ok: false, msg: '방이 없거나 관리자 키가 틀립니다.' };
    socket.data = { room: room.code, role: 'admin' };
    socket.emit('state', adminView(room));
    return { ok: true };
  }));

  socket.on('admin:action', safe((a = {}) => {
    const room = rooms[socket.data.room];
    if (!room || socket.data.role !== 'admin') return { ok: false, msg: '관리자 권한이 없습니다.' };
    const res = adminAction(room, a);
    sync(room);
    return res;
  }));

  socket.on('player:join', safe(({ room: code, name, token } = {}) => {
    const room = rooms[String(code || '').toUpperCase().trim()];
    if (!room) return { ok: false, msg: '존재하지 않는 방 코드입니다.' };
    let p = token && Object.values(room.players).find((x) => x.token === token);
    if (!p) {
      name = clean(name, 12);
      if (!name) return { ok: false, msg: '닉네임을 입력하세요.' };
      const names = new Set(Object.values(room.players).map((x) => x.name));
      let n = name;
      for (let i = 2; names.has(n); i++) n = `${name}${i}`;
      p = {
        id: rid(4), token: rid(16), name: n, code: newSecretCode(room), teamId: smallestTeam(room),
        alive: true, abilities: [], kills: 0, joinedAt: now(), wrongTries: 0, lockUntil: 0,
        invisibleUntil: 0, clairUntil: 0, bomb: null, connected: true,
      };
      room.players[p.id] = p;
      addFeed(room, `🙋 ${label(room, p)} 님 입장`, 'join');
    }
    p.connected = true;
    socket.data = { room: room.code, role: 'player', pid: p.id, visible: true };
    sync(room);
    return { ok: true, token: p.token };
  }));

  const asPlayer = (fn) => safe((args = {}) => {
    const room = rooms[socket.data.room];
    const p = room && socket.data.role === 'player' && room.players[socket.data.pid];
    if (!p) return { ok: false, msg: '먼저 입장하세요.' };
    const res = fn(room, p, args);
    sync(room);
    return res;
  });

  socket.on('player:push', asPlayer((room, p, { sub }) => {
    if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys) return { ok: false, msg: '알림 등록 정보가 올바르지 않습니다.' };
    p.push = { endpoint: sub.endpoint, keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) } };
    return { ok: true };
  }));

  socket.on('player:pushTest', asPlayer((room, p) => {
    if (!p.push) return { ok: false, msg: '먼저 알림을 켜 주세요.' };
    setTimeout(() => pushTo(room, p, { title: '🔔 알림 테스트 성공!', body: '게임 중 알람이 이렇게 잠금화면에 뜹니다.', level: 'good' }, true), 5000);
    return { ok: true, msg: '5초 뒤 알림이 옵니다. 지금 화면을 꺼 보세요!' };
  }));

  socket.on('player:visibility', ({ visible } = {}) => { socket.data.visible = !!visible; });

  socket.on('player:attack', asPlayer((room, p, { code }) => attack(room, p, code)));

  socket.on('player:ability', asPlayer((room, p, args) => {
    const blocked = blockedReason(room, p, false);
    if (blocked) return { ok: false, msg: blocked };
    return useAbility(room, p, args.uid, args);
  }));

  socket.on('player:report', asPlayer((room, p, { missionId }) => {
    const m = room.missions.find((x) => x.id === missionId);
    if (!m || m.status !== 'active') return { ok: false, msg: '진행 중인 미션이 아닙니다.' };
    const existing = m.reports.find((r) => r.teamId === p.teamId);
    if (existing && existing.status !== 'rejected') return { ok: false, msg: '이미 우리 팀이 보고했습니다.' };
    if (existing) m.reports.splice(m.reports.indexOf(existing), 1);
    m.reports.push({ teamId: p.teamId, by: p.id, byName: p.name, at: now(), status: 'pending' });
    addFeed(room, `📨 ${teamName(room, p.teamId)}이(가) 「${m.title}」 미션 완료를 보고했습니다.`, 'mission');
    return { ok: true, msg: '관제탑에 완료 보고를 보냈습니다! 승인을 기다리세요.' };
  }));

  socket.on('disconnect', () => {
    const room = rooms[socket.data.room];
    if (!room || socket.data.role !== 'player') return;
    const p = room.players[socket.data.pid];
    if (p && socketsOf(room, p.id).length === 0) {
      p.connected = false;
      sync(room);
    }
  });
});

// ───────────────────────── 관제탑 명령 ─────────────────────────
function adminAction(room, a) {
  const P = room.players[a.pid];
  const needP = () => {
    if (!P) throw new Error('참가자를 찾을 수 없습니다.');
  };
  switch (a.type) {
    case 'setTeams': {
      const count = Math.max(2, Math.min(TEAM_PRESETS.length, Number(a.count) || 2));
      room.teams = makeTeams(count);
      autoAssign(room);
      addFeed(room, `👥 ${count}개 팀으로 다시 나눴습니다.`, 'system');
      return { ok: true };
    }
    case 'renameTeam': {
      const t = teamOf(room, a.teamId);
      if (t) t.name = clean(a.name, 12) || t.name;
      return { ok: true };
    }
    case 'autoAssign':
      autoAssign(room);
      addFeed(room, '🔀 팀을 무작위로 균등 배정했습니다.', 'system');
      broadcastAlarm(room, { title: '🔀 팀 배정 완료', body: '내 팀을 확인하세요!', level: 'info' });
      return { ok: true };
    case 'movePlayer':
      needP();
      if (!teamOf(room, a.teamId)) throw new Error('팀이 없습니다.');
      P.teamId = a.teamId;
      notify(room, P.id, '🔁 팀 이동', `${teamName(room, a.teamId)}으로 이동되었습니다.`);
      return { ok: true };
    case 'start':
      if (Object.keys(room.players).length < 2) return { ok: false, msg: '참가자가 2명 이상 필요합니다.' };
      if (room.status === 'paused') shiftTimers(room, now() - room.pausedAt);
      room.status = 'playing';
      room.winner = null;
      addFeed(room, '🏃 게임 시작! 상대의 이름표를 노려라!', 'system');
      broadcastAlarm(room, { title: '🏃 게임 시작!', body: '이름표에 내 암호를 적어 붙였나요? 지금부터 추격전 시작!', level: 'good' });
      checkWin(room);
      return { ok: true };
    case 'pause':
      if (room.status !== 'playing') return { ok: false, msg: '진행 중일 때만 휴전할 수 있습니다.' };
      room.status = 'paused';
      room.pausedAt = now();
      addFeed(room, '🕊️ 일시 휴전! 모든 공격이 중지됩니다.', 'system');
      broadcastAlarm(room, { title: '🕊️ 일시 휴전', body: a.body || '모든 공격을 멈추세요!', level: 'warn' });
      return { ok: true };
    case 'end':
      room.status = 'ended';
      addFeed(room, '🏁 관제탑이 게임을 종료했습니다.', 'system');
      broadcastAlarm(room, { title: '🏁 게임 종료', body: '모두 집결 장소로 모여주세요!', level: 'info' });
      return { ok: true };
    case 'reset':
      for (const p of Object.values(room.players)) {
        Object.assign(p, { alive: true, abilities: [], kills: 0, wrongTries: 0, lockUntil: 0, invisibleUntil: 0, clairUntil: 0, bomb: null });
      }
      Object.assign(room, { status: 'lobby', winner: null, timeStop: null, silence: {}, links: [], missions: [], alarms: [] });
      addFeed(room, '🔄 게임이 초기화되었습니다. (암호와 팀은 유지)', 'system');
      return { ok: true };
    case 'revive':
      needP();
      revive(room, P, '관제탑');
      return { ok: true };
    case 'reviveAll':
      for (const p of Object.values(room.players)) if (!p.alive) revive(room, p, '관제탑 전원 부활');
      return { ok: true };
    case 'eliminate':
      needP();
      eliminate(room, P, null, 'admin');
      return { ok: true };
    case 'kick':
      needP();
      for (const s of socketsOf(room, P.id)) { s.emit('kicked'); s.data = {}; }
      room.links = room.links.filter((l) => l.a !== P.id && l.b !== P.id);
      delete room.players[P.id];
      addFeed(room, `🚪 ${P.name} 님이 퇴장 처리되었습니다.`, 'system');
      checkWin(room);
      return { ok: true };
    case 'newCode':
      needP();
      P.code = newSecretCode(room);
      notify(room, P.id, '🔑 암호 변경', `새 암호는 ${P.code} 입니다. 이름표를 새로 쓰세요!`, 'warn');
      return { ok: true };
    case 'giveAbility': {
      needP();
      const key = giveAbility(room, P, a.key || 'random');
      if (!key) throw new Error('능력을 찾을 수 없습니다.');
      const ab = ABILITIES[key];
      notify(room, P.id, `⚡ 초능력 각성! ${ab.icon} ${ab.name}`, ab.desc, 'good');
      addFeed(room, `⚡ ${label(room, P)} 님이 초능력을 얻었습니다!`, 'ability');
      return { ok: true };
    }
    case 'takeAbility':
      needP();
      P.abilities = P.abilities.filter((x) => x.uid !== a.uid);
      return { ok: true };
    case 'giveRandomAll': {
      const targets = alivePlayers(room).filter((p) => !a.teamId || p.teamId === a.teamId);
      for (const p of targets) {
        const ab = ABILITIES[giveAbility(room, p, 'random')];
        notify(room, p.id, `⚡ 초능력 각성! ${ab.icon} ${ab.name}`, ab.desc, 'good');
      }
      addFeed(room, `🎲 ${a.teamId ? teamName(room, a.teamId) : '생존자 전원'}에게 랜덤 초능력이 지급되었습니다! (${targets.length}명)`, 'ability');
      return { ok: true };
    }
    case 'alarm': {
      const title = clean(a.title, 40) || '📢 관제탑 공지';
      const body = clean(a.body, 200);
      addFeed(room, `📢 ${title}${body ? ' — ' + body : ''}`, 'alarm');
      broadcastAlarm(room, { title, body, level: a.level || 'warn' }, null, a.teamId || null);
      return { ok: true };
    }
    case 'createMission': {
      const title = clean(a.title, 40);
      if (!title) return { ok: false, msg: '미션 제목을 입력하세요.' };
      const reward = a.reward || 'random';
      if (!['none', 'random', 'revive'].includes(reward) && !ABILITIES[reward]) return { ok: false, msg: '보상이 올바르지 않습니다.' };
      const m = { id: rid(4), title, desc: clean(a.desc, 300), reward, status: 'active', reports: [], createdAt: now() };
      room.missions.push(m);
      addFeed(room, `🚨 돌발 미션: 「${title}」`, 'mission');
      broadcastAlarm(room, { title: `🚨 돌발 미션! ${title}`, body: `${m.desc}\n보상: ${rewardText(reward)}`, level: 'mission' });
      return { ok: true };
    }
    case 'approveReport':
    case 'rejectReport': {
      const m = room.missions.find((x) => x.id === a.missionId);
      const r = m && m.reports.find((x) => x.teamId === a.teamId);
      if (!r) return { ok: false, msg: '보고를 찾을 수 없습니다.' };
      if (a.type === 'rejectReport') {
        r.status = 'rejected';
        for (const p of Object.values(room.players)) if (p.teamId === a.teamId) notify(room, p.id, '❌ 미션 반려', `「${m.title}」 보고가 반려되었습니다. 다시 도전하세요!`, 'warn');
        return { ok: true };
      }
      r.status = 'approved';
      rewardTeam(room, m, a.teamId);
      if (a.closeAfter) m.status = 'closed';
      return { ok: true };
    }
    case 'closeMission': {
      const m = room.missions.find((x) => x.id === a.missionId);
      if (m) m.status = 'closed';
      return { ok: true };
    }
  }
  return { ok: false, msg: '알 수 없는 명령' };
}

function rewardText(reward) {
  if (reward === 'none') return '없음';
  if (reward === 'random') return '달성 팀 전원 랜덤 초능력 ⚡';
  if (reward === 'revive') return '달성 팀 아웃자 전원 부활 ✨';
  const ab = ABILITIES[reward];
  return ab ? `달성 팀 전원 ${ab.icon} ${ab.name}` : reward;
}

function rewardTeam(room, m, teamId) {
  const members = Object.values(room.players).filter((p) => p.teamId === teamId);
  addFeed(room, `✅ ${teamName(room, teamId)} 「${m.title}」 미션 성공! 보상: ${rewardText(m.reward)}`, 'mission');
  for (const p of members) {
    if (m.reward === 'revive') {
      if (!p.alive) revive(room, p, '미션 보상');
      else notify(room, p.id, '✅ 미션 성공!', `「${m.title}」 성공! 팀원들이 부활합니다.`, 'good');
    } else if (m.reward !== 'none' && p.alive) {
      const ab = ABILITIES[giveAbility(room, p, m.reward)];
      notify(room, p.id, `✅ 미션 성공! ${ab.icon} ${ab.name} 각성!`, ab.desc, 'good');
    } else {
      notify(room, p.id, '✅ 미션 성공!', `「${m.title}」 미션을 달성했습니다!`, 'good');
    }
  }
}

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`\n🏃 교회 스마트 런닝맨 서버 실행 중 (포트 ${PORT})`);
    const ips = [];
    for (const list of Object.values(os.networkInterfaces())) for (const ni of list || []) if (ni.family === 'IPv4' && !ni.internal) ips.push(ni.address);
    console.log(`   이 컴퓨터에서 관제탑 열기:  http://localhost:${PORT}`);
    for (const ip of ips) console.log(`   같은 Wi‑Fi 폰에서 접속:     http://${ip}:${PORT}`);
    console.log('');
  });
}

module.exports = { server, io, rooms: () => rooms, setPublicUrl, setPushSender, PORT };
