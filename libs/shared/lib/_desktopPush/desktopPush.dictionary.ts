import { serviceDictionary } from "akanjs/dictionary";

import type { DesktopPushEndpoint } from "../sig";

export const dictionary = serviceDictionary(["en", "ko"]).endpoint<DesktopPushEndpoint>((fn) => ({
  desktopMessages: fn(["Desktop Messages", "데스크톱 메시지"])
    .desc(["The messages of one desktop as they are sent", "데스크톱 하나로 보내는 메시지를 보내는 즉시 받는다"])
    .arg((t) => ({
      userId: t(["User ID", "유저 ID"]).desc(["Who the device belongs to", "기기를 등록한 유저"]),
      token: t(["Token", "토큰"]).desc(["The hash of the device's key", "기기가 가진 키의 해시"]),
    })),
  waitingDesktopMessages: fn(["Waiting Desktop Messages", "기다리는 데스크톱 메시지"])
    .desc([
      "The messages this desktop has not confirmed yet, oldest first",
      "이 데스크톱이 아직 확인하지 않은 메시지를 오래된 것부터 돌려준다",
    ])
    .arg((t) => ({
      userId: t(["User ID", "유저 ID"]).desc(["Who the device belongs to", "기기를 등록한 유저"]),
      token: t(["Token", "토큰"]).desc(["The hash of the device's key", "기기가 가진 키의 해시"]),
    })),
  confirmDesktopMessages: fn(["Confirm Desktop Messages", "데스크톱 메시지 확인"])
    .desc(["Tells that these messages arrived", "이 메시지들을 받았다고 알린다"])
    .arg((t) => ({
      userId: t(["User ID", "유저 ID"]).desc(["Who the device belongs to", "기기를 등록한 유저"]),
      token: t(["Token", "토큰"]).desc(["The hash of the device's key", "기기가 가진 키의 해시"]),
      messageIds: t(["Message IDs", "메시지 ID 목록"]).desc(["The messages that arrived", "받은 메시지"]),
    })),
}));
