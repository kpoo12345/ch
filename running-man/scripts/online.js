// npm run online
// 노트북에서 서버를 켜고, Cloudflare 무료 터널로 인터넷(https) 주소를 만들어 줍니다.
// → 참가자는 와이파이 없이 LTE/5G로 접속할 수 있고, 잠금화면 알림도 동작합니다.
// 노트북 자체는 인터넷이 되어야 합니다 (교회 인터넷, 또는 휴대폰 핫스팟 1대).
const fs = require('fs');
const QRCode = require('qrcode');
const cf = require('cloudflared');
const { server, setPublicUrl, PORT } = require('../server.js');

const port = Number(PORT) || 3000;
const URL_RE = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/;

function banner(url) {
  QRCode.toString(url, { type: 'terminal', small: true }, (err, qr) => {
    console.log('\n' + '━'.repeat(60));
    console.log(' ✅ 인터넷 주소가 열렸습니다! (LTE·5G로 접속 가능)');
    console.log(`\n   참가자 접속 주소:  ${url}`);
    console.log(`   관제탑 (이 노트북): http://localhost:${port}`);
    console.log('\n   관제탑에서 방을 만들면 QR코드에 이 인터넷 주소가 자동으로 들어갑니다.');
    console.log('   ⚠️ 이 창을 닫으면 게임 서버도 꺼집니다. 끄려면 Ctrl + C');
    console.log('━'.repeat(60));
    if (!err) console.log(qr);
  });
}

let tries = 0;
async function startTunnel() {
  if (!fs.existsSync(cf.bin)) {
    console.log('⏬ Cloudflare 터널 프로그램을 처음 한 번 내려받는 중… (약 30MB)');
    try {
      await cf.install(cf.bin);
    } catch (e) {
      console.error('❌ 터널 프로그램을 내려받지 못했습니다:', e.message);
      console.error('   인터넷 연결을 확인한 뒤 다시 실행하세요. 그동안은 같은 Wi‑Fi에서만 접속됩니다.');
      return;
    }
  }
  tries++;
  console.log('🌐 인터넷 주소를 만드는 중… (10~20초)');
  const t = cf.Tunnel.quick(`http://localhost:${port}`);
  let found = false;
  const onLog = (out) => {
    const m = String(out).match(URL_RE);
    if (m && !found) {
      found = true;
      tries = 0;
      setPublicUrl(m[0]);
      banner(m[0]);
    }
  };
  t.on('stdout', onLog);
  t.on('stderr', onLog);
  t.on('error', (e) => console.error('터널 오류:', e.message));
  t.on('exit', () => {
    setPublicUrl(null);
    if (tries >= 5) {
      console.error('\n❌ 인터넷 주소를 만들지 못했습니다. 노트북의 인터넷 연결을 확인하세요.');
      console.error('   (회사·학교 네트워크는 막혀 있을 수 있습니다. 휴대폰 핫스팟을 써 보세요.)');
      console.error(`   같은 Wi‑Fi에서는 계속 접속할 수 있습니다: http://localhost:${port}`);
      return;
    }
    if (found) {
      console.log(`⚠️ 인터넷 주소 연결이 끊겼습니다. 5초 뒤 다시 연결합니다… (${tries}/5)`);
      console.log('   다시 연결되면 주소가 바뀝니다. 참가자는 관제탑의 새 QR코드로 다시 접속하세요. (캐릭터는 유지되지 않을 수 있음)');
    } else {
      console.log(`⚠️ 인터넷 주소를 만들지 못했습니다. 5초 뒤 다시 시도합니다… (${tries}/5)`);
    }
    setTimeout(startTunnel, 5000);
  });
  process.on('exit', () => { try { t.stop(); } catch (e) {} });
}

process.on('SIGINT', () => process.exit(0));
server.listen(port, () => {
  console.log(`\n🏃 교회 스마트 런닝맨 서버 실행 중 → http://localhost:${port}`);
  startTunnel();
});
