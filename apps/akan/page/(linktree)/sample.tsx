import { getEnv } from "akanjs/base";
import { page, usePage } from "akanjs/client";
import { badgeRecipe, buttonRecipe, Link, System } from "akanjs/ui";
import {
  FaBookOpen,
  FaBoxOpen,
  FaCheckCircle,
  FaCodeBranch,
  FaExternalLinkAlt,
  FaLayerGroup,
  FaRocket,
  FaShieldAlt,
  FaTerminal,
} from "react-icons/fa";

export default page()
  .config({ transition: "none" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "링크 샘플 | Akan.js" : "Link Sample | Akan.js";
    const description =
      lang === "ko" ? "Akan.js UI로 만든 링크 모음 샘플 화면." : "A sample link-in-bio screen built with Akan.js UI.";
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
    const appName = getEnv().appName;
    const { l } = usePage();
    return (
      <main className="relative min-h-screen overflow-hidden bg-background text-foreground">
        <div className="absolute -top-48 -left-48 h-96 w-96 rounded-full bg-primary/25 blur-3xl" />
        <div className="absolute -right-40 -bottom-56 h-112 w-md rounded-full bg-accent/20 blur-3xl" />
        <div className="absolute inset-x-0 top-0 h-px bg-linear-to-r from-transparent via-primary/60 to-transparent" />

        <section className="relative mx-auto flex min-h-screen w-full max-w-7xl flex-col px-6 py-8 lg:px-8">
          <nav className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-2xl bg-background shadow-lg shadow-primary/20">
                <img
                  src="/icon-192x192.png"
                  alt={l.trans({ en: "Akan.js logo", ko: "Akan.js 로고" })}
                  className="h-full w-full object-cover"
                />
              </div>
              <div>
                <p className="text-sm font-semibold tracking-[0.25em] text-primary">Akan.js</p>
                <p className="text-xs text-foreground/60">
                  {l.trans({ en: "Full-stack TypeScript framework", ko: "풀스택 타입스크립트 프레임워크" })}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <System.ThemeToggle themes={["light", "dark"]} />
              <System.SelectLanguage languages={["en", "ko"]} />
              <Link href="https://akanjs.com" target="_blank">
                <button
                  className={buttonRecipe(
                    { size: "sm" },
                    "border-foreground/10 bg-foreground/10 text-foreground hover:border-primary hover:bg-primary hover:text-background",
                  )}
                >
                  {l.trans({ en: "Official Site", ko: "공식 사이트" })}
                  <FaExternalLinkAlt />
                </button>
              </Link>
            </div>
          </nav>

          <div className="grid flex-1 items-center gap-10 py-16 lg:grid-cols-[1.04fr_0.96fr] lg:py-10">
            <div>
              <div className={badgeRecipe(undefined, "mb-6 border-primary/20 bg-primary/10 px-4 py-3 text-primary")}>
                <FaCheckCircle />
                {l.trans({ en: "Your app is running", ko: "앱이 실행 중입니다" })}
              </div>
              <h1 className="max-w-4xl text-5xl font-black tracking-tight text-foreground sm:text-6xl lg:text-7xl">
                {l.trans({
                  en: "Akan turns business intent into the whole product.",
                  ko: "Akan은 비즈니스 의도를 제품 전체로 바꿉니다.",
                })}
              </h1>
              <p className="mt-6 max-w-2xl text-lg leading-8 text-foreground/70">
                {l.trans({
                  en: "Agents Write. Keep It Minimal. Always Readable. Nice To Review. Build with less code, fewer repeated decisions, and a clearer path from idea to production.",
                  ko: "Agents Write. Keep It Minimal. Always Readable. Nice To Review. 더 적은 코드, 더 적은 반복 결정, 더 선명한 출시 경로로 만드세요.",
                })}
              </p>

              <div className="mt-8 flex flex-wrap gap-3">
                <span
                  className={badgeRecipe(
                    undefined,
                    "border-foreground/10 bg-foreground/10 px-3 py-1 text-foreground text-sm",
                  )}
                >
                  Agent-ready
                </span>
                <span
                  className={badgeRecipe(
                    undefined,
                    "border-foreground/10 bg-foreground/10 px-3 py-1 text-foreground text-sm",
                  )}
                >
                  Minimal code
                </span>
                <span
                  className={badgeRecipe(
                    undefined,
                    "border-foreground/10 bg-foreground/10 px-3 py-1 text-foreground text-sm",
                  )}
                >
                  Readable by default
                </span>
                <span
                  className={badgeRecipe(
                    undefined,
                    "border-foreground/10 bg-foreground/10 px-3 py-1 text-foreground text-sm",
                  )}
                >
                  Review-friendly
                </span>
              </div>

              <div className="mt-10 flex flex-col gap-3 sm:flex-row">
                <Link href="https://akanjs.com/docs/intro/quickstart" target="_blank">
                  <button
                    className={buttonRecipe(undefined, "border-none bg-primary text-background hover:bg-primary/80")}
                  >
                    {l.trans({ en: "Read Quick Start", ko: "빠른 시작 읽기" })}
                    <FaBookOpen />
                  </button>
                </Link>
                <Link href="https://akanjs.com/docs/intro/practice" target="_blank">
                  <button
                    className={buttonRecipe(
                      undefined,
                      "border-foreground/10 bg-foreground/10 text-foreground hover:border-foreground/20 hover:bg-foreground/15",
                    )}
                  >
                    {l.trans({ en: "Learn By Building", ko: "만들면서 배우기" })}
                    <FaCodeBranch />
                  </button>
                </Link>
              </div>
            </div>

            <div className="relative">
              <div className="absolute inset-0 rotate-3 rounded-4xl bg-primary/20 blur-2xl" />
              <div className="relative overflow-hidden rounded-4xl border border-foreground/10 bg-foreground/6 p-5 shadow-2xl backdrop-blur">
                <div className="mb-5 flex items-center justify-between rounded-2xl border border-foreground/10 bg-background/70 px-4 py-3">
                  <div>
                    <p className="text-xs tracking-[0.24em] text-foreground/40 uppercase">
                      {l.trans({ en: "Akan Acrostic", ko: "Akan 사행시" })}
                    </p>
                    <p className="text-lg font-semibold text-foreground">
                      {l.trans({ en: "A framework for focused builders", ko: "집중하는 빌더를 위한 프레임워크" })}
                    </p>
                  </div>
                  <div className="rounded-xl bg-primary/10 px-3 py-2 text-sm font-medium text-primary">{appName}</div>
                </div>

                <div className="grid gap-3">
                  <div className="rounded-2xl border border-foreground/10 bg-background/80 p-4">
                    <div className="flex gap-4">
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-background text-xl font-black text-primary">
                        A
                      </div>
                      <div>
                        <p className="font-bold text-foreground">Agents Write</p>
                        <p className="mt-1 text-sm leading-6 text-foreground/60">
                          {l.trans({
                            en: "Business definitions become the source code, so teams and agents can focus on what to build.",
                            ko: "비즈니스 정의가 소스 코드가 되므로, 팀과 에이전트는 무엇을 만들지에 집중할 수 있습니다.",
                          })}
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="rounded-2xl border border-foreground/10 bg-background/80 p-4">
                    <div className="flex gap-4">
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-background text-xl font-black text-primary">
                        K
                      </div>
                      <div>
                        <p className="font-bold text-foreground">Keep It Minimal</p>
                        <p className="mt-1 text-sm leading-6 text-foreground/60">
                          {l.trans({
                            en: "One definition flows into web, app, server, database, and infrastructure without repeated logic.",
                            ko: "하나의 정의가 반복 로직 없이 웹, 앱, 서버, 데이터베이스, 인프라로 이어집니다.",
                          })}
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="rounded-2xl border border-foreground/10 bg-background/80 p-4">
                    <div className="flex gap-4">
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-background text-xl font-black text-primary">
                        A
                      </div>
                      <div>
                        <p className="font-bold text-foreground">Always Readable</p>
                        <p className="mt-1 text-sm leading-6 text-foreground/60">
                          {l.trans({
                            en: "Strict conventions keep the app easy to understand long after the first version ships.",
                            ko: "엄격한 컨벤션은 첫 버전 출시 후에도 앱을 쉽게 이해할 수 있게 지켜줍니다.",
                          })}
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="rounded-2xl border border-foreground/10 bg-background/80 p-4">
                    <div className="flex gap-4">
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-background text-xl font-black text-primary">
                        N
                      </div>
                      <div>
                        <p className="font-bold text-foreground">Nice To Review</p>
                        <p className="mt-1 text-sm leading-6 text-foreground/60">
                          {l.trans({
                            en: "Focused changes make business intent clear, so reviews stay fast and releases stay calm.",
                            ko: "집중된 변경은 비즈니스 의도를 선명하게 만들어 리뷰를 빠르게 하고 배포를 안정적으로 유지합니다.",
                          })}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-5 space-y-1 overflow-x-auto rounded-box border border-foreground/10 bg-foreground/5 p-4 font-mono text-sm">
                  <pre className="flex gap-3">
                    <span className="text-foreground/30 select-none">$</span>
                    <code className="text-primary">bun run akan start {appName}</code>
                  </pre>
                  <pre className="flex gap-3">
                    <span className="text-foreground/30 select-none">✓</span>
                    <code className="text-accent">
                      {l.trans({
                        en: "web, app, server, db, and infra ready",
                        ko: "웹, 앱, 서버, DB, 인프라 준비 완료",
                      })}
                    </code>
                  </pre>
                  <pre className="flex gap-3">
                    <span className="text-foreground/30 select-none">→</span>
                    <code className="text-foreground/70">
                      {l.trans({
                        en: "edit page/_index.tsx around your business",
                        ko: "비즈니스에 맞게 page/_index.tsx를 수정하세요",
                      })}
                    </code>
                  </pre>
                </div>
              </div>
            </div>
          </div>

          <div className="grid gap-4 pb-8 md:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-3xl border border-foreground/10 bg-foreground/4 p-6 backdrop-blur">
              <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-xl text-primary">
                <FaTerminal />
              </div>
              <h2 className="text-lg font-bold text-foreground">
                {l.trans({ en: "Agentic By Design", ko: "에이전틱 설계" })}
              </h2>
              <p className="mt-2 text-sm leading-6 text-foreground/60">
                {l.trans({
                  en: "Describe the business once and let Akan shape the application surfaces around it.",
                  ko: "비즈니스를 한 번 설명하면 Akan이 그 주변의 애플리케이션 표면을 구성합니다.",
                })}
              </p>
            </div>
            <div className="rounded-3xl border border-foreground/10 bg-foreground/4 p-6 backdrop-blur">
              <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-xl text-primary">
                <FaLayerGroup />
              </div>
              <h2 className="text-lg font-bold text-foreground">
                {l.trans({ en: "One Definition", ko: "하나의 정의" })}
              </h2>
              <p className="mt-2 text-sm leading-6 text-foreground/60">
                {l.trans({
                  en: "Pages, services, database models, and deployment artifacts stay connected in one workspace.",
                  ko: "페이지, 서비스, 데이터베이스 모델, 배포 산출물이 하나의 워크스페이스에서 연결됩니다.",
                })}
              </p>
            </div>
            <div className="rounded-3xl border border-foreground/10 bg-foreground/4 p-6 backdrop-blur">
              <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-xl text-primary">
                <FaRocket />
              </div>
              <h2 className="text-lg font-bold text-foreground">
                {l.trans({ en: "Less To Review", ko: "리뷰할 것이 적습니다" })}
              </h2>
              <p className="mt-2 text-sm leading-6 text-foreground/60">
                {l.trans({
                  en: "Smaller code surfaces make intent easier to inspect, approve, and ship.",
                  ko: "더 작은 코드 표면은 의도를 확인하고 승인하고 배포하기 쉽게 만듭니다.",
                })}
              </p>
            </div>
            <div className="rounded-3xl border border-foreground/10 bg-foreground/4 p-6 backdrop-blur">
              <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-xl text-primary">
                <FaShieldAlt />
              </div>
              <h2 className="text-lg font-bold text-foreground">
                {l.trans({ en: "Type-Safe Growth", ko: "타입 안전한 성장" })}
              </h2>
              <p className="mt-2 text-sm leading-6 text-foreground/60">
                {l.trans({
                  en: "Conventions and contracts keep the stack readable as the product expands.",
                  ko: "컨벤션과 계약은 제품이 확장되어도 스택을 읽기 쉽게 유지합니다.",
                })}
              </p>
            </div>
          </div>

          <div className="flex flex-col items-start justify-between gap-4 rounded-3xl border border-foreground/10 bg-foreground/4 p-5 text-sm text-foreground/70 md:flex-row md:items-center">
            <div className="flex items-center gap-3">
              <FaTerminal className="text-primary" />
              <span>
                {l.trans({
                  en: "Next: define the business once, then let Akan carry it across every surface.",
                  ko: "다음 단계: 비즈니스를 한 번 정의하고, Akan이 모든 표면으로 이어가게 하세요.",
                })}
              </span>
            </div>
            <div className="flex items-center gap-2 text-foreground/40">
              <FaBoxOpen />
              <span>{l.trans({ en: "Akan.js template", ko: "Akan.js 템플릿" })}</span>
            </div>
          </div>
        </section>
      </main>
    );
  });
