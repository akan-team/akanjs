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

const releaseDate: Phrase = { en: "Not released yet", ko: "아직 배포 전" };

const changelogUrl = "https://github.com/akan-team/akanjs/blob/main/pkgs/akanjs/CHANGELOG.md";
const issuesUrl = "https://github.com/akan-team/akanjs/issues";
const upgradeHref = "/docs/intro/upgrade#from-4-0-5";

const changes: Change[] = [
  {
    id: "dates",
    nav: { en: "Dates in forms", ko: "폼의 날짜" },
    title: { en: "A form opens on the date its button names", ko: "버튼이 정한 날짜로 폼이 열립니다" },
    lead: {
      en: "Press a day in a calendar, and the new form shows that day.",
      ko: "달력에서 날짜를 누르면 그 날짜가 채워진 폼이 나옵니다.",
    },
    body: [
      {
        en: "Model.New, Model.NewWrapper, Load.Edit and Model.EditModal take the first values of a form. A title or a room arrived, but a date was dropped, and the form showed the model's own default instead. Now the date arrives too.",
        ko: "Model.New, Model.NewWrapper, Load.Edit, Model.EditModal에는 폼의 첫 값을 넣을 수 있습니다. 제목이나 방 번호는 폼에 들어갔지만 날짜는 버려져서, 모델에 정해 둔 기본값이 나왔습니다. 이제 날짜도 들어갑니다.",
      },
      {
        en: "The date belongs to that form alone, so the blank form after a save does not have it. If the person leaves a draft behind and presses another day, the draft takes the new day, unless they had changed the date themselves.",
        ko: "날짜는 그 폼에만 쓰입니다. 저장한 뒤에 나오는 빈 폼에는 남지 않습니다. 쓰다 만 내용이 있는데 다른 날짜를 누르면, 직접 날짜를 고치지 않은 한 새로 누른 날짜로 바뀝니다.",
      },
    ],
    snippet: {
      title: "Visit.Zone.tsx",
      language: "tsx",
      code: `<Model.New slice={st.slice.visit} partial={{ day, room }}>
  <Visit.Template.General />
</Model.New>`,
    },
    links: [
      {
        href: "/cheatsheet/interface/crud",
        label: { en: "Create, read, update and delete", ko: "만들고 읽고 고치고 지우기" },
      },
      { href: "/docs/intro/upgrade#from-4-0-5", label: { en: "What to look at", ko: "확인할 것" } },
    ],
  },
  {
    id: "defaults",
    nav: { en: "Default values", ko: "기본값" },
    title: { en: "Each new form makes its own code", ko: "코드는 새 폼마다 새로 만들어집니다" },
    lead: {
      en: "A default function runs for every form, also after a save.",
      ko: "저장한 뒤에 나오는 폼에서도 default 함수를 다시 실행합니다.",
    },
    body: [
      {
        en: "A field can make its first value with a function, such as an order code or the present time. In a few places the next form repeated the last one, and two records made in one tab could share a code. It happened after a page that opens with first values was saved, after a store wrote a field of the default, and inside an embedded value given in part.",
        ko: "필드의 첫 값은 주문 번호나 지금 시각처럼 함수로 만들 수 있습니다. 그런데 몇몇 경우에는 다음 폼이 앞 폼의 값을 되풀이해서, 한 탭에서 만든 레코드 두 개가 같은 번호를 갖기도 했습니다. 첫 값을 넣어 연 페이지를 저장한 뒤, 스토어에서 기본값의 필드를 바꾼 뒤, 내장 값의 일부만 넣었을 때 그랬습니다.",
      },
      {
        en: "Now each form asks the function again. What your app named itself stays as it is.",
        ko: "이제 폼마다 함수를 다시 실행합니다. 앱에서 직접 넣은 값은 그대로 남습니다.",
      },
    ],
    snippet: {
      title: "order.constant.ts",
      language: "typescript",
      code: `export class OrderInput extends via((field) => ({
  code: field(String, { default: () => makeCode() }),
  orderedAt: field(Date, { default: () => dayjs() }),
})) {}`,
    },
    links: [
      { href: "/conventions/module/constant#field-options", label: { en: "Fields and defaults", ko: "필드와 기본값" } },
    ],
  },
  {
    id: "queue",
    nav: { en: "SQLite queues", ko: "SQLite 대기열" },
    title: { en: "A queue that was worked off is counted fast", ko: "비워진 대기열도 빠르게 셉니다" },
    lead: {
      en: "20 rows waiting among 400,000: 122 ms before, 0.1 ms now.",
      ko: "40만 행 가운데 20행이 남았을 때 122ms 걸리던 것이 0.1ms로 줄었습니다.",
    },
    body: [
      {
        en: "An index with a condition, as below, holds only the mails that still wait. SQLite remembers how large it was when it was last counted. If nearly every mail waited then, SQLite kept passing the index over after the queue was worked off, and read the whole table to count a few rows.",
        ko: "아래처럼 조건을 단 인덱스에는 아직 보내지 않은 메일만 들어 있습니다. SQLite는 인덱스를 마지막으로 셌을 때의 크기를 기억합니다. 그때 메일이 거의 다 대기 중이었다면, 대기열을 비운 뒤에도 이 인덱스를 쓰지 않고 몇 행을 세려고 표 전체를 읽었습니다.",
      },
      {
        en: "The server now looks once a minute whether such an index has emptied. This is for tables that held 10,000 rows or more when they were last counted, and there is nothing to declare.",
        ko: "이제 서버가 1분에 한 번씩 그런 인덱스가 비었는지 확인합니다. 마지막으로 셌을 때 1만 행이 넘던 표에 해당하고, 따로 설정할 것은 없습니다.",
      },
    ],
    snippet: {
      title: "mail.document.ts",
      language: "typescript",
      code: `schema.index({ createdAt: 1 }, { where: q.empty("sentAt") });`,
    },
    links: [{ href: "/conventions/module/document#schema-hooks", label: { en: "Indexes", ko: "인덱스" } }],
  },
  {
    id: "indexes",
    nav: { en: "SQLite indexes", ko: "SQLite 인덱스" },
    title: { en: "An index made for several values is used", ko: "여러 값을 조건으로 단 인덱스가 쓰입니다" },
    lead: {
      en: "The newest 20 of 200,000 rows: from about 135 ms to 0.2 ms.",
      ko: "20만 행에서 최신 20행을 읽는 시간이 135ms쯤에서 0.2ms로 줄었습니다.",
    },
    body: [
      {
        en: "An index can hold only the rows of some values, as the calls that are open or ringing. SQLite never read such an index, not even for the very same two values, and went through the table instead. Now it does, whatever the order of the values.",
        ko: "진행 중이거나 벨이 울리는 통화처럼, 몇 가지 값의 행만 담는 인덱스를 만들 수 있습니다. 그런데 SQLite는 똑같은 두 값으로 찾을 때도 이 인덱스를 쓰지 않고 표를 훑었습니다. 이제 값을 적은 순서와 상관없이 인덱스를 씁니다.",
      },
      {
        en: "Begin such an index with removedAt, as below, or SQLite may prefer an index of all rows for a page. The filter has to name all the values of the index: one that asks for the open calls alone is still read without it. Postgres did all of this already.",
        ko: "아래처럼 removedAt으로 시작하는 인덱스를 만드세요. 그러지 않으면 목록을 읽을 때 SQLite가 전체 행의 인덱스를 고를 수 있습니다. 인덱스에 적은 값은 필터에도 모두 적어야 합니다. 진행 중인 통화만 찾으면 여전히 이 인덱스를 쓰지 않습니다. Postgres에서는 원래 모두 되던 일입니다.",
      },
    ],
    snippet: {
      title: "call.document.ts",
      language: "typescript",
      code: `schema.index(
  { removedAt: 1, createdAt: -1, id: -1 },
  { where: { status: q.oneOf(["open", "ringing"]) } },
);`,
    },
    links: [{ href: "/conventions/module/document#schema-hooks", label: { en: "Indexes", ko: "인덱스" } }],
  },
];

