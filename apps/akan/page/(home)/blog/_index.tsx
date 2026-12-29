import { usePage } from "@apps/akan/client";
import { JellyKicker, panelRecipe, StudioStar } from "@apps/akan/ui";
import { cn, page } from "akanjs/client";
import { badgeRecipe, Link } from "akanjs/ui";

interface BlogPost {
  href: string;
  eyebrow: { en: string; ko: string };
  title: { en: string; ko: string };
  desc: { en: string; ko: string };
  meta: { en: string; ko: string };
  date: { en: string; ko: string };
  image: string;
  imageClassName: string;
}

const posts: BlogPost[] = [
  {
    href: "/blog/v4-0-6release",
    eyebrow: { en: "Release Note", ko: "Release Note" },
    title: {
      en: "Akan.js 4.0.6: a form opens on the date its button names",
      ko: "Akan.js 4.0.6: 버튼이 정한 날짜로 폼이 열립니다",
    },
    desc: {
      en: "A date named by a button or a page now reaches the form, and a value made by a default function, such as an order code, is made anew for each form. On SQLite, a queue that was worked off is counted fast, and an index made for several values is used.",
      ko: "버튼이나 페이지가 정한 날짜가 이제 폼에 들어갑니다. 주문 번호처럼 default 함수로 만드는 값은 폼마다 새로 만들어집니다. SQLite에서는 비워진 대기열을 빠르게 세고, 여러 값을 조건으로 단 인덱스를 씁니다.",
    },
    meta: { en: "Product", ko: "제품" },
    date: { en: "Not released yet", ko: "아직 배포 전" },
    image: "/akanjsImage/diagrams/write-once-deploy-everywhere.png",
    imageClassName: "object-cover mix-blend-multiply dark:mix-blend-screen dark:hue-rotate-180 dark:invert",
  },
  {
    href: "/blog/v4-0-5release",
    eyebrow: { en: "Release Note", ko: "Release Note" },
    title: {
      en: "Akan.js 4.0.5: live lists come back by themselves, and pages load less",
      ko: "Akan.js 4.0.5: 실시간 목록이 알아서 다시 이어지고, 페이지가 가벼워집니다",
    },
    desc: {
      en: "A list that updates live no longer stands still after a renewed token or a server error. On SQLite, lists that ask for an empty field read fewer rows, and every page a server draws loads less JavaScript. Nothing in your code has to change.",
      ko: "토큰을 갱신하거나 서버에 오류가 난 뒤에 멈췄던 실시간 목록이 저절로 다시 이어집니다. SQLite에서는 빈 필드로 거르는 목록이 행을 덜 읽고, 서버가 그리는 페이지는 JavaScript를 덜 받습니다. 코드는 고칠 것이 없습니다.",
    },
    meta: { en: "Product", ko: "제품" },
    date: { en: "Dec 29, 2026", ko: "2026년 12월 29일" },
    image: "/akanjsImage/diagrams/write-once-deploy-everywhere.png",
    imageClassName: "object-cover mix-blend-multiply dark:mix-blend-screen dark:hue-rotate-180 dark:invert",
  },
  {
    href: "/blog/v4-0-4release",
    eyebrow: { en: "Release Note", ko: "Release Note" },
    title: {
      en: "Akan.js 4.0.4: a date that is today's, and styles that stay",
      ko: "Akan.js 4.0.4: 날짜가 어제에 머물지 않고, 스타일이 빠지지 않습니다",
    },
    desc: {
      en: "A form opened today shows today's date, also in a tab left open overnight. Styles that one selector in the code had cost an app come back, and a window opened right after a reload vanishes less often. Nothing in your code has to change.",
      ko: "밤새 열어 둔 탭에서도 오늘 연 폼에는 오늘 날짜가 나옵니다. 선택자 하나 때문에 빠지던 스타일이 돌아오고, 새로고침 직후에 연 창이 사라지는 일도 줄었습니다. 코드는 고칠 것이 없습니다.",
    },
    meta: { en: "Product", ko: "제품" },
    date: { en: "Dec 29, 2026", ko: "2026년 12월 29일" },
    image: "/akanjsImage/diagrams/write-once-deploy-everywhere.png",
    imageClassName: "object-cover mix-blend-multiply dark:mix-blend-screen dark:hue-rotate-180 dark:invert",
  },
  {
    href: "/blog/v4-0-3release",
    eyebrow: { en: "Release Note", ko: "Release Note" },
    title: {
      en: "Akan.js 4.0.3: your app goes on when the screen is off",
      ko: "Akan.js 4.0.3: 화면이 꺼져도 앱은 하던 일을 계속합니다",
    },
    desc: {
      en: "Sound plays on and files go up while the phone is locked, other apps share things with yours, and people answer from the notification. Apps talk to Bluetooth devices on five systems, and jobs wait out a database that is away. Plus what to do when you update from 4.0.2.",
      ko: "폰을 잠가도 소리가 이어지고 파일이 올라갑니다. 다른 앱에서 공유한 것을 받고, 알림에서 바로 답합니다. 블루투스 장치와는 다섯 가지 시스템에서 통신하고, 데이터베이스가 멈추면 job이 돌아올 때까지 기다립니다. 4.0.2에서 올릴 때 할 일도 함께 정리했습니다.",
    },
    meta: { en: "Product", ko: "제품" },
    date: { en: "Dec 27, 2026", ko: "2026년 12월 27일" },
    image: "/akanjsImage/diagrams/write-once-deploy-everywhere.png",
    imageClassName: "object-cover mix-blend-multiply dark:mix-blend-screen dark:hue-rotate-180 dark:invert",
  },
  {
    href: "/blog/v4-0-2release",
    eyebrow: { en: "Release Note", ko: "Release Note" },
    title: {
      en: "Akan.js 4.0.2: it backs itself up, and keeps what was typed",
      ko: "Akan.js 4.0.2: 스스로 백업하고, 쓰던 글을 지킵니다",
    },
    desc: {
      en: "A SQLite app backs itself up at night, a deploy leaves what somebody is writing, and large tables answer sooner. Phone and desktop apps get the most that is new. Plus what to do when you update from 4.0.1.",
      ko: "SQLite 앱은 밤마다 스스로 백업하고, 배포해도 쓰던 글이 남고, 큰 테이블이 더 빨리 답합니다. 새 기능은 폰 앱과 데스크톱 앱에 가장 많습니다. 4.0.1에서 올릴 때 할 일도 함께 정리했습니다.",
    },
    meta: { en: "Product", ko: "제품" },
    date: { en: "Dec 26, 2026", ko: "2026년 12월 26일" },
    image: "/akanjsImage/diagrams/write-once-deploy-everywhere.png",
    imageClassName: "object-cover mix-blend-multiply dark:mix-blend-screen dark:hue-rotate-180 dark:invert",
  },
  {
    href: "/blog/v4-0-1release",
    eyebrow: { en: "Release Note", ko: "Release Note" },
    title: {
      en: "Akan.js 4.0.1: less goes wrong in silence",
      ko: "Akan.js 4.0.1: 말없이 틀리던 것들을 고쳤습니다",
    },
    desc: {
      en: "Apps work in older browsers, a form saves what its person changed, a server outlives its database, and lists and pages are faster. Plus what to do before and after akan update.",
      ko: "오래된 브라우저에서도 앱이 동작하고, 폼은 바꾼 것만 저장하며, 데이터베이스가 내려가도 서버가 버티고, 목록과 페이지가 빨라졌습니다. akan update 전과 후에 할 일도 함께 정리했습니다.",
    },
    meta: { en: "Product", ko: "제품" },
    date: { en: "Dec 26, 2026", ko: "2026년 12월 26일" },
    image: "/akanjsImage/diagrams/runtime-gateway.png",
    imageClassName: "object-cover mix-blend-multiply dark:mix-blend-screen dark:hue-rotate-180 dark:invert",
  },
  {
    href: "/blog/v4-0release",
    eyebrow: { en: "Release Note", ko: "Release Note" },
    title: {
      en: "Akan.js 4.0: a toolchain on Bun 1.5",
      ko: "Akan.js 4.0: Bun이 맡는 툴체인",
    },
    desc: {
      en: "Bun 1.5 is the floor: lint runs on bun lint, formatting on bun fmt, and Biome leaves the workspace. Signal tests run in a sandbox. Plus what to do when you upgrade from 3.5.",
      ko: "Bun 1.5가 최소 버전이 되고, lint는 bun lint가, 포맷은 bun fmt가 맡으며, Biome은 워크스페이스에서 빠집니다. signal 테스트는 샌드박스에서 돕니다. 3.5에서 올릴 때 할 일도 함께 정리했습니다.",
    },
    meta: { en: "Product", ko: "제품" },
    date: { en: "Dec 22, 2026", ko: "2026년 12월 22일" },
    image: "/akanjsImage/diagrams/model-shape-layers.png",
    imageClassName: "object-cover mix-blend-multiply dark:mix-blend-screen dark:hue-rotate-180 dark:invert",
  },
  {
    href: "/blog/v3-5release",
    eyebrow: { en: "Release Note", ko: "Release Note" },
    title: {
      en: "Akan.js 3.5: what you declare is enforced",
      ko: "Akan.js 3.5: 선언한 대로 지켜집니다",
    },
    desc: {
      en: "A field's limits now refuse a request, a page that opts in changes without its layouts, every failure carries a code, a phone app's pages hold together, and a test reaches the running server. Plus what to check when you upgrade from 3.4.",
      ko: "필드의 제한이 요청을 거부하고, 옵트인한 페이지는 레이아웃 없이 혼자 바뀌며, 모든 실패에 코드가 붙고, 폰 앱의 화면이 끊기지 않으며, 테스트가 실행 중인 서버에 닿습니다. 3.4에서 올릴 때 확인할 것도 함께 정리했습니다.",
    },
    meta: { en: "Product", ko: "제품" },
    date: { en: "Dec 20, 2026", ko: "2026년 12월 20일" },
    image: "/akanjsImage/diagrams/model-shape-layers.png",
    imageClassName: "object-cover mix-blend-multiply dark:mix-blend-screen dark:hue-rotate-180 dark:invert",
  },
  {
    href: "/blog/v3-4release",
    eyebrow: { en: "Release Note", ko: "Release Note" },
    title: {
      en: "Akan.js 3.4: many apps on one server, apps that start faster",
      ko: "Akan.js 3.4: 서버 하나에 여러 앱, 더 빨리 뜨는 앱",
    },
    desc: {
      en: "One server serves other apps and starts each only when it is asked for, a CSR app reads less before it starts, native apps get widgets and Live Activities, and a desktop app is released the way a phone app is. Plus what to check when you upgrade from 3.3.",
      ko: "서버 하나가 다른 앱들을 필요할 때만 띄워 서비스하고, CSR 앱은 더 적게 읽고 시작하며, 네이티브 앱은 위젯과 라이브 액티비티를 얻고, 데스크톱 앱은 폰 앱처럼 릴리스됩니다. 3.3에서 올릴 때 확인할 것도 함께 정리했습니다.",
    },
    meta: { en: "Product", ko: "제품" },
    date: { en: "Dec 13, 2026", ko: "2026년 12월 13일" },
    image: "/akanjsImage/diagrams/runtime-gateway.png",
    imageClassName: "object-cover mix-blend-multiply dark:mix-blend-screen dark:hue-rotate-180 dark:invert",
  },
  {
    href: "/blog/v3-3release",
    eyebrow: { en: "Release Note", ko: "Release Note" },
    title: {
      en: "Akan.js 3.3: lighter pages, safer by default",
      ko: "Akan.js 3.3: 가볍게, 안전하게",
    },
    desc: {
      en: "Pages load only the code they use, secrets leave the build, every page enforces a script policy, and the server shows what it is doing. Plus what to check when you upgrade from 3.2.",
      ko: "페이지는 쓰는 코드만 불러오고, 시크릿은 빌드에서 빠지며, 모든 페이지에 스크립트 정책이 적용되고, 서버가 무엇을 하는지 보입니다. 3.2에서 올릴 때 확인할 것도 함께 정리했습니다.",
    },
    meta: { en: "Product", ko: "제품" },
    date: { en: "Nov 28, 2026", ko: "2026년 11월 28일" },
    image: "/akanjsImage/diagrams/blog-v3-3release.png",
    imageClassName: "object-cover mix-blend-multiply dark:mix-blend-screen dark:hue-rotate-180 dark:invert",
  },
  {
    href: "/blog/v3-2release",
    eyebrow: { en: "Release Note", ko: "Release Note" },
    title: {
      en: "Akan.js 3.2: agents on the server, closed by default",
      ko: "Akan.js 3.2: 서버로 간 에이전트, 기본은 닫힘",
    },
    desc: {
      en: "The agent runs inside the server, an endpoint with no guard is closed, the whole app is drawn as a map, and the editor understands Akan's names. Plus what to check when you upgrade from 3.1.",
      ko: "에이전트가 서버 안에서 돌고, 가드 없는 엔드포인트는 닫히며, 앱 전체가 지도로 그려지고, 에디터가 Akan의 이름을 이해합니다. 3.1에서 올릴 때 확인할 것도 함께 정리했습니다.",
    },
    meta: { en: "Product", ko: "제품" },
    date: { en: "Nov 15, 2026", ko: "2026년 11월 15일" },
    image: "/akanjsImage/diagrams/blog-v3-2release.png",
    imageClassName: "object-cover mix-blend-multiply dark:mix-blend-screen dark:hue-rotate-180 dark:invert",
  },
  {
    href: "/blog/v3-1release",
    eyebrow: { en: "Release Note", ko: "Release Note" },
    title: {
      en: "Akan.js 3.1: hardened for production",
      ko: "Akan.js 3.1: 프로덕션을 위해 더 단단하게",
    },
    desc: {
      en: "Safer and up to 2.5× faster just by upgrading, plus access control before a page appears, your app's screens inside the AI chat, migrations you can undo, and devices that update themselves.",
      ko: "업그레이드만으로 더 안전하고 최대 2.5배 빨라집니다. 화면이 뜨기 전에 막는 접근 제어, AI 채팅 안에 뜨는 내 앱 화면, 되돌릴 수 있는 마이그레이션, 스스로 업데이트하는 무인 기기까지.",
    },
    meta: { en: "Product", ko: "제품" },
    date: { en: "Oct 25, 2026", ko: "2026년 10월 25일" },
    image: "/akanjsImage/diagrams/v31-route-guard.png",
    imageClassName: "object-cover mix-blend-multiply dark:mix-blend-screen dark:hue-rotate-180 dark:invert",
  },
  {
    href: "/blog/release-notes-3-1-0",
    eyebrow: { en: "Release Notes", ko: "Release Notes" },
    title: {
      en: "Akan.js 3.1.0 release notes",
      ko: "Akan.js 3.1.0 릴리즈 노트",
    },
    desc: {
      en: "Everything in 3.1.0 in plain terms, by security, new features, performance and fixes, with a short upgrade checklist.",
      ko: "3.1.0에서 바뀐 모든 것을 보안, 새 기능, 성능, 버그 수정으로 쉽게 정리하고, 업그레이드 체크리스트를 모았습니다.",
    },
    meta: { en: "Changelog", ko: "변경 기록" },
    date: { en: "Oct 25, 2026", ko: "2026년 10월 25일" },
    image: "/akanjsImage/diagrams/write-once-deploy-everywhere.png",
    imageClassName: "object-cover mix-blend-multiply dark:mix-blend-screen dark:hue-rotate-180 dark:invert",
  },
  {
    href: "/blog/v3release",
    eyebrow: { en: "Release Note", ko: "Release Note" },
    title: {
      en: "Akan.js v3: agents join the full stack",
      ko: "Akan.js v3: 풀스택에 에이전트까지",
    },
    desc: {
      en: "Every app becomes an MCP server, an in-page agent works the screen, pages become prompts, the UI is rebuilt on native tokens and recipes — and it all runs faster, lighter and starts twice as fast.",
      ko: "모든 앱이 MCP 서버가 되고, 인페이지 에이전트가 화면을 다루고, 페이지가 프롬프트가 되며, UI는 네이티브 토큰과 레시피로 새로 지었습니다. 그러면서도 더 빠르고, 가볍고, 두 배 빨리 시작합니다.",
    },
    meta: { en: "Product", ko: "제품" },
    date: { en: "Sep 25, 2026", ko: "2026년 9월 25일" },
    image: "/akanjsImage/diagrams/agent-runtime.png",
    imageClassName: "object-cover mix-blend-multiply dark:mix-blend-screen dark:hue-rotate-180 dark:invert",
  },
  {
    href: "/blog/production-stability",
    eyebrow: { en: "Production Stability", ko: "Production Stability" },
    title: {
      en: "Akan.js is production‑grade stable",
      ko: "Akan.js는 프로덕션급 안정성을 가집니다",
    },
    desc: {
      en: "A 30‑minute soak across six frameworks shows Akan.js matches Bun‑native throughput while staying restart‑free and memory‑safe.",
      ko: "6개 프레임워크 대상 30분 soak 결과, Akan.js는 재시작 없이 메모리 안전하게 Bun 네이티브 처리량과 동등함을 보여줍니다.",
    },
    meta: { en: "Benchmark", ko: "벤치마크" },
    date: { en: "Jun 13, 2026", ko: "2026년 6월 13일" },
    image: "/akanjsImage/diagrams/blog-production-stability.png",
    imageClassName: "object-cover mix-blend-multiply dark:mix-blend-screen dark:hue-rotate-180 dark:invert",
  },
  {
    href: "/blog/benchmark",
    eyebrow: { en: "Benchmark", ko: "Benchmark" },
    title: {
      en: "Akan.js benchmark results",
      ko: "Akan.js 벤치마크 결과",
    },
    desc: {
      en: "A practical look at Akan.js 2.0.6 HTTP, Signal API, and document DB performance on a MacBook M4 Pro.",
      ko: "MacBook M4 Pro에서 측정한 Akan.js 2.0.6의 HTTP, Signal API, document DB 성능을 정리합니다.",
    },
    meta: { en: "Performance", ko: "성능" },
    date: { en: "May 30, 2026", ko: "2026년 5월 30일" },
    image: "/akanjsImage/diagrams/blog-benchmark.png",
    imageClassName: "object-cover mix-blend-multiply dark:mix-blend-screen dark:hue-rotate-180 dark:invert",
  },
  {
    href: "/blog/v2release",
    eyebrow: { en: "Release Note", ko: "Release Note" },
    title: {
      en: "Akan.js v2 is here",
      ko: "Akan.js v2가 나왔습니다",
    },
    desc: {
      en: "Version 2 moves Akan into a Bun-first full-stack runtime with fewer moving parts and a clearer execution path.",
      ko: "버전 2는 Akan을 Bun-first 풀스택 런타임으로 전환해 움직이는 부품을 줄이고 실행 경로를 단순하게 만듭니다.",
    },
    meta: { en: "Product", ko: "제품" },
    date: { en: "May 21, 2026", ko: "2026년 5월 21일" },
    image: "/akanjsImage/bun.svg",
    imageClassName: "object-contain p-4",
  },
  {
    href: "/blog/manifesto",
    eyebrow: { en: "Manifesto", ko: "Manifesto" },
    title: {
      en: "Developers should spend their lives on work that matters",
      ko: "개발자는 중요한 일에 인생을 써야 한다",
    },
    desc: {
      en: "Why Akan.js exists, what it tries to protect, and how convention becomes leverage for people and agents.",
      ko: "Akan.js가 왜 존재하는지, 무엇을 지키려 하는지, 컨벤션이 사람과 에이전트에게 어떻게 레버리지가 되는지 이야기합니다.",
    },
    meta: { en: "Essay", ko: "에세이" },
    date: { en: "May 14, 2026", ko: "2026년 5월 14일" },
    image: "/akanjsImage/diagrams/blog-manifesto.png",
    imageClassName: "object-cover mix-blend-multiply dark:mix-blend-screen dark:hue-rotate-180 dark:invert",
  },
];

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "블로그 | Akan.js" : "Blog | Akan.js";
    const description =
      lang === "ko"
        ? "릴리스 노트와 벤치마크, Akan.js를 만들며 남긴 글."
        : "Release notes, benchmarks and notes from building Akan.js.";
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
    const [...listPosts] = posts;

    return (
      <main className="min-h-screen text-foreground">
        <section className="relative mx-auto max-w-5xl px-6 pt-16 pb-6 lg:px-8">
          <StudioStar className="pointer-events-none absolute top-8 right-8 hidden size-36 md:block" priority />
          <JellyKicker>{l.trans({ en: "Blog", ko: "블로그" })}</JellyKicker>
          <h1 className="mt-5 text-4xl leading-none font-black md:text-6xl">
            {l.trans({ en: "Akan.js Blog", ko: "Akan.js Blog" })}
          </h1>
          <p className="mt-6 max-w-2xl text-lg leading-8 text-foreground/60">
            {l.trans({
              en: "Field notes on full-stack conventions, Bun-first runtime design, performance, and the small decisions that keep product work focused.",
              ko: "풀스택 컨벤션, Bun-first 런타임 설계, 성능, 그리고 제품 개발을 집중하게 만드는 작은 결정들에 관한 기록입니다.",
            })}
          </p>
        </section>

        <section className="mx-auto flex max-w-5xl flex-col gap-5 px-6 pt-6 pb-16 lg:px-8">
          {listPosts.map((post) => (
            <Link
              key={post.href}
              href={post.href}
              className={panelRecipe(
                { tone: "jelly", radius: "4xl", padding: "none" },
                "group squish hover:tint-primary relative block p-5 transition-shadow md:p-6",
              )}
            >
              <article className="grid gap-6 md:grid-cols-[1fr_220px] md:items-center">
                <div>
                  <span
                    className={badgeRecipe({ size: "sm" }, "border-transparent bg-foreground/6 text-foreground/60")}
                  >
                    {l.trans(post.eyebrow)}
                  </span>
                  <h2 className="mt-3 text-2xl leading-tight font-black group-hover:text-primary md:text-[1.75rem]">
                    {l.trans(post.title)}
                  </h2>
                  <p className="mt-3 text-sm leading-7 text-foreground/60">{l.trans(post.desc)}</p>
                  <p className="mt-4 text-xs font-semibold text-foreground/40">
                    {l.trans(post.meta)} · {l.trans(post.date)}
                  </p>
                </div>
                <div className="relative hidden h-36 md:block">
                  <div className="size-full overflow-hidden rounded-3xl bg-background/70">
                    <img
                      src={post.image}
                      alt={l.trans(post.title)}
                      className={cn("size-full transition duration-500 group-hover:scale-105", post.imageClassName)}
                    />
                  </div>
                </div>
              </article>
            </Link>
          ))}
        </section>
      </main>
    );
  });
