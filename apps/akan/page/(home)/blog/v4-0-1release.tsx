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
  snippet?: { title: string; code: string };
  links: { href: string; label: Phrase }[];
}

interface Improvement {
  title: Phrase;
  desc: Phrase;
  href: string;
}

interface BreakingRow {
  name: string | Phrase;
  change: Phrase;
  action: Phrase;
}

interface Stat {
  value: string;
  label: Phrase;
  detail: string;
}

interface UpgradeStep {
  title: Phrase;
  desc: Phrase;
  href?: string;
}

const releaseDate: Phrase = { en: "Dec 26, 2026", ko: "2026년 12월 26일" };

const changelogUrl = "https://github.com/akan-team/akanjs/blob/main/pkgs/akanjs/CHANGELOG.md";
const upgradeHref = "/docs/intro/upgrade#from-4-0-0";

const glance: Glance[] = [
  {
    href: "#v401-browsers",
    value: "16.4",
    label: {
      en: "the oldest Safari an app works in, where it was 18.4",
      ko: "앱이 동작하는 가장 낮은 Safari 버전. 전에는 18.4",
    },
  },
  {
    href: "#v401-server",
    value: "3 / 400",
    label: {
      en: "stops under load that cut a request, where it was 139",
      ko: "부하 중에 서버를 내렸을 때 요청이 끊긴 횟수. 전에는 139번",
    },
  },
  {
    href: "#v401-speed",
    value: "10 ms",
    label: {
      en: "a sorted list out of a million rows on SQLite, where it took 8.8 s",
      ko: "SQLite 100만 행에서 정렬된 목록 읽기. 전에는 8.8초",
    },
  },
];

const breaking: BreakingRow[] = [
  {
    name: { en: "Points, stock, counters", ko: "포인트, 재고, 카운터" },
    change: {
      en: "On Postgres, two requests at once can undo each other's save, also inside a transaction. Code that add-mutation made before, and our own earlier samples, save like that.",
      ko: "Postgres에서는 동시에 온 두 요청 중 하나가 다른 하나의 저장을 되돌릴 수 있습니다. 트랜잭션 안에서도 그렇습니다. 전에 add-mutation으로 만든 코드와 예전 문서의 예제도 그렇게 저장합니다.",
    },
    action: {
      en: "Save with { refuseOverwrite: true }.",
      ko: "{ refuseOverwrite: true }로 저장합니다.",
    },
  },
  {
    name: { en: "Library copies", ko: "라이브러리 사본" },
    change: {
      en: "akan update leaves libs/util and libs/shared as they are, and copies of 4.0.0 fail the typecheck.",
      ko: "akan update는 libs/util과 libs/shared를 바꾸지 않고, 4.0.0 사본은 타입 검사에서 실패합니다.",
    },
    action: {
      en: "Install the new ones, then bring your own edits back from git.",
      ko: "새 버전을 설치한 뒤, 직접 고친 부분을 git에서 되살립니다.",
    },
  },
  {
    name: { en: "Old switches", ko: "예전 스위치" },
    change: {
      en: "AKAN_UNGUARDED_ENDPOINTS and AKAN_ALLOW_DERIVED_JWT_SECRET are no longer read.",
      ko: "AKAN_UNGUARDED_ENDPOINTS와 AKAN_ALLOW_DERIVED_JWT_SECRET을 더 이상 읽지 않습니다.",
    },
    action: {
      en: "Give each open endpoint [Public], and set JWT_SECRET.",
      ko: "열어 둘 endpoint마다 [Public]을 주고 JWT_SECRET을 설정합니다.",
    },
  },
  {
    name: { en: "Route files", ko: "페이지 파일" },
    change: {
      en: "One that exports a plain function fails the build, where it warned. akan verify names them all in one run.",
      ko: "일반 함수를 export하는 파일은 경고가 아니라 빌드 실패입니다. akan verify가 한 번에 모두 알려 줍니다.",
    },
    action: {
      en: "Write one page(), layout() or rootLayout() chain.",
      ko: "page(), layout(), rootLayout() chain 하나로 씁니다.",
    },
  },
  {
    name: { en: "Empty averages", ko: "빈 평균" },
    change: {
      en: "NaN and an invalid date are refused with 400, where they were stored as an empty value.",
      ko: "NaN과 잘못된 날짜는 400으로 거절합니다. 전에는 빈 값으로 저장됐습니다.",
    },
    action: { en: "Write count ? total / count : 0.", ko: "count ? total / count : 0으로 씁니다." },
  },
  {
    name: { en: "Driver errors", ko: "드라이버 에러" },
    change: {
      en: "SQLITE_CONSTRAINT_UNIQUE and 23505 no longer reach your catch.",
      ko: "SQLITE_CONSTRAINT_UNIQUE와 23505가 더 이상 catch에 오지 않습니다.",
    },
    action: {
      en: 'Ask AkanError.is(error, "duplicateKey"). No type error shows it: search for both words.',
      ko: 'AkanError.is(error, "duplicateKey")로 확인합니다. 타입 검사로는 드러나지 않으니 두 낱말을 검색해 보세요.',
    },
  },
  {
    name: { en: "Dialogs", ko: "다이얼로그" },
    change: {
      en: "A Modal with open and onCancel stays until you close it.",
      ko: "open과 onCancel을 준 Modal은 직접 닫을 때까지 열려 있습니다.",
    },
    action: { en: "Set open to false in onCancel.", ko: "onCancel에서 open을 false로 바꿉니다." },
  },
  {
    name: "persist(…)",
    change: {
      en: "It is one value for every tab, and still there at the next visit.",
      ko: "모든 탭이 값 하나를 함께 쓰고, 다음 방문에도 남습니다.",
    },
    action: {
      en: "Clear what belongs to a person when they sign out.",
      ko: "개인의 값은 로그아웃할 때 지웁니다.",
    },
  },
  {
    name: { en: "Jobs on Redis", ko: "Redis의 job" },
    change: {
      en: "attempts counts every run, also one whose process was killed.",
      ko: "attempts는 프로세스가 죽은 실행까지 모두 셉니다.",
    },
    action: {
      en: "Give a job attempts: 2 if it should run again after a crash.",
      ko: "죽은 뒤 다시 돌아야 하는 job에는 attempts: 2를 줍니다.",
    },
  },
];

