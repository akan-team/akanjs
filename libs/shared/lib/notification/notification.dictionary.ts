import { modelDictionary } from "akanjs/dictionary";

import type { Notification, NotificationInsight, NotificationType, NotiLevel } from "./notification.constant";
import type { NotificationFilter } from "./notification.document";
import type { NotificationEndpoint, NotificationSlice } from "./notification.signal";

export const dictionary = modelDictionary(["en", "ko"])
  .of((t) =>
    t(["Notification", "알림"]).desc([
      "Notification is a group of informations that is sent or going to be sent to the user. It is used for the user to be notified of the event, and the events can be accumulated and summarized by groups.",
      "알림은 사용자에게 전송되거나 전송될 정보의 집합입니다. 사용자에게 이벤트를 알리는 데 사용되며, 이벤트는 그룹별로 축적되고 요약될 수 있습니다.",
    ]),
  )
  .model<Notification>((t) => ({
    userId: t(["Recipient", "받는 사람"]).desc([
      "The user a single-recipient notification goes to",
      "한 사람에게 보내는 알림의 받는 사람",
    ]),
    title: t(["Title", "제목"]).desc(["Title of the notification", "알림의 제목"]),
    content: t(["Content", "내용"]).desc(["Content of the notification", "알림의 내용"]),
    url: t(["URL", "URL"]).desc(["URL of the notification", "알림의 URL"]),
    field: t(["Field", "필드"]).desc(["Field of the notification", "알림의 필드"]),
    image: t(["Image", "이미지"]).desc(["Image of the notification", "알림의 이미지"]),
    level: t(["Level", "레벨"]).desc(["Level of the notification", "알림의 레벨"]),
    type: t(["Type", "타입"]).desc(["Type of the notification", "알림의 타입"]),
  }))
  .insight<NotificationInsight>((t) => ({}))
  .query<NotificationFilter>((fn) => ({}))
  .enum<NotiLevel>("notiLevel", (t) => ({
    actionRequired: t(["Action Required", "필요한 조치"]).desc(["Action required notification", "필요한 조치 알림"]),
    notice: t(["Notice", "공지"]).desc(["Notice notification", "공지 알림"]),
    essential: t(["Essential", "필수"]).desc(["Essential notification", "필수 알림"]),
    suggestion: t(["Suggestion", "제안"]).desc(["Suggestion notification", "제안 알림"]),
    advertise: t(["Advertise", "광고"]).desc(["Advertise notification", "광고 알림"]),
  }))
  .enum<NotificationType>("notificationType", (t) => ({
    user: t(["One User", "한 사람"]).desc(["Sent to one user's devices", "한 사람의 기기로 보내는 알림"]),
    all: t(["All Users", "전체"]).desc(["Sent to every active user", "모든 활성 사용자에게 보내는 알림"]),
  }))
  .slice<NotificationSlice>((fn) => ({}))
  .endpoint<NotificationEndpoint>((fn) => ({
    sendPushNotification: fn(["Send push notification", "푸시 알림 전송"])
      .desc(["Send push notification", "푸시 알림 전송"])
      .arg((t) => ({
        notificationInput: t(["Notification input", "알림 입력"]).desc(["Notification input", "알림 입력"]),
      })),
    answerPush: fn(["Answer a push", "푸시에 답하기"])
      .desc([
        "What a person pressed or typed in a notification, sent by the device while the app is closed",
        "앱이 닫힌 동안 알림에서 누르거나 입력한 것을 기기가 보낸다",
      ])
      .arg((t) => ({
        ticket: t(["Ticket", "티켓"]).desc(["What the push carried for its buttons", "푸시가 버튼을 위해 싣고 온 값"]),
        button: t(["Button", "버튼"]).desc(["The id of the pressed button", "누른 버튼의 id"]),
        text: t(["Text", "글"]).desc(["What was typed", "입력한 글"]),
      })),
    pushPicture: fn(["Picture of a push", "푸시의 사진"])
      .desc([
        "The picture a push brought, for the devices it went to",
        "푸시가 가져온 사진을 그 푸시를 받은 기기에 보여 준다",
      ])
      .arg((t) => ({
        ticket: t(["Ticket", "티켓"]).desc([
          "What the push's own address of the picture holds",
          "푸시에 실린 사진 주소가 담고 있는 값",
        ]),
      })),
  }))
  .error({
    recipientRequired: [
      "A notification for one user needs that user",
      "한 사람에게 보내는 알림에는 받는 사람이 있어야 합니다.",
    ],
    pictureOver: ["This picture is no longer shown here", "이 사진은 더 이상 여기에서 볼 수 없습니다."],
    answerOver: ["This notification takes no answer any more", "이 알림에는 더 이상 답할 수 없습니다."],
    answerMalformed: [
      "An answer is a button and a text of 4,000 letters at most",
      "답은 버튼과 4,000자 이하의 글입니다.",
    ],
    answeredOtherwise: ["This notification was already answered", "이미 답한 알림입니다."],
    answerRunning: ["This answer is still being carried out", "이 답을 처리하는 중입니다."],
    answerUnheard: ["Nothing on this server takes this answer", "이 서버에는 이 답을 받을 곳이 없습니다."],
  })
  .translate({
    pushOnThisDevice: ["Push on this device", "이 기기에서 푸시 받기"],
    pushOnThisDeviceDesc: [
      "Ticket, chat and mention notifications arrive on this device.",
      "티켓, 채팅, 멘션 알림을 이 기기로 받습니다.",
    ],
    pushUnsupported: [
      "This browser cannot receive push notifications. Use a current Chrome, Edge, Firefox, or Safari 16 or later on a Mac.",
      "이 브라우저는 푸시 알림을 받을 수 없어요. 최신 크롬, 엣지, 파이어폭스나 맥의 사파리 16 이상에서 켜 주세요.",
    ],
    pushNeedsHomeScreen: [
      "On iPhone and iPad, add this site to the Home Screen from Safari's share button, then open it from there and turn this on.",
      "아이폰과 아이패드는 사파리의 공유 버튼에서 '홈 화면에 추가'를 한 뒤, 홈 화면의 앱을 열어서 켜 주세요.",
    ],
    pushNotConfigured: [
      "Browser notifications are not set up on this server yet.",
      "이 서버에서는 아직 브라우저 알림을 쓸 수 없어요.",
    ],
    pushDenied: [
      "Notifications are blocked for this site. Allow them in the site settings next to the address bar (Safari: Settings > Websites > Notifications), then turn this on again.",
      "브라우저에서 이 사이트의 알림이 차단되어 있어요. 주소창 옆 사이트 설정(사파리는 설정의 웹사이트 > 알림)에서 허용으로 바꾼 뒤 다시 켜 주세요.",
    ],
    pushDismissed: [
      "You did not choose Allow. Turn this on again and press Allow.",
      "알림 허용을 선택하지 않았어요. 다시 켜고 '허용'을 눌러 주세요.",
    ],
    pushFailed: [
      "Could not turn notifications on. Try again in a moment.",
      "알림을 켜지 못했어요. 잠시 뒤 다시 해 주세요.",
    ],
    pushInstallForIos: [
      "On iPhone and iPad, Safari only delivers notifications to a site added to the Home Screen.",
      "아이폰과 아이패드의 Safari는 홈 화면에 추가한 사이트에만 알림을 보냅니다.",
    ],
    answerNotSent: ["Not sent", "보내지 못함"],
    notiSetting: ["How much to notify", "알림 수신 범위"],
    setNotiSettingSuccess: ["Notification setting saved.", "알림 설정을 저장했습니다."],
  });
