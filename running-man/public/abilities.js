// 초능력 도감 (서버와 브라우저가 함께 사용)
(function (root) {
  const ABILITIES = {
    // ── 패시브 (위기 시 자동 발동) ──
    shield: {
      name: '불사조', icon: '🛡️', type: 'passive',
      desc: '상대가 내 암호를 입력해도 1회 자동 방어하고 생존합니다.',
    },
    mirror: {
      name: '반사 거울', icon: '🪞', type: 'passive',
      desc: '누군가 나를 공격하면 내가 사는 대신 공격한 상대가 역으로 아웃됩니다. (1회)',
    },
    magnet: {
      name: '자석 인간', icon: '🧲', type: 'passive',
      desc: '내가 아웃될 때 나를 아웃시킨 상대도 함께 동반 탈락합니다. (1회)',
    },
    armor: {
      name: '철갑 이름표', icon: '👑', type: 'passive',
      desc: '목숨 +1. 암호를 두 번 입력받아야 아웃됩니다.',
    },

    // ── 액티브 (직접 발동) ──
    deathnote: {
      name: '데스노트', icon: '📓', type: 'active', target: 'enemy',
      desc: '이름표를 뜯지 않고 상대 1명을 지목해 원격 아웃시킵니다. (상대의 방어 능력은 적용)',
    },
    timestop: {
      name: '시간 지배자', icon: '⏳', type: 'active', duration: 20,
      desc: '20초간 시간을 멈춰, 나를 제외한 모든 플레이어의 공격·능력 사용을 봉인합니다.',
    },
    invisible: {
      name: '투명인간', icon: '👻', type: 'active', duration: 30,
      desc: '30초간 은신합니다. 그동안 내 암호가 입력돼도 공격이 무효화됩니다.',
    },
    clone: {
      name: '분신술', icon: '🎭', type: 'active',
      desc: '내 암호를 새로운 4자리로 즉시 교체합니다. 기존 번호는 무효! (이름표를 새로 써 붙이세요)',
    },
    angel: {
      name: '부활의 천사', icon: '👼', type: 'active', target: 'deadTeammate',
      desc: '아웃된 우리 팀원 1명을 골라 즉시 부활시킵니다.',
    },
    clairvoyance: {
      name: '천리안 투시', icon: '👁️', type: 'active', duration: 20,
      desc: '20초간 상대 팀 생존자들의 암호 앞 2자리와 보유 능력을 투시합니다.',
    },
    silence: {
      name: '침묵의 저주', icon: '🤐', type: 'active', target: 'enemyTeam', duration: 30,
      desc: '상대 팀 하나를 골라 30초간 공격 기능을 봉인합니다.',
    },
    cupid: {
      name: '큐피드', icon: '💞', type: 'active', target: 'twoPlayers',
      desc: '생존자 2명을 운명 공동체로 연결합니다. 한 명이 아웃되면 나머지도 연쇄 아웃!',
    },
    bomb: {
      name: '시한폭탄 설치', icon: '💣', type: 'active', target: 'enemy', duration: 40,
      desc: '상대 1명에게 40초 시한폭탄을 부착합니다. 40초 안에 누군가를 아웃시키지 못하면 폭발!',
    },
    roulette: {
      name: '운명의 룰렛', icon: '🎲', type: 'active',
      desc: '무작위 생존자 1명의 암호 앞 2자리를 전체 중계에 폭로합니다.',
    },
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = ABILITIES;
  else root.ABILITIES = ABILITIES;
})(this);
