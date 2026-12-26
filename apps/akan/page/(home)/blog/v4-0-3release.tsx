import { usePage } from "@apps/akan/client";
import { Code, DocsToc, JellyKicker, panelRecipe } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";
import { badgeRecipe, Link } from "akanjs/ui";
import { BsArrowRight } from "react-icons/bs";

type Phrase = Record<"en" | "ko", string>;

interface Glance {
  href: string;
  value: string;
  label: Phrase;
}

interface Change {
  id: string;
  nav: Phrase;
  title: Phrase;
  lead: Phrase;
  body: Phrase[];
  snippet?: { title: string; code: string; language?: "bash" | "json" };
  links: { href: string; label: Phrase }[];
}

interface Area {
  title: Phrase;
  items: { title: Phrase; desc: Phrase; href: string }[];
}

interface BreakingRow {
  name: string | Phrase;
  change: Phrase;
  action: Phrase;
}

interface Untried {
  title: Phrase;
  desc: Phrase;
}

interface UpgradeStep {
  title: Phrase;
  desc: Phrase;
  href?: string;
}

const releaseDate: Phrase = { en: "Dec 27, 2026", ko: "2026년 12월 27일" };

const changelogUrl = "https://github.com/akan-team/akanjs/blob/main/pkgs/akanjs/CHANGELOG.md";
const issuesUrl = "https://github.com/akan-team/akanjs/issues";
const upgradeHref = "/docs/intro/upgrade#from-4-0-2";

const glance: Glance[] = [
  {
    href: "#v403-off-screen",
    value: "6",
    label: {
      en: "things an app can go on with off the screen: sound, files, a recording, a track, places, a schedule",
      ko: "화면에서 사라진 앱이 이어 갈 수 있는 일. 소리, 파일, 녹음, 이동 경로, 장소, 정해진 간격의 일",
    },
  },
  {
    href: "#v403-off-screen",
    value: "2 GB",
    label: {
      en: "for a file that goes up in parts, unless you allow more. The limit was 100 MB",
      ko: "조각으로 올리는 파일의 기본 한도. 더 늘릴 수 있고, 전에는 100MB",
    },
  },
  {
    href: "#v403-desktop",
    value: "0",
    label: {
      en: "keys and consoles to set up for pushes to a Mac, Windows or Linux app",
      ko: "Mac, Windows, Linux 앱에 푸시를 보내려고 따로 준비할 키와 콘솔의 수",
    },
  },
];

const breaking: BreakingRow[] = [
  {
    name: { en: "libs/util and libs/shared", ko: "libs/util과 libs/shared" },
    change: {
      en: "A push token can be a desktop's now. akan verify fails on its type until both libraries are updated.",
      ko: "이제 푸시 토큰이 데스크톱의 것일 수도 있습니다. 두 라이브러리를 모두 올리기 전에는 akan verify가 그 타입에서 실패합니다.",
    },
    action: {
      en: "Update util, then shared. Add the provider akan and the platforms macos, windows and linux to a type of your own that holds a token.",
      ko: "util을 먼저, shared를 그다음에 올립니다. 토큰을 담는 타입을 직접 만들었다면 provider akan과 플랫폼 macos, windows, linux를 더합니다.",
    },
  },
  {
    name: "fetch.add<Model>Files",
    change: {
      en: "It is gone. There is one upload call now.",
      ko: "없어졌습니다. 업로드 호출은 이제 하나입니다.",
    },
    action: {
      en: 'Write fetch.uploadFiles(fileList, "<model>", parentId?, option?).',
      ko: 'fetch.uploadFiles(fileList, "<model>", parentId?, option?)로 바꿉니다.',
    },
  },
  {
    name: { en: "An endpoint with no .exec()", ko: ".exec()가 없는 endpoint" },
    change: {
      en: "The server does not start and names it. It used to start with a warning, and every call to it failed.",
      ko: "서버가 이름을 알려 주고 시작하지 않습니다. 전에는 경고만 하고 시작했고, 그 endpoint를 부르면 늘 실패했습니다.",
    },
    action: {
      en: "Give every query, mutation and message an .exec(). A switch over every SignalDeclarationErrorCode needs the case missingHandler.",
      ko: "query, mutation, message에는 모두 .exec()를 씁니다. SignalDeclarationErrorCode를 빠짐없이 나누는 switch에는 missingHandler를 더합니다.",
    },
  },
  {
    name: { en: "A Map in a job's argument", ko: "job 인자 안의 Map" },
    change: {
      en: "It arrived empty. Now the handler gets a real Map with its entries.",
      ko: "전에는 빈 채로 도착했습니다. 이제 핸들러가 항목이 든 진짜 Map을 받습니다.",
    },
    action: {
      en: 'Read counts.get("tea") where you wrote counts["tea"].',
      ko: 'counts["tea"]라고 쓴 곳을 counts.get("tea")로 바꿉니다.',
    },
  },
  {
    name: { en: "print in a phone app", ko: "폰 앱의 print" },
    change: {
      en: "Phones can print now, and that is native code. An installed phone app that lists print takes no web updates until it has a new build.",
      ko: "이제 폰에서도 인쇄할 수 있고, 그만큼 네이티브 코드가 늘었습니다. print를 쓰는 폰 앱은 새 빌드를 설치하기 전까지 웹 업데이트를 받지 못합니다.",
    },
    action: { en: "Hand such an app in to the stores again.", ko: "그런 앱은 스토어에 새 빌드를 냅니다." },
  },
  {
    name: "router.getFullPath()",
    change: {
      en: "It answered /en//docs/7 in an app without a basePath. Now it is /en/docs/7.",
      ko: "basePath가 없는 앱에서 /en//docs/7을 돌려줬습니다. 이제 /en/docs/7입니다.",
    },
    action: {
      en: "If you mended the value yourself, take that out.",
      ko: "이 값을 직접 고쳐 쓰던 코드가 있으면 지웁니다.",
    },
  },
  {
    name: { en: "An endpoint with cache", ko: "cache를 쓰는 endpoint" },
    change: {
      en: "Its kept answers start anew once. A 4.0.2 server that still runs beside the new one may log Cache read failed.",
      ko: "보관하던 답을 한 번 새로 만듭니다. 함께 도는 4.0.2 서버는 로그에 Cache read failed를 남길 수 있습니다.",
    },
    action: {
      en: "Nothing. The line stops with the last old server.",
      ko: "할 일은 없습니다. 옛 서버를 모두 내리면 로그도 멈춥니다.",
    },
  },
  {
    name: { en: "The type check", ko: "타입 검사" },
    change: {
      en: "Where no checker is named, bun check goes first. What it refuses and tsc lets pass is a warning.",
      ko: "검사기를 정하지 않았다면 bun check가 먼저 검사합니다. tsc는 통과하고 여기서만 걸리는 것은 경고입니다.",
    },
    action: {
      en: 'Nothing. To keep tsc alone, set "akan": { "typechecker": "tsc" } in the root package.json.',
      ko: '할 일은 없습니다. tsc만 쓰려면 루트 package.json에 "akan": { "typechecker": "tsc" }를 적습니다.',
    },
  },
];

