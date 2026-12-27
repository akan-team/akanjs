import { usePage } from "@apps/akan/client";
import { Code, DocsToc, JellyKicker } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";
import { badgeRecipe, Link } from "akanjs/ui";
import { BsArrowRight } from "react-icons/bs";

type Phrase = Record<"en" | "ko", string>;

interface Change {
  id: string;
  nav: Phrase;
  title: Phrase;
  lead: Phrase;
  body: Phrase[];
  snippet?: { title: string; code: string; language?: "typescript" | "tsx" };
  links: { href: string; label: Phrase }[];
}

interface Limit {
  title: Phrase;
  desc: Phrase;
}

const releaseDate: Phrase = { en: "Dec 28, 2026", ko: "2026년 12월 28일" };

const changelogUrl = "https://github.com/akan-team/akanjs/blob/main/pkgs/akanjs/CHANGELOG.md";
const issuesUrl = "https://github.com/akan-team/akanjs/issues";
const upgradeHref = "/docs/intro/upgrade#from-4-0-3";

const changes: Change[] = [
  {
    id: "lists",
    nav: { en: "Lists on SQLite", ko: "SQLite의 목록" },
    title: { en: "Lists that ask for an empty field get quick", ko: "빈 필드로 거르는 목록이 빨라집니다" },
    lead: {
      en: "A page of 20 out of 40,000 rows took 12 ms on SQLite. Now it takes 0.04.",
      ko: "SQLite에서 40,000행 가운데 20개를 읽는 데 12ms 걸리던 목록이 이제 0.04ms 걸립니다.",
    },
    body: [
      {
        en: "Many apps have such a list: the messages of one room that answer no other, or one person's tasks that are not done. It asks for one value and for an empty field, and nearly every row leaves that field empty. SQLite took the empty field for the rare one and went through most of the table. Now the server counts the empty rows, and SQLite goes by the value. Counts, sums and updates do too.",
        ko: "이런 목록은 많은 앱에 있습니다. 한 방에서 답글이 아닌 메시지나, 한 사람의 할 일 중 끝나지 않은 것이 그렇습니다. 값 하나와 빈 필드를 함께 찾는데, 그 필드는 거의 모든 행에서 비어 있습니다. SQLite는 빈 행이 드물다고 보고 테이블 대부분을 읽었습니다. 이제 서버가 빈 행을 세어 두고, SQLite는 값으로 찾습니다. 개수와 합계, 수정도 마찬가지입니다.",
      },
      {
        en: "In the tests of one application with 86 models, the reads by all its declared filters took 25.4 seconds together with 4.0.3, and 17.0 with a release candidate of 4.0.4. They found the same rows.",
        ko: "모델이 86개인 앱의 테스트에서 선언한 필터를 모두 써서 읽어 봤습니다. 모두 더해 4.0.3에서는 25.4초, 4.0.4의 출시 전 버전(rc)에서는 17.0초가 걸렸고, 찾은 행은 같았습니다.",
      },
      {
        en: "The field of the value needs an index, room in the line below. Without one such a list stays as slow as it was, and the QueryPlan warning of local dev names the index to add.",
        ko: "단, 값을 찾는 필드에 인덱스가 있어야 합니다. 아래 줄에서는 room입니다. 없으면 전과 똑같이 느리고, 로컬 개발에서 QueryPlan 경고가 추가할 인덱스를 알려 줍니다.",
      },
      {
        en: "A queue is such a list as well: the jobs whose sentAt is still empty are many at first and few in the end. The server looks every minute whether what it counted still holds. For an index that holds only some rows it now reads that index to count, and no longer the whole table.",
        ko: "대기열도 이런 목록입니다. sentAt이 비어 있는 일은 처음에 많다가 끝날 때쯤 얼마 남지 않습니다. 그래서 서버가 세어 둔 값이 아직 맞는지 1분마다 확인합니다. 일부 행만 담은 인덱스를 셀 때는 이제 테이블 전체가 아니라 그 인덱스만 읽습니다.",
      },
      {
        en: "In the multiple mode several servers read one SQLite file, and what one of them counted now reaches the others within a minute. After an import or a migration they went on reading such lists the slow way until somebody started them again. On Postgres these lists were quick already.",
        ko: "multiple 모드에서는 여러 서버가 SQLite 파일 하나를 읽습니다. 이제 한 서버가 센 값을 다른 서버도 1분 안에 받아 씁니다. 전에는 데이터를 들여오거나 마이그레이션한 뒤 다시 시작할 때까지 다른 서버의 목록이 느렸습니다. Postgres에서는 원래 빨랐습니다.",
      },
    ],
    snippet: {
      title: "message.document.ts",
      language: "typescript",
      code: `q.all({ room: roomId }, q.empty("parent"))`,
    },
    links: [
      { href: "/cheatsheet/performance/query#sql", label: { en: "How a list is read", ko: "목록을 읽는 방법" } },
      { href: "/docs/arch/infra#database-mode", label: { en: "Database modes", ko: "데이터베이스 모드" } },
    ],
  },
  {
    id: "forms",
    nav: { en: "Forms", ko: "폼" },
    title: { en: "A form opened today shows today's date", ko: "오늘 연 폼에는 오늘 날짜가 나옵니다" },
    lead: {
      en: "A default that a function gives is made anew as the form opens.",
      ko: "함수로 준 기본값을 폼을 열 때 새로 계산합니다.",
    },
    body: [
      {
        en: "A field can start at the present time or at an id of its own, with default: () => dayjs(). For a date that ran once, as the page was loaded, so in a tab left open overnight today's form showed yesterday's. Other values were made anew by Model.New and Load.Edit, but not by new<Model>() or for the blank form after a save: two records made there could carry the same id. Now all of them ask again.",
        ko: "필드의 기본값으로 default: () => dayjs()처럼 지금 시각이나 새로 만든 id를 줄 수 있습니다. 날짜는 페이지를 불러올 때 한 번만 정해져서, 밤새 열어 둔 탭에서 오늘 연 폼에 어제 날짜가 나왔습니다. 다른 값은 Model.New와 Load.Edit에서는 새로 만들었지만 new<Model>()이나 저장한 뒤의 빈 폼에서는 그러지 않아서, 두 기록이 같은 id를 갖기도 했습니다. 이제 모두 다시 실행합니다.",
      },
      {
        en: "A starting value your app gave itself stays as you gave it.",
        ko: "앱에서 직접 정한 시작 값은 그대로 둡니다.",
      },
    ],
    links: [
      { href: "/references/akanjs/constant#getDefault", label: { en: "Default values", ko: "기본값" } },
      { href: "/conventions/module/store#standard-api", label: { en: "Opening a form", ko: "폼 열기" } },
    ],
  },
  {
    id: "now",
    nav: { en: "The present time", ko: "지금 시각" },
    title: { en: "A calendar marks today, not yesterday", ko: "달력이 어제가 아니라 오늘을 표시합니다" },
    lead: {
      en: "useNow gives a component the time to draw by.",
      ko: "컴포넌트가 쓸 지금 시각을 useNow로 받습니다.",
    },
    body: [
      {
        en: "The server draws a page at one moment, and the browser takes it over at another: after midnight, or a day later out of a cache. A component that read the clock itself then disagreed with the server. The mark for today could stay on yesterday, and nothing said so. useNow answers the server's moment until the browser has taken over, and the browser's clock from then on.",
        ko: "서버가 페이지를 그린 뒤 브라우저가 이어받기까지 자정이 지나거나, 캐시에 있던 하루 전 페이지가 나오기도 합니다. 컴포넌트가 시계를 직접 읽으면 이때 서버와 결과가 달라집니다. 오늘 표시가 어제에 남아도 아무 경고가 없었습니다. useNow는 브라우저가 이어받을 때까지 서버가 그린 시각을, 그 뒤에는 브라우저의 시각을 줍니다.",
      },
      {
        en: "It changes at midnight, or as often as you say: every minute for opening hours, every second for a countdown. It settles the moment, not the time zone. If one zone is right for everybody, set i18n.timeZone.",
        ko: "자정에 바뀌고, 더 자주 바뀌게 할 수도 있습니다. 영업시간이면 1분마다, 카운트다운이면 1초마다로 정합니다. 맞춰 주는 것은 시각이지 시간대가 아닙니다. 모두에게 한 시간대가 맞으면 i18n.timeZone을 정하세요.",
      },
    ],
    snippet: {
      title: "OpeningHours.tsx",
      language: "tsx",
      code: `const now = useNow({ every: 60_000 });
return <p>{now.hour() < 18 ? "Open until 18:00" : "Closed"}</p>;`,
    },
    links: [
      { href: "/references/akanjs/webkit#useNow", label: { en: "useNow", ko: "useNow" } },
      { href: "/conventions/applib/config#i18n", label: { en: "One time zone", ko: "시간대 하나로" } },
    ],
  },
  {
    id: "late",
    nav: { en: "Late parts", ko: "늦게 오는 부분" },
    title: { en: "What the server drew stays", ko: "서버가 그린 화면이 그대로 남습니다" },
    lead: {
      en: "A part whose code comes later no longer blinks, and keeps what was typed into it.",
      ko: "코드가 늦게 오는 부분이 깜빡이지 않고, 그사이 입력한 글도 남습니다.",
    },
    body: [
      {
        en: "With lazy(…, { suspense: true }) the server draws a part, and its code follows. If the page around it changed meanwhile, the loading content came up for a moment as the code arrived, and what a visitor had typed was gone. Now both stay until the code has taken over.",
        ko: "lazy(…, { suspense: true })를 쓰면 서버가 그 부분을 먼저 그리고 코드는 나중에 옵니다. 그사이 페이지의 다른 곳이 바뀌면, 코드가 도착할 때 로딩 화면이 잠깐 나오고 방문자가 입력한 글이 사라졌습니다. 이제 코드가 이어받을 때까지 둘 다 남습니다.",
      },
      {
        en: "A page could also change before the browser had taken all of it over, as after a reload on a busy machine: somebody pressed a button early, or the query in the address changed. React then drew a part of the page twice, and a window opened by that press, or what your app had put into a place with Portal, could vanish. This happens in fewer cases now; those that are left stand below.",
        ko: "브라우저가 페이지를 다 이어받기 전에 페이지가 바뀌기도 합니다. 바쁜 기기에서 새로고침하자마자 버튼을 누르거나 주소의 쿼리가 바뀔 때입니다. 그러면 React가 페이지 일부를 두 번 그렸고, 방금 연 창이나 앱이 Portal로 넣은 내용이 사라지기도 했습니다. 이제 이런 일이 줄었고, 남은 경우는 아래에 적었습니다.",
      },
    ],
    links: [{ href: "/references/akanjs/webkit#lazy", label: { en: "lazy", ko: "lazy" } }],
  },
  {
    id: "styles",
    nav: { en: "Missing styles", ko: "빠지던 스타일" },
    title: { en: "md: and hover: styles no longer go missing", ko: "md:와 hover: 스타일이 빠지지 않습니다" },
    lead: {
      en: "One selector in the code could take them out of the stylesheet, and the theme with them.",
      ko: "코드에 있는 선택자 하나 때문에 테마까지 빠지던 문제를 고쳤습니다.",
    },
    body: [
      {
        en: "Akan.js reads the files your app draws from to find class names. It took a selector of two attributes, one with a colon in its value, for a class too, and the rule made of it broke the stylesheet. What stood after it was gone, in dev and in the build: every md:, hover:, dark: and print: rule, and the colors, fonts and animations of the theme. They come back with the update. You have nothing to change.",
        ko: "Akan.js는 앱이 쓰는 파일을 읽어 클래스 이름을 찾습니다. 그런데 속성 두 개를 이어 쓰고 값에 콜론이 든 선택자도 클래스로 잘못 읽었습니다. 그렇게 만든 규칙이 스타일시트를 망가뜨려서 그 뒤에 있던 것이 모두 빠졌습니다. md:, hover:, dark:, print: 규칙은 물론 테마의 색과 글꼴, 애니메이션까지입니다. 개발할 때도, 빌드한 앱에서도 그랬습니다. 이렇게 빠진 스타일은 업데이트하면 돌아옵니다. 코드는 고칠 것이 없습니다.",
      },
    ],
    snippet: {
      title: "Room.tsx",
      language: "typescript",
      code: `document.querySelector('[hidden][data-id="room:1"]');`,
    },
    links: [{ href: "/docs/arch/css", label: { en: "How styling works", ko: "스타일을 만드는 방법" } }],
  },
  {
    id: "linter",
    nav: { en: "The linter", ko: "린터" },
    title: { en: "The linter finds a clock that stands still", ko: "멈춰 있는 시계를 린터가 찾아 줍니다" },
    lead: {
      en: "It warns of a store that reads the time in its first state.",
      ko: "store의 첫 상태에서 시각을 읽으면 경고합니다.",
    },
    body: [
      {
        en: 'A server makes that state once. With from: dayjs().subtract(7, "day") in it, every visitor saw the week before the day the server was started. bun lint and akan verify name such a line now, and one that reads a random value. It is a warning and fails nothing. Start with null, and read the clock in an action, an effect or the component that shows it.',
        ko: '서버는 첫 상태를 한 번만 만듭니다. from: dayjs().subtract(7, "day")라고 쓰면 모든 방문자에게 서버를 시작한 날의 지난 일주일이 나왔습니다. 이제 bun lint와 akan verify가 이런 줄을 알려 주고, 임의의 값을 읽는 줄도 알려 줍니다. 경고라서 검사가 실패하지는 않습니다. null로 시작하고, 시각은 액션이나 effect, 그 값을 보여 주는 컴포넌트에서 읽으세요.',
      },
    ],
    links: [
      { href: "/conventions/module/store#practical-rules", label: { en: "Rules for a store", ko: "store의 규칙" } },
      { href: "/conventions/workspace/lint", label: { en: "Every lint rule", ko: "린트 규칙 전체" } },
    ],
  },
];