const fixes: Point[] = [
  {
    title: { en: "A table is counted whatever its index asks.", ko: "어떤 조건의 인덱스가 있어도 표를 셉니다." },
    desc: {
      en: "On SQLite, one index whose condition always holds, such as createdAt having a value, kept the server from counting its table since 4.0.1. Reads gave the right rows, but some took longer than they had to.",
      ko: "SQLite에서 createdAt에 값이 있어야 한다는 것처럼 언제나 맞는 조건을 단 인덱스가 있으면, 4.0.1부터 서버가 그 표의 크기를 세지 못했습니다. 읽은 결과는 맞았지만 일부 읽기가 필요 이상으로 오래 걸렸습니다.",
    },
  },
  {
    title: { en: "A press is not lost during a redirect.", ko: "이동하는 순간에 눌러도 그 페이지가 열립니다." },
    desc: {
      en: "In an app, a link pressed in the very moment a redirect changed the page could bring the old page back, if its handler also wrote the address of the page. The pressed page now opens.",
      ko: "앱에서 리다이렉트로 화면이 바뀌는 바로 그 순간에 링크를 누르면, 누를 때 주소도 함께 바꾸는 코드가 있는 경우 떠난 페이지가 다시 나타나기도 했습니다. 이제 누른 페이지가 열립니다.",
    },
  },
  {
    title: { en: "Going back and on in the same moment.", ko: "뒤로 가면서 바로 다른 곳을 누를 때." },
    desc: {
      en: "In an app, a press, a redirect or a second back that came while a page was sliding away could lead to the wrong page, or leave a blank screen. These moments now end on the page you asked for last.",
      ko: "앱에서 화면이 뒤로 넘어가는 사이에 다른 곳을 누르거나, 리다이렉트되거나, 뒤로 가기를 한 번 더 하면 엉뚱한 페이지가 열리거나 빈 화면이 남기도 했습니다. 이제 마지막에 원한 페이지가 열립니다.",
    },
  },
  {
    title: { en: "The server's notices fit a phone.", ko: "서버의 안내 화면이 폰에 맞게 나옵니다." },
    desc: {
      en: 'Pages such as "The server is busy", and the page of a refused sign-in request of an AI client, were drawn for a wide screen and shrunk to small print.',
      ko: '"서버가 혼잡합니다" 같은 안내와 AI 클라이언트의 로그인 요청이 거절됐을 때의 화면이, 폰에서는 넓은 화면을 줄인 것처럼 글씨가 아주 작았습니다.',
    },
  },
  {
    title: { en: "akan verify names the right cause.", ko: "akan verify가 원인을 바르게 알려 줍니다." },
    desc: {
      en: "For a type error in code you wrote in a library yourself, it told you to update the library. It no longer does.",
      ko: "라이브러리에 직접 쓴 코드에서 타입 오류가 나도 라이브러리를 업데이트하라고 안내했습니다. 이제는 그러지 않습니다.",
    },
  },
];