const changes: Change[] = [
  {
    id: "browsers",
    nav: { en: "Older browsers", ko: "오래된 브라우저" },
    title: { en: "Apps work in older browsers", ko: "오래된 브라우저에서도 동작합니다" },
    lead: {
      en: "Safari from 16.4, Chrome from 111 and Firefox from 128 on, the versions Tailwind CSS 4 needs too.",
      ko: "Safari 16.4, Chrome 111, Firefox 128부터 동작합니다. Tailwind CSS 4가 요구하는 버전과 같습니다.",
    },
    body: [
      {
        en: "Until this release no call to the server worked in Safari 18.3 and older, in Chrome before 122 or in Firefox before 131. The page drew, and then nothing followed: sign-in failed, lists did not load again, forms sent nothing. No message said so.",
        ko: "이번 릴리즈 전까지 Safari 18.3 이하, Chrome 121 이하, Firefox 130 이하에서는 서버 호출이 전부 실패했습니다. 화면은 그려졌지만 로그인도, 목록 새로고침도, 폼 전송도 되지 않았습니다. 화면에는 아무 안내도 없었습니다.",
      },
      {
        en: "You change nothing for this. We tested with the engines of those browsers, not on phones of that age.",
        ko: "앱에서 고칠 것은 없습니다. 해당 버전의 브라우저 엔진으로 시험했고, 그 시절의 실제 휴대폰으로는 확인하지 못했습니다.",
      },
    ],
    links: [],
  },
  {
    id: "forms",
    nav: { en: "Forms", ko: "폼" },
    title: { en: "A form saves what its person changed", ko: "폼은 바꾼 것만 저장합니다" },
    lead: {
      en: "Two people can edit two fields of one record, and both edits stay.",
      ko: "두 사람이 같은 기록의 서로 다른 필드를 고치면, 둘 다 남습니다.",
    },
    body: [
      {
        en: "One person corrects the title of a task while another rewrites its description. Before, whoever saved last sent every field as it was when the form opened, and put the old text back over the other's. A save now writes only the fields that changed.",
        ko: "한 사람은 할 일의 제목을, 다른 사람은 설명을 고칩니다. 전에는 저장할 때 폼을 열었을 때의 값을 모두 보내서, 나중에 저장한 사람이 상대가 고친 내용을 옛날 것으로 되돌렸습니다. 이제는 바뀐 필드만 저장합니다.",
      },
      {
        en: "If both change the title, the later save still wins. An app that would rather ask says so, and the save is refused once with the name of the field.",
        ko: "둘 다 제목을 고쳤다면 전처럼 나중에 저장한 값이 남습니다. 먼저 물어보고 싶은 앱은 그렇게 적으면 됩니다. 저장이 한 번 거절되고, 겹친 필드의 이름을 알려 줍니다.",
      },
      {
        en: "Number and date fields keep what was typed as well. -5 used to be saved as 5, 1,000 as 1, and a year typed as 2027 as 1907.",
        ko: "숫자와 날짜 필드도 입력한 대로 저장합니다. 전에는 -5가 5로, 1,000이 1로, 연도 2027이 1907로 저장되기도 했습니다.",
      },
    ],
    snippet: { title: "Task.Util.tsx", code: "await st.do.submitTask({ refuseOverwrite: true });" },
    links: [{ href: "/conventions/module/store", label: { en: "Stores and forms", ko: "store와 폼" } }],
  },
  {
    id: "server",
    nav: { en: "Outages and stops", ko: "장애와 종료" },
    title: { en: "A server outlives its database", ko: "데이터베이스가 내려가도 서버는 버팁니다" },
    lead: {
      en: "Postgres, Redis or a full disk can fail for a while, and the server goes on by itself afterwards.",
      ko: "Postgres나 Redis가 끊기거나 디스크가 가득 차도, 복구되면 서버가 알아서 이어서 일합니다.",
    },
    body: [
      {
        en: "A restart of Postgres under load could end the whole server process, and a transaction cut in the middle could be stored in part. Now a call that needs the database is answered 503 while Postgres is down, and a transaction is stored whole or not at all.",
        ko: "전에는 부하 중에 Postgres가 재시작하면 서버 프로세스가 통째로 죽을 수 있었고, 도중에 끊긴 트랜잭션이 일부만 저장될 수도 있었습니다. 이제 Postgres가 내려가 있는 동안 데이터베이스가 필요한 호출은 503을 받고, 트랜잭션은 전부 저장되거나 하나도 저장되지 않습니다.",
      },
      {
        en: "A deploy cuts less too. A server told to stop finishes the requests it has, for up to 15 seconds. It waits as long for a running queue job, and one that needs longer goes back to the queue. On one core shared with six busy processes, 139 of 400 stops cut a request before. Now 3 do.",
        ko: "배포할 때도 덜 끊깁니다. 종료 신호를 받은 서버는 이미 받은 요청을 15초까지 마저 처리합니다. 실행 중인 queue job도 그만큼 기다리고, 더 걸리는 job은 queue로 돌려보냅니다. 바쁜 프로세스 여섯 개와 코어 하나를 나눠 쓰는 환경에서 서버를 400번 내렸을 때, 요청이 끊긴 경우가 139번에서 3번으로 줄었습니다.",
      },
    ],
    links: [
      { href: "/references/akanjs/errors", label: { en: "Error codes", ko: "에러 코드" } },
      { href: "/cheatsheet/performance/queue", label: { en: "Queues", ko: "queue" } },
    ],
  },
  {
    id: "speed",
    nav: { en: "Speed", ko: "속도" },
    title: { en: "Lighter pages, faster lists", ko: "페이지는 가볍고 목록은 빠릅니다" },
    lead: {
      en: "akan build sends a page fewer files, and a list reads the index that fits it more often.",
      ko: "akan build가 페이지에 더 적은 파일을 보내고, 목록은 알맞은 인덱스를 더 자주 찾아 읽습니다.",
    },
    body: [
      {
        en: "Cutting the client code by route took the heaviest page of a large app from 525 files of its own code to 118, and from 1,148 KB to 855 KB. On a simulated phone, two heavy pages answered a tap after 2.6 seconds instead of 3.5, and after 2.8 instead of 3.4.",
        ko: "클라이언트 코드를 경로별로 나누자 한 대형 앱에서 가장 무거운 페이지가 받는 앱 코드 파일이 525개에서 118개로, 용량은 1,148KB에서 855KB로 줄었습니다. 휴대폰을 흉내 낸 환경에서 무거운 페이지 두 개가 탭에 반응하기까지 걸린 시간은 3.5초에서 2.6초로, 3.4초에서 2.8초로 줄었습니다.",
      },
      {
        en: "On the server, the first 20 of 100,000 rows on Postgres take 0.2 ms instead of 9.5. On SQLite, one project's tasks sorted by score, out of a million with a fifth of them removed, take 10 ms instead of 8.8 seconds.",
        ko: "서버에서는 Postgres의 10만 행 중 첫 20개를 읽는 시간이 9.5ms에서 0.2ms로 줄었습니다. SQLite에 할 일이 100만 개 있고 그중 5분의 1이 삭제된 상태에서, 한 프로젝트의 할 일을 점수순으로 읽는 시간은 8.8초에서 10ms로 줄었습니다.",
      },
      {
        en: "You change nothing for this. Some indexes are built once at the first start.",
        ko: "앱에서 고칠 코드는 없습니다. 업데이트한 뒤 첫 시작 때 인덱스 몇 개를 한 번 만듭니다.",
      },
    ],
    links: [{ href: "/cheatsheet/performance/query", label: { en: "Queries and indexes", ko: "쿼리와 인덱스" } }],
  },
  {
    id: "models",
    nav: { en: "Agents", ko: "에이전트" },
    title: { en: "Conversations with a model go on", ko: "모델과의 대화가 끊기지 않습니다" },
    lead: {
      en: "DeepSeek and Gemini 3 no longer refuse the second request of a conversation.",
      ko: "DeepSeek와 Gemini 3가 대화의 두 번째 요청을 거절하지 않습니다.",
    },
    body: [
      {
        en: "Both want their own thinking back with the next request, and answered 400 without it. An answer may also take longer than two minutes, as long as the provider gives a sign of life, and a busy provider is asked again.",
        ko: "두 모델은 다음 요청에 자신이 앞서 생각한 내용을 돌려받아야 하고, 없으면 400으로 답했습니다. 이제 제공사가 응답을 보내고 있다면 답변이 2분을 넘겨도 끊지 않고, 제공사가 바쁘면 다시 요청합니다.",
      },
      {
        en: "An approval that is pressed twice used to run its tool twice. Give the loop a claim that writes one row for each call under a unique index, and the second run does nothing.",
        ko: "승인 버튼을 두 번 누르면 도구가 두 번 실행되던 문제도 막을 수 있습니다. loop에 claim을 주어 호출마다 unique 인덱스가 걸린 행을 하나 쓰게 하면, 두 번째 실행은 아무 일도 하지 않습니다.",
      },
    ],
    snippet: { title: "chat.service.ts", code: "claim: ({ id }) => this.agentCallService.claim(chat, id)," },
    links: [{ href: "/cheatsheet/interface/agent-loop", label: { en: "Agent loop", ko: "에이전트 loop" } }],
  },
  {
    id: "libraries",
    nav: { en: "Libraries", ko: "라이브러리" },
    title: { en: "Sign-in says what went wrong", ko: "로그인이 무엇이 잘못됐는지 알려 줍니다" },
    lead: {
      en: "libs/shared and libs/util take over what apps built on them had added.",
      ko: "libs/shared와 libs/util이 그동안 앱에서 덧붙여 쓰던 기능을 받아들였습니다.",
    },
    body: [
      {
        en: "A sign-in error stands beside the button that was pressed, instead of in a toast that is gone. The device a password is changed on stays signed in now. Every other session and connected app ends, as before. A restriction given no end lasts until an administrator lifts it, where it lasted a year.",
        ko: "로그인 에러는 곧 사라지는 토스트가 아니라 누른 버튼 옆에 나옵니다. 비밀번호를 바꾼 기기는 이제 로그인이 유지되고, 다른 세션과 연결된 앱은 전처럼 모두 끝납니다. 끝을 정하지 않은 이용 제한은 1년이 아니라 관리자가 풀 때까지 이어집니다.",
      },
      {
        en: "An app with SMTP mail goes on as it is, and Amazon SES is an option now. Only a mailer.port, which was ignored, is used now. The two built-in mails look different. Each push is kept for 30 days, so an app can show it to somebody who muted pushes.",
        ko: "SMTP로 메일을 보내던 앱은 그대로 두면 되고, 이제 Amazon SES도 고를 수 있습니다. 다만 무시되던 mailer.port 값을 이제 씁니다. 기본으로 제공하는 메일 두 가지는 모양이 바뀌었습니다. 푸시는 30일 동안 남아서, 알림을 꺼 둔 사람에게도 앱이 보여 줄 수 있습니다.",
      },
      {
        en: "The editor takes files and Notion pages, and an agent can propose an edit that the person accepts or refuses. A few calls have a new name or argument, and the guide lists each. No stored row is rewritten.",
        ko: "편집기는 파일과 Notion 페이지를 받고, 에이전트가 제안한 수정을 사람이 받아들이거나 거절할 수 있습니다. 이름이나 인자가 바뀐 호출이 몇 개 있고, 가이드에 하나씩 적었습니다. 저장된 데이터는 다시 쓰지 않습니다.",
      },
    ],
    links: [
      { href: upgradeHref, label: { en: "Names to change", ko: "바꿀 이름" } },
      { href: "/cheatsheet/general/signin", label: { en: "Sign-in", ko: "로그인" } },
    ],
  },
];

