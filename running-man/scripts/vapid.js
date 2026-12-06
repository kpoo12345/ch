// 클라우드에 올릴 때 환경변수로 넣을 푸시 알림 키를 만듭니다: npm run vapid
const keys = require('web-push').generateVAPIDKeys();
console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}\nVAPID_PRIVATE_KEY=${keys.privateKey}`);