const limits: Point[] = [
  {
    title: { en: "The present time as a first value.", ko: "첫 값으로 넣은 지금 시각." },
    desc: {
      en: "partial={{ at: dayjs() }} was dropped until now. From now on every press gets the moment the page was drawn. Put the present time in the field's default function instead.",
      ko: "partial={{ at: dayjs() }}는 지금까지 버려졌지만 이제 폼에 들어갑니다. 그러면 언제 눌러도 페이지를 그린 시각이 나옵니다. 지금 시각은 필드의 default 함수에 넣으세요.",
    },
  },
  {
    title: { en: "A queue that fills up at once.", ko: "대기열이 한꺼번에 차오를 때." },
    desc: {
      en: "If more than about a seventh of the table waits again at once, counting it can take longer than in 4.0.5, for a minute at most.",
      ko: "표의 7분의 1쯤 넘는 행이 한꺼번에 다시 대기 상태가 되면, 길어야 1분 동안 세는 데 4.0.5보다 오래 걸릴 수 있습니다.",
    },
  },
  {
    title: { en: "An embedded value that a store writes into.", ko: "스토어에서 내장 값의 한 필드만 바꿀 때." },
    desc: {
      en: "After state.defaultVisit.stay.room is written, all of stay is kept for the next forms, with what its default functions gave.",
      ko: "state.defaultVisit.stay.room을 바꾸면 stay 전체가 다음 폼에도 남습니다. 그 안의 default 함수가 만든 값도 그대로입니다.",
    },
  },
];

const upgradeCommands = `akan update
akan agent install
git add -A && git commit -m "chore: akan 4.0.6"
akan verify <app>`;