const improvements: Improvement[] = [
  {
    title: { en: "Live lists keep up", ko: "따라오는 라이브 목록" },
    desc: {
      en: "A new row shows whatever the list is sorted by, and a changed row moves to its place. After a lost connection the list catches up by itself.",
      ko: "어떤 기준으로 정렬했든 새 행이 나타나고, 바뀐 행은 제자리로 옮겨 갑니다. 연결이 끊겼다 돌아오면 목록이 알아서 따라잡습니다.",
    },
    href: "/cheatsheet/performance/realtime",
  },
  {
    title: { en: "A lost line is a pause", ko: "끊긴 연결은 잠깐 멈춤" },
    desc: {
      en: "A page keeps what it shows and what was typed, and tries again by itself. A move it could not make can be pressed again.",
      ko: "페이지는 보여 주던 화면과 입력한 내용을 그대로 두고 알아서 다시 시도합니다. 가지 못한 페이지는 다시 누르면 됩니다.",
    },
    href: "/references/akanjs/client",
  },
  {
    title: { en: "Keyboards and screen readers", ko: "키보드와 스크린 리더" },
    desc: {
      en: "Every form and list control of akanjs/ui can be found, named and used with either. An app writes nothing for it.",
      ko: "akanjs/ui의 모든 폼과 목록 컨트롤을 키보드와 스크린 리더로 찾고 쓸 수 있습니다. 앱에서 할 일은 없습니다.",
    },
    href: "/references/ui/overview",
  },
  {
    title: { en: "A save that shows", ko: "바로 보이는 저장" },
    desc: {
      en: "Under akan start, a module added while the server runs and a service you saved show in the open page, with no restart.",
      ko: "akan start 중에 추가한 모듈과 저장한 service가 재시작 없이 열려 있는 페이지에 나타납니다.",
    },
    href: "/references/cli/application",
  },
  {
    title: { en: "Checks that catch more", ko: "더 많이 잡는 검사" },
    desc: {
      en: 'akan verify stops at a hook without "use client" and at a misspelled setting in akan.config.ts, and names the file and the line.',
      ko: 'akan verify가 "use client" 없는 hook과 akan.config.ts의 잘못 쓴 설정에서 멈추고, 파일과 줄을 알려 줍니다.',
    },
    href: upgradeHref,
  },
  {
    title: { en: "Scaffolds that overwrite nothing", ko: "덮어쓰지 않는 스캐폴드" },
    desc: {
      en: "The create commands used to replace the files of a module or an app that was there. Now they stop and name what they found.",
      ko: "create 명령은 이미 있는 모듈이나 앱의 파일을 바꿔 버리곤 했습니다. 이제는 멈추고 무엇이 있는지 알려 줍니다.",
    },
    href: "/references/cli/module",
  },
  {
    title: { en: "Reports that end in time", ko: "제때 끝나는 리포트" },
    desc: {
      en: "On SQLite, an insight query runs in a process of its own. It ends at its time limit and no longer holds every other request meanwhile.",
      ko: "SQLite에서 insight query는 별도 프로세스에서 돕니다. 제한 시간이 되면 끝나고, 그동안 다른 요청을 붙잡지 않습니다.",
    },
    href: "/cheatsheet/performance/query",
  },
  {
    title: { en: "App updates that hold", ko: "안전한 앱 업데이트" },
    desc: {
      en: "An update whose first page cannot load is rolled back, and a download that lost its line goes on with the files it has. Phones get this with the next store build.",
      ko: "첫 페이지를 열지 못하는 업데이트는 되돌리고, 끊긴 다운로드는 받아 둔 파일에서 이어집니다. 휴대폰에는 다음 스토어 빌드부터 적용됩니다.",
    },
    href: "/cheatsheet/mobile/setup",
  },
];

