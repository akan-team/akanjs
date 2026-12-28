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

interface Point {
  title: Phrase;
  desc: Phrase;
}

const releaseDate: Phrase = { en: "Dec 29, 2026", ko: "2026년 12월 29일" };

const changelogUrl = "https://github.com/akan-team/akanjs/blob/main/pkgs/akanjs/CHANGELOG.md";
const issuesUrl = "https://github.com/akan-team/akanjs/issues";
const upgradeHref = "/docs/intro/upgrade#from-4-0-4";

const changes: Change[] = [
  {
    id: "live",
    nav: { en: "Live lists", ko: "실시간 목록" },
    title: { en: "Live lists come back by themselves", ko: "멈췄던 실시간 목록이 알아서 다시 이어집니다" },
    lead: {
      en: "After a renewed token, and after a server error.",
      ko: "토큰을 갱신한 뒤에도, 서버에 오류가 난 뒤에도 그렇습니다.",
    },
    body: [
      {
        en: "An app that holds its token in memory, such as a native app, can wake after the token has ended. The server then refused its live lists, and a new token given with setJwt did not bring them back: they stood still until the connection next dropped. Now the app asks for them again as soon as it has the new token, and gets what it missed. The same holds for a session in a cookie that another tab renews.",
        ko: "네이티브 앱처럼 토큰을 메모리에 두는 앱은 토큰이 만료된 뒤에야 깨어날 때가 있습니다. 그러면 서버가 실시간 목록의 구독을 거절했고, setJwt로 새 토큰을 넣어도 소켓이 다음에 끊길 때까지 목록이 멈춰 있었습니다. 이제는 새 토큰을 넣으면 바로 다시 구독하고, 그사이 놓친 내용도 받아 옵니다. 쿠키에 담긴 세션을 다른 탭에서 갱신했을 때도 마찬가지입니다.",
      },
      {
        en: "A server error ended the same way. If the database was away for a second just as a page subscribed, the list kept the rows it had and heard nothing new. Now the page asks again after 1, 2, 4 and up to 60 seconds, until the server accepts it, and then reads what was written in between.",
        ko: "서버에 오류가 났을 때도 그랬습니다. 페이지가 구독하는 순간에 데이터베이스가 잠깐 응답하지 않으면, 목록에는 이미 있던 행만 남고 새로 저장된 것은 나타나지 않았습니다. 이제는 서버가 받아 줄 때까지 1초, 2초, 4초, 길게는 60초 간격으로 다시 구독하고, 그동안 저장된 것까지 읽어 옵니다.",
      },
      {
        en: "A pubsub room of your own comes back in the same way, and its onResync runs.",
        ko: "직접 만든 pubsub room도 똑같이 다시 이어지고, 이때 onResync가 실행됩니다.",
      },
    ],
    links: [
      { href: "/cheatsheet/performance/realtime", label: { en: "Realtime", ko: "실시간" } },
      { href: "/cheatsheet/general/session#renew", label: { en: "Keeping a session alive", ko: "세션 유지하기" } },
    ],
  },
  {
    id: "rooms",
    nav: { en: "Rooms", ko: "room" },
    title: { en: "A live room is looked at again by its query too", ko: "실시간 room은 쿼리까지 다시 확인합니다" },
    lead: {
      en: "When an open socket presents another token, or your app calls recheckRooms.",
      ko: "열려 있는 소켓의 토큰이 바뀌거나, 앱이 recheckRooms를 부를 때입니다.",
    },
    body: [
      {
        en: "The server runs the slice's guards and its .with() arguments and, where those differ or recheckRooms asked for it, the slice's function. A room whose query is another by now is joined anew by its page, which reads the list again. So is a room that takes longer than ten seconds to look at.",
        ko: "서버는 slice의 가드와 .with() 인자를 다시 실행합니다. 인자가 달라졌거나 recheckRooms를 불렀다면 slice의 함수도 다시 실행합니다. 쿼리가 전과 달라졌으면 페이지가 room에 새로 들어가 목록을 다시 읽습니다. room 하나를 확인하는 데 10초가 넘게 걸렸을 때도 새로 들어갑니다.",
      },
      {
        en: "The function of a live slice can therefore run more than once for one subscribe. Let it read and decide, and write nothing. A query that holds the present time is another one each time it is built.",
        ko: "그래서 live slice의 함수는 구독 한 번에 여러 번 실행될 수 있습니다. 이 함수에서는 읽고 판단하기만 하고, 아무것도 저장하지 마세요. 쿼리에 지금 시각이 들어 있으면 만들 때마다 다른 쿼리가 됩니다.",
      },
    ],
    links: [
      { href: "/cheatsheet/performance/realtime#room", label: { en: "Designing rooms", ko: "room 설계" } },
      { href: "/cheatsheet/general/session#revoke", label: { en: "Taking a right away", ko: "권한을 거둘 때" } },
    ],
  },
  {
    id: "sqlite",
    nav: { en: "SQLite", ko: "SQLite" },
    title: { en: "Lists that ask for an empty field read fewer rows", ko: "빈 필드로 거르는 목록이 행을 덜 읽습니다" },
    lead: {
      en: "SQLite no longer goes through every row without a value to find a few.",
      ko: "SQLite가 몇 행을 찾으려고 값이 빈 행을 전부 읽던 문제를 고쳤습니다.",
    },
    body: [
      {
        en: "Take the messages of one room that answer no other message, as below, with an index on each of the two fields. Most messages have no parent, and SQLite cannot tell. It read every message without one, of all rooms, to find the few of that room. Now the server looks first how many rows the room has, and reads by the room where they are few. Your filter stays as it is.",
        ko: "아래처럼 채팅방 하나에서 답글이 아닌 메시지만 찾는다고 해 보겠습니다. 두 필드에는 모두 인덱스가 있습니다. 메시지는 대부분 parent가 비어 있지만 SQLite는 그 사실을 모릅니다. 그래서 그 방의 메시지 몇 개를 찾으려고 모든 방에서 parent가 빈 메시지를 다 읽었습니다. 이제는 서버가 그 방의 메시지가 몇 개인지 먼저 확인하고, 적으면 그 방의 것만 읽습니다. 필터는 고치지 않아도 됩니다.",
      },
      {
        en: "A count, a sum or a list of every match is read this way up to 500 rows of the value, and a page up to 200. A page in order of createdAt or updatedAt is read so for a larger value too, where the index gives that order. Every other read stays as it was, on Postgres too.",
        ko: "개수나 합계를 구하거나 조건에 맞는 행을 모두 읽을 때는 그 값을 가진 행이 500개 이하이면, 페이지로 나눠 읽을 때는 200개 이하이면 이렇게 읽습니다. createdAt이나 updatedAt 순서로 나눠 읽는 페이지는 인덱스가 그 순서로 되어 있으면 행이 더 많아도 됩니다. 그 밖의 읽기와 Postgres는 전과 같습니다.",
      },
    ],
    snippet: {
      title: "message.document.ts",
      language: "typescript",
      code: `topLevelInRoom: filter()
  .arg("room", ID)
  .query((room, q) =>
    q.all({ room }, q.empty("parent"))
  ),`,
    },
    links: [
      { href: "/cheatsheet/performance/query#basic", label: { en: "Writing a filter", ko: "필터 쓰기" } },
      { href: "/conventions/module/document#schema-hooks", label: { en: "Indexes", ko: "인덱스" } },
    ],
  },
  {
    id: "pages",
    nav: { en: "Lighter pages", ko: "가벼운 페이지" },
    title: {
      en: "Every page a server draws loads less JavaScript",
      ko: "서버가 그리는 페이지가 JavaScript를 덜 받습니다",
    },
    lead: {
      en: "4.3 to 6.5 kB less, compressed.",
      ko: "압축한 크기로 4.3~6.5kB 줄었습니다.",
    },
    body: [
      {
        en: "A page loaded some of the framework's own files twice, and code that only a server or the app shell runs. Both are gone. The plainest page of the minimal app in our repository goes from 234.4 to 229.3 kB. Your app's own code stays as it is.",
        ko: "그동안 페이지는 프레임워크의 파일 일부를 두 번 받았고, 서버나 앱 셸에서만 실행하는 코드까지 받았습니다. 이제 둘 다 받지 않습니다. 저희 저장소의 minimal 앱에서 가장 단순한 페이지는 234.4kB에서 229.3kB로 줄었습니다. 앱에서 작성한 코드의 크기는 그대로입니다.",
      },
    ],
    links: [{ href: "/docs/arch/frontend", label: { en: "How a page is drawn", ko: "페이지를 그리는 방법" } }],
  },
];

