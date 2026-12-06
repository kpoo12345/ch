// 가짜 스마트폰 여러 대로 게임 규칙을 자동 검증
process.env.PORT = 0;
const assert = require('assert');
const { io: ioc } = require('socket.io-client');
const { server, rooms, setPushSender } = require('../server.js');
// 실제 푸시 서버 대신 보낸 알림을 기록
const pushed = [];
let pushFail = null;
setPushSender(async (sub, payload) => {
  if (pushFail) { const e = new Error('gone'); e.statusCode = pushFail; throw e; }
  pushed.push({ endpoint: sub.endpoint, ...JSON.parse(payload) });
});

const emit = (s, ev, data) => new Promise((r) => s.emit(ev, data, r));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

server.listen(0, async () => {
  const url = `http://localhost:${server.address().port}`;
  const conn = () => new Promise((r) => { const s = ioc(url, { forceNew: true }); s.on('connect', () => r(s)); });
  const alarms = {};
  let ok = 0;
  const check = (cond, msg) => { assert.ok(cond, msg); ok++; console.log('  ✔', msg); };

  try {
    const admin = await conn();
    const { room, adminKey } = await emit(admin, 'admin:create');
    check(/^[A-Z]{4}$/.test(room), `방 생성 (${room})`);
    check((await emit(admin, 'admin:join', { room, adminKey })).ok, '관리자 입장');
    check(!(await emit(admin, 'admin:join', { room, adminKey: 'x' })).ok, '틀린 관리자 키 거부');
    const A = (type, extra = {}) => emit(admin, 'admin:action', { type, ...extra });

    const names = ['철수', '영희', '민수', '지영', '현우', '수빈'];
    const phones = {};
    for (const n of names) {
      const s = await conn();
      alarms[n] = [];
      s.on('alarm', (a) => alarms[n].push(a));
      s.on('state', (st) => { for (const a of st.alarms || []) if (!alarms[n].some((x) => x.id === a.id)) alarms[n].push(a); });
      const r = await emit(s, 'player:join', { room, name: n });
      assert.ok(r.ok);
      phones[n] = { s, token: r.token };
    }
    const R = () => rooms()[room];
    const P = (n) => Object.values(R().players).find((p) => p.name === n);
    check(Object.keys(R().players).length === 6, '6명 입장, 각자 4자리 암호 발급');
    check(new Set(Object.values(R().players).map((p) => p.code)).size === 6, '암호 중복 없음');

    // 재접속 시 같은 플레이어 유지
    const re = await conn();
    const rr = await emit(re, 'player:join', { room, token: phones['철수'].token });
    check(rr.ok && Object.keys(R().players).length === 6, '토큰으로 재접속 시 같은 플레이어 유지');
    re.close();

    // 팀 고정: 철수·민수·현우 = t1 / 영희·지영·수빈 = t2
    for (const n of ['철수', '민수', '현우']) await A('movePlayer', { pid: P(n).id, teamId: 't1' });
    for (const n of ['영희', '지영', '수빈']) await A('movePlayer', { pid: P(n).id, teamId: 't2' });

    const atk = (n, code) => emit(phones[n].s, 'player:attack', { code });
    check(!(await atk('철수', P('영희').code)).ok, '게임 시작 전 공격 불가');
    await A('start');
    check(R().status === 'playing', '게임 시작');
    await wait(100);
    check(alarms['영희'].some((a) => a.title.includes('게임 시작')), '전원 폰에 시작 알람');

    check((await atk('철수', P('민수').code)).msg.includes('같은 팀'), '같은 팀 공격 거부');
    let r = await atk('철수', '0000');
    const lock1 = P('철수').lockUntil - Date.now();
    check(!r.ok && lock1 > 4000 && lock1 <= 5000, '틀린 암호 1회 → 5초 잠금');
    check((await atk('철수', P('영희').code)).msg.includes('잠금'), '잠금 중에는 맞는 암호도 입력 불가');
    P('철수').lockUntil = 0;
    await atk('철수', '0001'); P('철수').lockUntil = 0;
    await atk('철수', '0002');
    check(P('철수').lockUntil - Date.now() > 55000, '연속 3회 오입력 → 60초 잠금 (무작위 찍기 방지)');
    P('철수').lockUntil = 0; P('철수').wrongTries = 0;

    // 일반 아웃
    r = await atk('철수', P('영희').code);
    check(r.result === 'out' && !P('영희').alive && P('철수').kills === 1, '암호 입력으로 영희 아웃');
    check((await atk('영희', P('철수').code)).msg.includes('아웃된 상태'), '아웃된 사람은 공격 불가');

    // 🛡️ 불사조
    await A('giveAbility', { pid: P('지영').id, key: 'shield' });
    r = await atk('철수', P('지영').code);
    check(r.result === 'blocked' && P('지영').alive, '🛡️ 불사조 1회 방어');
    // 👑 철갑
    await A('giveAbility', { pid: P('지영').id, key: 'armor' });
    r = await atk('철수', P('지영').code);
    check(r.result === 'armor' && P('지영').alive, '👑 철갑 1회 버팀');
    r = await atk('철수', P('지영').code);
    check(!P('지영').alive, '👑 두 번째 입력에 아웃');

    // 🪞 반사
    await A('reviveAll');
    check(P('영희').alive && P('지영').alive, '✨ 전원 부활');
    await A('giveAbility', { pid: P('영희').id, key: 'mirror' });
    r = await atk('민수', P('영희').code);
    check(r.result === 'reflected' && !P('민수').alive && P('영희').alive, '🪞 반사 → 공격자가 아웃');

    // 🧲 자석
    await A('giveAbility', { pid: P('수빈').id, key: 'magnet' });
    r = await atk('현우', P('수빈').code);
    check(!P('수빈').alive && !P('현우').alive, '🧲 자석 → 공격자도 동반 탈락');
    await A('reviveAll');

    const useAb = async (n, key, args = {}) => {
      await A('giveAbility', { pid: P(n).id, key });
      const ab = P(n).abilities.find((a) => a.key === key);
      return emit(phones[n].s, 'player:ability', { uid: ab.uid, ...args });
    };

    // 👻 투명인간
    await useAb('영희', 'invisible');
    r = await atk('철수', P('영희').code);
    check(r.result === 'invisible' && P('영희').alive, '👻 투명 상태 공격 무효');
    P('영희').invisibleUntil = 0;

    // 🎭 분신술
    const old = P('지영').code;
    r = await useAb('지영', 'clone');
    check(r.ok && P('지영').code !== old, '🎭 분신술 암호 교체');
    r = await atk('철수', old);
    check(!r.ok && r.msg.includes('무효화'), '🎭 옛 암호 입력 시 무효 안내');
    P('철수').lockUntil = 0;

    // ⏳ 시간 정지
    r = await useAb('지영', 'timestop');
    check(r.ok && R().timeStop, '⏳ 시간 정지 발동');
    r = await atk('철수', P('영희').code);
    check(!r.ok && r.msg.includes('시간'), '⏳ 다른 사람 공격 봉인');
    R().timeStop = null;

    // 🤐 침묵
    r = await useAb('영희', 'silence', { team: 't1' });
    r = await atk('철수', P('영희').code);
    check(!r.ok && r.msg.includes('침묵'), '🤐 침묵 팀 공격 봉인');
    R().silence = {};

    // 📓 데스노트
    r = await useAb('철수', 'deathnote', { target: P('수빈').id });
    check(!P('수빈').alive, '📓 데스노트 원격 아웃');
    r = await useAb('철수', 'deathnote', { target: P('민수').id });
    check(!r.ok, '📓 같은 팀 지목 거부');

    // 👼 부활의 천사
    r = await useAb('영희', 'angel', { target: P('수빈').id });
    check(P('수빈').alive, '👼 팀원 부활');

    // 💞 큐피드
    r = await useAb('철수', 'cupid', { target: P('영희').id, target2: P('지영').id });
    await atk('민수', P('영희').code);
    check(!P('영희').alive && !P('지영').alive, '💞 큐피드 연쇄 아웃');
    await A('reviveAll');

    // 👁️ 천리안
    let lastState = null;
    phones['철수'].s.on('state', (s) => (lastState = s));
    r = await useAb('철수', 'clairvoyance');
    await wait(100);
    check(lastState.reveal && lastState.reveal.length === 3 && lastState.reveal[0].prefix.length === 2, '👁️ 천리안: 상대 3명 암호 앞 2자리 투시');
    check(lastState.players.every((p) => !('code' in p)), '일반 화면에는 다른 사람 암호 미노출');

    // 🎲 룰렛
    r = await useAb('철수', 'roulette');
    check(r.ok && R().feed.at(-1).text.includes('**'), '🎲 룰렛 암호 앞자리 폭로');

    // 💣 시한폭탄 (해체 / 폭발)
    r = await useAb('철수', 'bomb', { target: P('영희').id });
    check(P('영희').bomb, '💣 폭탄 설치');
    await atk('영희', P('현우').code);
    check(!P('영희').bomb && !P('현우').alive, '💣 누군가를 아웃시키면 해체');
    r = await useAb('철수', 'bomb', { target: P('지영').id });
    P('지영').bomb.until = Date.now() - 1;
    await wait(1200);
    check(!P('지영').alive, '💣 시간 초과 시 폭발');
    await A('reviveAll');

    // 휴전
    await A('pause');
    check((await atk('철수', P('영희').code)).msg.includes('휴전'), '🕊️ 휴전 중 공격 불가');
    await A('start');

    // 미션
    // 화면이 꺼져 연결이 끊긴 폰도 다시 켜면 놓친 알람을 받음
    phones['수빈'].s.close();
    await A('alarm', { title: '📍 전원 집결', body: '본당으로!' });
    const back = await conn();
    let replay = null;
    back.on('state', (st) => (replay = st));
    await emit(back, 'player:join', { room, token: phones['수빈'].token });
    await wait(100);
    check(replay.alarms.some((a) => a.title === '📍 전원 집결'), '연결이 끊긴 동안 놓친 알람을 재접속 시 받음');
    phones['수빈'].s = back;
    back.on('state', (st) => { for (const a of st.alarms || []) if (!alarms['수빈'].some((x) => x.id === a.id)) alarms['수빈'].push(a); });

    await A('createMission', { title: '찬양 릴레이', desc: '테스트', reward: 'random' });
    await wait(100);
    check(alarms['수빈'].some((a) => a.title.includes('돌발 미션')), '🚨 미션 전원 알람');
    const m = R().missions[0];
    r = await emit(phones['영희'].s, 'player:report', { missionId: m.id });
    check(r.ok, '팀 완료 보고');
    check(!(await emit(phones['지영'].s, 'player:report', { missionId: m.id })).ok, '같은 팀 중복 보고 거부');
    const before = ['영희', '지영', '수빈'].map((n) => P(n).abilities.length);
    await A('approveReport', { missionId: m.id, teamId: 't2' });
    check(['영희', '지영', '수빈'].every((n, i) => P(n).abilities.length === before[i] + 1), '승인 → 팀 전원 랜덤 초능력 지급');

    await A('giveRandomAll');
    check(Object.values(R().players).every((p) => p.abilities.length >= 1), '🎲 생존자 전원 랜덤 초능력');

    // 승리 판정
    for (const n of ['철수', '민수', '현우']) P(n).abilities = [];
    for (const n of ['철수', '민수', '현우']) await A('eliminate', { pid: P(n).id });
    check(R().status === 'ended' && R().winner === 't2', '🏆 한 팀만 남으면 자동 승리 판정');

    // ── 잠금화면 푸시 알림 ──
    const fakeSub = (n) => ({ endpoint: `https://push.example.com/${n}`, keys: { p256dh: 'k', auth: 'a' } });
    check(!(await emit(phones['영희'].s, 'player:push', { sub: { endpoint: 'javascript:x' } })).ok, '잘못된 알림 등록 거부');
    for (const n of ['영희', '지영']) await emit(phones[n].s, 'player:push', { sub: fakeSub(n) });
    check(P('영희').push && P('지영').push, '알림 등록 저장');
    pushed.length = 0;
    phones['지영'].s.emit('player:visibility', { visible: false }); // 지영: 화면 꺼짐
    await wait(50);
    await A('alarm', { title: '📍 집결 테스트', body: '본당' });
    await wait(50);
    check(pushed.some((x) => x.endpoint.endsWith('지영') && x.title === '📍 집결 테스트'), '화면 꺼진 폰 → 잠금화면 알림 발송');
    check(!pushed.some((x) => x.endpoint.endsWith('영희')), '화면 보고 있는 폰 → 알림 중복 발송 안 함');
    phones['영희'].s.close(); // 영희: 연결 끊김
    await wait(100);
    pushed.length = 0;
    await A('eliminate', { pid: P('영희').id });
    await wait(50);
    check(pushed.some((x) => x.endpoint.endsWith('영희') && x.title.includes('아웃')), '연결 끊긴 폰에도 아웃 알림 발송');
    pushFail = 410;
    await A('alarm', { title: '만료 테스트' });
    await wait(50);
    pushFail = null;
    check(!P('영희').push, '만료된 알림 등록은 자동 삭제');
    const man = await (await fetch(`${url}/manifest.webmanifest?room=${room}&t=${phones['지영'].token}`)).json();
    check(man.start_url === `/play.html?room=${room}&t=${phones['지영'].token}` && man.display === 'standalone', '홈 화면 앱 manifest (같은 캐릭터로 열림)');
    check((await (await fetch(`${url}/api/push-key`)).json()).key.length > 40, '푸시 공개키 제공');

    await A('reset');
    check(R().status === 'lobby' && Object.values(R().players).every((p) => p.alive && !p.abilities.length), '🔄 초기화');

    console.log(`\n모든 검사 통과 (${ok}개)`);
    process.exit(0);
  } catch (e) {
    console.error('\n❌ 실패:', e.message);
    process.exit(1);
  }
});