const stats: Stat[] = [
  {
    value: "−98%",
    label: { en: "first 20 of 100,000 rows, Postgres", ko: "10만 행 중 첫 20개, Postgres" },
    detail: "9.5 ms → 0.2 ms",
  },
  {
    value: "−78%",
    label: {
      en: "files of its own code on a large app's heaviest page",
      ko: "대형 앱에서 가장 무거운 페이지의 앱 코드 파일",
    },
    detail: "525 → 118",
  },
  {
    value: "−80%",
    label: { en: "typecheck after akan start, large app", ko: "대형 앱에서 akan start 뒤의 타입 검사" },
    detail: "103 s → 21 s",
  },
  {
    value: "−97%",
    label: { en: "memory to read a 300 MB file from object storage", ko: "객체 스토리지에서 300MB 파일을 읽는 메모리" },
    detail: "630 MB → 19 MB",
  },
];

const beforeUpdate: UpgradeStep[] = [
  {
    title: { en: "Start from a commit that passes", ko: "통과하는 커밋에서 시작하세요" },
    desc: {
      en: "Get akan verify to pass on 4.0.0 and commit everything. Installing a library is refused while your copy holds edits that are in no commit.",
      ko: "4.0.0에서 akan verify를 통과시키고 모두 커밋하세요. 라이브러리 사본에 커밋하지 않은 수정이 있으면 설치가 거절됩니다.",
    },
  },
  {
    title: { en: "Search for what no check finds", ko: "검사가 찾지 못하는 것을 검색하세요" },
    desc: {
      en: "Environment variables, errors compared by their text, averages, dialogs you open yourself, persist(…) and jobs on Redis. The guide lists each with what to write.",
      ko: "환경 변수, 문구로 비교한 에러, 평균 계산, 직접 여는 다이얼로그, persist(…), Redis의 job입니다. 대신 쓸 코드는 가이드에 하나씩 있습니다.",
    },
    href: upgradeHref,
  },
  {
    title: { en: "Stop 4.0.0 while no job is running", ko: "실행 중인 job이 없을 때 4.0.0을 내리세요" },
    desc: {
      en: "A queue job that its stop cuts off has failed for good. Waiting jobs are safe. From 4.0.1 on, requests and jobs get up to 15 seconds to finish, so give a container more than the 10 of docker stop.",
      ko: "종료에 끊긴 queue job은 실패로 끝나고 다시 돌지 않습니다. 대기 중인 job은 안전합니다. 4.0.1부터는 요청과 job이 끝날 때까지 15초를 기다리니, 컨테이너에 docker stop의 기본값 10초보다 길게 주세요.",
    },
  },
];