const fixes: Point[] = [
  {
    title: { en: "Signed out, and sent on.", ko: "세션이 끝나면 로그인 페이지로 갑니다." },
    desc: {
      en: "In a client-rendered app, router.refresh() could come while a page was being opened. A visitor whose session had ended then stayed on a page that said it had failed. Now they reach the sign-in page.",
      ko: "클라이언트 렌더링 앱에서 페이지를 여는 중에 router.refresh()가 실행되면, 세션이 끝난 방문자가 불러오지 못했다는 화면에 그대로 남았습니다. 이제 로그인 페이지로 이동합니다.",
    },
  },
  {
    title: { en: "Scripts are found during a deploy.", ko: "배포하는 동안에도 스크립트를 찾습니다." },
    desc: {
      en: "While two versions ran side by side, a page of the new one could get a 404 for its scripts in its first second. It loaded again, or stayed without them. A server now looks for such a file anew after the request.",
      ko: "두 버전이 함께 도는 동안, 새 버전의 페이지가 첫 1초 사이에 스크립트를 요청하면 404가 돌아오기도 했습니다. 그러면 페이지가 새로고침되거나 스크립트 없이 남았습니다. 이제 서버는 요청을 받은 뒤에 파일을 다시 찾아봅니다.",
    },
  },
  {
    title: { en: "A notice in the page's language.", ko: "안내 문구도 페이지의 언어로 나옵니다." },
    desc: {
      en: "“This page could not be loaded” and its button “Try again” were in English on every page. They now come in the language of the page.",
      ko: "“이 화면을 불러오지 못했습니다”라는 안내와 “다시 시도” 버튼이 어느 페이지에서나 영어로 나왔습니다. 이제 페이지의 언어를 따릅니다.",
    },
  },
  {
    title: { en: "The gateway and MCP Apps speak Korean too.", ko: "게이트웨이와 MCP App도 한국어로 안내합니다." },
    desc: {
      en: "Pages such as “The server is busy” come in English or Korean, by the address, the language the visitor chose or the browser's. What an MCP App shows in place of a screen follows the language of the AI client.",
      ko: "“서버가 혼잡합니다” 같은 게이트웨이 페이지가 한국어나 영어로 나옵니다. 언어는 주소, 방문자가 고른 언어, 브라우저 설정 순으로 정합니다. MCP App이 화면 대신 보여 주는 안내는 AI 클라이언트의 언어를 따릅니다.",
    },
  },
];