const changes: Change[] = [
  {
    id: "off-screen",
    nav: { en: "Off the screen", ko: "화면 밖에서" },
    title: { en: "What somebody started goes on", ko: "켜 둔 일이 화면 밖에서도 이어집니다" },
    lead: {
      en: "Lock the phone or open another app: the podcast plays on, and the video still goes up.",
      ko: "폰을 잠그거나 다른 앱을 열어도 팟캐스트가 이어서 나오고, 동영상이 마저 올라갑니다.",
    },
    body: [
      {
        en: "You name it in native.background. An <audio> that somebody started keeps playing, with its title, picture and buttons on the lock screen. A track writes down a run or a delivery with the phone in a pocket, and the permission “while in use” is enough. A recording goes on too, but only an Android emulator has run that so far.",
        ko: "native.background에 적어서 켭니다. 사용자가 재생한 <audio>는 계속 나오고, 잠금 화면에 제목과 그림, 버튼이 보입니다. 달리기나 배달의 이동 경로는 폰을 주머니에 넣어도 기록되고, 위치 권한은 ‘앱을 사용하는 동안’이면 충분합니다. 녹음도 이어지지만, 아직 Android 에뮬레이터에서만 실행해 봤습니다.",
      },
      {
        en: "On a phone the system moves your files. It waits up to seven days for a lost network and goes on after a restart. sendFileInParts of libs/shared sends a large file in parts of 8 MB, so a broken line repeats one part and not the whole file. A file may take 24 hours, and you can allow more.",
        ko: "폰에서는 파일을 시스템이 옮깁니다. 네트워크가 끊기면 7일까지 기다리고, 폰을 다시 켜도 이어집니다. libs/shared의 sendFileInParts는 큰 파일을 8MB씩 나눠 올리므로, 연결이 끊겨도 파일 전체가 아니라 한 조각만 다시 보냅니다. 24시간 안에 올리면 되고, 이 시간은 늘릴 수 있습니다.",
      },
      {
        en: "Swiping the app away ends a recording, and on an iPhone the track too. A transfer waits there until the app is opened again. Apple and Google ask why an app works off the screen. A release build prints what to prepare.",
        ko: "앱을 밀어서 끄면 녹음이 끝나고, iPhone에서는 이동 경로 기록도 끝납니다. iPhone의 파일 전송은 앱을 다시 열 때까지 멈춥니다. Apple과 Google은 앱이 화면 밖에서 일하는 이유를 묻습니다. 준비할 내용은 릴리즈 빌드가 출력합니다.",
      },
    ],
    snippet: {
      title: "akan.config.ts",
      code: `native: {
  permissions: ["location"],
  background: ["audio", "location", "transfers"],
},`,
    },
    links: [
      { href: "/cheatsheet/mobile/background#background-sound", label: { en: "Sound", ko: "소리" } },
      { href: "/cheatsheet/mobile/background#background-track", label: { en: "Record the way", ko: "이동 경로 기록" } },
      { href: "/cheatsheet/mobile/background#background-transfers", label: { en: "Files", ko: "파일" } },
      { href: "/cheatsheet/general/file#large-files", label: { en: "Large files", ko: "큰 파일" } },
    ],
  },
  {
    id: "unopened",
    nav: { en: "Without a window", ko: "창 없이" },
    title: { en: "The app works before anybody opens it", ko: "앱을 열지 않아도 일합니다" },
    lead: {
      en: "The phone wakes your app, and background.ts runs in a page that nobody sees.",
      ko: "폰이 앱을 깨우면 background.ts가 보이지 않는 페이지에서 실행됩니다.",
    },
    body: [
      {
        en: "A silent push from your server sets the number on an iPhone's icon. Every few hours the app fetches the news, so its first screen is fresh. When somebody comes near the shop, it says that the order is ready. A run has 25 seconds, or five minutes if it waits for the charger.",
        ko: "서버가 보낸 조용한 푸시로 iPhone 아이콘의 숫자를 바꿉니다. 몇 시간마다 새 소식을 받아 두면 앱을 열자마자 최신 화면이 나옵니다. 사용자가 매장 근처에 오면 주문이 준비됐다고 알려 줍니다. 한 번에 25초, 충전 중에 하도록 정한 일은 5분까지 쓸 수 있습니다.",
      },
      {
        en: "It is help, not a promise. The phone picks the moment. It lets a few silent pushes through an hour, and an iPhone may leave a schedule waiting for days if nobody opens the app. An iPhone notices a place within minutes, while Android looks every half hour. So read the server again when the app opens.",
        ko: "도움은 되지만 약속은 아닙니다. 실행할 때는 폰이 고릅니다. 조용한 푸시는 한 시간에 몇 번만 전해지고, 아무도 열지 않는 앱이면 iPhone은 정해 둔 일을 며칠씩 미루기도 합니다. 장소는 iPhone이 몇 분 안에 알아차리고, Android는 30분마다 확인합니다. 그러니 앱이 열리면 서버에서 다시 읽으세요.",
      },
      {
        en: "What waits on the phone belongs to the person who was signed in. It goes when they sign out, and nobody else gets it. Silent pushes, places and tracks are for phones. A desktop app keeps its schedule while it runs.",
        ko: "폰에서 기다리는 것은 그때 로그인해 있던 사람의 것입니다. 로그아웃하면 지워지고 다른 사람에게 넘어가지 않습니다. 조용한 푸시와 장소, 이동 경로는 폰에서만 됩니다. 정해진 간격의 일은 데스크톱 앱도 켜져 있는 동안 합니다.",
      },
    ],
    snippet: {
      title: "background.ts",
      code: `export default background({
  push: async ({ data }) => {
    if (data.kind !== "chat") return false;
    const count = await fetch.countUnreadChats();
    if (badge.isSupported("set")) await badge.set({ count });
  },
  schedule: {
    readAhead: {
      every: "6h",
      run: async ({ signal }) => {
        await saveNews(await fetch.latestNews(), signal);
      },
    },
  },
});`,
    },
    links: [
      {
        href: "/cheatsheet/mobile/background#background-page",
        label: { en: "Work without a window", ko: "창 없이 하는 일" },
      },
      {
        href: "/cheatsheet/mobile/background#background-schedule",
        label: { en: "On a schedule", ko: "정해진 간격으로" },
      },
      { href: "/cheatsheet/mobile/background#background-places", label: { en: "At a place", ko: "장소에 닿으면" } },
    ],
  },
  {
    id: "receive",
    nav: { en: "From other apps", ko: "다른 앱에서" },
    title: { en: "Other apps hand things to yours", ko: "다른 앱에서 내 앱으로 건네줍니다" },
    lead: {
      en: "Your app is in the share sheet and under Open with, and its icon and its pushes have buttons.",
      ko: "공유 목록과 ‘다음으로 열기’에 내 앱이 나오고, 아이콘과 푸시에서 할 일을 바로 고릅니다.",
    },
    body: [
      {
        en: "Name what your app takes in native.incoming. A shared photo, link or PDF waits up to seven days for the person who was signed in, and useIncoming() lists it on your page. Android opens your app for it. An iPhone saves it until your app is opened next, because iOS lets no app open from the share sheet.",
        ko: "앱이 받을 것을 native.incoming에 적습니다. 공유받은 사진, 링크, PDF는 로그인해 있던 사람을 7일까지 기다리고, 페이지에서는 useIncoming()으로 목록을 읽습니다. Android는 바로 앱을 엽니다. iOS는 공유 목록에서 앱을 열지 못하게 하므로, iPhone은 저장만 해 두고 다음에 앱을 열 때 보여 줍니다.",
      },
      {
        en: "People can open files with your app, also files of a type you made up. A desktop app gets the file where it lies, a phone gets a copy, and the person chooses the default app. In Chrome and Edge an installed web app takes shared text and links and opens files too.",
        ko: "앱으로 파일을 열 수 있고, 직접 만든 형식의 파일도 됩니다. 데스크톱 앱은 있던 자리의 파일을 그대로 받고, 폰은 사본을 받습니다. 기본 앱은 사용자가 고릅니다. Chrome과 Edge에 설치한 웹 앱도 공유한 글과 링크를 받고 파일을 엽니다.",
      },
      {
        en: "A long press on the icon, or a right click on a computer, offers screens such as a new note. A push can carry up to three buttons, one with a typed answer. A press opens the app, and your page in a phone app hears which it was. Safari, desktop apps and older builds show no buttons.",
        ko: "아이콘을 길게 누르거나 컴퓨터에서 오른쪽 클릭하면 새 메모 같은 화면을 바로 고를 수 있습니다. 푸시에는 버튼을 세 개까지 달고, 그중 하나로 답장을 입력받을 수 있습니다. 누르면 앱이 열리고, 폰 앱에서는 어느 버튼이었는지 페이지에 전해집니다. Safari와 데스크톱 앱, 예전 빌드에서는 버튼이 보이지 않습니다.",
      },
      {
        en: "The app can also stay closed. Give the buttons a handler with notificationService.useAnswers, and your server gets the press or the typed reply straight from the notification. In Chrome and Edge a reply still opens the page. The handler runs once for a push, and what cannot be delivered comes back as “Not sent”. Never take a payment this way.",
        ko: "앱을 열지 않고 답하게 할 수도 있습니다. notificationService.useAnswers로 버튼에 핸들러를 주면, 누른 버튼이나 입력한 답장이 알림에서 서버로 바로 전해집니다. Chrome과 Edge에서는 답장을 쓰려면 페이지가 열립니다. 핸들러는 푸시 하나에 한 번만 실행되고, 전하지 못한 답은 ‘보내지 못함’ 알림으로 돌아옵니다. 결제는 여기서 받지 말고 앱을 열어 확인하세요.",
      },
    ],
    snippet: {
      title: "akan.config.ts",
      code: `native: {
  incoming: {
    page: "/incoming",
    share: { text: true, links: true, files: ["image/*"] },
    documents: [{ name: "PDF", mime: "application/pdf" }],
  },
  shortcuts: [
    {
      id: "compose",
      title: { en: "New note", ko: "새 메모" },
      url: "/note/new",
    },
  ],
},`,
    },
    links: [
      { href: "/cheatsheet/mobile/incoming#share-setup", label: { en: "The share sheet", ko: "공유 목록" } },
      { href: "/cheatsheet/mobile/incoming#open-files", label: { en: "Open files", ko: "파일 열기" } },
      { href: "/cheatsheet/mobile/links#icon-shortcuts", label: { en: "Shortcuts", ko: "아이콘 바로가기" } },
      { href: "/cheatsheet/mobile/push#push-buttons", label: { en: "Buttons in a push", ko: "알림 속 버튼" } },
    ],
  },
  {
    id: "desktop",
    nav: { en: "Desktop apps", ko: "데스크톱 앱" },
    title: { en: "Desktop apps catch up with phone apps", ko: "데스크톱 앱이 폰 앱을 따라갑니다" },
    lead: {
      en: "A Mac, Windows or Linux app gets its pushes from your own server.",
      ko: "Mac, Windows, Linux 앱이 직접 운영하는 서버에서 푸시를 받습니다.",
    },
    body: [
      {
        en: "The page code and notificationService.push() stay as they are for phones. The app keeps one connection to your server while it runs, and with quitOnLastWindowClosed: false also after its last window is closed. While it is not running nothing arrives: the newest 20 messages wait for up to an hour and show at the next start.",
        ko: "페이지 코드도 notificationService.push()도 폰에서 쓰던 그대로입니다. 앱은 켜져 있는 동안 서버와 연결 하나를 유지하고, quitOnLastWindowClosed: false로 두면 마지막 창을 닫아도 이어집니다. 앱이 꺼져 있으면 오지 않습니다. 최근 20개가 한 시간까지 기다렸다가 다음에 켤 때 나옵니다.",
      },
      {
        en: "An app prints a PDF as well as a page now, and phones print too, through their own dialog. On a desktop, print.sendRaw sends a receipt or label printer the commands of its own language, such as ESC/POS or ZPL.",
        ko: "이제 페이지뿐 아니라 PDF도 인쇄하고, 폰에서도 시스템의 대화상자로 인쇄합니다. 데스크톱의 print.sendRaw는 영수증·라벨 프린터에 ESC/POS나 ZPL 같은 프린터의 명령을 그대로 보냅니다.",
      },
      {
        en: "A secret can wait behind a check of its owner: Touch ID or the password on a Mac, a face, a finger or the passcode on an iPhone and Android 11 or later. A Mac app needs a provisioning profile for it. Windows and Linux lack it so far. Mac apps can also read the location and address book now.",
        ko: "시스템이 본인을 확인한 뒤에만 내주는 비밀 값을 둘 수 있습니다. Mac은 Touch ID나 암호로, iPhone과 Android 11 이상은 얼굴, 지문, 암호로 확인합니다. Mac 앱에는 Apple의 프로비저닝 프로파일이 필요하고, Windows와 Linux에는 아직 없습니다. Mac 앱은 이제 위치와 연락처도 읽을 수 있습니다.",
      },
    ],
    snippet: {
      title: "akan.config.ts",
      code: `native: {
  permissions: ["push"],
  plugins: ["tray", "autostart", "single-instance"],
  desktop: { quitOnLastWindowClosed: false },
},`,
    },
    links: [
      { href: "/cheatsheet/mobile/push#desktop-push", label: { en: "Desktop push", ko: "데스크톱 푸시" } },
      {
        href: "/cheatsheet/mobile/setup#native-plugins",
        label: { en: "Printing and secrets", ko: "인쇄와 비밀 값" },
      },
      {
        href: "/cheatsheet/mobile/desktop-release#signing",
        label: { en: "A Mac app's profile", ko: "Mac 앱의 프로파일" },
      },
    ],
  },
  {
    id: "devices",
    nav: { en: "Devices", ko: "장치" },
    title: { en: "An app talks to the devices around it", ko: "주변의 장치와 직접 통신합니다" },
    lead: {
      en: "A heart-rate strap, a tag on a shelf, a scale at the till, a printer in the shop.",
      ko: "심박계, 선반에 붙인 태그, 계산대의 저울, 매장의 프린터와 연결합니다.",
    },
    body: [
      {
        en: "Bluetooth has the same calls in iPhone, Android and Mac apps: find a device, read, write, and get every value in order. With reconnect: true a lost device comes back by itself. Chrome and Edge show a list of their own. Windows and Linux apps have no Bluetooth yet.",
        ko: "블루투스는 iPhone, Android, Mac 앱에서 같은 호출로 씁니다. 장치를 찾아 읽고 쓰며, 값은 빠짐없이 차례대로 옵니다. reconnect: true면 끊긴 장치에 스스로 다시 연결합니다. Chrome과 Edge는 브라우저의 목록을 보여 줍니다. Windows와 Linux 앱에는 아직 없습니다.",
      },
      {
        en: "NFC tags are read and written on iPhone, on Android and in Chrome on Android. Phone and Mac apps find printers and servers on the local network, and can ask for the permission that Android 17 wants. The server that a desktop app carries opens a serial port with SerialPort. The usual package, serialport, ends the whole server under Bun.",
        ko: "NFC 태그는 iPhone과 Android, Android의 Chrome에서 읽고 씁니다. 폰 앱과 Mac 앱은 로컬 네트워크에서 프린터와 서버를 찾고, Android 17이 요구하는 권한도 물을 수 있습니다. 데스크톱 앱에 담은 서버는 SerialPort로 시리얼 포트를 엽니다. 흔히 쓰는 serialport 패키지는 Bun에서 포트를 여는 순간 서버 전체를 끝냅니다.",
      },
      {
        en: "Bluetooth and NFC are previews. We have tried none of the four with a real device, so try yours before you ship.",
        ko: "블루투스와 NFC는 미리 보기입니다. 네 가지 모두 실제 장치로는 아직 해 보지 못했으니, 배포하기 전에 쓰려는 장치로 확인하세요.",
      },
    ],
    snippet: {
      title: "useHeartRate.tsx",
      code: `const stop = scanDevices({ services: ["180d"] }, setDevices);
const strap = await connectDevice(id, { reconnect: true });
await strap.subscribe("180d", "2a37", (value) => setRate(value.getUint8(1)));`,
    },
    links: [
      { href: "/cheatsheet/mobile/bluetooth#connect-a-device", label: { en: "Bluetooth", ko: "블루투스" } },
      { href: "/cheatsheet/mobile/nfc#read-and-write", label: { en: "NFC tags", ko: "NFC 태그" } },
      { href: "/cheatsheet/mobile/serial#serial-port", label: { en: "Serial port", ko: "시리얼 포트" } },
      { href: "/cheatsheet/mobile/local-network#find-a-service", label: { en: "Local network", ko: "로컬 네트워크" } },
    ],
  },
  {
    id: "dates",
    nav: { en: "Dates", ko: "날짜" },
    title: { en: "The whole app keeps one clock", ko: "앱 전체가 한 시간대로 움직입니다" },
    lead: {
      en: "Set i18n.timeZone, and the server and every browser write the same date.",
      ko: "i18n.timeZone을 정하면 서버와 모든 브라우저가 같은 날짜를 씁니다.",
    },
    body: [
      {
        en: "A client component used to write a date in the server's zone first and in the visitor's after it: a hydration error, and near midnight another day. With the setting, dayjs, <Time>, the date fields, cron and the backup hour keep one zone, also when its clocks change. Leave it out if visitors should see their own time.",
        ko: "클라이언트 컴포넌트의 날짜는 처음에 서버의 시간대로, 그다음에 방문자의 시간대로 그려졌습니다. 그래서 hydration 에러가 났고, 자정 무렵에는 날짜가 달라졌습니다. 이제 dayjs, <Time>, 날짜 입력, cron, 백업 시각이 모두 한 시간대를 따르고, 서머타임이 바뀌는 날에도 맞습니다. 방문자마다 자기 시간대로 보여 주려면 정하지 않으면 됩니다.",
      },
      {
        en: "With it, a dictionary text can hold a date. short, medium and long are written the way the language does. A format of your own, such as M월 D일, works too.",
        ko: "시간대를 정하면 dictionary 문구에 날짜를 넣을 수 있습니다. short, medium, long은 그 언어의 방식으로 쓰고, M월 D일처럼 직접 정한 형식도 됩니다.",
      },
      {
        en: "Look at your cron jobs before you set it. Without it, the image that akan build describes runs on Korean time, so another zone moves the hour of every job. A browser's own new Date() and Intl stay in the visitor's zone.",
        ko: "정하기 전에 cron을 확인하세요. 정하지 않은 앱의 이미지는 한국 시간으로 돌아가므로, 다른 시간대를 정하면 모든 작업의 실행 시각이 바뀝니다. 브라우저에서 직접 쓴 new Date()와 Intl은 방문자의 시간대 그대로입니다.",
      },
    ],
    snippet: {
      title: "akan.config.ts · task.dictionary.ts",
      code: `// akan.config.ts
i18n: { locales: ["en", "ko"], timeZone: "Asia/Seoul" },

// task.dictionary.ts
due: ["Due {at, date, short}", "마감 {at, date, M월 D일}"],

// l("task.due", { at: task.dueAt })`,
    },
    links: [
      { href: "/conventions/applib/config#i18n", label: { en: "One time zone", ko: "시간대 하나로" } },
      {
        href: "/conventions/module/dictionary#errors-language-rules",
        label: { en: "Dates in a text", ko: "문구 속 날짜" },
      },
    ],
  },
  {
    id: "moves",
    nav: { en: "Page moves", ko: "화면 이동" },
    title: { en: "A page keeps its place", ko: "보던 자리가 그대로 남습니다" },
    lead: {
      en: "A tapped push opens the page it names, and a filter leaves what was typed.",
      ko: "푸시를 누르면 가리키는 페이지가 열리고, 필터를 바꿔도 쓰던 글이 남습니다.",
    },
    body: [
      {
        en: "A deep link could be lost in a phone or desktop app. If the page on the screen moved on by itself just then, that move won, and the person landed somewhere else. Now the link's page opens, and the other move is made once they go back.",
        ko: "폰 앱과 데스크톱 앱에서는 딥 링크가 사라질 때가 있었습니다. 마침 화면에 있던 페이지가 스스로 다른 곳으로 옮겨 가면 그 이동이 이겨서, 엉뚱한 화면이 나왔습니다. 이제 링크가 가리킨 페이지가 열리고, 다른 이동은 사용자가 뒤로 갈 때 합니다.",
      },
      {
        en: "On the web, a page with rscPatchHeadSafe: true could start anew after a filter that a layout reads as well, and typed words, the scroll place and an open menu were gone. They stay now. A button that tries again sends a new request, where it used to wait up to 30 seconds for the one that hung.",
        ko: "웹에서 rscPatchHeadSafe: true인 페이지는 레이아웃도 읽는 필터를 바꾸면 처음부터 다시 그려지기도 했습니다. 쓰던 글과 스크롤 위치, 열어 둔 메뉴가 사라졌는데, 이제 남습니다. 다시 시도 버튼은 새 요청을 보냅니다. 전에는 멈춘 요청을 30초까지 함께 기다렸습니다.",
      },
      {
        en: "In an app, a transition can follow the width: a page slides in on a phone and is switched in place on a wide window. There, previousPageStays says how long the page before stays while the next one is drawn.",
        ko: "앱의 화면 전환은 폭에 따라 다르게 정할 수 있습니다. 폰에서는 밀려 들어오고, 넓은 창에서는 제자리에서 바뀝니다. 제자리에서 바뀔 때 앞 페이지를 얼마나 둘지는 previousPageStays로 정합니다.",
      },
    ],
    snippet: {
      title: "[articleId].tsx",
      code: `.config({
  transition: { base: "stack", lg: "none" },
  previousPageStays: "untilDrawn",
})`,
    },
    links: [
      { href: "/cheatsheet/mobile/ui#page-transitions", label: { en: "Page transitions", ko: "화면 전환" } },
      { href: "/references/akanjs/client#PageConfig", label: { en: "Page settings", ko: "페이지 설정" } },
    ],
  },
  {
    id: "verify",
    nav: { en: "akan verify", ko: "akan verify" },
    title: { en: "akan verify finds more", ko: "akan verify가 더 많이 찾아냅니다" },
    lead: {
      en: "It names a save() that can replace what another request has just written.",
      ko: "다른 요청이 방금 저장한 내용을 덮어쓸 수 있는 save()를 알려 줍니다.",
    },
    body: [
      {
        en: "4.0.2 brought change<Model> for two requests at once, but nothing pointed at the code that needs it. Now a warning does, in a method you changed: a status checked and then written, a count made from the old one, a row read before a network call. It gives the call to write instead, with your own names.",
        ko: "4.0.2에서 동시에 온 두 요청을 위한 change<Model>이 생겼지만, 어디에 써야 하는지는 알려 주지 않았습니다. 이제 내가 고친 메서드에서 찾아 경고합니다. 상태를 확인하고 쓰는 코드, 옛 값으로 새 값을 만드는 코드, 행을 읽은 뒤 네트워크 호출을 기다리는 코드입니다. 대신 쓸 호출도 내 코드의 이름으로 알려 줍니다.",
      },
      {
        en: "It also names an endpoint with no .exec(), an upload sent while a page renders, and a bullmq or postgres newer than Akan.js works with, which a plain bun add takes. A tsconfig option that TypeScript 7 removed, such as baseUrl, is named in the file that sets it.",
        ko: ".exec()가 없는 endpoint, 페이지를 그리는 동안 보내는 업로드, 그냥 bun add 했을 때 들어오는 너무 새로운 bullmq와 postgres도 알려 줍니다. baseUrl처럼 TypeScript 7에서 없어진 tsconfig 옵션은 그 옵션을 적은 파일에서 짚어 줍니다.",
      },
    ],
    snippet: {
      title: "order.service.ts",
      code: `// akan.save.lost-write
const order = await this.getOrder(orderId);
await order.pay().save();

// what it tells you to write
await this.changeOrder(orderId, (order) => order.pay());`,
    },
    links: [
      {
        href: "/references/cli/quality#lost-write",
        label: { en: "Saves that lose a write", ko: "변경을 잃는 저장" },
      },
      { href: "/references/cli/workspace#workspace-cli", label: { en: "akan verify", ko: "akan verify" } },
    ],
  },
];