const upgradeCommands = `akan update
akan install-library util
akan install-library shared
akan agent install
akan verify <app>`;

const afterUpdate: UpgradeStep[] = [
  {
    title: { en: "Bring your library edits back", ko: "라이브러리 수정을 되살리세요" },
    desc: {
      en: "akan install-library replaces the copy and commits it, so your own edits are in the commit before. It removes the files 4.0.1 no longer has and names the ones it kept because you edited them: delete those you do not need. Commit package.json and bun.lock yourself, and raise a package there that the install says it kept older. Many corrections around uploads, mail and push are only in these two. From 4.0.2 on, akan update-library does this instead and merges your edits.",
      ko: "akan install-library는 사본을 바꾸고 커밋합니다. 직접 고친 내용은 그 앞 커밋에 있습니다. 4.0.1에 없는 옛 파일은 지우고, 직접 고쳐서 남긴 것은 이름을 알려 주니 필요 없으면 지웁니다. package.json과 bun.lock은 직접 커밋하고, 설치가 옛 버전을 남겼다고 알린 패키지는 거기서 올립니다. 업로드, 메일, 푸시의 수정 중 여럿은 이 두 라이브러리에만 있습니다. 4.0.2부터는 akan update-library가 이 일을 대신하고, 직접 고친 내용도 병합해 줍니다.",
    },
    href: "/references/cli/library",
  },
  {
    title: { en: "Work through akan verify", ko: "akan verify를 끝까지 통과시키세요" },
    desc: {
      en: "Name each app: without a name it checks only what is not committed yet. It reports each removed name, and it refuses some apps it used to pass.",
      ko: "앱 이름을 적어 하나씩 돌리세요. 이름이 없으면 아직 커밋하지 않은 것만 검사합니다. 사라진 이름을 하나씩 알려 주고, 전에는 통과시키던 앱도 거절합니다.",
    },
  },
  {
    title: { en: "On SQLite, let the search indexes finish", ko: "SQLite라면 검색 인덱스가 다 쓰일 때까지 두세요" },
    desc: {
      en: "The first start writes them anew behind the server. If the log says so, wait until it says that they are whole: until then a search finds only part of the rows, also on a 4.0.0 server that still runs beside it. Nothing else waits. If you take the update back before that, restart the 4.0.0 server, or its searches miss rows.",
      ko: "첫 시작 때 서버 뒤에서 검색 인덱스를 새로 씁니다. 로그에 그렇다고 나오면 다 썼다고 나올 때까지 기다리세요. 그때까지 검색은 행의 일부만 찾고, 옆에서 아직 돌고 있는 4.0.0 서버도 같습니다. 다른 동작은 기다리지 않습니다. 그 전에 업데이트를 되돌리면 4.0.0 서버를 다시 시작하세요. 그러지 않으면 그 서버의 검색에서 행이 빠집니다.",
    },
    href: upgradeHref,
  },
  {
    title: { en: "Finish on the database, once", ko: "데이터베이스를 한 번 정리하세요" },
    desc: {
      en: "When no server of 4.0.0 is left, run bun main.js ops migrate prune-indexes on the deployed server. On Postgres, a model that lost its only text fields under 4.0.0 and got them back needs one SQL statement for its search: once in the app's schema, and in each one if several apps share the database.",
      ko: "4.0.0 서버가 하나도 남지 않으면 배포한 서버에서 bun main.js ops migrate prune-indexes를 실행하세요. Postgres에서 4.0.0을 쓰는 동안 텍스트 필드를 모두 없앴다가 되돌린 모델이 있으면 검색을 위해 SQL 한 줄을 앱의 스키마에서 한 번 실행합니다. 여러 앱이 데이터베이스 하나를 함께 쓰면 스키마마다 실행합니다.",
    },
    href: upgradeHref,
  },
  {
    title: { en: "Build the phone and desktop apps again", ko: "폰 앱과 데스크톱 앱을 다시 빌드하세요" },
    desc: {
      en: "Corrections in the shell of an app come with the next store build or installer. A desktop app then no longer sends Bun's own crash report on macOS. On Windows it still does, unless BUN_ENABLE_CRASH_REPORTING=0 is set before it starts.",
      ko: "앱 셸의 수정은 다음 스토어 빌드나 설치 파일로 전달됩니다. 그때부터 데스크톱 앱은 macOS에서 Bun의 크래시 리포트를 보내지 않습니다. Windows에서는 시작하기 전에 BUN_ENABLE_CRASH_REPORTING=0을 설정하지 않으면 여전히 보냅니다.",
    },
  },
  {
    title: { en: "Look at your deploy scripts", ko: "배포 스크립트를 확인하세요" },
    desc: {
      en: "ops restore refuses in cluster mode without --db, and needs AKAN_DATABASE_MODE in a build with several database modes. With the Helm chart, a single server is away for a moment at each deploy.",
      ko: "ops restore는 cluster 모드에서 --db 없이 거절하고, 데이터베이스 모드가 여럿인 빌드에서는 AKAN_DATABASE_MODE가 필요합니다. Helm chart로 서버 한 대를 운영하면 배포할 때마다 잠깐 멈춥니다.",
    },
    href: "/cheatsheet/dev/backup",
  },
];