const limits: Point[] = [
  {
    title: { en: "A room that a guard refuses.", ko: "가드가 거절한 room." },
    desc: {
      en: "It is not asked for again by itself, only with a new token or on a new connection.",
      ko: "저절로 다시 구독하지는 않습니다. 새 토큰을 넣거나 소켓이 새로 연결될 때 다시 구독합니다.",
    },
  },
  {
    title: { en: "A room of more than 500 rows.", ko: "행이 500개를 넘는 방." },
    desc: {
      en: "On SQLite, counting its messages without a parent takes as long as before. So does a filter with q.raw.",
      ko: "SQLite에서 이런 방의 parent 없는 메시지를 세는 데는 전과 똑같이 시간이 걸립니다. q.raw를 쓴 필터도 마찬가지입니다.",
    },
  },
  {
    title: { en: "The deploy of 4.0.5 itself.", ko: "4.0.5를 배포할 때." },
    desc: {
      en: "Servers of 4.0.4 can still answer a 404 for a script of the new version. That is mended from the next deploy on.",
      ko: "4.0.4 서버는 새 버전의 스크립트에 아직 404로 답할 수 있습니다. 다음 배포부터는 이 문제가 없습니다.",
    },
  },
];

const upgradeCommands = `akan update
akan agent install
git add -A && git commit -m "chore: akan 4.0.5"
akan verify <app>`;

