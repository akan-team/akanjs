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

interface Measure {
  what: Phrase;
  before: string;
  now: string;
}

interface Change {
  id: string;
  nav: Phrase;
  title: Phrase;
  lead: Phrase;
  measures?: Measure[];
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

const releaseDate: Phrase = { en: "Dec 26, 2026", ko: "2026년 12월 26일" };

const changelogUrl = "https://github.com/akan-team/akanjs/blob/main/pkgs/akanjs/CHANGELOG.md";
const issuesUrl = "https://github.com/akan-team/akanjs/issues";
const upgradeHref = "/docs/intro/upgrade#from-4-0-1";

const glance: Glance[] = [
  {
    href: "#v402-backup",
    value: "7",
    label: {
      en: "nightly backups a SQLite app keeps by itself, once you turn them on",
      ko: "켜 두면 SQLite 앱이 스스로 남겨 두는 최근 백업의 수",
    },
  },
  {
    href: "#v402-speed",
    value: "0.3 ms",
    label: {
      en: "a list that leaves out most of a million rows on SQLite, where it took 1.2 s",
      ko: "SQLite 100만 행에서 대부분을 빼고 남은 목록 읽기. 전에는 1.2초",
    },
  },
  {
    href: "#v402-desktop",
    value: "15.4",
    label: {
      en: "the oldest macOS a desktop app opens on, where it was 26",
      ko: "데스크톱 앱이 열리는 가장 낮은 macOS 버전. 전에는 26",
    },
  },
];

const breaking: BreakingRow[] = [
  {
    name: ".gitignore",
    change: {
      en: "It hides akan.baseline.json and akan.budget.json from git, so akan lint can pass for you and fail in CI.",
      ko: "akan.baseline.json과 akan.budget.json을 git에서 숨기고 있어서, akan lint가 내 컴퓨터에서는 통과하고 CI에서는 실패할 수 있습니다.",
    },
    action: {
      en: "Put **/akan.app.json and **/akan.lib.json in place of **/akan.*.json, and commit the two files that were hidden.",
      ko: "**/akan.*.json을 **/akan.app.json과 **/akan.lib.json으로 바꾸고, 숨어 있던 두 파일을 커밋합니다.",
    },
  },
  {
    name: 'import X from "package"',
    change: {
      en: "In a built app, X of some CommonJS packages was the whole module. Now it is the package's default, as in a test.",
      ko: "빌드한 앱에서는 일부 CommonJS 패키지의 X가 모듈 전체였습니다. 이제 테스트에서처럼 패키지의 default입니다.",
    },
    action: {
      en: "Read X where you wrote X.default, and import other exports by name.",
      ko: "X.default라고 쓴 곳을 X로 바꾸고, 다른 export는 이름으로 import합니다.",
    },
  },
  {
    name: "isHidden: false",
    change: {
      en: "A save no longer fills in a required field that nobody set. Without a default, this filter finds only the rows that were given the value.",
      ko: "저장할 때 비어 있는 필수 필드를 대신 채우지 않습니다. default가 없는 필드라면 이 필터는 값을 넣은 행만 찾습니다.",
    },
    action: {
      en: 'Take in the others with q.empty("isHidden"), or fill them.',
      ko: '나머지 행은 q.empty("isHidden")로 함께 찾거나 값을 채웁니다.',
    },
  },
  {
    name: { en: "Your own change<Model>", ko: "직접 만든 change<Model>" },
    change: {
      en: "Every model's service has a method of this name now. Yours fails the typecheck if its arguments differ.",
      ko: "이제 모든 모델의 service에 이 이름의 메서드가 있습니다. 직접 만든 것의 인자가 다르면 타입 검사에서 실패합니다.",
    },
    action: { en: "Give yours another name.", ko: "직접 만든 메서드의 이름을 바꿉니다." },
  },
  {
    name: "Memo.Zone = Mine",
    change: {
      en: "A phone, desktop or CSR app now loads only the components a page names. It misses one that another file writes into an object.",
      ko: "폰 앱, 데스크톱 앱, CSR 앱은 이제 페이지에 이름이 나온 컴포넌트만 불러옵니다. 다른 파일에서 객체에 붙인 컴포넌트는 찾지 못합니다.",
    },
    action: {
      en: "Declare it in the object's own file, and open the app once from a build.",
      ko: "객체를 만드는 파일 안에서 선언하고, 앱을 빌드해서 한 번 열어 봅니다.",
    },
  },
  {
    name: { en: "Sign-in addresses", ko: "로그인 이메일" },
    change: {
      en: "In libs/shared, an email address is one account however its capitals are typed. New ones are stored in lower case.",
      ko: "libs/shared에서 이메일 주소는 대소문자를 어떻게 쳐도 계정 하나입니다. 새 주소는 소문자로 저장합니다.",
    },
    action: {
      en: "Where your own code looks for an exact address, pass it through spellAccountId.",
      ko: "주소를 정확히 비교하는 코드가 있으면 spellAccountId를 거칩니다.",
    },
  },
  {
    name: { en: "Orders sent twice", ko: "두 번 보낸 주문" },
    change: {
      en: "A signed-out call sent twice under one random idempotencyKey used to run twice. The second one now gets 409 base.error.alreadyDone.",
      ko: "로그아웃 상태에서 같은 무작위 idempotencyKey로 두 번 보내면 두 번 실행됐습니다. 이제 두 번째 호출은 409 base.error.alreadyDone을 받습니다.",
    },
    action: { en: "Look the order up. Do not send it again.", ko: "다시 보내지 말고 주문을 조회합니다." },
  },
  {
    name: "{ pinned: -1, order: 1 }",
    change: {
      en: "The first start builds the index of a sort in two directions anew. SQLite waits for it, 0.8 seconds for the 300,000 rows we measured.",
      ko: "방향이 섞인 정렬의 인덱스를 첫 시작 때 다시 만듭니다. SQLite는 끝날 때까지 기다립니다. 30만 행으로 재 보니 0.8초였습니다.",
    },
    action: {
      en: "Start no 4.0.1 server after it, or the old index comes back.",
      ko: "그 뒤에는 4.0.1 서버를 띄우지 않습니다. 띄우면 옛 인덱스로 되돌아갑니다.",
    },
  },
  {
    name: { en: "Default colors", ko: "기본 색" },
    change: {
      en: "They are easier to read: darker green and yellow in the light theme, dark text on red and blue in the dark one. Your own colors stay.",
      ko: "더 잘 읽힙니다. 라이트 테마의 초록과 노랑이 어두워지고, 다크 테마의 빨강과 파랑 위 글자가 어두운색입니다. 직접 정한 색은 그대로입니다.",
    },
    action: {
      en: "Look at both themes. If you set only --destructive or --info, set its -foreground too.",
      ko: "두 테마를 확인합니다. --destructive나 --info만 정했다면 -foreground도 함께 정합니다.",
    },
  },
  {
    name: "ingress.enabled: false",
    change: {
      en: "This line in your Helm values did nothing. Now it takes the Ingress away.",
      ko: "Helm values에 적어도 효과가 없던 줄입니다. 이제는 Ingress를 지웁니다.",
    },
    action: {
      en: "Take the line out if that Ingress serves your app.",
      ko: "그 Ingress로 서비스하고 있다면 이 줄을 뺍니다.",
    },
  },
];

const changes: Change[] = [
  {
    id: "backup",
    nav: { en: "Backups", ko: "백업" },
    title: { en: "A SQLite app backs itself up", ko: "SQLite 앱이 스스로 백업합니다" },
    lead: {
      en: "Give the server an hour, a key and a place, and it takes a backup every night.",
      ko: "시각과 키, 저장할 곳을 정해 주면 서버가 매일 밤 백업합니다.",
    },
    body: [
      {
        en: "The place is a folder on another disk or an S3 bucket. The newest seven stay, and an older one goes only after the new one was read back and matched. A failure goes to the log and to your error reporter. The hour is Korean time in the image akan build makes, unless you set TZ.",
        ko: "저장할 곳은 다른 디스크의 폴더나 S3 버킷입니다. 최근 일곱 개가 남고, 오래된 것은 새 백업을 다시 읽어 맞는지 확인한 뒤에만 지웁니다. 실패하면 로그에 남고, 설정해 둔 에러 리포터에도 전해집니다. akan build가 만드는 이미지에서는 TZ를 바꾸지 않는 한 한국 시간을 따릅니다.",
      },
      {
        en: "A restore says which app and build a backup is from, and refuses one that a newer release has migrated. On a full disk it changes nothing and says how much room it needs.",
        ko: "복원할 때는 어느 앱의 어느 빌드에서 만든 백업인지 알려 주고, 더 새로운 릴리즈가 마이그레이션한 백업은 거절합니다. 디스크가 모자라면 아무것도 바꾸지 않고 필요한 공간을 알려 줍니다.",
      },
      {
        en: "Uploaded files are listed, not copied, so go on copying them yourself. On Postgres, use pg_dump or your provider's backups, as before.",
        ko: "업로드한 파일은 목록만 남깁니다. 파일은 지금처럼 따로 복사하세요. Postgres를 쓰는 앱은 전처럼 pg_dump나 제공 업체의 백업을 씁니다.",
      },
    ],
    snippet: {
      title: ".env",
      language: "bash",
      code: `AKAN_BACKUP_SCHEDULE="0 3 * * *"
AKAN_BACKUP_RECIPIENT=age1…
AKAN_BACKUP_TARGET=/backup`,
    },
    links: [
      { href: "/cheatsheet/dev/backup#schedule", label: { en: "Set it up", ko: "설정하기" } },
      { href: "/cheatsheet/dev/backup#restore", label: { en: "Restore", ko: "복원하기" } },
    ],
  },
  {
    id: "deploys",
    nav: { en: "Deploys", ko: "배포" },
    title: { en: "A deploy leaves what somebody is writing", ko: "배포해도 쓰던 글이 남습니다" },
    lead: {
      en: "An open page asks before it loads the new version over a half-filled form.",
      ko: "쓰던 내용이 있으면 페이지가 먼저 묻고 나서 새 버전을 불러옵니다.",
    },
    body: [
      {
        en: "With nothing typed, it reloads by itself, as before. When one part of a page cannot get its file on a bad line, only that part waits and asks again. The whole page used to go.",
        ko: "입력한 것이 없으면 전처럼 알아서 새로고침합니다. 연결이 나빠서 페이지의 한 부분이 파일을 받지 못하면, 그 부분만 기다렸다가 다시 요청합니다. 전에는 페이지 전체가 사라졌습니다.",
      },
      {
        en: "While Postgres is away, a page answers 503, as the API does, so a search engine knows that it is only for a while. A server that starts with migrations still to apply names them in its log.",
        ko: "Postgres가 잠시 내려가 있으면 페이지도 API처럼 503으로 답하므로, 검색 엔진이 잠깐 멈춘 것으로 압니다. 적용하지 않은 마이그레이션이 남아 있으면 서버가 시작할 때 로그에 이름을 적습니다.",
      },
      {
        en: "akan verify warns you before the deploy: when a stored field changed without a migration, and when apps already installed can no longer call an endpoint.",
        ko: "akan verify는 배포하기 전에 경고합니다. 저장된 필드를 마이그레이션 없이 바꿨거나, 이미 설치된 앱이 더는 부를 수 없게 endpoint를 바꿨을 때입니다.",
      },
    ],
    links: [
      {
        href: "/references/akanjs/client#layout-rootLayout-stages",
        label: { en: "Change what a page asks", ko: "안내 방식 바꾸기" },
      },
      { href: "/cheatsheet/dev/migration", label: { en: "Migrations", ko: "마이그레이션" } },
      { href: "/cheatsheet/interface/endpoint#retire", label: { en: "Retire an endpoint", ko: "endpoint 없애기" } },
    ],
  },
  {
    id: "data",
    nav: { en: "Data", ko: "데이터" },
    title: { en: "Two requests at once both count", ko: "동시에 온 두 요청이 모두 반영됩니다" },
    lead: {
      en: "change<Model> changes a stored document, and no other write comes in between.",
      ko: "change<Model>로 문서를 바꾸는 동안에는 다른 쓰기가 끼어들지 못합니다.",
    },
    body: [
      {
        en: "Two deliveries of one product arrive at once. The refuseOverwrite of 4.0.1 refuses the later save, and trying again is up to you. With changeProduct, the second one sees the stock the first one saved, and both are added.",
        ko: "같은 상품이 두 곳에서 동시에 입고됩니다. 4.0.1의 refuseOverwrite를 쓰면 나중 저장이 거절되고, 다시 시도하는 일은 앱의 몫입니다. changeProduct를 쓰면 두 번째 요청이 첫 번째가 저장한 재고를 보고 더하므로 둘 다 반영됩니다.",
      },
      {
        en: 'A save also no longer makes up a value. An empty required field used to get "", 0 or false when any other field was saved, and a migration meant to fill it passed the row over. Now it stays empty until something sets it.',
        ko: '저장할 때 없던 값을 만들어 넣지도 않습니다. 전에는 필수 필드가 비어 있으면, 다른 필드를 저장할 때 그 자리에 "", 0, false가 함께 저장됐습니다. 그 필드를 채우려던 마이그레이션은 그 행을 건너뛰었습니다. 이제는 값을 넣을 때까지 비어 있습니다.',
      },
    ],
    snippet: {
      title: "product.service.ts",
      code: `async addStock(productId: string, count: number) {
  return await this.changeProduct(productId, (product) =>
    product.addStock(count),
  );
}`,
    },
    links: [
      { href: "/conventions/module/service#generated-methods", label: { en: "Service methods", ko: "service 메서드" } },
    ],
  },
  {
    id: "speed",
    nav: { en: "Speed", ko: "속도" },
    title: { en: "Large tables answer sooner", ko: "큰 테이블이 더 빨리 답합니다" },
    lead: {
      en: "Most of it comes with the update. The large write needs one line from you.",
      ko: "대부분은 업데이트만 하면 빨라집니다. 대량 쓰기는 코드를 한 줄 더해야 합니다.",
    },
    measures: [
      {
        what: {
          en: "Tasks that are not done, not open and not waiting, out of a million rows on SQLite",
          ko: "SQLite 100만 행에서 완료, 진행, 대기를 뺀 목록",
        },
        before: "1.2 s",
        now: "0.3 ms",
      },
      {
        what: { en: "The same list on Postgres", ko: "같은 목록을 Postgres에서" },
        before: "110 ms",
        now: "1.1 ms",
      },
      {
        what: {
          en: "One page of a text search by date, 180,000 matches in a million rows on SQLite",
          ko: "SQLite 100만 행에서 18만 행이 맞는 낱말을 날짜순으로 검색한 한 페이지",
        },
        before: "570 ms",
        now: "55 ms",
      },
      {
        what: {
          en: "The longest that an update of 134,201 rows holds up everybody else on SQLite, with { batches: true }",
          ko: "SQLite에서 134,201행을 고칠 때 다른 요청이 가장 오래 막히는 시간. { batches: true }를 준 경우",
        },
        before: "53.8 s",
        now: "0.6 s",
      },
      {
        what: {
          en: "Twenty more rows in a list that already shows 2,000, at phone size in Chrome on a Mac",
          ko: "이미 2,000행을 보여 주는 목록에 20행 더 그리기. Mac의 Chrome, 폰 화면 크기",
        },
        before: "145 ms",
        now: "10 ms",
      },
    ],
    body: [
      {
        en: "The numbers come from different test tables, so do not add them up. The first two need an index on the field that is left out.",
        ko: "숫자는 서로 다른 테스트용 테이블에서 잰 값이니 더해서 읽지는 말아 주세요. 위의 두 줄은 조건에 쓴 필드에 인덱스가 있을 때입니다.",
      },
      {
        en: "One order changes. On SQLite, a search by relevance without another filter ranks only the newest 20,000 matches and puts the older ones after them.",
        ko: "순서가 바뀌는 곳이 하나 있습니다. SQLite에서 다른 조건 없이 관련도순으로 검색하면, 최신 2만 행만 관련도로 줄 세우고 나머지는 그 뒤에 둡니다.",
      },
    ],
    links: [
      { href: "/cheatsheet/performance/query", label: { en: "Queries and indexes", ko: "쿼리와 인덱스" } },
      { href: "/cheatsheet/performance/mutation#batches", label: { en: "Very many rows", ko: "아주 많은 행" } },
    ],
  },
  {
    id: "people",
    nav: { en: "Languages and access", ko: "언어와 접근성" },
    title: { en: "More people can use your app", ko: "더 많은 사람이 쓸 수 있습니다" },
    lead: {
      en: "One file adds a language, a time is the visitor's own, and the keyboard reaches every link.",
      ko: "파일 하나로 언어를 더하고, 시각은 방문자의 시간대로 보여 주고, 키보드로 모든 링크에 갈 수 있습니다.",
    },
    body: [
      {
        en: "List the language in i18n.locales and put its texts into one file, those of the framework and the libraries too. akan locale-status counts what is still missing. A text can also follow a number: 1 item, 2 items.",
        ko: "i18n.locales에 언어를 적고 문구를 파일 하나에 넣습니다. 프레임워크와 라이브러리의 문구도 여기에 넣습니다. 빠진 문구가 몇 개인지는 akan locale-status가 세어 줍니다. 1 item, 2 items처럼 숫자에 따라 달라지는 문구도 쓸 수 있습니다.",
      },
      {
        en: "<Time date={order.createdAt} /> shows a moment in the visitor's time zone, or in one you name. In a CSR app, Tab now reaches links, and a screen reader says the title of the page you move to.",
        ko: "<Time date={order.createdAt} />은 시각을 방문자의 시간대나 직접 정한 시간대로 보여 줍니다. CSR 앱에서도 이제 Tab으로 링크에 갈 수 있고, 다른 페이지로 옮겨 가면 스크린 리더가 그 페이지의 제목을 읽습니다.",
      },
      {
        en: "Two limits: the default 404 and error pages speak only English or Korean until you draw your own, and languages written from right to left are not supported.",
        ko: "두 가지는 아직 안 됩니다. 기본 404 페이지와 에러 페이지는 직접 만들기 전까지 영어나 한국어로만 나오고, 오른쪽에서 왼쪽으로 쓰는 언어는 지원하지 않습니다.",
      },
    ],
    snippet: {
      title: "lib/__locale/ja.json",
      language: "json",
      code: `{ "base.cancel": "キャンセル", "task.title": "タイトル" }`,
    },
    links: [
      {
        href: "/conventions/module/dictionary#errors-language-rules",
        label: { en: "Add a language", ko: "언어 더하기" },
      },
      { href: "/references/ui/display#Time", label: { en: "Time", ko: "Time" } },
    ],
  },
  {
    id: "phone",
    nav: { en: "Phone apps", ko: "폰 앱" },
    title: { en: "A phone app loads less and loses less", ko: "폰 앱이 덜 받고, 덜 잃어버립니다" },
    lead: {
      en: "Pictures come at the size they are shown, and a photo survives when Android closes the app.",
      ko: "사진은 보이는 크기로만 받고, Android가 앱을 닫아도 찍은 사진이 남습니다.",
    },
    body: [
      {
        en: "In a phone app, Image loaded the original: a 12-megapixel photo behind a small avatar took 48 MB of memory. An uploaded picture now comes at the size of its box. The app also starts with the components its first screens name, not with all of them.",
        ko: "폰 앱의 Image는 원본을 그대로 받았습니다. 작은 프로필 사진 하나도 원본이 1,200만 화소면 메모리를 48MB나 썼습니다. 이제 업로드한 사진은 화면에 보이는 크기로 서버에서 받습니다. 앱을 시작할 때도 모든 컴포넌트가 아니라 첫 화면들에 나오는 것만 불러옵니다.",
      },
      {
        en: "Android may close an app while its camera is open, and the photo was lost. Give the field a restoreKey, and the photo comes back. With setClientReport on, an app also tells your server that its last run crashed or was ended by the system.",
        ko: "Android는 카메라를 쓰는 동안 앱을 닫기도 하고, 그러면 찍은 사진이 사라졌습니다. 사진 필드에 restoreKey를 주면 사진이 그 필드로 돌아옵니다. setClientReport를 켠 앱은 지난번에 크래시로 죽었거나 시스템이 종료했다는 사실도 서버에 알립니다.",
      },
      {
        en: "With libs/util, your server can check an App Store or Google Play purchase before it gives anything out. It does not hear of a later refund yet. On Android, a subscriber can now change plans.",
        ko: "libs/util을 쓰면 상품을 주기 전에 App Store와 Google Play의 구매를 서버에서 확인할 수 있습니다. 나중에 환불된 구매는 아직 서버가 알지 못합니다. Android에서는 이제 구독자가 요금제를 바꿀 수 있습니다.",
      },
    ],
    links: [
      { href: "/references/akanjs/webkit#useCamera", label: { en: "Photos that come back", ko: "돌아오는 사진" } },
      { href: "/cheatsheet/mobile/setup#crash-reports", label: { en: "Crash reports", ko: "크래시 리포트" } },
      { href: "/cheatsheet/mobile/purchase", label: { en: "Purchases", ko: "인앱 구매" } },
    ],
  },
  {
    id: "desktop",
    nav: { en: "Desktop apps", ko: "데스크톱 앱" },
    title: { en: "A desktop app comes as a package", ko: "데스크톱 앱을 패키지로 나눠 줍니다" },
    lead: {
      en: "akan build-desktop also makes a .deb, a .pkg and an .msix.",
      ko: "akan build-desktop이 .deb, .pkg, .msix도 만듭니다.",
    },
    body: [
      {
        en: "Each is made on its own system: the .deb for Debian and Ubuntu, the .pkg for Macs that a company manages, the .msix for the Microsoft Store or a company's PCs. The next package updates such an app, not your update server. The installers that people download stay as they are.",
        ko: ".deb는 Debian과 Ubuntu용, .pkg는 회사가 관리하는 Mac용, .msix는 Microsoft Store나 회사 PC용이고, 각각 그 운영체제에서 만듭니다. 이렇게 설치한 앱은 업데이트 서버가 아니라 다음 패키지로 업데이트합니다. 직접 내려받는 설치 파일은 전과 같습니다.",
      },
      {
        en: "A Mac app opens on macOS 15.4 and later, still on Apple silicon only. A desktop app can print, ask for Touch ID or Windows Hello, and migrate the database of a server it carries. On Linux a page can use the camera, the microphone and screen sharing.",
        ko: "Mac 앱은 macOS 15.4부터 열리고, 여전히 Apple silicon만 지원합니다. 데스크톱 앱에서 인쇄하고, Touch ID나 Windows Hello로 본인을 확인하고, 앱에 함께 담은 서버의 데이터베이스를 마이그레이션할 수 있습니다. Linux에서도 페이지가 카메라와 마이크, 화면 공유를 쓸 수 있습니다.",
      },
      {
        en: "One known fault: with WebKitGTK 2.52, which Ubuntu 26.04 has, a camera that sends uncompressed pictures shows nothing. Set a time limit on play(), so that your page can tell the person.",
        ko: "알려진 문제가 하나 있습니다. Ubuntu 26.04의 WebKitGTK 2.52에서는 영상을 압축하지 않고 보내는 카메라의 화면이 나오지 않습니다. play()에 시간 제한을 두고, 화면이 나오지 않으면 사용자에게 알려 주세요.",
      },
    ],
    snippet: { title: "Terminal", language: "bash", code: "akan build-desktop <app> --env main --package deb" },
    links: [
      {
        href: "/cheatsheet/mobile/desktop-release#installers",
        label: { en: "Installers and packages", ko: "설치 파일과 패키지" },
      },
      {
        href: "/cheatsheet/dev/migration#desktop",
        label: { en: "Migrate on a desktop", ko: "데스크톱의 마이그레이션" },
      },
    ],
  },
];

const areas: Area[] = [
  {
    title: { en: "On the server", ko: "서버" },
    items: [
      {
        title: { en: "Failed jobs run again.", ko: "실패한 job을 다시 실행합니다." },
        desc: {
          en: "bun main.js ops jobs lists the queue jobs that failed for good, with the error, and puts one back in the queue.",
          ko: "bun main.js ops jobs가 끝내 실패한 job과 그 에러를 보여 주고, 고른 것을 queue에 다시 넣습니다.",
        },
        href: "/cheatsheet/performance/queue#failed",
      },
      {
        title: { en: "Several jobs at once.", ko: "job 여러 개를 함께 실행합니다." },
        desc: {
          en: "process(Boolean, { concurrency: 5 }) runs up to five on each server. The default stays one.",
          ko: "process(Boolean, { concurrency: 5 })는 서버마다 다섯 개까지 함께 돌립니다. 기본값은 그대로 한 개입니다.",
        },
        href: "/cheatsheet/performance/queue#process",
      },
      {
        title: { en: "A page leaves the cache at once.", ko: "캐시한 페이지를 바로 지웁니다." },
        desc: {
          en: "PageCacheControl.invalidate drops it on every server, so nobody waits for its time to run out.",
          ko: "PageCacheControl.invalidate가 모든 서버에서 지우므로, 보관 시간이 끝나기를 기다리지 않아도 됩니다.",
        },
        href: "/cheatsheet/performance/caching#page-cache",
      },
      {
        title: { en: "Your fault or the provider's?", ko: "우리 문제인지, 외부 서비스 문제인지 보입니다." },
        desc: {
          en: "The metrics show how mail, text message, storage and sign-in providers answer. Wrap calls of your own in outsideCall.",
          ko: "메일, 문자, 스토리지, 로그인 제공사가 어떻게 답하는지 메트릭에 나옵니다. 직접 부르는 서비스는 outsideCall로 감쌉니다.",
        },
        href: "/cheatsheet/observability/metrics",
      },
    ],
  },
  {
    title: { en: "While you build", ko: "개발" },
    items: [
      {
        title: { en: "Tests that draw.", ko: "화면을 그리는 테스트를 씁니다." },
        desc: {
          en: "A *.ui.test.tsx draws a component with your store and texts and presses its buttons. It needs one more package, happy-dom.",
          ko: "*.ui.test.tsx는 앱의 store와 문구로 컴포넌트를 그리고 버튼을 눌러 봅니다. happy-dom 패키지를 따로 설치해야 합니다.",
        },
        href: "/cheatsheet/dev/test#components",
      },
      {
        title: { en: "One akan for every workspace.", ko: "akan 하나로 모든 워크스페이스를 다룹니다." },
        desc: {
          en: "A global akan runs the CLI version that the workspace has installed.",
          ko: "전역에 설치한 akan이 워크스페이스에 설치된 버전의 CLI를 실행합니다.",
        },
        href: "/references/cli/cloud",
      },
    ],
  },
  {
    title: { en: "In phone and desktop apps", ko: "폰 앱과 데스크톱 앱" },
    items: [
      {
        title: { en: "Barcodes and QR codes.", ko: "바코드와 QR 코드를 읽습니다." },
        desc: {
          en: "akanjs/ui/Barcode reads them with the camera, in a browser too. Install zxing-wasm for it.",
          ko: "akanjs/ui/Barcode가 카메라로 읽고, 브라우저에서도 됩니다. zxing-wasm을 설치해야 합니다.",
        },
        href: "/references/ui/forms",
      },
      {
        title: { en: "A contact, an event, a rating.", ko: "연락처와 일정, 평점을 다룹니다." },
        desc: {
          en: "A person picks a contact or saves an event, and your app asks for no permission. useStoreReview asks for a rating.",
          ko: "권한을 묻지 않고도 사용자가 연락처를 골라 주거나 일정을 저장할 수 있습니다. 평점은 useStoreReview로 부탁합니다.",
        },
        href: "/cheatsheet/mobile/contacts",
      },
      {
        title: { en: "The sender's photo in a push.", ko: "푸시에 보낸 사람의 사진이 나옵니다." },
        desc: {
          en: "It takes the place of the app icon. It is off by default, and an iPhone build needs one more App ID and profile.",
          ko: "앱 아이콘 자리에 나옵니다. 처음에는 꺼져 있고, iPhone용 빌드에는 App ID와 프로파일이 하나씩 더 필요합니다.",
        },
        href: "/cheatsheet/mobile/push",
      },
    ],
  },
  {
    title: { en: "In libs/shared and libs/util", ko: "libs/shared와 libs/util" },
    items: [
      {
        title: { en: "Members who left can be deleted.", ko: "탈퇴한 회원을 지울 수 있습니다." },
        desc: {
          en: "leave: { purgeAfterDays: 30 } deletes the row 30 days later, for those who left before too. It cannot be undone.",
          ko: "leave: { purgeAfterDays: 30 }을 적으면 30일 뒤에 행을 지웁니다. 이미 탈퇴한 회원도 포함되고, 되돌릴 수 없습니다.",
        },
        href: "/cheatsheet/general/session#codes",
      },
      {
        title: { en: "Upload fields keep every file.", ko: "업로드 필드가 파일을 빠뜨리지 않습니다." },
        desc: {
          en: "Two quick picks no longer lose one, and a failed upload says why.",
          ko: "파일을 연달아 골라도 하나가 사라지지 않고, 업로드가 실패하면 이유를 알려 줍니다.",
        },
        href: "/cheatsheet/general/file",
      },
    ],
  },
];

const untried: Untried[] = [
  {
    title: { en: "Pushes.", ko: "푸시." },
    desc: {
      en: "libs/util sends them without firebase-admin now, and that code has not sent one to a real phone. Send one to yours before you deploy.",
      ko: "libs/util이 이제 firebase-admin 없이 보냅니다. 이 코드로 실제 폰에 보내 본 적은 없습니다. 배포하기 전에 내 폰으로 하나 보내 보세요.",
    },
  },
  {
    title: { en: "The sender's photo.", ko: "보낸 사람의 사진." },
    desc: {
      en: "Nobody has seen it on a real iPhone or Android phone.",
      ko: "실제 iPhone이나 Android 폰에서 확인하지 못했습니다.",
    },
  },
  {
    title: { en: "Purchases.", ko: "인앱 구매." },
    desc: {
      en: "No purchase made on a real phone has gone through the server's check.",
      ko: "실제 폰에서 산 구매를 서버로 확인해 보지 못했습니다.",
    },
  },
  {
    title: { en: "Barcodes in an app, crash reports of an iPhone.", ko: "앱의 바코드, iPhone의 크래시 리포트." },
    desc: { en: "Neither was tried on a real phone.", ko: "둘 다 실제 폰에서 해 보지 못했습니다." },
  },
  {
    title: { en: "The .msix and the signed .pkg.", ko: ".msix와 서명한 .pkg." },
    desc: {
      en: "No app has been handed in to the Microsoft Store, and none was installed on a Mac that a company manages.",
      ko: "Microsoft Store에 앱을 내 본 적이 없고, 회사가 관리하는 Mac에 설치해 보지도 못했습니다.",
    },
  },
  {
    title: { en: "Backups to a bucket.", ko: "버킷에 두는 백업." },
    desc: {
      en: "They were tested against a stand-in for S3. Run bun main.js ops backup once to see that yours works.",
      ko: "S3를 흉내 낸 서버로 시험했습니다. bun main.js ops backup을 한 번 실행해 내 버킷에서 되는지 확인하세요.",
    },
  },
];

const beforeUpdate: UpgradeStep[] = [
  {
    title: { en: "Start from a commit that passes", ko: "통과하는 커밋에서 시작하세요" },
    desc: {
      en: "Get akan verify to pass on 4.0.1 and commit everything.",
      ko: "4.0.1에서 akan verify를 통과시키고 모두 커밋하세요.",
    },
  },
  {
    title: { en: "Still on 4.0.0? Go straight to 4.0.2", ko: "아직 4.0.0이라면 바로 4.0.2로 올리세요" },
    desc: {
      en: "The commands are the same. Read the guide's list for 4.0.1 too.",
      ko: "명령은 같습니다. 가이드에서 4.0.1의 목록도 함께 확인하세요.",
    },
    href: "/docs/intro/upgrade#from-4-0-0",
  },
];

const upgradeCommands = `akan update
akan agent install
git add -A && git commit -m "chore: akan 4.0.2"

akan update-library util
akan update-library shared
akan verify <app>`;

const afterUpdate: UpgradeStep[] = [
  {
    title: { en: "Settle the conflicts, if there are any", ko: "충돌이 있으면 해결하세요" },
    desc: {
      en: "akan update-library is new. It merges the release into your copy of a library and keeps your edits. Where both changed the same line, it lists a conflict. Run the bun add and bun remove lines it prints, but keep a package that your own code imports.",
      ko: "akan update-library는 새로 생긴 명령입니다. 릴리즈를 내 라이브러리 사본에 병합하고, 직접 고친 내용은 그대로 둡니다. 양쪽이 같은 줄을 고쳤으면 충돌로 알려 줍니다. 함께 나오는 bun add와 bun remove도 실행하되, 내 코드가 import하는 패키지는 지우지 마세요.",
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
    title: { en: "Look at your deploy scripts", ko: "배포 스크립트를 확인하세요" },
    desc: {
      en: "If you copy single files out of dist/apps/<app>, take ops.bundle.js too. A script that reads the answer of akan migrate <app> rollback needs --json.",
      ko: "dist/apps/<app>에서 파일을 골라 복사한다면 ops.bundle.js도 함께 복사하세요. akan migrate <app> rollback의 답을 읽는 스크립트에는 --json을 붙입니다.",
    },
    href: upgradeHref,
  },
  {
    title: { en: "Build the phone and desktop apps again", ko: "폰 앱과 데스크톱 앱을 다시 빌드하세요" },
    desc: {
      en: "What changed in the shell of an app comes with the next store build or installer. If your Windows app holds a file with a name like 안내.txt, publish one release without such names first.",
      ko: "앱 셸의 변경은 다음 스토어 빌드나 설치 파일로 전달됩니다. Windows 앱에 안내.txt 같은 이름의 파일이 있다면, 그런 이름이 없는 릴리즈를 먼저 한 번 배포하세요.",
    },
    href: upgradeHref,
  },
];

export default page()
  .config({ transition: "stack" })
  .head(({ lang }) => {
    const title =
      lang === "ko"
        ? "Akan.js 4.0.2: 스스로 백업하고, 쓰던 글을 지킵니다 | Akan.js 블로그"
        : "Akan.js 4.0.2: it backs itself up, and keeps what was typed | Akan.js Blog";
    const description =
      lang === "ko"
        ? "Akan.js 4.0.2에서는 SQLite 앱이 밤마다 백업하고, 배포해도 쓰던 글이 남고, 큰 테이블의 목록이 빨라집니다. 무엇을 얻고 무엇을 해야 하는지 정리했습니다."
        : "With Akan.js 4.0.2 a SQLite app backs itself up at night, a deploy leaves what was typed, and large tables answer sooner. What you get, and what you have to do.";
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
              <JellyKicker>Akan.js 4.0.2</JellyKicker>
            </div>
            <p className="mb-4 text-sm text-foreground/50">
              {l.trans({ en: "Release note", ko: "릴리즈 노트" })} · {l.trans(releaseDate)}
            </p>
            <h1 className="text-4xl leading-[1.08] font-black md:text-[3.25rem]">
              {l.trans({
                en: "Akan.js 4.0.2: it backs itself up, and keeps what was typed",
                ko: "Akan.js 4.0.2: 스스로 백업하고, 쓰던 글을 지킵니다",
              })}
            </h1>
            <p className="mt-6 text-lg leading-8 text-foreground/70">
              {l.trans({
                en: "4.0.1 corrected what went wrong in silence. 4.0.2 adds what an app needs once people use it every day: a SQLite app backs itself up at night, a deploy leaves what somebody is writing, and lists stay quick as a table grows. Phone and desktop apps get the most that is new.",
                ko: "4.0.1은 말없이 틀리던 것들을 고쳤습니다. 4.0.2는 사람들이 매일 쓰는 앱에 필요한 것을 더했습니다. SQLite 앱은 밤마다 스스로 백업하고, 배포해도 쓰던 글이 남고, 테이블이 커져도 목록이 빠릅니다. 새 기능은 폰 앱과 데스크톱 앱에 가장 많습니다.",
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
                  key={item.href}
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
                  href={`#v402-${change.id}`}
                  className={badgeRecipe(
                    undefined,
                    "border-foreground/10 bg-foreground/5 text-foreground/70 hover:text-primary",
                  )}
                >
                  {l.trans(change.nav)}
                </a>
              ))}
              <a
                href="#v402-upgrade"
                className={badgeRecipe(undefined, "border-primary/20 bg-primary/10 text-primary hover:bg-primary/15")}
              >
                {l.trans({ en: "Updating from 4.0.1", ko: "4.0.1에서 올릴 때" })}
              </a>
            </nav>
          </header>

          <Scroll className="mt-14">
            <Scroll.Slide id="v402-breaking" title={l.trans({ en: "Can I update today?", ko: "오늘 올려도 될까요?" })}>
              <p className="text-sm font-bold tracking-[0.2em] text-primary uppercase">
                {l.trans({ en: "Before you update", ko: "업데이트하기 전에" })}
              </p>
              <h2 className="mt-3 text-3xl font-black">
                {l.trans({ en: "Can I update today?", ko: "오늘 올려도 될까요?" })}
              </h2>
              <p className="mt-4 leading-7 text-foreground/75">
                {l.trans({
                  en: "Yes, at a quiet hour. A page that is still open from 4.0.1 reloads at this deploy, also while somebody types into it. From the next deploy on, it asks first.",
                  ko: "네, 한가한 시간에 배포하세요. 4.0.1에서 열어 둔 페이지는 이번 배포까지는 입력 중이어도 새로고침됩니다. 다음 배포부터는 먼저 묻습니다.",
                })}
              </p>
              <p className="mt-4 leading-7 text-foreground/75">
                {l.trans({
                  en: "You write a migration in one case only: your app writes keys that people choose into a Map by their path, and such a key may hold a dot. The guide has it ready. These are the other things that behave differently:",
                  ko: "마이그레이션을 써야 하는 경우는 하나뿐입니다. 사용자가 정한 키를 경로로 Map에 쓰고, 그 키에 점이 들어갈 수 있는 앱입니다. 코드는 가이드에 있습니다. 그 밖에 다르게 동작하는 것은 아래와 같습니다.",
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
                  en: "akan verify tells you of .gitignore and change<Model>. For the others, search your code. The upgrade guide has the full list.",
                  ko: ".gitignore와 change<Model>은 akan verify가 알려 줍니다. 나머지는 코드에서 직접 찾아야 합니다. 전체 목록은 업그레이드 가이드에 있습니다.",
                })}
              </p>
            </Scroll.Slide>

            <Scroll.Slide
              id="v402-features"
              title={l.trans({ en: "What you get", ko: "무엇이 좋아지나" })}
              className="mt-20"
            >
              <p className="text-sm font-bold tracking-[0.2em] text-primary uppercase">
                {l.trans({ en: "What you get", ko: "무엇이 좋아지나" })}
              </p>
              <h2 className="mt-3 text-3xl font-black">
                {l.trans({ en: "Seven changes worth knowing", ko: "알아 둘 변경 일곱 가지" })}
              </h2>
            </Scroll.Slide>

            {changes.map((change, idx) => (
              <Scroll.Slide
                key={change.id}
                id={`v402-${change.id}`}
                title={l.trans(change.nav)}
                className={idx === 0 ? "mt-12" : "mt-16"}
              >
                <p className="font-mono text-sm font-black text-primary">{String(idx + 1).padStart(2, "0")}</p>
                <h3 className="mt-2 text-3xl font-black">{l.trans(change.title)}</h3>
                <p className="mt-3 text-lg leading-7 font-semibold text-foreground/85">{l.trans(change.lead)}</p>
                {change.measures ? (
                  <dl className="jelly-glass mt-5 rounded-3xl px-5 py-2">
                    {change.measures.map((measure) => (
                      <div
                        key={measure.what.en}
                        className="flex gap-4 border-t border-foreground/10 py-3 first:border-t-0 max-md:flex-col max-md:gap-1 md:items-center md:justify-between"
                      >
                        <dt className="text-sm leading-6 text-foreground/75">{l.trans(measure.what)}</dt>
                        <dd className="shrink-0 font-mono text-sm text-foreground/50">
                          {measure.before} → <span className="font-black text-primary">{measure.now}</span>
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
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

            <Scroll.Slide id="v402-more" title={l.trans({ en: "Also new", ko: "그 밖의 변경" })} className="mt-20">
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
              id="v402-untried"
              title={l.trans({ en: "What we have not tried", ko: "아직 해 보지 못한 것" })}
              className="mt-20"
            >
              <h2 className="text-3xl font-black">
                {l.trans({ en: "What we have not tried", ko: "아직 해 보지 못한 것" })}
              </h2>
              <p className="mt-4 leading-7 text-foreground/75">
                {l.trans({
                  en: "We checked these with tests, emulators and stand-ins, not with the real thing. If you use one, try it before you rely on it.",
                  ko: "아래는 테스트와 에뮬레이터, 흉내 낸 서버로만 확인했고 실제 환경에서는 해 보지 못했습니다. 쓰는 기능이 있다면 믿고 맡기기 전에 한 번 해 보세요.",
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
              id="v402-upgrade"
              title={l.trans({ en: "Updating from 4.0.1", ko: "4.0.1에서 올릴 때" })}
              className="mt-20"
            >
              <h2 className="text-3xl font-black">{l.trans({ en: "Updating from 4.0.1", ko: "4.0.1에서 올릴 때" })}</h2>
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