export default page()
  .config({ transition: "stack" })
  .head(({ lang }) => {
    const title =
      lang === "ko"
        ? "Akan.js 4.0.1: 말없이 틀리던 것들을 고쳤습니다 | Akan.js 블로그"
        : "Akan.js 4.0.1: less goes wrong in silence | Akan.js Blog";
    const description =
      lang === "ko"
        ? "Akan.js 4.0.1은 오래된 브라우저, 폼 저장, 데이터베이스 장애, 배포, 목록 속도를 고쳤고 앱의 동작도 바꿉니다. akan update 전과 후에 할 일을 정리했습니다."
        : "Akan.js 4.0.1 corrects older browsers, form saves, outages, deploys and slow lists, and changes what an app does. What to do before and after akan update.";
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
              <JellyKicker>Akan.js 4.0.1</JellyKicker>
            </div>
            <p className="mb-4 text-sm text-foreground/50">
              {l.trans({ en: "Release note", ko: "릴리즈 노트" })} · {l.trans(releaseDate)}
            </p>
            <h1 className="text-4xl leading-[1.08] font-black md:text-[3.25rem]">
              {l.trans({
                en: "Akan.js 4.0.1: less goes wrong in silence",
                ko: "Akan.js 4.0.1: 말없이 틀리던 것들을 고쳤습니다",
              })}
            </h1>
            <p className="mt-6 text-lg leading-8 text-foreground/70">
              {l.trans({
                en: "We went through the framework looking for places where something fails and nobody is told: a number saved as another number, a job lost at a deploy, a page that draws and then does nothing. 4.0.1 corrects them.",
                ko: "실패했는데 아무도 모르고 지나가는 곳을 찾아다녔습니다. 입력한 숫자가 다른 숫자로 저장되고, 배포하는 사이에 job이 사라지고, 화면은 그려졌는데 아무것도 되지 않는 경우입니다. 4.0.1은 이런 곳을 고쳤습니다.",
              })}
            </p>
            <p className="mt-4 text-lg leading-8 text-foreground/70">
              {l.trans({
                en: "It has a patch number and still changes what your app does, so read the list below before you update. If you check one thing in your own code, check its first line.",
                ko: "패치 버전이지만 앱의 동작이 바뀝니다. 업데이트하기 전에 아래 목록을 먼저 읽어 주세요. 직접 만든 코드에서 하나만 확인한다면 목록의 첫 줄입니다.",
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
                  href={`#v401-${change.id}`}
                  className={badgeRecipe(
                    undefined,
                    "border-foreground/10 bg-foreground/5 text-foreground/70 hover:text-primary",
                  )}
                >
                  {l.trans(change.nav)}
                </a>
              ))}
              <a
                href="#v401-upgrade"
                className={badgeRecipe(undefined, "border-primary/20 bg-primary/10 text-primary hover:bg-primary/15")}
              >
                {l.trans({ en: "Updating from 4.0.0", ko: "4.0.0에서 올릴 때" })}
              </a>
            </nav>
          </header>

          <Scroll className="mt-14">
            <Scroll.Slide id="v401-breaking" title={l.trans({ en: "Before you update", ko: "업데이트하기 전에" })}>
              <p className="text-sm font-bold tracking-[0.2em] text-primary uppercase">
                {l.trans({ en: "Before you update", ko: "업데이트하기 전에" })}
              </p>
              <h2 className="mt-3 text-3xl font-black">
                {l.trans({ en: "What changes, and what you do", ko: "무엇이 바뀌고, 무엇을 해야 하나" })}
              </h2>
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
                  en: "These are the ones most apps meet. The upgrade guide has all of them, each with what to write instead.",
                  ko: "대부분의 앱이 만날 항목만 골랐습니다. 전체 목록과 대신 쓸 코드는 업그레이드 가이드에 있습니다.",
                })}
              </p>
            </Scroll.Slide>

            <Scroll.Slide
              id="v401-features"
              title={l.trans({ en: "What got better", ko: "나아진 것" })}
              className="mt-20"
            >
              <p className="text-sm font-bold tracking-[0.2em] text-primary uppercase">
                {l.trans({ en: "What got better", ko: "나아진 것" })}
              </p>
              <h2 className="mt-3 text-3xl font-black">
                {l.trans({ en: "Six changes worth knowing", ko: "알아 둘 변경 여섯 가지" })}
              </h2>
            </Scroll.Slide>

            {changes.map((change, idx) => (
              <Scroll.Slide
                key={change.id}
                id={`v401-${change.id}`}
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
                    code={change.snippet.code}
                    showLineNumbers={false}
                  />
                ) : null}
                {change.links.length > 0 ? (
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
                ) : null}
              </Scroll.Slide>
            ))}

            <Scroll.Slide
              id="v401-team"
              title={l.trans({ en: "What else you will notice", ko: "그 밖에 느낄 변화" })}
              className="mt-20"
            >
              <p className="text-sm font-bold tracking-[0.2em] text-primary uppercase">
                {l.trans({ en: "Everyday work", ko: "매일의 작업" })}
              </p>
              <h2 className="mt-3 text-3xl font-black">
                {l.trans({ en: "What else you will notice", ko: "그 밖에 느낄 변화" })}
              </h2>
              <div className="mt-6 grid gap-3 md:grid-cols-2">
                {improvements.map((item) => (
                  <Link
                    key={item.title.en}
                    href={item.href}
                    className={panelRecipe(
                      { tone: "jelly", radius: "3xl", padding: "none" },
                      "group squish hover:tint-primary p-5 transition-shadow",
                    )}
                  >
                    <p className="font-bold group-hover:text-primary">{l.trans(item.title)}</p>
                    <p className="mt-2 text-sm leading-6 text-foreground/65">{l.trans(item.desc)}</p>
                  </Link>
                ))}
              </div>
            </Scroll.Slide>

            <Scroll.Slide id="v401-performance" title={l.trans({ en: "Performance", ko: "성능" })} className="mt-20">
              <p className="text-sm font-bold tracking-[0.2em] text-primary uppercase">
                {l.trans({ en: "Performance", ko: "성능" })}
              </p>
              <h2 className="mt-3 text-3xl font-black">{l.trans({ en: "The numbers", ko: "숫자로 보기" })}</h2>
              <p className="mt-4 leading-7 text-foreground/75">
                {l.trans({
                  en: "Each number comes from its own app or table, so do not add them up. Nobody has run one app on 4.0.0 and then on 4.0.1. If yours got slower or heavier, tell us.",
                  ko: "숫자는 저마다 다른 앱과 테이블에서 잰 값이니 더해서 읽지는 말아 주세요. 같은 앱 하나를 4.0.0과 4.0.1에서 차례로 돌려 비교하지는 못했습니다. 더 느려지거나 무거워졌다면 꼭 알려 주세요.",
                })}
              </p>
              <div className="mt-6 grid grid-cols-2 gap-3">
                {stats.map((stat) => (
                  <div key={stat.label.en} className="jelly-glass rounded-3xl p-5">
                    <p className="text-4xl font-black text-primary">{stat.value}</p>
                    <p className="mt-2 text-sm leading-6 font-semibold text-foreground/80">{l.trans(stat.label)}</p>
                    <p className="mt-1 font-mono text-xs text-foreground/45">{stat.detail}</p>
                  </div>
                ))}
              </div>
            </Scroll.Slide>

            <Scroll.Slide
              id="v401-upgrade"
              title={l.trans({ en: "Updating from 4.0.0", ko: "4.0.0에서 올릴 때" })}
              className="mt-16"
            >
              <h2 className="text-2xl font-black md:text-3xl">
                {l.trans({ en: "Updating from 4.0.0", ko: "4.0.0에서 올릴 때" })}
              </h2>
              <h3 className="mt-6 text-xl font-black">{l.trans({ en: "Before", ko: "먼저" })}</h3>
              {steps(beforeUpdate)}
              <h3 className="mt-10 text-xl font-black">{l.trans({ en: "The update", ko: "업데이트" })}</h3>
              <Code.Snippet className="mt-5 w-full" title="Terminal" code={upgradeCommands} showLineNumbers={false} />
              <p className="mt-4 leading-7 text-foreground/65">
                {l.trans({
                  en: "Leave out the two library lines if your workspace has no libs/util and libs/shared.",
                  ko: "워크스페이스에 libs/util과 libs/shared가 없다면 라이브러리 명령 두 줄은 빼세요.",
                })}
              </p>
              <h3 className="mt-10 text-xl font-black">{l.trans({ en: "After", ko: "그다음" })}</h3>
              {steps(afterUpdate)}
              <Link
                href={changelogUrl}
                target="_blank"
                className="mt-6 inline-flex items-center gap-2 font-semibold text-primary hover:underline"
              >
                {l.trans({ en: "Read the full changelog", ko: "전체 변경 로그 보기" })} <BsArrowRight />
              </Link>
            </Scroll.Slide>

            <Scroll.Slide id="v401-thanks" title={l.trans({ en: "Thank you", ko: "감사합니다" })} className="mt-16">
              <h2 className="text-2xl font-black md:text-3xl">{l.trans({ en: "Thank you", ko: "감사합니다" })}</h2>
              <p className="mt-4 leading-7 text-foreground/75">
                {l.trans({
                  en: "Thank you to everybody who reported a fault together with the steps to see it again. Several changes in this release began that way.",
                  ko: "재현 방법까지 적어 문제를 알려 주신 모든 분께 감사드립니다. 이번 변경 중 여럿이 그 제보에서 시작했습니다.",
                })}
              </p>
            </Scroll.Slide>
            <DocsToc />
          </Scroll>
        </article>
      </main>
    );
  });
