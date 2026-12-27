import { usePage } from "@apps/akan/client";
import { DocsToc, NativeFeature } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title =
      lang === "ko"
        ? "네이티브 기능: 알림과 백그라운드 | Akan.js"
        : "Native Features: Notifications and Background | Akan.js";
    const description =
      lang === "ko"
        ? "푸시, 로컬 알림, 배지, 라이브 액티비티, 위젯, 아이콘 메뉴, 앱이 화면 밖에 있을 때의 일."
        : "Native features outside the open app: push, local notifications, the badge, live activities, widgets, icon menus and background work.";
    return (
      <>
        <title>{title}</title>
        <meta name="description" content={description} />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
      </>
    );
  })
  .render(() => {
    const { l } = usePage();

    return (
      <Scroll>
        <NativeFeature
          id="push"
          title={l.trans({ en: "Push", ko: "푸시" })}
          desc={l.trans({
            en: "Messages your server sends to a device. `usePushNotification` of `@libs/util/webkit` asks for permission and registers, in a browser too; these are the calls under it.",
            ko: "서버가 기기로 보내는 메시지입니다. 권한을 묻고 등록하는 일은 브라우저까지 `@libs/util/webkit`의 `usePushNotification`이 맡고, 아래는 그 밑의 호출입니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/push",
            label: l.trans({ en: "Send push notifications", ko: "푸시 보내기" }),
          }}
          calls={[
            {
              key: "checkPermission()",
              type: "{ display }",
              desc: l.trans({
                en: "Whether the app may show notifications.",
                ko: "앱이 알림을 보여도 되는지 답합니다.",
              }),
            },
            {
              key: "requestPermission()",
              type: "{ display }",
              desc: l.trans({ en: "Asks, if it was not asked yet.", ko: "아직 묻지 않았다면 묻습니다." }),
            },
            {
              key: "register({ buttons })",
              type: "{ token, provider, platform }",
              desc: l.trans({
                en: "The token your server sends to. `buttons` names the ones a push may show.",
                ko: "서버가 메시지를 보낼 토큰입니다. `buttons`에는 푸시에 보일 버튼을 적습니다.",
              }),
            },
            {
              key: "unregister()",
              desc: l.trans({ en: "No more pushes to this device.", ko: "이 기기로 푸시를 더 받지 않습니다." }),
            },
            {
              key: "setForegroundPresentation({ banner, sound, except })",
              desc: l.trans({
                en: "How a push looks while the app is in front. Akan shows all but the page on screen.",
                ko: "앱이 앞에 있을 때 푸시를 어떻게 보일지 정합니다. Akan은 지금 보는 페이지의 것만 빼고 보여 줍니다.",
              }),
            },
            {
              key: "connect({ url, userId })",
              desc: l.trans({
                en: "Desktop: opens the line to your server the messages come over.",
                ko: "데스크톱: 메시지가 오는 서버 연결을 엽니다.",
              }),
            },
            {
              key: "token",
              type: "{ token, provider, platform }",
              desc: l.trans({
                en: "The token changed: send it to the server again.",
                ko: "토큰이 바뀌었으니 서버에 다시 보냅니다.",
              }),
            },
            {
              key: "received",
              type: "PushMessage",
              desc: l.trans({ en: "A push came while the app runs.", ko: "앱이 켜져 있을 때 푸시가 왔습니다." }),
            },
            {
              key: "action",
              type: "{ actionId, text, message }",
              desc: l.trans({
                en: "The person tapped a push or one of its buttons. Akan opens the page in `data.url`.",
                ko: "사용자가 푸시나 버튼을 눌렀습니다. `data.url`의 페이지는 Akan이 엽니다.",
              }),
            },
            {
              key: "revoked",
              type: "{ token }",
              desc: l.trans({
                en: "Desktop: the server let this token go.",
                ko: "데스크톱: 서버가 이 토큰을 버렸습니다.",
              }),
            },
            {
              key: "usePushEvent(event, handler)",
              desc: l.trans({ en: "Any of these events as a hook.", ko: "위 이벤트를 훅으로 씁니다." }),
            },
          ]}
        />
        <NativeFeature
          id="local-notifications"
          title={l.trans({ en: "Local Notifications", ko: "로컬 알림" })}
          desc={l.trans({
            en: "Notifications the device shows by itself at a time you set, without a server: a reminder, an alarm, a habit.",
            ko: "서버 없이 기기가 정한 시각에 스스로 띄우는 알림입니다. 할 일, 알람, 습관 같은 데 씁니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/push#local-notifications",
            label: l.trans({ en: "Put buttons in a reminder", ko: "알림에 버튼 넣기" }),
          }}
          calls={[
            {
              key: "schedule({ notifications })",
              type: "{ ids }",
              desc: l.trans({
                en: "A `title`, a time in `at`, `every` to repeat, a push's `buttons`, `group`, `image`, `sound`. A known `id` is replaced.",
                ko: "알림마다 `title`, 시각 `at`, 반복 `every`와 푸시에도 있는 `buttons`, `group`, `image`, `sound`가 있습니다. 같은 `id`는 바뀝니다.",
              }),
            },
            {
              key: "cancel({ ids })",
              desc: l.trans({ en: "Takes back what was not shown yet.", ko: "아직 뜨지 않은 알림을 거둡니다." }),
            },
            {
              key: "getPending()",
              type: "{ notifications }",
              desc: l.trans({ en: "What is still to come.", ko: "앞으로 뜰 알림입니다." }),
            },
            {
              key: "getDelivered()",
              type: "{ notifications }",
              desc: l.trans({
                en: "What still stands in the notification center.",
                ko: "알림 센터에 남아 있는 알림입니다.",
              }),
            },
            {
              key: "removeDelivered({ ids })",
              desc: l.trans({ en: "Clears some of those.", ko: "그중 몇 개를 지웁니다." }),
            },
            {
              key: "removeAllDelivered()",
              desc: l.trans({ en: "Clears all of them, but no push.", ko: "모두 지웁니다. 푸시는 그대로입니다." }),
            },
            {
              key: "createChannel({ id, name, importance })",
              desc: l.trans({
                en: "Android: a kind of notification the person can mute by itself.",
                ko: "Android: 사용자가 따로 끌 수 있는 알림 종류를 만듭니다.",
              }),
            },
            {
              key: "checkPermission()",
              type: "{ display }",
              desc: l.trans({
                en: "Whether the app may show notifications.",
                ko: "앱이 알림을 보여도 되는지 답합니다.",
              }),
            },
            {
              key: "requestPermission({ provisional })",
              type: "{ display }",
              desc: l.trans({
                en: "Asks. On an iPhone `provisional: true` shows them quietly, without a question.",
                ko: "묻습니다. iPhone에서 `provisional: true`면 묻지 않고 조용히 보여 줍니다.",
              }),
            },
            {
              key: "received",
              type: "{ id, title, body, data }",
              desc: l.trans({
                en: "One was shown while the app is in front.",
                ko: "앱이 앞에 있을 때 알림이 떴습니다.",
              }),
            },
            {
              key: "action",
              type: "{ actionId, text, message }",
              desc: l.trans({
                en: "The person tapped one or its button, also the one that started the app.",
                ko: "사용자가 알림이나 버튼을 눌렀습니다. 앱을 켠 알림도 포함합니다.",
              }),
            },
            {
              key: "useNotificationReceived(handler)",
              desc: l.trans({ en: "`received` as a hook.", ko: "`received`를 훅으로 씁니다." }),
            },
            {
              key: "useNotificationAction(handler)",
              desc: l.trans({ en: "`action` as a hook.", ko: "`action`을 훅으로 씁니다." }),
            },
          ]}
          code={`import { localNotifications } from "akanjs/client/native/local-notifications";

const { display } = await localNotifications.requestPermission();
if (display === "granted")
  await localNotifications.schedule({
    notifications: [
      {
        id: 1,
        title: "Water the plants",
        at: "2027-01-04T09:00",
        every: "week",
        group: "plants",
        imageUrl: "/plants/monstera.jpg",
        sound: "ding",
        buttons: [{ id: "done", title: "Done" }],
      },
    ],
  });`}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>`schedule` never asks.</strong> Without the permission it answers `PERMISSION_DENIED`, so ask
                  first, when the person turns the reminder on.
                </span>
              ),
              ko: (
                <span>
                  <strong>`schedule`은 권한을 묻지 않습니다.</strong> 권한이 없으면 `PERMISSION_DENIED`로 끝납니다.
                  사용자가 알림을 켤 때 먼저 묻습니다.
                </span>
              ),
            }),
            l.trans({
              en: (
                <span>
                  <strong>`action` has the shape of a push's.</strong> `actionId` is `"tap"` or the button's `id`,
                  `text` what the person typed, `message` the notification. Its `id`, `title`, `body` and `data` are on
                  the event too.
                </span>
              ),
              ko: (
                <span>
                  <strong>`action`의 모양은 푸시와 같습니다.</strong> `actionId`는 `"tap"`이나 버튼의 `id`, `text`는
                  입력한 글, `message`는 그 알림입니다. 알림의 `id`, `title`, `body`, `data`는 이벤트에도 바로 있습니다.
                </span>
              ),
            }),
            l.trans({
              en: "`buttons` takes up to three, also a set you made for pushes. Each opens the app, and `input: true` lets the person type first.",
              ko: "`buttons`에는 세 개까지 적으며, 푸시에 쓰는 묶음을 그대로 넣어도 됩니다. 모두 앱을 열고, `input: true`면 먼저 글을 입력받습니다.",
            }),
            l.trans({
              en: (
                <span>
                  <strong>`schedule` reads the picture at once,</strong> so it shows offline too. `image` is a `Blob` or
                  a file of `filePicker`, `camera` or `filesystem`; `imageUrl` a path of the app, or an address your
                  page may `fetch`. One that cannot be read is left out, and the console says why.
                </span>
              ),
              ko: (
                <span>
                  <strong>사진은 `schedule`을 부를 때 읽습니다.</strong> 그래서 오프라인에서도 보입니다. `image`는
                  `Blob`이나 `filePicker`, `camera`, `filesystem`의 파일이고, `imageUrl`은 앱 안의 경로나 페이지가
                  `fetch`할 수 있는 주소입니다. 읽지 못하면 사진 없이 뜨고, 이유는 콘솔에 나옵니다.
                </span>
              ),
            }),
            l.trans({
              en: "A notification for right now comes once its picture is read, after 20 seconds at most. One for later is scheduled at once, and gets its picture when that is read. No other notification waits for it, and `cancel` works meanwhile. `schedule` answers when every picture is read.",
              ko: "바로 띄우는 알림은 사진을 다 읽으면 뜨며, 길어도 20초입니다. 나중에 뜰 알림은 바로 예약되고, 사진은 다 읽는 대로 붙습니다. 다른 알림은 기다리지 않고, 그동안 `cancel`도 됩니다. `schedule`은 사진을 모두 읽은 뒤에 답합니다.",
            }),
            l.trans({
              en: 'Where a system does not show a `group`, an `image`, a `sound` or `buttons`, the notification comes without. `localNotifications.isSupported("sound")` says so beforehand, and so for the other three.',
              ko: '시스템이 `group`, `image`, `sound`, `buttons` 가운데 못 보여 주는 것이 있으면 그것만 빼고 알림이 뜹니다. `localNotifications.isSupported("sound")`처럼 미리 물을 수 있습니다.',
            }),
            l.trans({
              en: "`sound` is one of `native.sounds` without its `.wav`. An app without that file plays the usual sound. On Android a `channelId` comes before it.",
              ko: "`sound`는 `native.sounds`에 적은 파일 이름에서 `.wav`를 뺀 것입니다. 앱에 없는 파일이면 기본 소리가 납니다. Android에서는 `channelId`가 먼저입니다.",
            }),
            l.trans({
              en: "Windows takes about 2 KB of `data`, or 500 bytes with buttons, and refuses more. A long text is cut there to fit.",
              ko: "Windows는 `data`를 2KB쯤, 버튼이 있으면 500바이트쯤 받고 더 크면 거절합니다. 긴 글은 들어갈 만큼만 보여 줍니다.",
            }),
            l.trans({
              en: "Android may bring a repeating one late, by up to three quarters of its interval. Windows keeps the next 32 of a repeating one, so the app has to be opened now and then.",
              ko: "Android는 반복 알림을 간격의 4분의 3까지 늦출 수 있습니다. Windows는 반복 알림을 다음 32번까지만 간직하므로 가끔은 앱을 열어야 합니다.",
            }),
          ]}
        />
        <NativeFeature
          id="badge"
          title={l.trans({ en: "Badge", ko: "아이콘 배지" })}
          desc={l.trans({
            en: "The number on the app's icon.",
            ko: "앱 아이콘에 붙는 숫자입니다.",
          })}
          calls={[
            {
              key: "set({ count })",
              desc: l.trans({
                en: "Shows the number. `0` takes it away.",
                ko: "숫자를 보여 줍니다. `0`이면 없앱니다.",
              }),
            },
            { key: "clear()", desc: l.trans({ en: "Takes it away.", ko: "없앱니다." }) },
            {
              key: "checkPermission()",
              type: "{ badge }",
              desc: l.trans({
                en: "On an iPhone it is a part of the permission for notifications.",
                ko: "iPhone에서는 알림 권한에 들어 있습니다.",
              }),
            },
            {
              key: "requestPermission()",
              type: "{ badge }",
              desc: l.trans({ en: "Asks, if it was not asked yet.", ko: "아직 묻지 않았다면 묻습니다." }),
            },
          ]}
          code={`import { badge } from "akanjs/client/native/badge";

if (badge.isSupported("set"))
  await badge.set({ count: unreadNum }).catch(() => undefined);`}
          notes={[
            l.trans({
              en: "An iPhone answers `PERMISSION_DENIED` until the person allows notifications. Android launchers draw a dot of their own for a notification, and no app can set a number.",
              ko: "iPhone은 사용자가 알림을 허락할 때까지 `PERMISSION_DENIED`로 답합니다. Android 홈 화면은 알림이 있으면 스스로 점을 찍으며, 앱이 숫자를 정할 수는 없습니다.",
            }),
          ]}
        />
        <NativeFeature
          id="live-activity"
          title={l.trans({ en: "Live Activity", ko: "라이브 액티비티" })}
          desc={l.trans({
            en: "Something that is happening now, on the lock screen: a delivery, a match, a ride. Android shows it as a notification that stays.",
            ko: "배달, 경기, 차량 호출처럼 지금 진행 중인 일을 잠금 화면에 보여 줍니다. Android에서는 사라지지 않는 알림입니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/widgets#live-activities",
            label: l.trans({ en: "Show a live activity", ko: "라이브 액티비티 보여 주기" }),
          }}
          calls={[
            {
              key: "setTemplate({ kind, template })",
              desc: l.trans({ en: "How a kind looks, stored once.", ko: "종류마다의 모양입니다. 한 번만 저장합니다." }),
            },
            {
              key: "getStatus()",
              type: "{ enabled, frequentPushes, pushToStartToken }",
              desc: l.trans({ en: "Whether the person left them on.", ko: "사용자가 켜 두었는지 답합니다." }),
            },
            {
              key: "start({ kind, data, push })",
              type: "{ id }",
              desc: l.trans({
                en: "Shows one. `push: true` lets the server update it.",
                ko: "하나를 띄웁니다. `push: true`면 서버가 바꿀 수 있습니다.",
              }),
            },
            {
              key: "update({ id, data, alert })",
              desc: l.trans({ en: "Gives it new data.", ko: "새 데이터로 바꿉니다." }),
            },
            {
              key: "end({ id, dismissal })",
              desc: l.trans({
                en: "Ends it, and takes it away at once if you say so.",
                ko: "끝냅니다. 바로 치우게 할 수도 있습니다.",
              }),
            },
            {
              key: "list()",
              type: "{ activities }",
              desc: l.trans({ en: "Those that run.", ko: "떠 있는 것들입니다." }),
            },
            {
              key: "pushToken",
              type: "{ id, kind, token }",
              desc: l.trans({
                en: "Where the server sends updates of this one.",
                ko: "서버가 이것을 바꿀 때 쓰는 토큰입니다.",
              }),
            },
            {
              key: "pushToStartToken",
              type: "{ token }",
              desc: l.trans({ en: "Where the server starts a new one.", ko: "서버가 새로 띄울 때 쓰는 토큰입니다." }),
            },
            {
              key: "state",
              type: "{ id, kind, state }",
              desc: l.trans({
                en: "It became stale, ended or was swiped away.",
                ko: "오래됐거나, 끝났거나, 사용자가 치웠습니다.",
              }),
            },
            {
              key: "started",
              type: "LiveActivity",
              desc: l.trans({
                en: "A push started one while the app runs.",
                ko: "앱이 켜져 있을 때 푸시가 하나를 띄웠습니다.",
              }),
            },
          ]}
        />
        <NativeFeature
          id="widget"
          title={l.trans({ en: "Widget", ko: "위젯" })}
          desc={l.trans({
            en: "The app's own tile on the home screen and the lock screen. The app hands over a template and data; the system draws them.",
            ko: "홈 화면과 잠금 화면에 놓는 앱의 조각입니다. 앱이 템플릿과 데이터를 넘기면 시스템이 그립니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/widgets",
            label: l.trans({ en: "Build a widget", ko: "위젯 만들기" }),
          }}
          calls={[
            {
              key: "setTemplate({ kind, template })",
              desc: l.trans({ en: "How a kind looks, stored once.", ko: "종류마다의 모양입니다. 한 번만 저장합니다." }),
            },
            {
              key: "setData({ kind, data })",
              desc: l.trans({
                en: "What it shows. The widgets are drawn again.",
                ko: "보여 줄 내용입니다. 위젯이 다시 그려집니다.",
              }),
            },
            { key: "reload({ kind })", desc: l.trans({ en: "Draws them again.", ko: "다시 그립니다." }) },
            {
              key: "getInstalled()",
              type: "{ widgets }",
              desc: l.trans({
                en: "What the person placed, by kind and size.",
                ko: "사용자가 놓은 위젯의 종류와 크기입니다.",
              }),
            },
            {
              key: "requestPin({ kind })",
              type: "{ requested }",
              desc: l.trans({
                en: "Asks the launcher to place one. On an iPhone the person adds it from the gallery.",
                ko: "홈 화면에 놓아 달라고 청합니다. iPhone에서는 사용자가 갤러리에서 추가합니다.",
              }),
            },
            {
              key: "setControl({ id, on })",
              desc: l.trans({
                en: "Sets a switch in the Control Center, iOS 18.",
                ko: "제어 센터의 스위치를 바꿉니다(iOS 18).",
              }),
            },
            {
              key: "action",
              type: "{ kind, action, on }",
              desc: l.trans({
                en: "The person pressed a button of a widget.",
                ko: "사용자가 위젯의 버튼을 눌렀습니다.",
              }),
            },
          ]}
        />
        <NativeFeature
          id="shortcuts"
          title={l.trans({ en: "Icon Shortcuts", ko: "아이콘 메뉴" })}
          desc={l.trans({
            en: "The menu a long press or a right click on the app's icon opens. `native.shortcuts` lists the fixed entries; the page adds its own.",
            ko: "앱 아이콘을 길게 누르거나 오른쪽 클릭하면 나오는 메뉴입니다. 고정 항목은 `native.shortcuts`에 적고, 페이지가 자기 것을 더합니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/links#icon-shortcuts",
            label: l.trans({ en: "Add icon shortcuts", ko: "아이콘 메뉴 만들기" }),
          }}
          calls={[
            {
              key: "set({ shortcuts })",
              desc: l.trans({
                en: "The page's entries, each with an `id`, a `title` and a `url`. They go when the person signs out.",
                ko: "페이지가 더하는 항목입니다. `id`, `title`, `url`을 적습니다. 로그아웃하면 사라집니다.",
              }),
            },
          ]}
        />
        <NativeFeature
          id="schedule"
          title={l.trans({ en: "Schedule", ko: "정기 작업" })}
          desc={l.trans({
            en: "Work that runs every now and then while nobody opens the app. `background.ts` names it and does it; the page can only look.",
            ko: "아무도 앱을 열지 않아도 가끔 돌아가는 일입니다. 이름과 할 일은 `background.ts`에 적고, 페이지는 보기만 합니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/background#background-schedule",
            label: l.trans({ en: "Run work on a schedule", ko: "정기적으로 일하기" }),
          }}
          calls={[
            {
              key: "list()",
              type: "{ schedules }",
              desc: l.trans({
                en: "Each with its `name`, its interval in minutes and when it last ran.",
                ko: "작업마다 `name`, 분 단위 간격, 마지막으로 돈 시각을 답합니다.",
              }),
            },
          ]}
        />
        <NativeFeature
          id="background"
          title={l.trans({ en: "Background Page", ko: "백그라운드 페이지" })}
          desc={l.trans({
            en: "Runs the handlers of `background.ts` when a push, a transfer or a place wakes the closed app. The file is all it needs. An app tries a handler with `background.run(kind, name)` of `akanjs/client`; this is the plugin's own call beneath it.",
            ko: "푸시, 전송, 장소 알림이 꺼진 앱을 깨울 때 `background.ts`의 핸들러를 돌립니다. 파일만 있으면 됩니다. 앱에서는 `akanjs/client`의 `background.run(kind, name)`으로 핸들러를 시험하며, 아래는 그 밑의 플러그인 호출입니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/background#background-page",
            label: l.trans({ en: "Handle events while the app is closed", ko: "앱이 꺼져 있을 때 일하기" }),
          }}
          calls={[
            {
              key: "run({ kind, name, data })",
              type: "{ outcome, ms }",
              desc: l.trans({
                en: "Calls a handler as the system would, to try it. Only in a debug build.",
                ko: "시스템이 부르듯 핸들러를 불러 시험합니다. 디버그 빌드에서만 됩니다.",
              }),
            },
          ]}
        />
        <NativeFeature
          id="media-session"
          title={l.trans({ en: "Background Sound", ko: "백그라운드 소리" })}
          from=""
          desc={l.trans({
            en: "Sound that plays on behind a locked screen, with the system's buttons for it. The page uses `navigator.mediaSession` as in a browser and calls nothing here.",
            ko: "화면을 잠가도 이어지는 소리와 시스템의 재생 버튼입니다. 페이지는 브라우저처럼 `navigator.mediaSession`을 쓰고, 따로 부를 것은 없습니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/background#background-sound",
            label: l.trans({ en: "Play sound in the background", ko: "백그라운드에서 소리 틀기" }),
          }}
        />
        <NativeFeature
          id="recording"
          title={l.trans({ en: "Background Recording", ko: "백그라운드 녹음" })}
          from=""
          desc={l.trans({
            en: 'A recording that goes on behind a locked screen. The page records with `getUserMedia` as in a browser and calls nothing here. It needs `permissions: ["microphone"]` as well.',
            ko: '화면을 잠가도 이어지는 녹음입니다. 페이지는 브라우저처럼 `getUserMedia`로 녹음하고, 따로 부를 것은 없습니다. `permissions: ["microphone"]`도 함께 적습니다.',
          })}
          task={{
            href: "/cheatsheet/mobile/background#background-recording",
            label: l.trans({ en: "Record in the background", ko: "백그라운드에서 녹음하기" }),
          }}
        />
        <DocsToc />
      </Scroll>
    );
  });