export default page()
  .config({ transition: "stack" })
  .head(({ lang }) => {
    const title =
      lang === "ko"
        ? "Akan.js 4.0.5: 실시간 목록이 알아서 다시 이어지고, 페이지가 가벼워집니다 | Akan.js 블로그"
        : "Akan.js 4.0.5: live lists come back by themselves, and pages load less | Akan.js Blog";
    const description =
      lang === "ko"
        ? "Akan.js 4.0.5에서는 토큰을 갱신하거나 서버에 오류가 난 뒤에 멈췄던 실시간 목록이 알아서 다시 이어집니다. 서버가 그리는 페이지는 JavaScript를 덜 받습니다. 코드는 고칠 것이 없습니다. 달라진 것과 아직 남은 것을 정리했습니다."
        : "With Akan.js 4.0.5 a live list comes back by itself after a renewed token or a server error, and every page a server draws loads less JavaScript. Nothing in your code has to change. What is new, and what is left.";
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
              <JellyKicker>Akan.js 4.0.5</JellyKicker>
            </div>
            <p className="mb-4 text-sm text-foreground/50">
              {l.trans({ en: "Release note", ko: "릴리즈 노트" })} · {l.trans(releaseDate)}
            </p>
            <h1 className="text-4xl leading-[1.08] font-black md:text-[3.25rem]">
              {l.trans({
                en: "Akan.js 4.0.5: live lists come back by themselves, and pages load less",
                ko: "Akan.js 4.0.5: 실시간 목록이 알아서 다시 이어지고, 페이지가 가벼워집니다",
              })}
            </h1>
            <p className="mt-6 text-lg leading-8 text-foreground/70">
              {l.trans({
                en: "A list that updates live could stand still after its token was renewed, or after the server had failed for a moment. With 4.0.5 it comes back by itself and shows what it missed. On SQLite, lists that ask for an empty field read fewer rows, and every page a server draws loads less JavaScript. It is a small patch, and nothing in your code has to change. Akan.js is a TypeScript framework: one code base becomes your web app, your phone and desktop apps, and the server behind them.",
                ko: "실시간으로 바뀌는 목록이 토큰을 갱신한 뒤나 서버에 잠깐 오류가 난 뒤에 멈춰 버리는 일이 있었습니다. 4.0.5에서는 알아서 다시 이어지고, 놓친 내용도 보여 줍니다. SQLite에서는 빈 필드로 거르는 목록이 행을 덜 읽고, 서버가 그리는 페이지는 JavaScript를 덜 받습니다. 작은 패치이고, 코드는 고칠 것이 없습니다. Akan.js는 코드 하나로 웹, 폰 앱, 데스크톱 앱과 그 뒤의 서버까지 만드는 TypeScript 프레임워크입니다.",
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
                href="#v405-limits"
                className="inline-flex items-center gap-2 font-semibold text-primary hover:underline"
              >
                {l.trans({ en: "What is left", ko: "아직 남은 것" })} <BsArrowRight />
              </a>
            </p>
            <nav className="mt-6 flex flex-wrap gap-2">
              {changes.map((change) => (
                <a
                  key={change.id}
                  href={`#v405-${change.id}`}
                  className={badgeRecipe(
                    undefined,
                    "border-foreground/10 bg-foreground/5 text-foreground/70 hover:text-primary",
                  )}
                >
                  {l.trans(change.nav)}
                </a>
              ))}
              <a
                href="#v405-fixes"
                className={badgeRecipe(
                  undefined,
                  "border-foreground/10 bg-foreground/5 text-foreground/70 hover:text-primary",
                )}
              >
                {l.trans({ en: "Smaller fixes", ko: "작은 수정" })}
              </a>
              <a
                href="#v405-upgrade"
                className={badgeRecipe(undefined, "border-primary/20 bg-primary/10 text-primary hover:bg-primary/15")}
              >
                {l.trans({ en: "Updating from 4.0.4", ko: "4.0.4에서 올릴 때" })}
              </a>
            </nav>
          </header>

          <Scroll className="mt-14">
            {changes.map((change, idx) => (
              <Scroll.Slide
                key={change.id}
                id={`v405-${change.id}`}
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

            <Scroll.Slide id="v405-fixes" title={l.trans({ en: "Smaller fixes", ko: "작은 수정" })} className="mt-20">
              <h2 className="text-3xl font-black">{l.trans({ en: "Smaller fixes", ko: "작은 수정" })}</h2>
              <ul className="mt-4 list-disc space-y-2 pl-5 leading-7 text-foreground/70 marker:text-primary">
                {fixes.map((item) => (
                  <li key={item.title.en}>
                    <strong className="text-foreground">{l.trans(item.title)}</strong> {l.trans(item.desc)}
                  </li>
                ))}
              </ul>
            </Scroll.Slide>

            <Scroll.Slide
              id="v405-limits"
              title={l.trans({ en: "What is left", ko: "아직 남은 것" })}
              className="mt-16"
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
              id="v405-upgrade"
              title={l.trans({ en: "Updating from 4.0.4", ko: "4.0.4에서 올릴 때" })}
              className="mt-20"
            >
              <h2 className="text-3xl font-black">{l.trans({ en: "Updating from 4.0.4", ko: "4.0.4에서 올릴 때" })}</h2>
              <p className="mt-4 leading-7 text-foreground/75">
                {l.trans({
                  en: "Nothing in your code has to change, and libs/util and libs/shared are those of 4.0.4: the commands that akan update names for them only write down the new version. Both versions can run over one database, and the guide says how to go back. Installed phone apps take it as a web update.",
                  ko: "코드는 고칠 것이 없고, libs/util과 libs/shared도 4.0.4 그대로입니다. akan update가 알려 주는 라이브러리 명령은 적힌 버전만 바꿉니다. 두 버전의 서버가 데이터베이스를 함께 써도 되고, 되돌리는 방법은 가이드에 있습니다. 이미 설치된 폰 앱은 웹 업데이트로 받습니다.",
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
                  en: "Coming from 4.0.3 or older? Follow the guide's list for each version on the way.",
                  ko: "4.0.3이나 그 이전 버전이라면 가이드에서 그사이 버전의 목록도 차례로 확인하세요.",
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