export default page()
  .config({ transition: "stack" })
  .head(({ lang }) => {
    const title =
      lang === "ko"
        ? "Akan.js 4.0.6: 버튼이 정한 날짜로 폼이 열립니다 | Akan.js 블로그"
        : "Akan.js 4.0.6: a form opens on the date its button names | Akan.js Blog";
    const description =
      lang === "ko"
        ? "Akan.js 4.0.6에서는 버튼이나 페이지가 정한 날짜로 폼이 열리고, 주문 번호처럼 함수로 만드는 기본값이 폼마다 새로 만들어집니다. SQLite에서는 비워진 대기열을 빠르게 세고, 여러 값을 조건으로 단 인덱스를 씁니다. 달라진 것과 확인할 것을 정리했습니다."
        : "With Akan.js 4.0.6 a form opens on the date its button names, and a value made by a default function, such as an order code, is made anew for each form. On SQLite, a queue that was worked off is counted fast, and an index made for several values is used. What is new, and what to look at.";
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
              <JellyKicker>Akan.js 4.0.6</JellyKicker>
            </div>
            <p className="mb-4 text-sm text-foreground/50">
              {l.trans({ en: "Release note", ko: "릴리즈 노트" })} · {l.trans(releaseDate)}
            </p>
            <h1 className="text-4xl leading-[1.08] font-black md:text-[3.25rem]">
              {l.trans({
                en: "Akan.js 4.0.6: a form opens on the date its button names",
                ko: "Akan.js 4.0.6: 버튼이 정한 날짜로 폼이 열립니다",
              })}
            </h1>
            <p className="mt-6 text-lg leading-8 text-foreground/70">
              {l.trans({
                en: "A button that opens a form can name its first values. A date among them was dropped until now; with 4.0.6 it arrives. A value that a default function makes, such as an order code, no longer repeats in the next form, and on SQLite a queue that was worked off is counted in a tenth of a millisecond. It is a small patch, and nothing in your code has to change. Akan.js is a TypeScript framework: one code base becomes your web app, your phone and desktop apps, and the server behind them.",
                ko: "폼을 여는 버튼에는 첫 값을 넣을 수 있습니다. 지금까지는 그중 날짜가 버려졌는데, 4.0.6에서는 날짜도 폼에 들어갑니다. 주문 번호처럼 default 함수로 만드는 값이 다음 폼에 되풀이되지 않고, SQLite에서는 비워진 대기열을 0.1ms 만에 셉니다. 작은 패치이고, 고쳐야 할 코드는 없습니다. Akan.js는 코드 하나로 웹, 폰 앱, 데스크톱 앱과 그 뒤의 서버까지 만드는 TypeScript 프레임워크입니다.",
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
                href="#v406-limits"
                className="inline-flex items-center gap-2 font-semibold text-primary hover:underline"
              >
                {l.trans({ en: "What is left", ko: "아직 남은 것" })} <BsArrowRight />
              </a>
            </p>
            <nav className="mt-6 flex flex-wrap gap-2">
              {changes.map((change) => (
                <a
                  key={change.id}
                  href={`#v406-${change.id}`}
                  className={badgeRecipe(
                    undefined,
                    "border-foreground/10 bg-foreground/5 text-foreground/70 hover:text-primary",
                  )}
                >
                  {l.trans(change.nav)}
                </a>
              ))}
              <a
                href="#v406-fixes"
                className={badgeRecipe(
                  undefined,
                  "border-foreground/10 bg-foreground/5 text-foreground/70 hover:text-primary",
                )}
              >
                {l.trans({ en: "Smaller fixes", ko: "작은 수정" })}
              </a>
              <a
                href="#v406-upgrade"
                className={badgeRecipe(undefined, "border-primary/20 bg-primary/10 text-primary hover:bg-primary/15")}
              >
                {l.trans({ en: "Updating from 4.0.5", ko: "4.0.5에서 올릴 때" })}
              </a>
            </nav>
          </header>

          <Scroll className="mt-14">
            {changes.map((change, idx) => (
              <Scroll.Slide
                key={change.id}
                id={`v406-${change.id}`}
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

            <Scroll.Slide id="v406-fixes" title={l.trans({ en: "Smaller fixes", ko: "작은 수정" })} className="mt-20">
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
              id="v406-limits"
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
              id="v406-upgrade"
              title={l.trans({ en: "Updating from 4.0.5", ko: "4.0.5에서 올릴 때" })}
              className="mt-20"
            >
              <h2 className="text-3xl font-black">{l.trans({ en: "Updating from 4.0.5", ko: "4.0.5에서 올릴 때" })}</h2>
              <p className="mt-4 leading-7 text-foreground/75">
                {l.trans({
                  en: "Nothing in your code has to change, but look at forms that open with a date: it was dropped until now, and arrives from now on. libs/util and libs/shared are those of 4.0.5: the commands that akan update names for them only write down the new version. Both versions can run over one database, and the guide says how to go back. Installed phone apps take it as a web update.",
                  ko: "고쳐야 할 코드는 없습니다. 다만 날짜를 넣어 여는 폼이 있다면 한번 확인하세요. 지금까지 버려지던 날짜가 이제 폼에 들어갑니다. libs/util과 libs/shared도 4.0.5 그대로입니다. akan update가 알려 주는 라이브러리 명령은 적힌 버전만 바꿉니다. 두 버전의 서버가 데이터베이스를 함께 써도 되고, 되돌리는 방법은 가이드에 있습니다. 이미 설치된 폰 앱은 웹 업데이트로 받습니다.",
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
                  en: "Coming from 4.0.4 or older? Follow the guide's list for each version on the way.",
                  ko: "4.0.4나 그 이전 버전이라면 가이드에서 그사이 버전의 목록도 차례로 확인하세요.",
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
