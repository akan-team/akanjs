# notification Abstract
사용자별 푸시 발송과 관리자 작성 알림 기록을 관리한다.

## Rules
- 발송 대상은 `user.notiInfo.deviceTokens` 이고, 토큰마다 자기 `provider` 로 나간다: `apns` 는 APNs 로 직접,
  `fcm` 은 firebase-admin 으로. 토픽은 쓰지 않는다 — 수신 설정을 서버에서 평가해야 하고, 죽은 토큰을
  잘라내야 하며, FCM 토픽은 APNs 토큰에 닿지 않는다.
- 수신 여부는 `NotificationService.accepts` 한 곳에서만 판정한다: `block`/`disagree` 는 전부 차단,
  `fewer` 는 `actionRequired`/`essential` 만, `pauseUntil` 이 미래면 차단, 토큰이 없으면 제외.
  전체 확성기(`type: all`)도 같은 판정을 거친다.
- APNs 가 410 이나 `BadDeviceToken` 으로, FCM 이 `registration-token-not-registered` 로 답한 토큰은 그 자리에서
  사용자에게서 지운다 — 한 번의 발송에서 나온 죽은 토큰은 사용자별로 묶어 한 번에 쓴다. 로그아웃한 기기의 토큰도 지운다. 이게 없으면 재설치로 죽은 토큰이 쌓이고,
  넘겨받은 기기가 앞 사람의 알림을 받는다.
- `push()` 는 Notification 문서를 만들지 않는다. 채팅 한 건마다 수신자 수만큼 행을 쓰는 일을 피하고,
  안 읽은 것은 이미 `channelMember.unreadNum` 이 들고 있다. 문서 생성은 관리자 작성분
  (`sendPushNotification`)에만 남는다.
- APNs 와 FCM 이 "바쁘다"고 답하거나 연결이 열리지 않은 푸시만 7초 안에 세 번까지 다시 보낸다(`ApnsClient`, `FcmClient`).
  닿았을 수도 있는 APNs 푸시는 다시 보내지 않고, 그사이 같은 `tag` 의 새 알림이 나간 기기에도 보내지 않는다.
- iOS 앱 아이콘 숫자는 서버가 정한다. 아이콘은 마지막 푸시가 적은 숫자를 그대로 둔다. 앱이 `useBadgeCounter` 로 사용자별
  숫자를 세는 함수를 넘기면 `push()` 는 iPhone 마다 주인의 숫자를 싣고, `syncBadgeOfUser` 는 알림 없이 숫자만 보낸다.
- 공용 라이브러리는 한국어 문구를 들 수 없으므로 `contentKey` 로 자기 모듈 딕셔너리를 가리킨다.
  해석 로케일은 앱의 `defaultLocale` 이다 — 사용자별 로케일 필드는 아직 없다.
- 알림 기록은 받는 사람(`userId`)을 담고 그 필드는 secret 이 아니다. 그래서 슬라이스 `get` 은 `Admin` 이다.
- 한 사람 알림(`type: user`)은 받는 사람이 없으면 기록하지 않고 거부한다. 그대로 두면 아무에게도 가지 않는다.
- 기기 토큰을 다루는 엔드포인트는 MCP 에 오르지 않는다 — MCP 호출자에게는 기기가 없다.
- 웹 푸시의 그림은 앱이 정한다: `pushNoti.webIcon`(알림 아이콘)과 `pushNoti.webBadge`(Android 상태 표시줄 글리프), 둘 다
  앱 `public/` 아래 경로다. 배지는 알파 채널만 쓰이므로 투명 배경의 실루엣이어야 한다 — 색이 꽉 찬 아이콘은 흰 사각형이 된다.
  설정하지 않으면 브라우저 기본 모양이다.

## Workflow
- 앱이나 브라우저가 권한을 받고 토큰을 등록한다 -> 도메인 이벤트가 `push()` 를 부른다 -> 수신 게이트를
  통과한 기기에 provider 별로 발송하고 죽은 토큰을 정리한다.