const limits: Limit[] = [
  {
    title: { en: "A queue can be slow for a minute.", ko: "대기열이 1분까지 느릴 수 있습니다." },
    desc: {
      en: "Right after most of its rows were filled, a list of the few still waiting reads more than it needs until the next look. In a trial that was 23 ms for a value that 25,000 rows share.",
      ko: "대부분의 행을 막 채운 뒤에는, 다음에 확인할 때까지 남은 몇 행을 찾는 목록이 필요한 것보다 많이 읽습니다. 25,000행이 같은 값을 가진 시험에서 23ms 걸렸습니다.",
    },
  },
  {
    title: { en: "The first count comes a minute after the start.", ko: "처음 세는 것은 시작하고 1분 뒤입니다." },
    desc: {
      en: "After the update a server opens its SQLite file as fast as before and reads lists as 4.0.3 did. A minute later it counts the tables, in short reads that let requests through.",
      ko: "업데이트한 서버는 SQLite 파일을 전처럼 빠르게 열고, 목록도 4.0.3처럼 읽습니다. 1분 뒤에 테이블을 세며, 짧게 나눠 읽어서 요청을 막지 않습니다.",
    },
  },
  {
    title: { en: "One value with far more rows than the rest.", ko: "한 값에만 행이 아주 많을 때." },
    desc: {
      en: "A list of the one very busy room can take longer than in 4.0.3. Of 520,000 reads we compared, 37 took clearly more work, nearly all of them of this kind.",
      ko: "유난히 붐비는 방 하나의 목록은 4.0.3보다 오래 걸릴 수 있습니다. 읽기 520,000개를 비교했더니 37개가 눈에 띄게 더 읽었고, 거의 모두 이런 경우였습니다.",
    },
  },
  {
    title: { en: "A part beside useNow.", ko: "useNow 옆에서 늦게 오는 부분." },
    desc: {
      en: "It keeps the server's HTML for five seconds. If it is still not there by then, it shows its loading content, because the right time counts more.",
      ko: "서버가 그린 화면을 5초 동안 남겨 둡니다. 그때까지 오지 않으면 로딩 화면이 나옵니다. 맞는 시각을 보여 주는 쪽이 더 중요하기 때문입니다.",
    },
  },
  {
    title: { en: "A part can still be drawn twice.", ko: "아직 두 번 그려지는 부분이 있습니다." },
    desc: {
      en: "React's error #418 still comes when Portal fills a part whose code takes longer than about five seconds, and when your app calls createPortal into a part that comes late. For the second, use Portal, or draw once the element's ref is called. What Portal puts into a late part can appear up to a second after it.",
      ko: "코드가 5초 넘게 걸리는 부분을 Portal로 채울 때와, 늦게 오는 부분에 앱이 createPortal로 직접 그릴 때는 React의 #418 오류가 아직 납니다. 뒤의 경우에는 Portal을 쓰거나, 그 요소의 ref가 불린 뒤에 그리세요. Portal로 늦게 오는 부분에 넣은 내용은 그 부분보다 1초까지 늦게 보일 수 있습니다.",
    },
  },
  {
    title: { en: "An id can still repeat.", ko: "id가 아직 겹칠 수 있습니다." },
    desc: {
      en: "After you save a page that was opened with values of its own, the next blank form repeats what a default function gave.",
      ko: "값을 채워서 연 페이지를 저장하면, 다음에 나오는 빈 폼에서는 default 함수가 준 값이 되풀이됩니다.",
    },
  },
  {
    title: { en: "A large file that is not in memory.", ko: "메모리에 올라와 있지 않은 큰 파일." },
    desc: {
      en: "We tried a release candidate on an SQLite file of 2.2 GB and a slow disk. It started as fast as 4.0.3. While it counted, the slowest page took 0.67 to 0.80 seconds instead of 0.20 to 0.31. We have mended the cause since, but not tried the mended count on such a file.",
      ko: "느린 디스크에 있는 2.2GB SQLite 파일로 출시 전 버전(rc)을 시험했습니다. 시작은 4.0.3만큼 빨랐습니다. 테이블을 세는 동안에는 가장 느린 페이지가 0.20~0.31초가 아니라 0.67~0.80초 걸렸습니다. 원인은 그 뒤에 고쳤지만, 고친 것을 이런 파일에서 다시 재 보지는 못했습니다.",
    },
  },
];