const areas: Area[] = [
  {
    title: { en: "On the server", ko: "서버" },
    items: [
      {
        title: { en: "Refunds reach your server.", ko: "환불이 서버에 전해집니다." },
        desc: {
          en: "libs/util reads the calls of the App Store and Google Play: a refund, a renewal, a plan that lapsed. The recipe takes the coins back once.",
          ko: "libs/util이 App Store와 Google Play의 알림을 읽습니다. 환불, 갱신, 끝난 구독입니다. 레시피의 코드는 지급한 코인을 한 번만 거둬들입니다.",
        },
        href: "/cheatsheet/mobile/purchase#refund",
      },
      {
        title: { en: "Kept values outlive a deploy.", ko: "보관한 값이 배포 뒤에도 읽힙니다." },
        desc: {
          en: "A value of memory(...) and a job in the queue read the default of a field you added. They used to fail.",
          ko: "memory(...)에 둔 값과 queue에서 기다리던 job이 새로 더한 필드를 기본값으로 읽습니다. 전에는 실패했습니다.",
        },
        href: "/cheatsheet/performance/caching#service-memory",
      },
      {
        title: {
          en: "A server says in one line why it does not start.",
          ko: "서버가 시작하지 못한 이유를 한 줄로 알려 줍니다.",
        },
        desc: {
          en: "It names a missing secret or REDIS_URI and ends. Behind a gateway it was started again and again.",
          ko: "빠진 비밀 값이나 REDIS_URI의 이름을 적고 끝냅니다. 전에는 게이트웨이가 계속 다시 띄웠습니다.",
        },
        href: "/docs/core/runtime#env-secrets",
      },
    ],
  },
  {
    title: { en: "In phone and desktop apps", ko: "폰 앱과 데스크톱 앱" },
    items: [
      {
        title: { en: "Apple's own code reader.", ko: "바코드를 Apple의 기능으로 읽습니다." },
        desc: {
          en: "In iOS and macOS apps Scanner and useBarcode read with Vision, and scan() opens the iPhone's own screen. An iPhone app gets it with its next store build.",
          ko: "iOS와 macOS 앱에서 Scanner와 useBarcode가 Vision으로 읽고, scan()은 iPhone의 스캔 화면을 엽니다. iPhone 앱은 다음 스토어 빌드부터 됩니다.",
        },
        href: "/references/ui/forms#forms-ui",
      },
      {
        title: { en: "Stored files open.", ko: "저장한 파일이 열립니다." },
        desc: {
          en: "PdfViewer, Lottie, the image cropper and pictures in Markdown load a file from local storage in an app too.",
          ko: "PdfViewer, Lottie, 이미지 자르기, Markdown의 그림이 앱에서도 로컬 스토리지의 파일을 불러옵니다.",
        },
        href: "/cheatsheet/general/file",
      },
      {
        title: { en: "Reviews in the Microsoft Store.", ko: "Microsoft Store에서도 평점을 부탁합니다." },
        desc: {
          en: "useStoreReview opens the store's own sheet for a Windows app that came from there.",
          ko: "Microsoft Store에서 받은 Windows 앱이면 useStoreReview가 스토어의 창을 엽니다.",
        },
        href: "/references/akanjs/webkit#useStoreReview",
      },
    ],
  },
  {
    title: { en: "While you build", ko: "개발" },
    items: [
      {
        title: { en: "You see what you approve.", ko: "무엇을 승인하는지 보입니다." },
        desc: {
          en: "akan code shows the start of a command or an edit before you allow it, and v opens all of it.",
          ko: "akan code가 승인을 묻기 전에 명령이나 수정 내용의 앞부분을 보여 주고, v를 누르면 전부 보여 줍니다.",
        },
        href: "/references/cli/code#code-profiles",
      },
      {
        title: { en: "Imports are read the same in any form.", ko: "import를 어떻게 써도 똑같이 읽습니다." },
        desc: {
          en: "A generic arrow function in a .ts file, or a comment inside an import, could leave a client component out of a page.",
          ko: "전에는 .ts 파일의 제네릭 화살표 함수나 import 안의 주석 때문에 클라이언트 컴포넌트가 페이지에서 빠지기도 했습니다.",
        },
        href: "/conventions/applib/config#client-runtime",
      },
      {
        title: { en: "A layout knows where a move comes from.", ko: "레이아웃이 어디서 옮겨 왔는지 압니다." },
        desc: {
          en: "movedFrom() names the route, so a layout that is still shown can leave out what only its first draw needs.",
          ko: "movedFrom()이 옮기기 전 route를 알려 주므로, 이미 보이는 레이아웃은 처음 그릴 때만 필요한 것을 뺄 수 있습니다.",
        },
        href: "/references/akanjs/fetch#getRequest-headers-cookies",
      },
    ],
  },
];

