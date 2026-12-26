import { scalarDictionary } from "akanjs/dictionary";

import type { DesktopMessage } from "./desktopMessage.constant";

export const dictionary = scalarDictionary(["en", "ko"])
  .of((t) =>
    t(["Desktop Message", "데스크톱 메시지"]).desc([
      "One push on its way to a desktop app",
      "데스크톱 앱으로 가는 푸시 하나",
    ]),
  )
  .model<DesktopMessage>((t) => ({
    messageId: t(["Message ID", "메시지 ID"]).desc([
      "What the device confirms, and tells a repeated message by",
      "기기가 받았다고 확인하고, 같은 메시지가 또 왔는지 알아보는 값",
    ]),
    title: t(["Title", "제목"]).desc(["The notification's title", "알림의 제목"]),
    subtitle: t(["Subtitle", "부제목"]).desc(["The line under the title", "제목 아래 한 줄"]),
    body: t(["Body", "본문"]).desc(["The notification's text", "알림의 본문"]),
    url: t(["URL", "URL"]).desc(["The page a click opens", "누르면 열리는 페이지"]),
    imageUrl: t(["Image URL", "이미지 URL"]).desc([
      "A picture, as a whole address or a path of the app",
      "전체 주소나 앱의 경로로 적은 그림",
    ]),
    tag: t(["Tag", "태그"]).desc([
      "A newer message of the same tag replaces this one",
      "같은 태그의 새 메시지가 이 메시지를 대신한다",
    ]),
    badge: t(["Badge", "배지"]).desc(["The number on the app's icon", "앱 아이콘의 숫자"]),
  }));