const upgradeCommands = `akan update
akan agent install
git add -A && git commit -m "chore: akan 4.0.4"
akan verify <app>`;

export default page()
  .config({ transition: "stack" })
  .head(({ lang }) => {
    const title =
      lang === "ko"
        ? "Akan.js 4.0.4: 느리던 목록이 빨라지고, 날짜가 어제에 머물지 않습니다 | Akan.js 블로그"
        : "Akan.js 4.0.4: quicker lists, and a date that is today's | Akan.js Blog";
    const description =
      lang === "ko"
        ? "Akan.js 4.0.4에서는 빈 필드로 거르는 SQLite 목록이 빨라지고, 오늘 연 폼에 오늘 날짜가 나옵니다. 코드는 고칠 것이 없습니다. 달라진 것과 아직 남은 것을 정리했습니다."
        : "With Akan.js 4.0.4 SQLite lists that ask for an empty field get quick, and a form opened today shows today's date. Nothing in your code has to change. What is new, and what is left.";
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
      <main className="min-h-screen break-keep text-foreground">
        <article className="mx-auto max-w-3xl px-6 py-10 lg:px-8">
          <header>
            <div className="mb-10 flex items-end justify-between gap-4">
              <JellyKicker>Akan.js 4.0.4</JellyKicker>
            </div>
            <p className="mb-4 text-sm text-foreground/50">
              {l.trans({ en: "Release note", ko: "릴리즈 노트" })} · {l.trans(releaseDate)}
            </p>
            <h1 className="text-4xl leading-[1.08] font-black md:text-[3.25rem]">
              {l.trans({
                en: "Akan.js 4.0.4: quicker lists, and a date that is today's",
                ko: "Akan.js 4.0.4: 느리던 목록이 빨라지고, 날짜가 어제에 머물지 않습니다",
              })}
            </h1>
            <p className="mt-6 text-lg leading-8 text-foreground/70">
              {l.trans({
                en: "Akan.js is a TypeScript framework: one code base becomes your web app, your phone and desktop apps, and the server behind them. 4.0.4 is a small patch. Some lists on SQLite went through most of a table and no longer do, and what your app says about today is right, also in a tab left open overnight.",
                ko: "Akan.js는 코드 하나로 웹, 폰 앱, 데스크톱 앱과 그 뒤의 서버까지 만드는 TypeScript 프레임워크입니다. 4.0.4는 작은 패치입니다. 테이블 대부분을 읽던 SQLite 목록이 필요한 행만 읽고, 밤새 열어 둔 탭에서도 앱이 오늘 날짜를 맞게 보여 줍니다.",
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
                href="#v404-limits"
                className="inline-flex items-center gap-2 font-semibold text-primary hover:underline"
              >
                {l.trans({ en: "What is left", ko: "아직 남은 것" })} <BsArrowRight />
              </a>
            </p>
            <nav className="mt-6 flex flex-wrap gap-2">
              {changes.map((change) => (
                <a
                  key={change.id}
                  href={`#v404-${change.id}`}
                  className={badgeRecipe(
                    undefined,
                    "border-foreground/10 bg-foreground/5 text-foreground/70 hover:text-primary",
                  )}
                >
                  {l.trans(change.nav)}
                </a>
              ))}
              <a
                href="#v404-upgrade"
                className={badgeRecipe(undefined, "border-primary/20 bg-primary/10 text-primary hover:bg-primary/15")}
              >
                {l.trans({ en: "Updating from 4.0.3", ko: "4.0.3에서 올릴 때" })}
              </a>
            </nav>
          </header>

          <Scroll className="mt-14">
            {changes.map((change, idx) => (
              <Scroll.Slide
                key={change.id}
                id={`v404-${change.id}`}
                title={l.trans(change.nav)}
                className={idx === 0 ? undefined : "mt-16"}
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

            <Scroll.Slide
              id="v404-limits"
              title={l.trans({ en: "What is left", ko: "아직 남은 것" })}
              className="mt-20"
            >
              <h2 className="text-3xl font-black">{l.trans({ en: "What is left", ko: "아직 남은 것" })}</h2>
              <ul className="mt-4 list-disc space-y-2 pl-5 leading-7 text-foreground/70 marker:text-primary">
                {limits.map((item) => (
                  <li key={item.title.en}>
                    <strong className="text-foreground">{l.trans(item.title)}</strong> {l.trans(item.desc)}
                  </li>
                ))}
              </ul>
            </Scroll.Slide>

            <Scroll.Slide
              id="v404-upgrade"
              title={l.trans({ en: "Updating from 4.0.3", ko: "4.0.3에서 올릴 때" })}
              className="mt-20"
            >
              <h2 className="text-3xl font-black">{l.trans({ en: "Updating from 4.0.3", ko: "4.0.3에서 올릴 때" })}</h2>
              <p className="mt-4 leading-7 text-foreground/75">
                {l.trans({
                  en: "Nothing in your code has to change, and libs/util and libs/shared are those of 4.0.3: the commands that akan update names for them only write down the new version. Both versions can run over one database, and the guide says how to go back. Installed phone apps take it as a web update.",
                  ko: "코드는 고칠 것이 없고, libs/util과 libs/shared도 4.0.3 그대로입니다. akan update가 알려 주는 라이브러리 명령은 적힌 버전만 바꿉니다. 두 버전의 서버가 데이터베이스를 함께 써도 되고, 되돌리는 방법은 가이드에 있습니다. 이미 설치된 폰 앱은 웹 업데이트로 받습니다.",
                })}
              </p>
              <Code.Snippet
                className="mt-5 w-full"
                title="Terminal"
                language="bash"
                code={upgradeCommands}
                showLineNumbers={false}
              />
              <p className="mt-4 leading-7 text-foreground/75">
                {l.trans({
                  en: "Coming from 4.0.2 or older? Follow the guide's list for each version on the way.",
                  ko: "4.0.2나 그 이전 버전이라면 가이드에서 그사이 버전의 목록도 차례로 확인하세요.",
                })}
              </p>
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