const untried: Untried[] = [
  {
    title: { en: "background.ts, schedules, tracks, places.", ko: "background.ts, 정해진 간격의 일, 이동 경로, 장소." },
    desc: {
      en: "They ran on the iPhone simulator and an Android emulator. The simulator has no timing of its own, so there we started the schedule by hand.",
      ko: "iPhone 시뮬레이터와 Android 에뮬레이터에서 실행했습니다. 시뮬레이터는 때맞춰 실행하는 기능이 없어서, 정해진 간격의 일은 직접 실행해 봤습니다.",
    },
  },
  {
    title: { en: "A recording.", ko: "녹음." },
    desc: {
      en: "It ran on an Android emulator. On an iPhone it has not run at all.",
      ko: "Android 에뮬레이터에서 실행했습니다. iPhone에서는 한 번도 실행하지 못했습니다.",
    },
  },
  {
    title: { en: "Open with, shortcuts on the icon.", ko: "파일 열기, 아이콘 바로가기." },
    desc: {
      en: "No real phone has shown them, and neither has run on Windows. Siri and Spotlight have opened no shortcut yet.",
      ko: "실제 폰에서 확인하지 못했고, 둘 다 Windows에서 실행해 보지 못했습니다. Siri와 Spotlight로 바로가기를 열어 보지도 못했습니다.",
    },
  },
  {
    title: { en: "Buttons and answers in a push.", ko: "푸시의 버튼과 답장." },
    desc: {
      en: "They ran on an Android emulator and the iPhone simulator. None has come through Apple's or Google's own push service or shown in a real browser, and no real phone has sent an answer.",
      ko: "Android 에뮬레이터와 iPhone 시뮬레이터에서 실행했습니다. Apple이나 Google의 실제 푸시 서비스를 거쳐 보내 본 적은 없고, 실제 브라우저와 실제 폰에서도 해 보지 못했습니다.",
    },
  },
  {
    title: { en: "Pushes to desktop apps.", ko: "데스크톱 앱의 푸시." },
    desc: {
      en: "A Mac app connected and got its messages in a test, but nobody has seen one on the screen. Windows and Linux have not run it.",
      ko: "Mac 앱이 연결해서 메시지를 받는 것은 테스트로 확인했지만, 화면에 뜬 알림을 본 사람은 없습니다. Windows와 Linux에서는 실행해 보지 못했습니다.",
    },
  },
  {
    title: { en: "Bluetooth, NFC, serial ports, local network.", ko: "블루투스, NFC, 시리얼 포트, 로컬 네트워크." },
    desc: {
      en: "The devices in our tests were made of code. Nothing has come out of a real printer either.",
      ko: "테스트에 쓴 장치는 모두 코드로 흉내 낸 것입니다. 실제 프린터로 인쇄해 보지도 못했습니다.",
    },
  },
  {
    title: { en: "Guarded secrets, the location on a Mac.", ko: "잠근 비밀 값, Mac의 위치." },
    desc: {
      en: "The secrets ran on an emulator and a simulator, not on a real phone, and not in a Mac app with a real profile. No Mac has given us a real position yet.",
      ko: "비밀 값은 에뮬레이터와 시뮬레이터에서만 확인했고, 실제 폰이나 실제 프로파일이 든 Mac 앱에서는 해 보지 못했습니다. Mac에서 실제 위치를 받아 보지도 못했습니다.",
    },
  },
  {
    title: { en: "The iPhone's scan screen, reviews on Windows.", ko: "iPhone의 스캔 화면, Windows의 평점." },
    desc: {
      en: "The simulator cannot open the one, and the other needs an app from the Microsoft Store.",
      ko: "스캔 화면은 시뮬레이터에서 열리지 않고, 평점은 Microsoft Store에서 받은 앱이 있어야 합니다.",
    },
  },
  {
    title: { en: "Refunds, large files in a bucket.", ko: "환불 알림, 버킷에 두는 큰 파일." },
    desc: {
      en: "No store has called a server of ours, and the parts of a file were put together on local storage only.",
      ko: "실제 스토어의 알림을 받아 보지 못했고, 나눠 올린 파일은 로컬 스토리지에서만 합쳐 봤습니다.",
    },
  },
];

