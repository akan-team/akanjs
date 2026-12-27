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

interface AlsoNew {
  href: string;
  title: Phrase;
  desc: Phrase;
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
    value: "2 GB",
    label: {
      en: "for a file that goes up in parts, unless you allow more. The limit was 100 MB",
      ko: "나눠서 올리는 파일의 기본 한도. 더 늘릴 수 있고, 전에는 100MB",
    },
  },
  {
    href: "#v403-devices",
    value: "5",
    label: {
      en: "systems on which an app talks to Bluetooth devices, as a preview: iPhone, Android, macOS, Windows, Linux",
      ko: "앱이 블루투스 장치와 통신하는 시스템의 수. iPhone, Android, macOS, Windows, Linux이며 미리 보기입니다",
    },
  },
  {
    href: "#v403-trouble",
    value: "0",
    label: {
      en: "jobs lost in a trial of 15 seconds without Postgres. Before, 63 of 119 were",
      ko: "Postgres를 15초 멈춘 시험에서 잃은 job의 수. 전에는 119개 중 63개",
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
    change: { en: "It is gone. There is one upload call now.", ko: "없어졌습니다. 업로드 호출은 이제 하나입니다." },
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
      en: "Give every query, mutation and message an .exec().",
      ko: "query, mutation, message에는 모두 .exec()를 씁니다.",
    },
  },
  {
    name: "byArrayField",
    change: {
      en: "The key of its loader is one element, as it always matched. The type asked for a whole list.",
      ko: "로더의 키는 요소 하나입니다. 늘 그렇게 비교했는데 타입은 배열을 요구했습니다.",
    },
    action: { en: 'Write load("poetry"), not load(["poetry"]).', ko: 'load(["poetry"])를 load("poetry")로 바꿉니다.' },
  },
  {
    name: { en: "q.eq and q.ne on a list", ko: "배열 필드에 쓴 q.eq와 q.ne" },
    change: {
      en: "A list never equals one value. removeMany({ tags: q.ne(tag) }) removed the rows with that tag too, and is refused now. q.eq(tag) finds no row, not even one that still holds a bare text.",
      ko: "배열은 값 하나와 같을 수 없습니다. removeMany({ tags: q.ne(tag) })는 그 태그가 있는 행까지 지웠고, 이제 거부합니다. q.eq(tag)는 배열 대신 문자열이 남아 있는 행도 더는 찾지 않습니다.",
    },
    action: {
      en: "Write q.has(tag) and q.not({ tags: q.has(tag) }). akan quality scan finds such filters.",
      ko: "q.has(tag)와 q.not({ tags: q.has(tag) })로 씁니다. 이런 필터는 akan quality scan이 찾아 줍니다.",
    },
  },
  {
    name: { en: "A catch on 40P01 or 40001", ko: "40P01이나 40001을 잡는 catch" },
    change: {
      en: "A write that crosses another on Postgres is sent again. Inside a transaction it fails with an error of its own.",
      ko: "Postgres에서 다른 쓰기와 엇갈린 쓰기는 서버가 다시 보냅니다. 트랜잭션 안에서는 전용 에러로 실패합니다.",
    },
    action: {
      en: 'Write DatabaseUnavailableError.is(error, "databaseConflict").',
      ko: 'DatabaseUnavailableError.is(error, "databaseConflict")로 확인합니다.',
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
    name: { en: "Dates in a value object", ko: "값 객체 안의 날짜" },
    change: {
      en: "Built with new cnst.Span(…), a required date was stored as the end of 1969. In a Map field, dates came out as numbers. Both are right now.",
      ko: "new cnst.Span(…)으로 만든 값은 필수 날짜가 1969년 말로 저장됐고, Map 필드 안의 날짜는 숫자로 나왔습니다. 이제 둘 다 맞습니다.",
    },
    action: {
      en: "Look for -1 in required date fields of value objects. In a Map field the row lacks the date, and the app shows the end of 1969. Those dates are lost, so enter them again.",
      ko: "값 객체의 필수 날짜 필드에서 -1을 찾아보세요. Map 필드에서는 행에 날짜가 없고, 앱에는 1969년 말로 보입니다. 그 날짜는 되살릴 수 없으니 다시 입력해야 합니다.",
    },
  },
  {
    name: { en: "A value that is no date", ko: "날짜가 아닌 값" },
    change: {
      en: "An update by query stored whatever a date field was given. Now it fails with a 400 that names the place, such as spans.2.from.",
      ko: "쿼리로 수정하면 날짜 필드에 무엇을 주든 그대로 저장됐습니다. 이제 spans.2.from처럼 자리를 알려 주는 400으로 실패합니다.",
    },
    action: {
      en: "Give a date field a date, its milliseconds or a text that names a date.",
      ko: "날짜 필드에는 날짜나 밀리초, 날짜를 나타내는 문자열을 줍니다.",
    },
  },
  {
    name: { en: "A required date in a new form", ko: "새 폼의 필수 날짜" },
    change: {
      en: "A date nobody chose was shown and saved as the end of 1969. Now the field starts empty, and the form waits for it.",
      ko: "고르지 않은 날짜가 1969년 말로 보이고 그대로 저장됐습니다. 이제 빈 칸으로 시작하고, 고를 때까지 폼을 저장할 수 없습니다.",
    },
    action: {
      en: "Where no field shows the date, give it a default or declare it optional.",
      ko: "화면에 필드가 없는 날짜에는 기본값을 주거나 optional로 선언합니다.",
    },
  },
  {
    name: { en: "A filter with $gte or $in", ko: "$gte나 $in을 쓴 필터" },
    change: {
      en: "On a field inside a value object such a MongoDB operator found no row. Now it fails and names the right one.",
      ko: "값 객체 안의 필드에 MongoDB 연산자를 쓰면 아무 행도 찾지 못했습니다. 이제 실패하면서 맞는 연산자를 알려 줍니다.",
    },
    action: {
      en: 'Write { "span.from": q.gte(day) }.',
      ko: '{ "span.from": q.gte(day) }처럼 씁니다.',
    },
  },
  {
    name: "latestPer",
    change: {
      en: "It answers the same fields as find, so a field.secret is not among them.",
      ko: "find와 같은 필드를 돌려줍니다. 그래서 field.secret은 들어 있지 않습니다.",
    },
    action: {
      en: "Read such a field with find(query, { select: { token: true } }).",
      ko: "그런 필드는 find(query, { select: { token: true } })로 읽습니다.",
    },
  },
  {
    name: { en: "A global shortcut of one key", ko: "키 하나로 된 전역 단축키" },
    change: {
      en: "A desktop app can no longer take a key such as K for itself in every program.",
      ko: "데스크톱 앱이 K 같은 키 하나를 모든 프로그램에서 가로챌 수 없습니다.",
    },
    action: {
      en: "Add CmdOrCtrl, Cmd, Ctrl or Alt, or take a key from F1 to F20.",
      ko: "CmdOrCtrl, Cmd, Ctrl, Alt 중 하나를 더하거나 F1~F20을 씁니다.",
    },
  },
  {
    name: { en: "The disk of a SQLite server", ko: "SQLite 서버의 디스크" },
    change: {
      en: "The -wal file beside the database grows to about 50 MB. It was 4 MB.",
      ko: "데이터베이스 옆의 -wal 파일이 50MB쯤까지 커집니다. 전에는 4MB였습니다.",
    },
    action: {
      en: "Leave room for it, and never delete it.",
      ko: "그만큼 자리를 남겨 두고, 이 파일은 지우지 않습니다.",
    },
  },
  {
    name: { en: "Scrollbars in Firefox", ko: "Firefox의 스크롤바" },
    change: {
      en: "They are hidden, as in Chrome and Safari.",
      ko: "Chrome, Safari와 똑같이 숨깁니다.",
    },
    action: {
      en: "Where you show one with ::-webkit-scrollbar, add scrollbar-width: auto.",
      ko: "::-webkit-scrollbar로 일부러 보여 주던 곳에는 scrollbar-width: auto를 더합니다.",
    },
  },
  {
    name: { en: "print or http in a phone app", ko: "폰 앱의 print나 http" },
    change: {
      en: "Both work on phones now, and that takes native code. An installed phone app that lists one of them takes no web updates until it has a new build.",
      ko: "이제 둘 다 폰에서 됩니다. 그만큼 네이티브 코드가 늘어서, 둘 중 하나를 쓰는 폰 앱은 새 빌드를 설치하기 전까지 웹 업데이트를 받지 못합니다.",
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
        en: "You name it in native.background. An <audio> that somebody started keeps playing, with its title, picture and buttons on the lock screen. A track writes down a run or a delivery with the phone in a pocket, and the permission “while in use” is enough. A recording goes on as well.",
        ko: "native.background에 적어서 켭니다. 사용자가 재생한 <audio>는 계속 나오고, 잠금 화면에 제목과 그림, 버튼이 보입니다. 달리기나 배달의 이동 경로는 폰을 주머니에 넣어도 기록되고, 위치 권한은 ‘앱을 사용하는 동안’이면 충분합니다. 녹음도 이어집니다.",
      },
      {
        en: "The system moves the files. It waits up to seven days for a lost network and goes on after a restart. sendFileInParts of libs/shared sends a large file in parts of 8 MB, so a broken line repeats one part and not the whole file. A file may take 24 hours, and you can allow more.",
        ko: "파일은 시스템이 옮깁니다. 네트워크가 끊기면 7일까지 기다리고, 폰을 다시 켜도 이어집니다. libs/shared의 sendFileInParts는 큰 파일을 8MB씩 나눠 올리므로, 연결이 끊겨도 파일 전체가 아니라 한 조각만 다시 보냅니다. 24시간 안에 올리면 되고, 이 시간은 늘릴 수 있습니다.",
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
        en: "It is help, not a promise, because the phone picks the moment. It lets a few silent pushes through an hour, and an iPhone may leave a schedule waiting for days if nobody opens the app. So read the server again when the app opens. What waits on the phone goes when the person signs out.",
        ko: "도움은 되지만 약속은 아닙니다. 실행할 때는 폰이 고릅니다. 조용한 푸시는 한 시간에 몇 번만 전해지고, 아무도 열지 않는 앱이면 iPhone은 정해 둔 일을 며칠씩 미루기도 합니다. 그러니 앱이 열리면 서버에서 다시 읽으세요. 폰에서 기다리던 것은 로그아웃하면 지워집니다.",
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
      en: "Your app is in the share sheet of phones, of a Mac and of the browser that installed it.",
      ko: "폰과 Mac의 공유 목록에 내 앱이 나오고, 브라우저로 설치한 웹 앱도 나옵니다.",
    },
    body: [
      {
        en: "Name what your app takes in native.incoming. A shared photo, link or PDF waits up to seven days for the person who was signed in, and useIncoming() lists it on your page. Android opens your app for it. An iPhone and a Mac save it until your app is opened, and a Mac app that runs shows it at once.",
        ko: "앱이 받을 것을 native.incoming에 적습니다. 공유받은 사진, 링크, PDF는 로그인해 있던 사람을 7일까지 기다리고, 페이지에서는 useIncoming()으로 목록을 읽습니다. Android는 바로 앱을 엽니다. iPhone과 Mac은 앱을 열 때까지 저장해 두고, 실행 중인 Mac 앱은 바로 보여 줍니다.",
      },
      {
        en: "Android's sheet can show the chats of your app above the apps, so a photo goes straight to one. A web app installed from Chrome or Edge takes files too. They stay in the browser, and your server never gets them. For the Mac's sheet, sign the app with an Apple certificate.",
        ko: "Android 공유 목록에는 내 앱의 대화를 앱보다 위에 띄울 수 있어서, 사진을 대화로 바로 보냅니다. Chrome이나 Edge로 설치한 웹 앱도 파일을 받습니다. 파일은 브라우저에 남고 서버로 가지 않습니다. Mac의 공유 목록에 나오려면 Apple 인증서로 서명해야 합니다.",
      },
      {
        en: "People can also open files with your app, even files of a type you made up. A desktop app gets the file where it lies, and a phone gets a copy. A long press on the icon, or a right click on a computer, offers screens such as a new note.",
        ko: "앱으로 파일을 열 수도 있고, 직접 만든 형식의 파일도 됩니다. 데스크톱 앱은 있던 자리의 파일을 그대로 받고, 폰은 사본을 받습니다. 아이콘을 길게 누르거나 컴퓨터에서 오른쪽 클릭하면 새 메모 같은 화면을 바로 고릅니다.",
      },
      {
        en: "An app saves into the file that somebody opened or picked, and finds it again after a restart. This works in phone and desktop apps, and in Chrome and Edge on a computer. A save that fails leaves the file as it was and says why.",
        ko: "사용자가 열거나 고른 파일에 앱이 바로 저장하고, 다시 켠 뒤에도 그 파일을 찾습니다. 폰 앱과 데스크톱 앱, 컴퓨터의 Chrome과 Edge에서 됩니다. 저장에 실패하면 파일은 그대로 두고 이유를 알려 줍니다.",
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
},`,
    },
    links: [
      { href: "/cheatsheet/mobile/incoming#share-setup", label: { en: "The share sheet", ko: "공유 목록" } },
      { href: "/cheatsheet/mobile/incoming#share-targets", label: { en: "Straight to a chat", ko: "대화로 바로" } },
      { href: "/cheatsheet/mobile/incoming#open-files", label: { en: "Open files", ko: "파일 열기" } },
      { href: "/cheatsheet/mobile/incoming#save-in-place", label: { en: "Save in place", ko: "원본에 저장" } },
      { href: "/cheatsheet/mobile/links#icon-shortcuts", label: { en: "Shortcuts", ko: "아이콘 바로가기" } },
    ],
  },
  {
    id: "notifications",
    nav: { en: "Notifications", ko: "알림" },
    title: { en: "People answer from the notification", ko: "알림에서 바로 답합니다" },
    lead: {
      en: "A reply typed into a phone's notification reaches your server, and the app stays closed.",
      ko: "폰의 알림에 쓴 답장이 앱을 열지 않고도 서버에 전해집니다.",
    },
    body: [
      {
        en: "A push carries up to three buttons, one with a typed reply. Give them a handler with notificationService.useAnswers. It runs once for a push, and what cannot be delivered comes back as “Not sent”. In Chrome and Edge a reply opens the page. Safari and desktop apps show a push without buttons. Never take a payment this way.",
        ko: "푸시에는 버튼을 세 개까지 달고, 그중 하나로 답장을 받습니다. notificationService.useAnswers로 핸들러를 주면 푸시 하나에 한 번만 실행되고, 전하지 못한 답은 ‘보내지 못함’ 알림으로 돌아옵니다. Chrome과 Edge에서는 답장을 쓰려면 페이지가 열리고, Safari와 데스크톱 앱의 푸시에는 버튼이 없습니다. 결제는 이렇게 받지 마세요.",
      },
      {
        en: "A push shows a picture, on an iPhone too, plays a sound that comes with your app, and stands with the others of its group. A private picture goes out under an address that ends after a day. For pictures an iPhone app needs one more App ID and one more profile.",
        ko: "푸시에 넣은 그림이 이제 iPhone에서도 보입니다. 앱에 담은 소리로 알리고, 같은 묶음의 푸시는 한데 모아 보여 줍니다. 비공개 그림은 하루 뒤에 끝나는 주소로 나갑니다. iPhone 앱에 그림을 쓰려면 App ID와 프로파일이 하나씩 더 필요합니다.",
      },
      {
        en: "A reminder that the app sets itself takes the same buttons, a picture and a sound, and each button opens the app. On Windows such a reminder now shows while the app is closed, and a click on a notification starts the app, as on a Mac.",
        ko: "앱이 스스로 예약한 알림에도 버튼과 그림, 소리를 넣을 수 있고, 버튼을 누르면 앱이 열립니다. Windows에서도 이제 앱이 닫혀 있을 때 예약한 알림이 나오고, 알림을 클릭하면 Mac처럼 앱이 켜집니다.",
      },
      {
        en: "Mac, Windows and Linux apps get pushes from your own server, with no key and no console to set up. The app keeps one connection while it runs, and you can let it run on without a window. While it is off nothing arrives: the newest 20 wait for up to an hour and show at the next start. They show text, no picture.",
        ko: "Mac, Windows, Linux 앱은 직접 운영하는 서버에서 푸시를 받습니다. 따로 준비할 키나 콘솔이 없습니다. 앱은 켜져 있는 동안 연결 하나를 유지하고, 창 없이 계속 켜 두게 할 수도 있습니다. 꺼져 있으면 오지 않습니다. 최근 20개가 한 시간까지 기다렸다가 다음에 켤 때 나옵니다. 그림은 아직 보이지 않습니다.",
      },
    ],
    snippet: {
      title: "chat.service.ts",
      code: `this.notificationService.useAnswers({
  chat: async ({ userId, button, text, data }) => {
    if (button !== "reply" || !text) return;
    const chat = await this.chatModel.getChatOfMember(data.chatId, userId);
    await this.sendMessage(chat, userId, text);
  },
});`,
    },
    links: [
      { href: "/cheatsheet/mobile/push#push-buttons", label: { en: "Buttons and answers", ko: "버튼과 답장" } },
      { href: "/cheatsheet/mobile/push#local-notifications", label: { en: "Reminders", ko: "로컬 알림" } },
      { href: "/cheatsheet/mobile/push#desktop-push", label: { en: "Desktop push", ko: "데스크톱 푸시" } },
    ],
  },
  {
    id: "devices",
    nav: { en: "Devices and health", ko: "장치와 건강" },
    title: { en: "An app talks to the devices around it", ko: "주변의 장치와 직접 통신합니다" },
    lead: {
      en: "A heart-rate strap, a tag on a shelf, the printer at the till, the steps a phone counted.",
      ko: "심박계, 선반에 붙인 태그, 계산대의 프린터, 폰이 센 걸음 수까지 앱에서 씁니다.",
    },
    body: [
      {
        en: "Bluetooth has the same calls in iPhone, Android, Mac, Windows and Linux apps: find a device, read, write, and get every value in order. With reconnect: true a lost device comes back by itself. In Chrome and Edge the person picks the device from the browser's own list.",
        ko: "블루투스는 iPhone, Android, Mac, Windows, Linux 앱에서 같은 호출로 씁니다. 장치를 찾아 읽고 쓰며, 값은 빠짐없이 차례대로 옵니다. reconnect: true면 끊긴 장치에 스스로 다시 연결합니다. Chrome과 Edge에서는 사용자가 브라우저의 목록에서 장치를 고릅니다.",
      },
      {
        en: "A phone stays connected to a device you keep with keepDevice, also in a pocket, and background.ts gets its values. After somebody swipes the app away, an iPhone waits until it is opened again. This is a preview too.",
        ko: "keepDevice로 지정한 장치는 폰이 주머니에 있어도 연결이 이어지고, 값은 background.ts가 받습니다. iPhone에서는 앱을 밀어서 끄면 다시 열 때까지 멈춥니다. 이것도 미리 보기입니다.",
      },
      {
        en: "On an iPhone and on Android 14 and later, an app reads steps, heart rate, weight, sleep and workouts, but only the types you name. A type that the person refuses looks as if there were no data. NFC tags are read and written on phones and in Chrome on Android. Bluetooth, health data and NFC are previews.",
        ko: "iPhone과 Android 14 이상에서는 걸음 수, 심박수, 체중, 수면, 운동 기록을 읽습니다. 설정에 적은 종류만 읽고, 사용자가 거절한 종류는 데이터가 없는 것처럼 보입니다. NFC 태그는 폰과 Android의 Chrome에서 읽고 씁니다. 블루투스, 건강 데이터, NFC는 미리 보기입니다.",
      },
      {
        en: "For a till, the server that a desktop app carries opens a serial port with SerialPort, and print.sendRaw sends a receipt printer its own commands. Printing without a dialog has to be switched on in the config. Phones print through their own dialog, and phone and Mac apps find printers on the local network.",
        ko: "계산대에서는 데스크톱 앱에 담은 서버가 SerialPort로 시리얼 포트를 열고, print.sendRaw가 영수증 프린터에 프린터의 명령을 그대로 보냅니다. 대화상자 없이 인쇄하려면 설정에서 켜야 합니다. 폰은 시스템의 대화상자로 인쇄하고, 폰 앱과 Mac 앱은 로컬 네트워크에서 프린터를 찾습니다.",
      },
    ],
    snippet: {
      title: "akan.config.ts",
      code: `native: {
  permissions: ["bluetooth"],
  health: { read: ["steps", "sleep"], page: "/privacy" },
  plugins: ["print"],
  desktop: { print: { sendRaw: true } },
},`,
    },
    links: [
      { href: "/cheatsheet/mobile/bluetooth#connect-a-device", label: { en: "Bluetooth", ko: "블루투스" } },
      { href: "/cheatsheet/mobile/bluetooth#keep-a-device", label: { en: "Keep a device", ko: "장치와 연결 유지" } },
      { href: "/cheatsheet/mobile/health#read-health-data", label: { en: "Health data", ko: "건강 데이터" } },
      { href: "/cheatsheet/mobile/nfc#read-and-write", label: { en: "NFC tags", ko: "NFC 태그" } },
      { href: "/cheatsheet/mobile/serial#which-way", label: { en: "At the till", ko: "계산대의 장치" } },
      { href: "/cheatsheet/mobile/local-network#find-a-service", label: { en: "Local network", ko: "로컬 네트워크" } },
    ],
  },
  {
    id: "trouble",
    nav: { en: "On a bad day", ko: "문제가 생긴 날" },
    title: { en: "An app comes through a bad day", ko: "문제가 생겨도 앱이 버팁니다" },
    lead: {
      en: "The database goes away or a deploy runs, and people notice less of it.",
      ko: "데이터베이스가 멈추거나 배포가 진행돼도 사용자가 겪는 불편이 줄었습니다.",
    },
    body: [
      {
        en: "While Postgres is away, a job that has not begun waits and keeps its attempts. One that was running fails, and runs again if it has attempts left. When Redis goes away during a call with an Idempotency-Key, the answer is still kept. The log says once that Postgres is gone and once that it is back.",
        ko: "Postgres가 멈춘 동안 아직 시작하지 않은 job은 시도 횟수를 쓰지 않고 기다립니다. 실행 중이던 job은 실패하고, 남은 횟수가 있으면 다시 실행됩니다. Idempotency-Key를 쓴 호출 도중에 Redis가 멈춰도 답을 보관합니다. 로그에는 Postgres가 멈췄을 때와 돌아왔을 때 한 번씩만 남습니다.",
      },
      {
        en: "During a deploy, servers of two versions now give out each other's scripts, so a page seldom loses any. One that does loads itself again. Before, no press on it did anything. A button whose script cannot be fetched says that the server is out of reach. All this helps from the deploy after this update.",
        ko: "배포하는 동안 두 버전의 서버가 서로의 스크립트를 내주므로, 페이지가 스크립트를 놓치는 일이 드뭅니다. 그래도 놓친 페이지는 스스로 다시 불러옵니다. 전에는 무엇을 눌러도 반응이 없었습니다. 스크립트를 받지 못한 버튼은 서버에 연결할 수 없다고 알려 줍니다. 모두 4.0.3으로 올린 다음에 하는 배포부터 효과가 있습니다.",
      },
    ],
    links: [
      {
        href: "/docs/arch/infra#database-mode",
        label: { en: "When the database goes away", ko: "데이터베이스가 멈추면" },
      },
    ],
  },
  {
    id: "load",
    nav: { en: "Under load", ko: "바쁠 때" },
    title: { en: "A busy server keeps answering", ko: "바쁜 서버도 멈추지 않습니다" },
    lead: {
      en: "SQLite copies its log beside the requests, and a list remembers the quick way to its rows.",
      ko: "SQLite의 로그는 요청과 따로 옮기고, 목록은 더 빠른 길을 기억합니다.",
    },
    body: [
      {
        en: "On SQLite, one write in every few hundred copied the log into the database, and every other request waited for it. A thread of its own does that now. In a trial, while the same disk took 700 MB from elsewhere, the server stood still for up to 427 ms before and for 48 ms at most now.",
        ko: "SQLite에서는 쓰기 수백 번에 한 번꼴로 로그를 데이터베이스로 옮겼고, 그동안 다른 요청이 모두 기다렸습니다. 이제 별도의 스레드가 옮깁니다. 같은 디스크에 다른 데이터 700MB를 쓰면서 재 보니, 길게는 427ms씩 멈추던 서버가 이제 48ms를 넘지 않습니다.",
      },
      {
        en: "A list that can be read along its sort or through its filter no longer tries both each time. The slowest first page of a trial with 20,000 rows took 3.9 ms and takes 1.4 now. After akan db-import or a large migration, lists and searches are quick from the first request.",
        ko: "정렬 순서로도 필터로도 읽을 수 있는 목록은 매번 두 길을 다 시험하지 않습니다. 20,000행으로 시험했을 때 가장 느린 첫 페이지가 3.9ms에서 1.4ms로 줄었습니다. akan db-import나 큰 마이그레이션 뒤에도 첫 요청부터 목록과 검색이 빠릅니다.",
      },
    ],
    links: [
      { href: "/cheatsheet/performance/query#sql", label: { en: "How a list is read", ko: "목록을 읽는 방법" } },
      { href: "/docs/arch/infra#database-mode", label: { en: "Database modes", ko: "데이터베이스 모드" } },
    ],
  },
  {
    id: "pages",
    nav: { en: "In a phone's browser", ko: "폰 브라우저에서" },
    title: { en: "Pages hold still in a phone's browser", ko: "폰 브라우저에서 화면이 어긋나지 않습니다" },
    lead: {
      en: "In Safari and in Chrome, the keyboard moves no page out of place, and Back closes what is open.",
      ko: "Safari와 Chrome에서 키보드가 떠도 페이지가 밀리지 않고, 뒤로가기는 열린 것부터 닫습니다.",
    },
    body: [
      {
        en: "In the browser build, a tap on a field low on the page turned the lower half of an iPhone's screen black. Now the page stays and scrolls to the field. Date fields ran past the right edge and were blank while empty. They fit, and say what to choose.",
        ko: "브라우저 빌드에서는 iPhone 화면 아래쪽의 입력란을 누르면 화면 절반이 검게 변했습니다. 이제 페이지는 그대로 있고 입력란까지 스크롤합니다. 날짜 입력란은 오른쪽으로 넘치고, 비어 있으면 아무 글자도 보이지 않았습니다. 이제 폭에 맞고, 무엇을 고를지 알려 줍니다.",
      },
      {
        en: "In Chrome on Android, Back closes the open sheet, dialog, drawer or menu. It left the page before. In the browser build the composer of a chat stays above the keys, a pull down over an open sheet no longer reloads the page, and the bottom bar stays above the gesture bar.",
        ko: "Android의 Chrome에서는 뒤로가기가 열려 있는 시트, 대화상자, 서랍, 메뉴를 닫습니다. 전에는 페이지를 떠났습니다. 브라우저 빌드에서는 채팅 입력창이 키보드 위에 그대로 있고, 열린 시트를 아래로 당겨도 페이지를 다시 불러오지 않으며, 하단 바가 제스처 바에 가리지 않습니다.",
      },
      {
        en: "A picked theme was gone once iOS ended Safari. It is kept for a year now, in Safari for seven days, and a picked language outlives those. In Safari, Tab stays inside an open dialog.",
        ko: "고른 테마는 iOS가 Safari를 끝내면 사라졌습니다. 이제 1년, Safari에서는 7일 동안 남고, 고른 언어는 7일이 지나도 남습니다. Safari에서도 Tab이 열린 대화상자 밖으로 나가지 않습니다.",
      },
      {
        en: "In an app, a deep link opens its page, also when the page on the screen moves on by itself just then. In Firefox, a page you come back to works on, and a form that the browser filled in again reaches your code with its values.",
        ko: "앱에서는 화면에 있던 페이지가 마침 스스로 다른 곳으로 옮겨 가도 딥 링크가 가리킨 페이지가 열립니다. Firefox에서는 뒤로 가서 돌아온 페이지가 멈추지 않고, 브라우저가 다시 채운 입력값도 코드에 전해집니다.",
      },
    ],
    links: [
      { href: "/references/ui/system", label: { en: "Theme and language", ko: "테마와 언어" } },
      { href: "/cheatsheet/mobile/links#deep-link-setup", label: { en: "Deep links", ko: "딥 링크" } },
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
        en: "With it, a dictionary text can hold a date, written the way the language does or in a format of your own. Look at your cron jobs before you set it. Without it, the image that akan build describes runs on Korean time, so another zone moves the hour of every job.",
        ko: "시간대를 정하면 dictionary 문구에 날짜를 넣을 수 있습니다. 그 언어의 방식으로 쓰거나 형식을 직접 정합니다. 정하기 전에 cron을 확인하세요. 정하지 않은 앱의 이미지는 한국 시간으로 돌아가므로, 다른 시간대를 정하면 모든 작업의 실행 시각이 바뀝니다.",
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
];

const alsoNew: AlsoNew[] = [
  {
    href: "/references/cli/quality#lost-write",
    title: { en: "akan verify warns of a save()", ko: "akan verify는" },
    desc: {
      en: "that can replace what another request has just written.",
      ko: "다른 요청이 방금 저장한 내용을 덮어쓸 수 있는 save()를 경고합니다.",
    },
  },
  {
    href: "/cheatsheet/mobile/setup#native-plugins",
    title: { en: "A secret can wait for its owner", ko: "본인을 확인한 뒤에만 내주는 비밀 값은" },
    desc: {
      en: "on phones and on a Mac, behind a face, a finger or the password.",
      ko: "폰과 Mac에서 얼굴이나 지문, 암호로 엽니다.",
    },
  },
  {
    href: "/cheatsheet/mobile/purchase#refund",
    title: { en: "Refunds and renewals", ko: "환불과 구독 갱신은" },
    desc: {
      en: "of the App Store and Google Play reach your server.",
      ko: "App Store와 Google Play에서 서버로 전해집니다.",
    },
  },
  {
    href: "/cheatsheet/mobile/push#local-notifications",
    title: { en: "A long text in a Windows notification", ko: "Windows 알림의 긴 문구는" },
    desc: {
      en: "is cut to fit. Before, Windows showed nothing.",
      ko: "길이에 맞게 자릅니다. 전에는 알림이 아예 나오지 않았습니다.",
    },
  },
  {
    href: "/references/akanjs/native/files#http",
    title: { en: "http in an app", ko: "앱의 http는" },
    desc: {
      en: "calls servers whose CORS rules stop a page.",
      ko: "CORS 때문에 페이지가 부르지 못하는 서버도 부릅니다.",
    },
  },
  {
    href: "/docs/intro/upgrade#from-4-0-2",
    title: { en: "A session that is signed out", ko: "로그아웃한 세션은" },
    desc: {
      en: "leaves its account's list at once, so signing in stays fast.",
      ko: "계정의 목록에서 바로 빠져, 자주 로그인하는 계정도 느려지지 않습니다.",
    },
  },
  {
    href: "/docs/intro/upgrade#from-4-0-2",
    title: { en: "A server starts on any PORT", ko: "서버는" },
    desc: {
      en: "up to 65535, and an impossible one ends with one line.",
      ko: "65535까지 어떤 PORT에서도 시작하고, 쓸 수 없는 값이면 한 줄로 이유를 알려 줍니다.",
    },
  },
  {
    href: "/cheatsheet/dev/migration#overview",
    title: { en: "A String field that becomes [String]", ko: "String에서 [String]으로 바꾼 필드는" },
    desc: {
      en: "works over the rows written before, with no migration.",
      ko: "마이그레이션 없이 예전 행에서도 그대로 동작합니다.",
    },
  },
  {
    href: "/cheatsheet/mobile/setup#native-plugins",
    title: { en: "A plugin of your own", ko: "직접 만든 플러그인에는" },
    desc: {
      en: "can bring an iOS extension, such as a keyboard.",
      ko: "키보드 같은 iOS 확장을 담을 수 있습니다.",
    },
  },
  {
    href: "/references/akanjs/native/overview",
    title: { en: "The new reference of native features", ko: "새 네이티브 기능 레퍼런스에는" },
    desc: {
      en: "shows every call and the systems it works on.",
      ko: "모든 호출과 그 호출이 되는 시스템이 나옵니다.",
    },
  },
];

const untried: Untried[] = [
  {
    title: { en: "Work off the screen.", ko: "화면 밖에서 하는 일." },
    desc: {
      en: "background.ts, schedules, tracks and places ran on simulators and emulators. A recording has not run on an iPhone at all.",
      ko: "background.ts, 정해진 간격의 일, 이동 경로, 장소는 시뮬레이터와 에뮬레이터에서만 실행했습니다. 녹음은 iPhone에서 한 번도 실행하지 못했습니다.",
    },
  },
  {
    title: { en: "Things from other apps.", ko: "다른 앱에서 받기." },
    desc: {
      en: "Nobody has shared to a Mac app from the real share sheet, or to an installed web app on a phone. Opening files and shortcuts on the icon have run on no real phone and not on Windows.",
      ko: "Mac의 실제 공유 목록에서도, 폰에 설치한 웹 앱으로도 공유해 보지 못했습니다. 파일 열기와 아이콘 바로가기는 실제 폰과 Windows에서 실행해 보지 못했습니다.",
    },
  },
  {
    title: { en: "Saving into a person's file.", ko: "사용자의 파일에 저장하기." },
    desc: {
      en: "It ran on a simulator, an emulator and a Mac, not on a real phone, not on Windows, and not with iCloud or Google Drive.",
      ko: "시뮬레이터와 에뮬레이터, Mac에서만 확인했습니다. 실제 폰과 Windows, iCloud와 Google Drive의 파일로는 해 보지 못했습니다.",
    },
  },
  {
    title: { en: "Notifications.", ko: "알림." },
    desc: {
      en: "No push with buttons has come through Apple's or Google's own service, and nobody has pressed a button on a real phone or a Mac. A push to a desktop app has reached a Mac app in a test, but it has not run on Windows and Linux.",
      ko: "버튼이 달린 푸시를 Apple이나 Google의 실제 서비스로 보내 보지 못했고, 실제 폰이나 Mac에서 버튼을 눌러 본 사람도 없습니다. 데스크톱 앱의 푸시는 Mac 앱에서 테스트로만 확인했고, Windows와 Linux에서는 실행해 보지 못했습니다.",
    },
  },
  {
    title: { en: "Pictures and sounds in a notification.", ko: "알림의 그림과 소리." },
    desc: {
      en: "They ran on an Android emulator and an iPhone simulator. No push with a picture has reached a real iPhone, and nobody has seen a picture on Windows or a Mac.",
      ko: "Android 에뮬레이터와 iPhone 시뮬레이터에서 확인했습니다. 실제 iPhone으로 그림이 든 푸시를 받아 보지 못했고, Windows와 Mac에서 그림이 나오는 것도 눈으로 보지 못했습니다.",
    },
  },
  {
    title: { en: "Safari and Chrome on a phone.", ko: "폰의 Safari와 Chrome." },
    desc: {
      en: "The keyboard, Back, the date fields and the kept theme were looked at on a simulator and an emulator, not on a real phone.",
      ko: "키보드와 뒤로가기, 날짜 입력란, 남아 있는 테마는 실제 폰이 아니라 시뮬레이터와 에뮬레이터에서 확인했습니다.",
    },
  },
  {
    title: {
      en: "Bluetooth, health data, NFC, serial ports, printing.",
      ko: "블루투스, 건강 데이터, NFC, 시리얼 포트, 인쇄.",
    },
    desc: {
      en: "No real device, watch, tag or printer has been part of a test. Of Bluetooth on Windows, only what needs no radio has run.",
      ko: "실제 장치, 시계, 태그, 프린터로는 시험하지 못했습니다. Windows의 블루투스는 무선 장치가 필요 없는 부분만 실행했습니다.",
    },
  },
  {
    title: { en: "Bluetooth off the screen.", ko: "화면 밖의 블루투스." },
    desc: {
      en: "No real phone has kept a device yet.",
      ko: "실제 폰에서 장치와 연결을 유지해 보지 못했습니다.",
    },
  },
  {
    title: { en: "Secrets behind a face or a finger.", ko: "얼굴이나 지문으로 여는 비밀 값." },
    desc: {
      en: "They ran on an emulator and a simulator, not on a real phone and not in a signed Mac app.",
      ko: "에뮬레이터와 시뮬레이터에서만 확인했고, 실제 폰이나 서명한 Mac 앱에서는 해 보지 못했습니다.",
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
      en: "What you name under native comes with the next store build or installer, not with a web update. Once you add a setting such as native.background, installed phone apps keep their pages until they have that build.",
      ko: "native에 적은 것은 웹 업데이트가 아니라 다음 스토어 빌드나 설치 파일로 전달됩니다. native.background 같은 설정을 더하면, 이미 설치된 폰 앱은 그 빌드를 받을 때까지 지금의 페이지를 그대로 씁니다.",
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
        ? "Akan.js 4.0.3에서는 화면이 꺼져도 소리와 업로드가 이어지고, 다른 앱에서 공유한 것을 받습니다. 무엇을 얻고 무엇을 해야 하는지, 아직 무엇을 해 보지 못했는지 정리했습니다."
        : "With Akan.js 4.0.3 an app plays and uploads on while the screen is off, and takes what other apps share. What you get, what you have to do, and what we have not tried.";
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
                en: "Akan.js is a TypeScript framework: one code base becomes your web app, your phone and desktop apps, and the server behind them. With 4.0.3 a podcast in your app plays on after the phone is locked, a video goes on uploading, and a photo shared from another app lands in yours. Every app also comes through an outage and a deploy better, and can keep one time zone.",
                ko: "Akan.js는 코드 하나로 웹, 폰 앱, 데스크톱 앱과 그 뒤의 서버까지 만드는 TypeScript 프레임워크입니다. 4.0.3에서는 폰을 잠가도 앱에서 튼 팟캐스트가 이어지고, 앱을 떠나도 동영상이 끝까지 올라가고, 다른 앱에서 공유한 사진이 내 앱으로 들어옵니다. 웹 앱도 장애와 배포를 전보다 잘 견디고, 모든 날짜를 한 시간대에 맞출 수 있습니다.",
              })}
            </p>
            <p className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
              <Link
                href={upgradeHref}
                className="inline-flex items-center gap-2 font-semibold text-primary hover:underline"
              >
                {l.trans({ en: "Read the upgrade guide", ko: "업그레이드 가이드 읽기" })} <BsArrowRight />
              </Link>
              <a
                href="#v403-untried"
                className="inline-flex items-center gap-2 font-semibold text-primary hover:underline"
              >
                {l.trans({ en: "What we have not tried", ko: "아직 해 보지 못한 것" })} <BsArrowRight />
              </a>
            </p>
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
                  en: "Yes. Servers of 4.0.2 and 4.0.3 can run over one database and one Redis, and you can go back: the tables stay the same. While both run, a load balancer of your own has to keep each visitor on one server. The chart's Ingress does.",
                  ko: "네. 4.0.2 서버와 4.0.3 서버가 데이터베이스와 Redis를 함께 써도 되고, 테이블이 그대로라 되돌릴 수도 있습니다. 둘이 함께 도는 동안에는 로드 밸런서가 방문자를 한 서버에 붙여 둬야 합니다. 차트의 Ingress는 이미 그렇게 합니다.",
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
                  en: "akan verify tells you of the first four. For the others, search your code. The upgrade guide also has what changes without a step for you.",
                  ko: "처음 네 가지는 akan verify가 알려 줍니다. 나머지는 코드에서 직접 찾아야 합니다. 따로 할 일이 없는 변경은 업그레이드 가이드에 있습니다.",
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
                {l.trans({ en: "Nine changes worth knowing", ko: "알아 둘 변경 아홉 가지" })}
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
              <p className="mt-4 leading-7 text-foreground/75">
                {alsoNew.map((item) => (
                  <span key={item.title.en}>
                    <Link href={item.href} className="font-semibold text-primary hover:underline">
                      {l.trans(item.title)}
                    </Link>{" "}
                    {l.trans(item.desc)}{" "}
                  </span>
                ))}
              </p>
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
                  en: "One real phone has run part of this release, an iPhone 13 mini with iOS 27: sound behind the lock screen, files in both directions, uploads in parts and shares. No real Android phone has run any of it. The rest ran in tests, on emulators and on hosted machines, so try what you use before you rely on it.",
                  ko: "실제 폰으로는 iOS 27을 쓰는 iPhone 13 mini 한 대에서만 일부를 확인했습니다. 잠금 화면 뒤의 소리, 파일 올리기와 내려받기, 나눠 올리기, 다른 앱에서 공유받기입니다. 실제 Android 폰에서는 아무것도 해 보지 못했습니다. 나머지는 테스트와 에뮬레이터, 빌려 쓴 서버로만 확인했으니, 쓰려는 기능은 믿고 맡기기 전에 한 번 해 보세요.",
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