const beforeUpdate: UpgradeStep[] = [
  {
    title: { en: "Start from a commit that passes", ko: "통과하는 커밋에서 시작하세요" },
    desc: {
      en: "Get akan verify to pass on 4.0.2 and commit everything.",
      ko: "4.0.2에서 akan verify를 통과시키고 모두 커밋하세요.",
    },
  },
  {
    title: { en: "Still on 4.0.1? Go straight to 4.0.3", ko: "아직 4.0.1이라면 바로 4.0.3으로 올리세요" },
    desc: {
      en: "The commands are the same. Read the guide's list for 4.0.2 too.",
      ko: "명령은 같습니다. 가이드에서 4.0.2의 목록도 함께 확인하세요.",
    },
    href: "/docs/intro/upgrade#from-4-0-1",
  },
];

const upgradeCommands = `akan update
akan agent install
git add -A && git commit -m "chore: akan 4.0.3"

akan update-library util
akan update-library shared
akan verify <app>`;

const afterUpdate: UpgradeStep[] = [
  {
    title: { en: "Settle the conflicts, if there are any", ko: "충돌이 있으면 해결하세요" },
    desc: {
      en: "akan update-library merges the release into your copy of a library and keeps your edits. Where both changed the same line, it lists a conflict.",
      ko: "akan update-library는 릴리즈를 내 라이브러리 사본에 병합하고, 직접 고친 내용은 그대로 둡니다. 양쪽이 같은 줄을 고쳤으면 충돌로 알려 줍니다.",
    },
    href: "/references/cli/library",
  },
  {
    title: { en: "Work through akan verify", ko: "akan verify를 끝까지 통과시키세요" },
    desc: {
      en: "Name each app. When it prints verify ok, commit again.",
      ko: "앱 이름을 적어 하나씩 돌리고, verify ok가 나오면 다시 커밋하세요.",
    },
  },
  {
    title: { en: "Deploy the server before the apps", ko: "앱보다 서버를 먼저 배포하세요" },
    desc: {
      en: "An older server refuses the push token of a desktop app. It does not know the parts of a large file either, so call sendFileInParts only once every server runs 4.0.3.",
      ko: "예전 서버는 데스크톱 앱의 푸시 토큰을 거절합니다. 큰 파일의 조각도 알지 못하니, sendFileInParts는 모든 서버가 4.0.3이 된 뒤에 쓰세요.",
    },
    href: "/cheatsheet/mobile/push#desktop-push",
  },
  {
    title: { en: "Build the phone and desktop apps again", ko: "폰 앱과 데스크톱 앱을 다시 빌드하세요" },
    desc: {
      en: "What you name under native comes with the next store build or installer, not with a web update. After you add native.background, installed phone apps keep their pages until they have that build.",
      ko: "native에 적은 것은 웹 업데이트가 아니라 다음 스토어 빌드나 설치 파일로 전달됩니다. native.background를 더하면, 이미 설치된 폰 앱은 그 빌드를 받을 때까지 지금의 페이지를 그대로 씁니다.",
    },
    href: "/cheatsheet/mobile/background",
  },
];

export default page()
  .config({ transition: "stack" })
  .head(({ lang }) => {
    const title =
      lang === "ko"
        ? "Akan.js 4.0.3: 화면이 꺼져도 앱은 하던 일을 계속합니다 | Akan.js 블로그"
        : "Akan.js 4.0.3: your app goes on when the screen is off | Akan.js Blog";
    const description =
      lang === "ko"
        ? "Akan.js 4.0.3에서는 화면이 꺼져도 앱이 일하고, 다른 앱에서 공유한 것을 받고, 데스크톱 앱에도 푸시가 옵니다. 무엇을 얻고 무엇을 해야 하는지 정리했습니다."
        : "With Akan.js 4.0.3 an app works while the screen is off, takes what other apps share, and gets pushes on a desktop. What you get, and what you have to do.";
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
    const steps = (items: UpgradeStep[]) => (
      <ol className="mt-5 space-y-3">
        {items.map((step, idx) => (
          <li key={step.title.en} className="jelly-glass flex gap-4 rounded-3xl p-4">
            <span className="font-mono text-sm font-black text-primary">{idx + 1}</span>
            <div className="min-w-0">
              <p className="font-bold">{l.trans(step.title)}</p>
              <p className="mt-1 text-sm leading-6 wrap-anywhere text-foreground/65">{l.trans(step.desc)}</p>
              {step.href ? (
                <Link
                  href={step.href}
                  className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline"
                >
                  {l.trans({ en: "Details", ko: "자세히" })} <BsArrowRight />
                </Link>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    );
    return (
      <main className="min-h-screen break-keep text-foreground">
        <article className="mx-auto max-w-3xl px-6 py-10 lg:px-8">
          <header>
            <div className="mb-10 flex items-end justify-between gap-4">
              <JellyKicker>Akan.js 4.0.3</JellyKicker>
            </div>
            <p className="mb-4 text-sm text-foreground/50">
              {l.trans({ en: "Release note", ko: "릴리즈 노트" })} · {l.trans(releaseDate)}
            </p>
            <h1 className="text-4xl leading-[1.08] font-black md:text-[3.25rem]">
              {l.trans({
                en: "Akan.js 4.0.3: your app goes on when the screen is off",
                ko: "Akan.js 4.0.3: 화면이 꺼져도 앱은 하던 일을 계속합니다",
              })}
            </h1>
            <p className="mt-6 text-lg leading-8 text-foreground/70">
              {l.trans({
                en: "Somebody starts a podcast in your app, locks the phone, and it plays on. A video they sent goes up meanwhile. A photo shared from another app lands in yours. 4.0.3 is mostly about phone and desktop apps, while web apps get one time zone and pages that keep their place. You switch on what you need.",
                ko: "앱에서 팟캐스트를 틀고 폰을 잠가도 소리가 이어집니다. 보낸 동영상은 다른 일을 하는 동안 올라가고, 다른 앱에서 공유한 사진이 내 앱으로 들어옵니다. 4.0.3의 새 기능은 대부분 폰 앱과 데스크톱 앱의 것입니다. 웹 앱에서는 모든 날짜를 한 시간대에 맞출 수 있고, 화면이 보던 자리를 지킵니다. 필요한 것만 켜서 쓰면 됩니다.",
              })}
            </p>
            <Link
              href={upgradeHref}
              className="mt-4 inline-flex items-center gap-2 font-semibold text-primary hover:underline"
            >
              {l.trans({ en: "Read the upgrade guide", ko: "업그레이드 가이드 읽기" })} <BsArrowRight />
            </Link>
            <div className="mt-8 grid gap-3 sm:grid-cols-3">
              {glance.map((item) => (
                <a
                  key={item.value}
                  href={item.href}
                  className={panelRecipe(
                    { tone: "jelly", radius: "3xl", padding: "none" },
                    "group squish hover:tint-primary p-5 transition-shadow",
                  )}
                >
                  <p className="text-4xl font-black text-primary">{item.value}</p>
                  <p className="mt-2 text-sm leading-6 text-foreground/70 group-hover:text-foreground">
                    {l.trans(item.label)}
                  </p>
                </a>
              ))}
            </div>
            <nav className="mt-6 flex flex-wrap gap-2">
              {changes.map((change) => (
                <a
                  key={change.id}
                  href={`#v403-${change.id}`}
                  className={badgeRecipe(
                    undefined,
                    "border-foreground/10 bg-foreground/5 text-foreground/70 hover:text-primary",
                  )}
                >
                  {l.trans(change.nav)}
                </a>
              ))}
              <a
                href="#v403-upgrade"
                className={badgeRecipe(undefined, "border-primary/20 bg-primary/10 text-primary hover:bg-primary/15")}
              >
                {l.trans({ en: "Updating from 4.0.2", ko: "4.0.2에서 올릴 때" })}
              </a>
            </nav>
          </header>

          <Scroll className="mt-14">
            <Scroll.Slide id="v403-breaking" title={l.trans({ en: "Can I update today?", ko: "오늘 올려도 될까요?" })}>
              <p className="text-sm font-bold tracking-[0.2em] text-primary uppercase">
                {l.trans({ en: "Before you update", ko: "업데이트하기 전에" })}
              </p>
              <h2 className="mt-3 text-3xl font-black">
                {l.trans({ en: "Can I update today?", ko: "오늘 올려도 될까요?" })}
              </h2>
              <p className="mt-4 leading-7 text-foreground/75">
                {l.trans({
                  en: "Yes. Servers of 4.0.2 and 4.0.3 can run side by side during the deploy, and no stored value changes, so there is no migration. A page that is still open from 4.0.2 asks before it reloads over typed text.",
                  ko: "네. 배포하는 동안 4.0.2 서버와 4.0.3 서버가 함께 돌아도 되고, 저장된 값이 바뀌지 않아 마이그레이션도 없습니다. 4.0.2에서 열어 둔 페이지는 입력 중이면 새로고침하기 전에 먼저 묻습니다.",
                })}
              </p>
              <p className="mt-4 leading-7 text-foreground/75">
                {l.trans({
                  en: "An app with libs/util and libs/shared has to update both. Look through the rest for what your app uses:",
                  ko: "libs/util과 libs/shared를 쓰는 앱은 두 라이브러리도 함께 올려야 합니다. 나머지는 내 앱이 쓰는 것이 있는지만 확인하세요.",
                })}
              </p>
              <div className="jelly-glass mt-6 overflow-x-auto rounded-3xl p-2">
                <table className="w-full text-left text-sm leading-6 max-md:block">
                  <thead className="text-xs font-bold tracking-[0.12em] text-foreground/45 uppercase max-md:hidden">
                    <tr>
                      <th className="px-3 py-2">{l.trans({ en: "Change", ko: "바뀐 것" })}</th>
                      <th className="px-3 py-2">{l.trans({ en: "What it means", ko: "의미" })}</th>
                      <th className="px-3 py-2">{l.trans({ en: "You do", ko: "할 일" })}</th>
                    </tr>
                  </thead>
                  <tbody className="max-md:block">
                    {breaking.map((row) => (
                      <tr
                        key={typeof row.name === "string" ? row.name : row.name.en}
                        className="border-t border-foreground/10 align-top max-md:block max-md:py-3 max-md:first:border-t-0"
                      >
                        <td className="px-3 py-3 font-bold max-md:block max-md:py-0">
                          {typeof row.name === "string" ? row.name : l.trans(row.name)}
                        </td>
                        <td className="px-3 py-3 text-foreground/70 max-md:block max-md:py-0">{l.trans(row.change)}</td>
                        <td className="px-3 py-3 max-md:block max-md:pt-1 max-md:pb-0">{l.trans(row.action)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-4 leading-7 text-foreground/65">
                {l.trans({
                  en: "akan verify tells you of the first three. For the others, search your code. The upgrade guide shows the code before and after.",
                  ko: "처음 세 가지는 akan verify가 알려 줍니다. 나머지는 코드에서 직접 찾아야 합니다. 고치기 전후의 코드는 업그레이드 가이드에 있습니다.",
                })}
              </p>
            </Scroll.Slide>

            <Scroll.Slide
              id="v403-features"
              title={l.trans({ en: "What you get", ko: "무엇이 좋아지나" })}
              className="mt-20"
            >
              <p className="text-sm font-bold tracking-[0.2em] text-primary uppercase">
                {l.trans({ en: "What you get", ko: "무엇이 좋아지나" })}
              </p>
              <h2 className="mt-3 text-3xl font-black">
                {l.trans({ en: "Eight changes worth knowing", ko: "알아 둘 변경 여덟 가지" })}
              </h2>
            </Scroll.Slide>

            {changes.map((change, idx) => (
              <Scroll.Slide
                key={change.id}
                id={`v403-${change.id}`}
                title={l.trans(change.nav)}
                className={idx === 0 ? "mt-12" : "mt-16"}
              >
                <p className="font-mono text-sm font-black text-primary">{String(idx + 1).padStart(2, "0")}</p>
                <h3 className="mt-2 text-3xl font-black">{l.trans(change.title)}</h3>
                <p className="mt-3 text-lg leading-7 font-semibold text-foreground/85">{l.trans(change.lead)}</p>
                {change.body.map((paragraph) => (
                  <p key={paragraph.en} className="mt-4 leading-7 text-foreground/75">
                    {l.trans(paragraph)}
                  </p>
                ))}
                {change.snippet ? (
                  <Code.Snippet
                    className="mt-5 w-full"
                    title={change.snippet.title}
                    language={change.snippet.language}
                    code={change.snippet.code}
                    showLineNumbers={false}
                  />
                ) : null}
                <p className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
                  {change.links.map((link) => (
                    <Link
                      key={link.href}
                      href={link.href}
                      className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline"
                    >
                      {l.trans(link.label)} <BsArrowRight />
                    </Link>
                  ))}
                </p>
              </Scroll.Slide>
            ))}

            <Scroll.Slide id="v403-more" title={l.trans({ en: "Also new", ko: "그 밖의 변경" })} className="mt-20">
              <h2 className="text-3xl font-black">{l.trans({ en: "Also new", ko: "그 밖의 변경" })}</h2>
              {areas.map((area) => (
                <section key={area.title.en}>
                  <h3 className="mt-8 text-xl font-black">{l.trans(area.title)}</h3>
                  <ul className="mt-3 list-disc space-y-2 pl-5 leading-7 text-foreground/70 marker:text-primary">
                    {area.items.map((item) => (
                      <li key={item.title.en}>
                        <Link href={item.href} className="font-bold text-foreground hover:text-primary hover:underline">
                          {l.trans(item.title)}
                        </Link>{" "}
                        {l.trans(item.desc)}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </Scroll.Slide>

            <Scroll.Slide
              id="v403-untried"
              title={l.trans({ en: "What we have not tried", ko: "아직 해 보지 못한 것" })}
              className="mt-20"
            >
              <h2 className="text-3xl font-black">
                {l.trans({ en: "What we have not tried", ko: "아직 해 보지 못한 것" })}
              </h2>
              <p className="mt-4 leading-7 text-foreground/75">
                {l.trans({
                  en: "One real phone has run part of this release, an iPhone 13 mini with iOS 27: sound behind the lock screen, files in both directions, uploads in parts and shares. No real Android phone has run any of it. We checked the rest with tests, emulators and stand-ins, so try what you use before you rely on it.",
                  ko: "실제 폰으로는 iOS 27을 쓰는 iPhone 13 mini 한 대에서만 일부를 확인했습니다. 잠금 화면 뒤의 소리, 파일 올리기와 내려받기, 나눠 올리기, 다른 앱에서 공유받기입니다. 실제 Android 폰에서는 아무것도 해 보지 못했습니다. 나머지는 테스트와 에뮬레이터, 흉내 낸 장치로만 확인했습니다. 아래에 쓰려는 기능이 있다면 믿고 맡기기 전에 한 번 해 보세요.",
                })}
              </p>
              <ul className="mt-4 list-disc space-y-2 pl-5 leading-7 text-foreground/70 marker:text-primary">
                {untried.map((item) => (
                  <li key={item.title.en}>
                    <strong className="text-foreground">{l.trans(item.title)}</strong> {l.trans(item.desc)}
                  </li>
                ))}
              </ul>
            </Scroll.Slide>

            <Scroll.Slide
              id="v403-upgrade"
              title={l.trans({ en: "Updating from 4.0.2", ko: "4.0.2에서 올릴 때" })}
              className="mt-20"
            >
              <h2 className="text-3xl font-black">{l.trans({ en: "Updating from 4.0.2", ko: "4.0.2에서 올릴 때" })}</h2>
              <h3 className="mt-6 text-xl font-black">{l.trans({ en: "Before", ko: "먼저" })}</h3>
              {steps(beforeUpdate)}
              <h3 className="mt-10 text-xl font-black">{l.trans({ en: "The update", ko: "업데이트" })}</h3>
              <Code.Snippet
                className="mt-5 w-full"
                title="Terminal"
                language="bash"
                code={upgradeCommands}
                showLineNumbers={false}
              />
              <p className="mt-4 leading-7 text-foreground/65">
                {l.trans({
                  en: "Leave out the two library lines if your workspace has no libs/util and libs/shared.",
                  ko: "워크스페이스에 libs/util과 libs/shared가 없다면 라이브러리 명령 두 줄은 빼세요.",
                })}
              </p>
              <h3 className="mt-10 text-xl font-black">{l.trans({ en: "After", ko: "그다음" })}</h3>
              {steps(afterUpdate)}
              <p className="mt-6 leading-7 text-foreground/75">
                {l.trans({
                  en: "If something breaks or got slower, open an issue. The steps to see it again help us most.",
                  ko: "문제가 생기거나 전보다 느려졌다면 이슈로 알려 주세요. 다시 일어나게 하는 방법을 적어 주시면 가장 큰 도움이 됩니다.",
                })}
              </p>
              <p className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
                <Link
                  href={issuesUrl}
                  target="_blank"
                  className="inline-flex items-center gap-2 font-semibold text-primary hover:underline"
                >
                  {l.trans({ en: "Open an issue", ko: "이슈 열기" })} <BsArrowRight />
                </Link>
                <Link
                  href={changelogUrl}
                  target="_blank"
                  className="inline-flex items-center gap-2 font-semibold text-primary hover:underline"
                >
                  {l.trans({ en: "Read the full changelog", ko: "전체 변경 로그 보기" })} <BsArrowRight />
                </Link>
              </p>
            </Scroll.Slide>
            <DocsToc />
          </Scroll>
        </article>
      </main>
    );
  });
