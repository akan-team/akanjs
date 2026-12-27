import { usePage } from "@apps/akan/client";
import { Code, Divider, Docs, DocsToc, panelRecipe } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "fade", rscPatchHeadSafe: true })
  .head(({ lang }) => {
    const title = lang === "ko" ? "핵심 개념: Akan 런타임 | Akan.js" : "Core Concepts: Akan Runtime | Akan.js";
    const description =
      lang === "ko"
        ? "런타임 변수 — 아이덴티티, 데이터베이스, 전문 검색, 로깅, getEnv()."
        : "The runtime variables: identity, database, text search, logging and getEnv().";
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
    const memoryColumns = [
      { key: "when", label: l.trans({ en: "When", ko: "시점" }) },
      { key: "one", label: l.trans({ en: "One replica", ko: "replica 1개" }) },
      { key: "two", label: l.trans({ en: "Two replicas and the gateway", ko: "replica 2개와 gateway" }) },
    ];
    const memoryRows = [
      { when: l.trans({ en: "Just started", ko: "막 시작했을 때" }), one: "160 MB", two: "370 MB" },
      {
        when: l.trans({ en: "Every page opened once", ko: "모든 페이지를 한 번씩 연 뒤" }),
        one: "540 MB",
        two: "930 MB",
      },
      {
        when: l.trans({
          en: "32 pages rendering at once, at the peak",
          ko: "32개 페이지를 동시에 렌더링할 때의 최고치",
        }),
        one: "890 MB",
        two: "1,160 MB",
      },
      {
        when: l.trans({ en: "After 30 seconds with no request", ko: "요청 없이 30초가 지난 뒤" }),
        one: "400 MB",
        two: "770 MB",
      },
    ];
    return (
      <Scroll>
        <Scroll.Slide id="akan-runtime" title={l.trans({ en: "Akan Runtime", ko: "Akan 런타임" })}>
          <Docs.Title>{l.trans({ en: "Akan Runtime", ko: "Akan 런타임" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Akan applications run on a Bun-based runtime that connects app code, generated artifacts, server routes, and pages. The app entry point (main.ts) starts the runtime, and Akan handles the server shape behind it.",
                ko: "Akan 애플리케이션은 앱 코드, 생성 산출물, 서버 라우트, 페이지를 연결하는 Bun 기반 런타임 위에서 실행됩니다. 앱 엔트리 포인트(main.ts)는 런타임을 시작하고, 그 뒤의 서버 구성은 Akan이 담당합니다.",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/main.ts"
              code={`import { AkanApp } from "akanjs/server/akanApp";

const run = async () => {
  await new AkanApp().start();
};
void run();`}
            />
            <div>
              {l.trans({
                en: "When Akan App starts, Akan Server prepares everything the app can serve. In practice, the runtime exposes four kinds of work.",
                ko: "Akan App이 실행되면 Akan Server가 앱이 제공할 기능들을 준비합니다. 실제 런타임은 크게 네 가지 작업을 제공합니다.",
              })}
            </div>
            <ul className="list-disc space-y-1 pl-6 md:pl-12">
              <li>
                {l.trans({
                  en: "Internal API (Queue, Timer, etc.): internal work that runs without a browser request.",
                  ko: "Internal API (Queue, Timer, etc.): 브라우저 요청 없이 내부에서 실행되는 큐, 타이머 같은 작업입니다.",
                })}
              </li>
              <li>
                {l.trans({
                  en: "API (HTTP, WebSocket): public communication for data requests and realtime updates.",
                  ko: "API (HTTP, WebSocket): 데이터 요청과 실시간 업데이트를 처리하는 HTTP, 웹소켓 통신 경로입니다.",
                })}
              </li>
              <li>
                {l.trans({
                  en: "SSR Pages (Web): web pages rendered by the server and sent to the browser.",
                  ko: "SSR Pages (Web): 서버가 렌더링해서 브라우저로 보내는 웹 페이지입니다.",
                })}
              </li>
              <li>
                {l.trans({
                  en: "CSR Page (Android, iOS): client-rendered pages used by native targets.",
                  ko: "CSR Page (Android, iOS): Android, iOS 같은 네이티브 target에서 사용하는 클라이언트 렌더링 페이지입니다.",
                })}
              </li>
            </ul>
            <Docs.Figure
              title={l.trans({ en: "Runtime overview", ko: "런타임 개요" })}
              image="runtime-overview"
              prompt={`
              Application source at the far left labelled "App Code", with an arrow into a large process at the centre
              left labelled "Akan App". Inside it, a smaller server, its outline traced as the red accent, labelled
              "Akan Server". Four arrows leave the server to the right, fanning out to four shapes stacked top to
              bottom: a small clock labelled "Internal API" with a smaller second line "queue · timer"; a pair of
              opposing arrows labelled "API" with a smaller second line "http · websocket"; a browser labelled "SSR
              Pages"; a phone labelled "CSR Pages".
            `}
              alt={l.trans({
                en: "App code runs in the Akan App, which runs the Akan Server, and the server exposes an internal API for queues and timers, an HTTP and WebSocket API, SSR pages for the web and CSR pages for Android and iOS.",
                ko: "앱 코드는 Akan App에서 실행되고 Akan App이 Akan 서버를 실행합니다. 서버는 큐·타이머용 내부 API, HTTP·WebSocket API, 웹용 SSR 페이지, Android·iOS용 CSR 페이지를 제공합니다.",
              })}
            />

            <div>
              {l.trans({
                en: "AKAN_REPLICA sets how many server processes each role gets; the default everywhere is 0,0,1, one all server and nothing else. With a single traffic replica there is nothing to balance, so Akan App runs that server inside its own process instead of spawning and proxying to it: one process in the container, and no proxy hop per request.",
                ko: "AKAN_REPLICA는 역할별 서버 프로세스 개수를 정하며, 어디서나 기본값은 0,0,1로 all 서버 하나뿐입니다. 트래픽 replica가 하나면 분산할 대상이 없으므로, Akan App은 그 서버를 spawn해 프록시하지 않고 자기 프로세스 안에서 실행합니다. 컨테이너에는 프로세스 하나만 있고 요청마다 프록시 홉이 없습니다.",
              })}
            </div>
            <ul className="list-disc space-y-1 pl-6 md:pl-12">
              <li>
                {l.trans({
                  en: "all: runs both federation and batch behavior in one server process. This is the default, and the shape almost every deployment ships.",
                  ko: "all: 하나의 서버 프로세스에서 federation과 batch 역할을 함께 실행합니다. 기본값이며, 대부분의 배포가 이 형태로 나갑니다.",
                })}
              </li>
              <li>
                {l.trans({
                  en: "federation: serves browser traffic such as pages, API calls, and WebSocket connections.",
                  ko: "federation: 페이지, API 호출, 웹소켓 연결 같은 브라우저 요청을 처리합니다.",
                })}
              </li>
              <li>
                {l.trans({
                  en: "batch: runs background work such as queues, timers, and scheduled jobs.",
                  ko: "batch: 큐, 타이머, 예약 작업 같은 백그라운드 작업을 실행합니다.",
                })}
              </li>
            </ul>
            <Docs.Figure
              title={l.trans({ en: "Default: one process, no gateway", ko: "기본값: 프로세스 하나, 게이트웨이 없음" })}
              image="runtime-solo"
              prompt={`
              One large container taking most of the frame, labelled "Container" at its top left. A browser labelled
              "Browser" outside it at the far left with an arrow into the large process. Inside the container, one large
              process spanning most of its width, its outline traced as the red accent, labelled "Akan App + Akan
              Server" on its top band, split into two halves by a vertical line: the left half holds a pair of opposing
              arrows labelled "Pages · API · WebSocket", the right half holds a small clock labelled "Queue · Timer ·
              Jobs". Below it, still inside the container, a smaller process labelled "RSC Worker", joined to the large
              process by a dashed line labelled "web only".
            `}
              alt={l.trans({
                en: "The browser reaches one process in the container where Akan App and Akan Server run together, serving pages, API and WebSocket and running queues, timers and jobs; a separate RSC worker process exists only for web.",
                ko: "브라우저는 컨테이너 안의 프로세스 하나에 닿고, 그 안에서 Akan 앱과 Akan 서버가 함께 페이지·API·웹소켓을 처리하고 큐·타이머·잡을 실행합니다. 별도의 RSC 워커 프로세스는 웹일 때만 있습니다.",
              })}
            />
            <div>
              {l.trans({
                en: "Five things bring the gateway back: two or more replicas, a batch-only replica that never listens, AKAN_SOLO=false, passing replica to new AkanApp(...), and akan start. Then Akan App spawns the servers and load-balances browser traffic across the ready federation and all processes.",
                ko: "gateway가 다시 사용되는 경우는 다섯 가지입니다. replica가 둘 이상일 때, listen하지 않는 batch 전용 replica가 있을 때, AKAN_SOLO=false일 때, new AkanApp(...)에 replica를 넘겼을 때, 그리고 akan start일 때입니다. 이때 Akan App은 서버들을 spawn하고 준비된 federation/all 프로세스로 브라우저 요청을 로드밸런싱합니다.",
              })}
            </div>
            <Docs.Figure
              title={l.trans({ en: "Replica and server modes", ko: "Replica와 server 모드" })}
              image="runtime-gateway"
              prompt={`
              One large container taking most of the frame, labelled "Container" at its top left. A browser labelled
              "Browser" outside it at the far left with an arrow into the gateway. Inside the container on the left, a
              process holding a small circle with four short spokes, its outline traced as the red accent, labelled
              "Akan App" with a smaller second line "gateway · load balancer". From it, three arrows fan right to three
              processes stacked vertically, each holding a pair of opposing arrows, labelled once "Federation Servers"
              with a smaller second line "pages · api · websocket". A fourth arrow reaches a process set apart at the
              bottom right, holding a small clock, labelled "Batch Server" with a smaller second line "queue · timer ·
              jobs".
            `}
              alt={l.trans({
                en: "The browser reaches the Akan App acting as gateway and load balancer inside the container; it spreads traffic over three federation servers for pages, API and WebSocket, and runs a batch server for queues, timers and jobs.",
                ko: "브라우저는 컨테이너 안에서 게이트웨이이자 로드 밸런서인 Akan 앱에 닿습니다. Akan 앱은 페이지·API·웹소켓 트래픽을 federation 서버 세 개로 나누고, 큐·타이머·잡을 위한 batch 서버를 실행합니다.",
              })}
            />
            <Docs.Alert type="info">
              {l.trans({
                en: "A single Akan App has built-in clustering. You can run multiple server replicas and let Akan App distribute traffic, without setting up separate local load-balancing tools such as nginx, docker compose, or pm2.",
                ko: "단일 Akan App은 clustering 기능을 기본으로 지원합니다. 여러 server replica를 실행하고 Akan App이 트래픽을 분산할 수 있으므로, nginx, docker compose, pm2 같은 별도 로컬 load-balancing 도구를 직접 구성하지 않아도 됩니다.",
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />
        <Scroll.Slide id="env-identity" title={l.trans({ en: "Identity And Environment", ko: "정체성과 환경" })}>
          <Docs.Title>{l.trans({ en: "Identity And Environment", ko: "정체성과 환경" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "The root .env file decides which organization, domain, environment, operation mode, and log level the app uses while it runs. Most projects keep these values stable, but changing them lets the same app behave like a local, debug, develop, or production-like service.",
                ko: "루트 .env 파일은 앱이 실행될 때 사용할 조직, 도메인, 환경, 동작 모드, 로그 수준을 정합니다. 대부분의 프로젝트에서는 이 값을 자주 바꾸지 않지만, 값을 바꾸면 같은 앱을 로컬용, 디버그용, 개발 서버용, 운영에 가까운 형태로 실행할 수 있습니다.",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title=".env"
              language="bash"
              code={`AKAN_PUBLIC_REPO_NAME=myorg
AKAN_PUBLIC_SERVE_DOMAIN="mydomain.com"
AKAN_PUBLIC_ENV=local
AKAN_PUBLIC_OPERATION_MODE=local
AKAN_PUBLIC_LOG_LEVEL=debug
AKAN_SEARCH_ENABLED=1
AKAN_SEARCH_TOKENIZER="unicode61 remove_diacritics 2"`}
            />
            <Docs.Alert type="warning">
              {l.trans({
                en: "Environment variables prefixed with AKAN_PUBLIC_ are public. They can be read by browser code, so never store secrets, private tokens, or credentials in them.",
                ko: "AKAN_PUBLIC_ 접두사가 붙은 환경변수는 공개 값입니다. 브라우저 코드에서도 읽을 수 있으므로 비밀키, 개인 토큰, 인증 정보는 절대 넣지 마세요.",
              })}
            </Docs.Alert>
            <div>
              {l.trans({
                en: "Four of those names answer who this app is and where it runs, and the first two are required:",
                ko: "이 중 네 개는 이 앱이 누구이며 어디서 도는지에 답하며, 앞의 두 개는 필수입니다:",
              })}
            </div>
            <Docs.OptionTable
              items={[
                {
                  key: "AKAN_PUBLIC_REPO_NAME",
                  type: "string",
                  tags: [l.trans({ en: "required", ko: "필수" })],
                  desc: l.trans({
                    en: "Organization or repository namespace, usually fixed for the life of the project.",
                    ko: "조직 또는 저장소 네임스페이스이며, 보통 프로젝트 수명 내내 고정입니다.",
                  }),
                },
                {
                  key: "AKAN_PUBLIC_SERVE_DOMAIN",
                  type: "string",
                  tags: [l.trans({ en: "required", ko: "필수" })],
                  desc: l.trans({
                    en: "The domain the app builds links, callbacks, and domain-based routes from.",
                    ko: "앱이 링크, 콜백, 도메인 기반 라우팅을 만들 때 쓰는 도메인입니다.",
                  }),
                },
                {
                  key: "AKAN_PUBLIC_ENV",
                  type: "local | debug | develop | main | testing",
                  default: "debug",
                  desc: l.trans({
                    en: "Which data set the app runs against, from local test data up to production-like main.",
                    ko: "앱이 어떤 데이터 기준으로 도는지 정합니다. 로컬 테스트 데이터부터 운영에 가까운 main까지입니다.",
                  }),
                },
                {
                  key: "AKAN_PUBLIC_OPERATION_MODE",
                  type: "local | edge | cloud | module",
                  default: l.trans({ en: "local when ENV=local, else cloud", ko: "ENV=local이면 local, 아니면 cloud" }),
                  desc: l.trans({
                    en: "Where clients connect: local runtime, cloud, or edge paths; module is only in the type.",
                    ko: "클라이언트가 연결할 곳입니다. 로컬 런타임, 클라우드, 엣지 경로 중 하나이며 module은 타입에만 있습니다.",
                  }),
                },
              ]}
            />
            <div>
              {l.trans({
                en: "In practice you move two of them together. Build a feature with ENV=local and OPERATION_MODE=local, switch ENV to debug or develop when you need shared data or shared services, and deploy with ENV=main against whichever operation mode the cluster serves:",
                ko: "실제로는 두 개를 같이 움직입니다. 기능을 만들 때는 ENV=local, OPERATION_MODE=local로 작업하고, 공용 데이터나 공용 서비스가 필요해지면 ENV를 debug나 develop으로 바꾸며, 배포할 때는 클러스터가 제공하는 operation mode에 맞춰 ENV=main으로 올립니다:",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title=".env"
              language="bash"
              code={`# Build a feature locally
AKAN_PUBLIC_ENV=local
AKAN_PUBLIC_OPERATION_MODE=local
AKAN_PUBLIC_LOG_LEVEL=debug

# Reproduce with shared test data
AKAN_PUBLIC_ENV=debug
AKAN_PUBLIC_OPERATION_MODE=local
AKAN_PUBLIC_LOG_LEVEL=debug

# Deploy production to a cloud server
AKAN_PUBLIC_ENV=main
AKAN_PUBLIC_OPERATION_MODE=cloud
AKAN_PUBLIC_LOG_LEVEL=info

# Deploy production to an edge server
AKAN_PUBLIC_ENV=main
AKAN_PUBLIC_OPERATION_MODE=edge
AKAN_PUBLIC_LOG_LEVEL=info`}
            />
            <div>
              {l.trans({
                en: "Two more narrow who reaches the server, for one only its own computer calls, such as the server a desktop app carries:",
                ko: "두 개는 서버에 닿는 쪽을 좁힙니다. 데스크톱 앱에 싣는 서버처럼 자기 컴퓨터만 부르는 서버용입니다:",
              })}
            </div>
            <Docs.OptionTable
              items={[
                {
                  key: "AKAN_LISTEN_HOST",
                  type: "string",
                  default: l.trans({ en: "every interface", ko: "모든 인터페이스" }),
                  desc: l.trans({
                    en: "The one address the server binds, such as 127.0.0.1.",
                    ko: "서버가 바인딩할 주소 하나입니다. 예: 127.0.0.1.",
                  }),
                },
                {
                  key: "AKAN_ALLOWED_HOSTS",
                  type: "host:port, …",
                  desc: l.trans({
                    en: "The Host headers it answers; any other request, socket upgrade and preflight included, gets 403. Unset, a dev server answers localhost, IP addresses and the app's own hosts, and a deployed one every Host; set, the list replaces either.",
                    ko: "응답할 Host 헤더입니다. 다른 요청은 소켓 업그레이드와 preflight까지 403을 받습니다. 설정하지 않으면 개발 서버는 localhost, IP 주소, 앱 자신의 호스트에, 배포된 서버는 모든 Host에 응답하며, 설정하면 이 목록이 둘 다를 대신합니다.",
                  }),
                },
              ]}
            />
            <Docs.Alert type="warning">
              {l.trans({
                en: "A server that renders pages calls itself at localhost:<PORT>, so list that in AKAN_ALLOWED_HOSTS too, and keep AKAN_LISTEN_HOST on an address localhost reaches.",
                ko: "페이지를 렌더링하는 서버는 localhost:<PORT>로 자기 자신을 부르므로, 그 주소도 AKAN_ALLOWED_HOSTS에 넣고 AKAN_LISTEN_HOST는 localhost가 닿는 주소로 둡니다.",
              })}
            </Docs.Alert>
            <div>
              {l.trans({
                en: "Dev routes (devtools, Studio, /_akan/hmr, the ssr-dev and csr-dev module registries, /__rsc/manifest) answer only localhost, IP addresses, the app's own hosts and AKAN_ALLOWED_HOSTS names, even on a server that answers every Host. Devtools opens in a local dev runtime; one more setting opens it elsewhere:",
                ko: "개발 라우트(devtools, Studio, /_akan/hmr, ssr-dev와 csr-dev 모듈 레지스트리, /__rsc/manifest)는 모든 Host에 응답하는 서버에서도 localhost, IP 주소, 앱 자신의 호스트, AKAN_ALLOWED_HOSTS의 이름에만 응답합니다. Devtools는 로컬 개발 런타임에서 열리며, 그 밖에서는 설정 하나가 엽니다:",
              })}
            </div>
            <Docs.OptionTable
              items={[
                {
                  key: "AKAN_DEVTOOLS",
                  type: "true | false",
                  default: l.trans({ en: "local dev runtime only", ko: "로컬 개발 런타임에서만" }),
                  desc: l.trans({
                    en: "false closes devtools and Studio everywhere. true opens them outside a local runtime to a caller that sends AKAN_LOG_DEBUG_HEADER, set to at least 32 characters, as x-akan-debug or in the form a browser is shown.",
                    ko: "false는 어디서든 devtools와 Studio를 닫습니다. true는 로컬 런타임 밖에서, 32자 이상으로 설정한 AKAN_LOG_DEBUG_HEADER 값을 x-akan-debug로 보내거나 브라우저에 보이는 폼으로 제출한 호출자에게 엽니다.",
                  }),
                },
              ]}
            />
            <div>
              {l.trans({
                en: "One more decides whose forwarded headers name the caller. Unset or *, that is X-Real-IP, else the leftmost X-Forwarded-For entry. Given a list, X-Forwarded-For is walked from the nearest hop past every trusted proxy instead, X-Real-IP counting only without it. List your load balancer's and ingress's own addresses, or a CIDR holding only them:",
                ko: "하나는 누구의 전달 헤더를 호출자 주소로 믿을지 정합니다. 설정하지 않거나 *이면 X-Real-IP를, 없으면 X-Forwarded-For의 맨 왼쪽 값을 읽습니다. 목록을 주면 X-Forwarded-For를 가장 가까운 hop부터 신뢰하는 프록시를 건너뛰며 읽고, X-Real-IP는 X-Forwarded-For가 없을 때만 씁니다. 로드 밸런서와 ingress 자신의 주소나, 그것만 담은 CIDR을 넣습니다:",
              })}
            </div>
            <Docs.OptionTable
              items={[
                {
                  key: "AKAN_TRUSTED_PROXIES",
                  type: "CIDR, … | private | none | *",
                  default: l.trans({ en: "private ranges", ko: "사설 대역" }),
                  desc: l.trans({
                    en: "Proxies besides loopback whose headers are believed; a list replaces the private ranges. Any other peer's forwarded host, scheme and port are dropped. private lets any pod in them name any caller, so pair it with a NetworkPolicy admitting only the ingress.",
                    ko: "loopback 외에 전달 헤더를 믿을 프록시입니다. 목록을 주면 사설 대역을 대신합니다. 그 밖의 peer가 보낸 전달 host·scheme·port는 버립니다. private을 넣으면 그 대역의 어느 pod든 아무 호출자 주소나 댈 수 있으니, ingress만 들이는 NetworkPolicy와 함께 씁니다.",
                  }),
                },
                {
                  key: "AKAN_PREFIX_ADOPT",
                  type: "trusted-proxies",
                  default: l.trans({ en: "unset", ko: "없음" }),
                  desc: l.trans({
                    en: "trusted-proxies takes x-forwarded-prefix as the path the app is served under, from a peer AKAN_TRUSTED_PROXIES names by address, CIDR or private. That proxy must overwrite or strip the header. An Akan host needs none of this.",
                    ko: "trusted-proxies로 두면 AKAN_TRUSTED_PROXIES에 주소, CIDR 또는 private으로 적은 peer가 보낸 x-forwarded-prefix를 앱이 서빙되는 경로로 씁니다. 그 프록시는 이 헤더를 덮어쓰거나 지워야 합니다. Akan 호스트 아래에서는 필요 없습니다.",
                  }),
                },
                {
                  key: "AKAN_TRACE_ADOPT",
                  type: "trusted-proxies",
                  default: l.trans({ en: "unset", ko: "없음" }),
                  desc: l.trans({
                    en: "trusted-proxies takes an incoming traceparent or x-request-id as the request's id, from a peer AKAN_TRUSTED_PROXIES names by address, CIDR or private; unset, it is only a link. That proxy must overwrite or strip both headers.",
                    ko: "trusted-proxies로 두면 AKAN_TRUSTED_PROXIES에 주소, CIDR 또는 private으로 적은 peer가 보낸 traceparent나 x-request-id를 요청의 id로 씁니다. 설정하지 않으면 link로만 남습니다. 그 프록시는 두 헤더를 덮어쓰거나 지워야 합니다.",
                  }),
                },
                {
                  key: "HTTP_PROXY / HTTPS_PROXY",
                  type: "URL",
                  default: l.trans({ en: "unset", ko: "없음" }),
                  desc: l.trans({
                    en: "Sends the server's own fetches, remote images too, by name through this proxy, which has to refuse private addresses.",
                    ko: "원격 이미지를 포함해 서버가 보내는 fetch를 이름 그대로 이 프록시로 보냅니다. 사설 주소는 그 프록시가 거절해야 합니다.",
                  }),
                },
              ]}
            />
            <div>
              {l.trans({
                en: 'A guard that believes other proxies than AKAN_TRUSTED_PROXIES names them itself, in the same words: `context.getClientIp({ proxies: "10.0.3.7" })`. Each of them must set or append `X-Forwarded-For`, never pass it on as the caller sent it. The list holds for that one answer. `null` means the address is not known, so refuse the call.',
                ko: 'AKAN_TRUSTED_PROXIES와 다른 프록시를 믿는 guard는 같은 형식으로 직접 적습니다: `context.getClientIp({ proxies: "10.0.3.7" })`. 적은 프록시는 `X-Forwarded-For`를 새로 쓰거나 덧붙여야 하며, 호출자가 보낸 값을 그대로 넘기면 안 됩니다. 이 목록은 그 답에만 적용됩니다. `null`은 주소를 알 수 없다는 뜻이니 호출을 거절합니다.',
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />
        <Scroll.Slide id="env-database" title={l.trans({ en: "Database Variables", ko: "데이터베이스 환경변수" })}>
          <Docs.Title>{l.trans({ en: "Database Variables", ko: "데이터베이스 환경변수" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    Which database mode a deployment runs and where its data lives are the deployment's to say. These
                    variables win over the same values in <code>env.server.ts</code>, so one image can serve several
                    deployments:
                  </span>
                ),
                ko: (
                  <span>
                    배포가 어떤 데이터베이스 모드로 돌고 데이터가 어디에 있는지는 배포가 정합니다. 아래 변수는{" "}
                    <code>env.server.ts</code>에 적은 같은 값보다 우선하므로, 이미지 하나로 여러 배포를 할 수 있습니다:
                  </span>
                ),
              })}
            </div>
            <Docs.OptionTable
              items={[
                {
                  key: "AKAN_DATABASE_MODE",
                  type: "single | multiple | cluster",
                  default: l.trans({ en: "the first declared mode", ko: "첫 번째로 선언한 모드" }),
                  desc: l.trans({
                    en: "One of `database.modes`; a deployment of a build that declares several must set it.",
                    ko: "`database.modes` 중 하나이며, 여러 모드를 선언한 빌드의 배포는 반드시 설정합니다.",
                  }),
                },
                {
                  key: "AKAN_SQLITE_DIR",
                  type: "string",
                  default: l.trans({ en: "/workspace/sqlite in the image", ko: "이미지에서는 /workspace/sqlite" }),
                  desc: l.trans({
                    en: "Where the database and `single`'s queue file go. Unset: `sqlite/`, or `local/apps/<app>/` in operation mode `local`.",
                    ko: "데이터베이스와 `single`의 큐 파일을 두는 곳입니다. 없으면 `sqlite/`, operation mode가 `local`이면 `local/apps/<app>/`입니다.",
                  }),
                },
                {
                  key: "SQLITE_DATABASE_PATH",
                  type: "string",
                  desc: l.trans({
                    en: "Moves the database file alone, in `single` and `multiple`; it wins over `AKAN_SQLITE_DIR`.",
                    ko: "`single`과 `multiple`의 데이터베이스 파일 하나만 옮기며, `AKAN_SQLITE_DIR`보다 우선합니다.",
                  }),
                },
                {
                  key: "AKAN_SOLID_DB_PATH",
                  type: "string",
                  desc: l.trans({
                    en: "The SQLite file where `single` keeps its cache, queue and pubsub.",
                    ko: "`single`이 캐시, 큐, PubSub을 두는 SQLite 파일입니다.",
                  }),
                },
                {
                  key: "POSTGRES_URL",
                  type: "string",
                  desc: l.trans({
                    en: "The `cluster` database (alias `POSTGRES_URI`), with pool size and SSL in its query string.",
                    ko: "`cluster`의 데이터베이스이며(별칭 `POSTGRES_URI`), 풀 크기와 SSL은 쿼리 문자열에 적습니다.",
                  }),
                },
                {
                  key: "POSTGRES_HOST",
                  type: "string",
                  default: "localhost",
                  desc: l.trans({
                    en: "The URL in parts, with `POSTGRES_PORT`, `POSTGRES_DATABASE`, `POSTGRES_USER`, `POSTGRES_PASSWORD`.",
                    ko: "같은 URL을 나눠 적으며, `POSTGRES_PORT`, `POSTGRES_DATABASE`, `POSTGRES_USER`, `POSTGRES_PASSWORD`와 함께 씁니다.",
                  }),
                },
                {
                  key: "POSTGRES_INSIGHT_URL",
                  type: "string",
                  desc: l.trans({
                    en: "Logs the SQL console in on `cluster`, as a role that may read base columns only.",
                    ko: "`cluster`에서 SQL 콘솔이 로그인할 URL이며, 기본 컬럼만 읽을 수 있는 role이어야 합니다.",
                  }),
                },
                {
                  key: "REDIS_URI",
                  type: "string",
                  tags: [l.trans({ en: "required outside local", ko: "local 밖에서 필수" })],
                  desc: l.trans({
                    en: "The one Redis every instance of `multiple` or `cluster` shares; `rediss://` turns on TLS.",
                    ko: "`multiple`과 `cluster`의 모든 인스턴스가 함께 쓰는 Redis이며, `rediss://`로 TLS를 켭니다.",
                  }),
                },
                {
                  key: "AKAN_STORAGE_SHARED",
                  type: "true | 1",
                  desc: l.trans({
                    en: "Every instance mounts one upload volume; disk uploads in `multiple` and `cluster` need it.",
                    ko: "모든 인스턴스가 같은 업로드 볼륨을 마운트한다는 뜻이며, `multiple`과 `cluster`의 디스크 업로드에 필요합니다.",
                  }),
                },
              ]}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    An app that declares <code>{'database: { modes: ["single", "cluster"] }'}</code> ships one image
                    that serves both of these:
                  </span>
                ),
                ko: (
                  <span>
                    <code>{'database: { modes: ["single", "cluster"] }'}</code>를 선언한 앱은 이미지 하나로 아래 두
                    배포를 모두 실행합니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title=".env"
              language="bash"
              showLineNumbers={false}
              code={`# An edge site: one container, its SQLite files on a volume
AKAN_PUBLIC_OPERATION_MODE=edge
AKAN_DATABASE_MODE=single
AKAN_SQLITE_DIR=/data

# The same image on a cloud cluster
AKAN_PUBLIC_OPERATION_MODE=cloud
AKAN_DATABASE_MODE=cluster
POSTGRES_URL=postgres://app:…@db.internal:5432/app?max=20&ssl=require
REDIS_URI=redis://redis.internal:6379`}
            />
            <ul className="my-4 list-disc space-y-2 pl-5">
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        Only local development may skip <code>REDIS_URI</code>.
                      </strong>{" "}
                      A developer machine falls back to localhost, or to <code>REDIS_HOST</code> when{" "}
                      <code>akan start</code> runs against a shared environment.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>REDIS_URI</code>를 생략할 수 있는 곳은 로컬 개발뿐입니다.
                      </strong>{" "}
                      개발자 PC에서는 localhost를 쓰고, <code>akan start</code>가 공용 환경에 붙어 실행될 때는{" "}
                      <code>REDIS_HOST</code>를 씁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A PgBouncer in transaction mode needs no setting;</strong> the server notices it at boot.
                      Pool size and SSL go in the query string of <code>POSTGRES_URL</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>transaction 모드의 PgBouncer는 설정이 필요 없습니다.</strong> 서버가 부팅할 때 알아챕니다.
                      풀 크기와 SSL은 <code>POSTGRES_URL</code>의 쿼리 문자열에 적습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>Uploads need storage every instance reads.</strong> A deployed <code>multiple</code> or{" "}
                    <code>cluster</code> app keeps them in object storage, or on one volume every instance mounts with{" "}
                    <code>AKAN_STORAGE_SHARED=true</code>. Outside development, an upload to a disk only one instance
                    reads is refused.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>업로드는 모든 인스턴스가 읽는 곳에 둡니다.</strong> 배포된 <code>multiple</code>이나{" "}
                    <code>cluster</code> 앱은 업로드를 오브젝트 스토리지나, 모든 인스턴스가 마운트한 볼륨 하나에 두고{" "}
                    <code>AKAN_STORAGE_SHARED=true</code>를 설정합니다. 개발 환경 밖에서는 인스턴스 하나만 읽는
                    디스크로의 업로드가 거부됩니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />
        <Scroll.Slide id="env-secrets" title={l.trans({ en: "Secret Variables", ko: "비밀 환경변수" })}>
          <Docs.Title>{l.trans({ en: "Secret Variables", ko: "비밀 환경변수" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    <code>akan build</code> puts no secret value of <code>env/env.server.&lt;env&gt;.ts</code> into the
                    built server. A string under a secret-named key (password, secret, token, apiKey, privateKey, …) or
                    a URL carrying a password is read at start from a variable named after its key path.{" "}
                    <code>akan secret-env &lt;app&gt;</code> lists an environment's variables and writes them as a
                    Kubernetes Secret or a dotenv file.
                  </span>
                ),
                ko: (
                  <span>
                    <code>akan build</code>는 <code>env/env.server.&lt;env&gt;.ts</code>의 비밀 값을 빌드한 서버에 넣지
                    않습니다. 비밀 이름의 키(password, secret, token, apiKey, privateKey 등) 아래의 문자열과 비밀번호가
                    든 URL은 서버가 시작할 때 키 경로에서 이름을 딴 환경변수에서 읽습니다.{" "}
                    <code>akan secret-env &lt;app&gt;</code>은 한 환경의 변수를 나열하고, Kubernetes Secret이나 dotenv
                    파일로 써 줍니다.
                  </span>
                ),
              })}
            </div>
            <Docs.OptionTable
              items={[
                {
                  key: "<KEY>__<KEY>",
                  type: "string",
                  desc: l.trans({
                    en: "A secret's key path, each key in upper snake case joined with `__`: `security.sso.google.clientSecret` is `SECURITY__SSO__GOOGLE__CLIENT_SECRET`. An array holding a secret is one variable holding JSON.",
                    ko: "비밀 값의 키 경로이며, 키마다 대문자 snake case로 바꿔 `__`로 잇습니다. `security.sso.google.clientSecret`은 `SECURITY__SSO__GOOGLE__CLIENT_SECRET`입니다. 비밀 값이 든 배열은 JSON을 담은 변수 하나가 됩니다.",
                  }),
                },
                {
                  key: "JWT_SECRET",
                  type: "string",
                  desc: l.trans({
                    en: "`security.jwtSecret`. `database.postgres.url`, `.password` and `.insightUrl` likewise keep `POSTGRES_URL`, `POSTGRES_PASSWORD` and `POSTGRES_INSIGHT_URL`.",
                    ko: "`security.jwtSecret`입니다. `database.postgres.url`, `.password`, `.insightUrl`도 마찬가지로 `POSTGRES_URL`, `POSTGRES_PASSWORD`, `POSTGRES_INSIGHT_URL`을 그대로 씁니다.",
                  }),
                },
                {
                  key: "AKAN_ENV_NAMES",
                  type: "string",
                  default: l.trans({ en: "written by the build", ko: "빌드가 기록" }),
                  desc: l.trans({
                    en: "The names the built server reads, in `akan.env.json` and the Dockerfile. A server with one of them unset or empty does not start: it names each one and `akan secret-env <app> --env <env>` in a line, and exits with 1.",
                    ko: "빌드된 서버가 읽는 변수 이름 목록이며 `akan.env.json`과 Dockerfile에 적힙니다. 이 중 하나라도 없거나 비어 있으면 서버는 시작하지 않고, 빠진 이름과 `akan secret-env <app> --env <env>`를 한 줄로 알린 뒤 1로 종료합니다.",
                  }),
                },
              ]}
            />
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>Set these before running an image built with 3.3.0.</strong> On Kubernetes, apply the Secret{" "}
                    <code>akan secret-env --out</code> writes and name it in the container's <code>envFrom</code>.
                    Earlier images still hold the values, so rotate them once the new ones are live.{" "}
                    <code>akan start</code>, <code>akan test</code>, <code>--profile</code> builds and desktop and
                    mobile builds read the env file as written.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>3.3.0으로 빌드한 이미지를 돌리기 전에 이 변수들을 설정해야 합니다.</strong> Kubernetes에서는{" "}
                    <code>akan secret-env --out</code>이 쓴 Secret을 apply하고 컨테이너의 <code>envFrom</code>에
                    적습니다. 이전 이미지에는 값이 그대로 남아 있으니, 새 이미지가 배포되면 그 비밀 값을 교체하세요.{" "}
                    <code>akan start</code>, <code>akan test</code>, <code>--profile</code> 빌드, 데스크톱·모바일 빌드는
                    env 파일을 적힌 그대로 읽습니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />
        <Scroll.Slide id="env-search" title={l.trans({ en: "Text Search Variables", ko: "텍스트 검색 환경변수" })}>
          <Docs.Title>{l.trans({ en: "Text Search Variables", ko: "텍스트 검색 환경변수" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Full-text search is on unless you switch it off, and both of its variables are deployment-wide decisions rather than per-process ones, so give every process in one deployment the same pair.",
                ko: "전문 검색은 끄지 않는 한 켜져 있고, 두 변수 모두 프로세스별이 아니라 배포 전체의 결정이므로 한 배포의 모든 프로세스에 같은 값을 주세요.",
              })}
            </div>
            <Docs.OptionTable
              items={[
                {
                  key: "AKAN_SEARCH_ENABLED",
                  type: "0 | 1 | false | true",
                  default: l.trans({ en: "unset means on", ko: "미설정이면 on" }),
                  desc: l.trans({
                    en: "Turns the full-text index off, reversibly.",
                    ko: "전문 검색 색인을 끄며, 되돌릴 수 있습니다.",
                  }),
                },
                {
                  key: "AKAN_SEARCH_TOKENIZER",
                  type: "string",
                  default: "unicode61 remove_diacritics 2",
                  desc: l.trans({
                    en: "fts5 tokenizer (Postgres: unicode61 or trigram); `database.search.tokenizer` in env.server.ts wins.",
                    ko: "색인에 쓰는 fts5 토크나이저이며(Postgres는 unicode61 또는 trigram), env.server.ts의 `database.search.tokenizer`가 우선합니다.",
                  }),
                },
              ]}
            />
            <Docs.Alert type="warning">
              {l.trans({
                en: "Changing the tokenizer writes a new index from the mirror on the next boot, once for all processes restarted together. On SQLite it is written beside the old one, which searches read until the new one is whole; the file needs room for both.",
                ko: "토크나이저를 바꾸면 다음 부팅에서 미러로부터 새 색인을 만들며, 함께 재시작한 프로세스 전체에서 한 번만 만듭니다. SQLite에서는 기존 색인 옆에 만들고, 완성될 때까지 검색은 기존 색인을 읽습니다. 그동안 파일에는 둘 다 들어갈 공간이 필요합니다.",
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />
        <Scroll.Slide id="env-logging" title={l.trans({ en: "Logging Variables", ko: "로깅 환경변수" })}>
          <Docs.Title>{l.trans({ en: "Logging Variables", ko: "로깅 환경변수" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "The level ladder is trace, verbose, debug, info, warn, error, and three destinations read it independently: the container's stdout, the rotating log file, and any sink the app registered. Everything else here decides how much structure travels with a record and who is allowed to ask for more.",
                ko: "레벨 사다리는 trace, verbose, debug, info, warn, error이고, 세 목적지가 이를 각각 따로 읽습니다. 컨테이너 stdout, 회전 로그 파일, 그리고 앱이 등록한 sink입니다. 나머지 변수들은 레코드에 얼마나 많은 구조가 함께 실려 가는지, 그리고 누가 더 많은 것을 요구할 수 있는지를 정합니다.",
              })}
            </div>
            <Docs.OptionTable
              items={[
                {
                  key: "AKAN_PUBLIC_LOG_LEVEL",
                  type: "trace | verbose | debug | info | warn | error",
                  default: "info",
                  desc: l.trans({
                    en: "How much runtime output the console carries; the deprecated log means info.",
                    ko: "콘솔에 보낼 런타임 로그의 양입니다. 폐기된 log는 info를 뜻합니다.",
                  }),
                },
                {
                  key: "AKAN_LOG_STDOUT_LEVEL",
                  type: "trace | verbose | debug | info | warn | error",
                  default: "AKAN_PUBLIC_LOG_LEVEL",
                  desc: l.trans({
                    en: "What goes to the container's stdout, in either format; info is the production pick.",
                    ko: "형식과 무관하게 컨테이너 stdout으로 나가는 레벨입니다. 운영 권장은 info입니다.",
                  }),
                },
                {
                  key: "AKAN_LOG_FILE_LEVEL",
                  type: "trace | verbose | debug | info | warn | error",
                  default: "trace",
                  desc: l.trans({
                    en: "How much structured Logger output goes to files, independent of the console level.",
                    ko: "파일에 저장할 structured Logger 출력 범위이며, 터미널 로그 레벨과 별도로 동작합니다.",
                  }),
                },
                {
                  key: "AKAN_LOG_FORMAT",
                  type: "text | ndjson | ndjson-only",
                  default: "text",
                  desc: l.trans({
                    en: "text for people; ndjson makes stdout one JSON record per line, ndjson-only the file too.",
                    ko: "text는 사람이 읽는 줄입니다. ndjson은 stdout을 한 줄에 JSON 레코드 하나로, ndjson-only는 회전 파일까지 JSON으로 씁니다.",
                  }),
                },
                {
                  key: "AKAN_LOG_TO_FILE",
                  type: "0 | 1",
                  default: "1",
                  desc: l.trans({
                    en: "Writes gateway and child logs to runtime/logs; off in the production image.",
                    ko: "gateway와 child 로그를 runtime/logs에 씁니다. 프로덕션 이미지에서는 꺼져 있습니다.",
                  }),
                },
                {
                  key: "AKAN_LOG_DIR",
                  type: "string",
                  default: "runtime/logs",
                  desc: l.trans({
                    en: "Where file logging writes, when the default directory is not where the volume is mounted.",
                    ko: "볼륨이 기본 디렉터리에 마운트되어 있지 않을 때, 파일 로그가 쓸 경로입니다.",
                  }),
                },
                {
                  key: "AKAN_LOG_MAX_SIZE_MB",
                  type: "number",
                  default: "50",
                  desc: l.trans({
                    en: "Create the next sequence file when a process log reaches this size.",
                    ko: "프로세스별 로그 파일이 이 크기에 도달하면 다음 sequence 파일을 만듭니다.",
                  }),
                },
                {
                  key: "AKAN_LOG_MAX_FILES",
                  type: "number",
                  default: "100",
                  desc: l.trans({
                    en: "Keep this many rotated files per process key, such as gateway or child-0.",
                    ko: "gateway 또는 child-0 같은 process key별로 보관할 회전 로그 파일 개수입니다.",
                  }),
                },
                {
                  key: "AKAN_LOG_FILE_MODE",
                  type: "octal",
                  default: "600",
                  desc: l.trans({
                    en: "The file mode of each log file; 640 lets a log collector's group read it.",
                    ko: "로그 파일의 권한입니다. 640이면 로그 수집기가 속한 그룹도 읽을 수 있습니다.",
                  }),
                },
                {
                  key: "AKAN_LOG_CONTEXT",
                  type: "0 | 1",
                  default: "1",
                  desc: l.trans({
                    en: "Tags each call's records with traceId, endpoint and origin; independent of AKAN_TRACE.",
                    ko: "각 호출의 레코드에 traceId, 엔드포인트, origin을 붙입니다. AKAN_TRACE와는 별개입니다.",
                  }),
                },
                {
                  key: "AKAN_LOG_STREAM",
                  type: "0 | 1",
                  default: "0",
                  desc: l.trans({
                    en: "1 forwards child records to the gateway always, not only while akan logs or .tail listens.",
                    ko: "1이면 akan logs나 .tail이 구독하지 않아도 child가 항상 gateway로 레코드를 올립니다.",
                  }),
                },
                {
                  key: "AKAN_LOG_STREAM_TOKEN",
                  type: "string",
                  default: l.trans({ en: "unset — route absent", ko: "미설정 — 라우트 없음" }),
                  desc: l.trans({
                    en: "Mounts GET /_akan/app/logs (SSE) for this bearer, which also unlocks health detail and metrics; whitespace keeps it off.",
                    ko: "이 bearer 토큰에게 GET /_akan/app/logs(SSE)를 열고 health 상세와 metrics도 엽니다. 안에 공백이 있으면 열지 않습니다.",
                  }),
                },
                {
                  key: "AKAN_STATUS_TOKEN",
                  type: "string",
                  default: l.trans({ en: "unset — detail in local only", ko: "미설정 — local에서만 상세" }),
                  desc: l.trans({
                    en: "The bearer that unlocks health detail and metrics and nothing else; give this one to a scraper or monitor.",
                    ko: "health 상세와 metrics만 여는 bearer 토큰입니다. scraper나 모니터에는 이 토큰을 줍니다.",
                  }),
                },
                {
                  key: "AKAN_LOG_CANONICAL",
                  type: "0 | 1 | all | slow",
                  default: "0",
                  desc: l.trans({
                    en: "One record per call at its end; 1 or all logs every call, slow only failed or slow ones.",
                    ko: "호출이 끝날 때 레코드 하나를 씁니다. 1·all은 모든 호출을, slow는 실패했거나 느린 호출만 씁니다.",
                  }),
                },
                {
                  key: "AKAN_LOG_FLIGHT",
                  type: "0 | 1",
                  default: "0",
                  desc: l.trans({
                    en: "Buffers each call's last 64 sub-level records; promotes them if it failed or ran slow.",
                    ko: "호출마다 레벨 아래 레코드 최근 64건을 들고 있다가, 실패했거나 느리면 올립니다.",
                  }),
                },
                {
                  key: "AKAN_LOG_FLIGHT_MS",
                  type: "number",
                  default: "1000",
                  desc: l.trans({
                    en: "A call at least this long is slow, for the flight recorder and the slow canonical mode.",
                    ko: "이 시간 이상 걸린 호출을 느린 호출로 봅니다. flight recorder와 canonical의 slow 모드가 함께 씁니다.",
                  }),
                },
                {
                  key: "AKAN_LOG_FLIGHT_MAX",
                  type: "number",
                  default: "65536",
                  desc: l.trans({
                    en: "Caps the records the process holds at once; a call past the cap runs unrecorded.",
                    ko: "프로세스가 동시에 들고 있을 레코드 상한이고, 넘치면 그 호출은 기록 없이 진행합니다.",
                  }),
                },
                {
                  key: "AKAN_LOG_SLOW_STATEMENT_MS",
                  type: "number | off",
                  default: "200",
                  desc: l.trans({
                    en: "A SQL statement whose wait and run reach this writes one SlowStatement warning, once a minute per statement; off or 0 turns it off.",
                    ko: "기다린 시간과 실행 시간을 더해 이 값에 닿은 SQL 문은 SlowStatement 경고 한 줄을 씁니다. 같은 문은 1분에 한 번만 쓰고, off나 0이면 끕니다.",
                  }),
                },
                {
                  key: "AKAN_QUERY_PLAN_IGNORE",
                  type: "fingerprints | all",
                  default: l.trans({ en: "unset — every statement checked", ko: "미설정 — 모든 문 검사" }),
                  desc: l.trans({
                    en: "Local dev and signal tests: comma-separated fingerprints the query-plan check skips; all turns it off.",
                    ko: "local 개발과 signal 테스트에서 씁니다. 쿼리 플랜 검사가 건너뛸 fingerprint를 쉼표로 나열하고, all이면 검사를 끕니다.",
                  }),
                },
                {
                  key: "AKAN_LOG_BUFFER",
                  type: "number",
                  default: "2000",
                  desc: l.trans({
                    en: "How many records the in-memory hub keeps for akan logs and the SSE stream to replay.",
                    ko: "akan logs와 SSE 스트림이 되돌려 보낼 수 있도록 메모리 허브가 들고 있는 레코드 수입니다.",
                  }),
                },
                {
                  key: "AKAN_LOG_BUFFER_MB",
                  type: "number",
                  default: "4",
                  desc: l.trans({
                    en: "The same buffer's byte ceiling; whichever limit is reached first applies.",
                    ko: "같은 버퍼의 바이트 상한이며, 둘 중 먼저 걸리는 쪽이 적용됩니다.",
                  }),
                },
                {
                  key: "AKAN_LOG_DEBUG_HEADER",
                  type: "string",
                  default: l.trans({ en: "unset — local only", ko: "미설정 — local에서만" }),
                  desc: l.trans({
                    en: "The secret x-akan-debug must carry outside local to log that one request at trace and answer it with Server-Timing. With AKAN_DEVTOOLS=true it also opens devtools and Studio, when it has at least 32 characters.",
                    ko: "local 밖에서 x-akan-debug 헤더가 이 비밀값을 담아야 그 요청 하나를 trace로 기록하고 Server-Timing으로 답합니다. AKAN_DEVTOOLS=true이면 이 값이 32자 이상일 때 devtools와 Studio도 이 값으로 열립니다.",
                  }),
                },
                {
                  key: "AKAN_CLIENT_REPORT_KEY",
                  type: "string",
                  default: l.trans({ en: "unset — made at start", ko: "미설정 — 시작할 때 생성" }),
                  desc: l.trans({
                    en: "A secret of at least 32 characters that signs the id a page view carries for option.setClientReport. Set the same value on every gateway or pod so each takes the others' ids.",
                    ko: "option.setClientReport에서 페이지 뷰가 가지는 id를 서명하는 32자 이상의 비밀값입니다. 모든 gateway나 pod에 같은 값을 두어야 서로의 id를 받습니다.",
                  }),
                },
              ]}
            />
            <div>
              {l.trans({
                en: "The ring the gateway (or the solo replica) keeps for akan logs --replay and .trace holds AKAN_LOG_BUFFER records or AKAN_LOG_BUFFER_MB, 2,000 or 4 MB by default, whichever fills first, and the older record goes first.",
                ko: "gateway(또는 단독 replica)가 akan logs --replay와 .trace를 위해 유지하는 링은 AKAN_LOG_BUFFER건 또는 AKAN_LOG_BUFFER_MB(기본 2,000건, 4MB) 중 먼저 차는 쪽까지 보관하고, 오래된 레코드부터 밀려납니다.",
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />
        <Scroll.Slide id="get-env" title={l.trans({ en: "getEnv()", ko: "getEnv()" })}>
          <Docs.Title>{l.trans({ en: "getEnv()", ko: "getEnv()" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "getEnv() is the runtime helper that turns .env values into the information your app actually uses. Instead of hand-writing API URLs or WebSocket URLs, app code can read the prepared values from getEnv().",
                ko: "getEnv()는 .env 값을 앱이 실제로 사용할 런타임 정보로 정리해 주는 helper입니다. API URL이나 웹소켓 URL을 직접 조합하지 않고, 앱 코드에서는 getEnv()가 준비한 값을 읽어 사용할 수 있습니다.",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="Using getEnv()"
              code={`import { getEnv } from "akanjs/base";

const env = getEnv();

env.clientHttpUri; // app URL
env.serverHttpUri; // API URL
env.serverWsUri;   // WebSocket URL`}
            />
            <div className="space-y-1">
              <div className={panelRecipe()}>
                <div className="font-bold">{l.trans({ en: "Local mode", ko: "로컬 모드" })}</div>
                <div className="mt-2 text-sm leading-relaxed text-foreground/70">
                  {l.trans({
                    en: "When OPERATION_MODE is local, getEnv() points the browser and API client to your local Akan runtime, usually localhost:8282.",
                    ko: "OPERATION_MODE가 local이면 getEnv()는 브라우저와 API 클라이언트가 내 로컬 Akan 런타임을 바라보도록 합니다. 보통 localhost:8282를 사용합니다.",
                  })}
                </div>
                <Code.Snippet
                  className="w-full"
                  title="local"
                  language="bash"
                  code={`AKAN_PUBLIC_OPERATION_MODE=local
clientHttpUri=http://localhost:8282
serverHttpUri=http://localhost:8282/api
serverWsUri=ws://localhost:8282`}
                />
              </div>
              <div className={panelRecipe()}>
                <div className="font-bold">{l.trans({ en: "Cloud / edge mode", ko: "클라우드 / 엣지 모드" })}</div>
                <div className="mt-2 text-sm leading-relaxed text-foreground/70">
                  {l.trans({
                    en: "When OPERATION_MODE is cloud or edge, getEnv() builds service URLs from the app name, environment, and serve domain.",
                    ko: "OPERATION_MODE가 cloud 또는 edge이면 getEnv()는 앱 이름, 환경, 서비스 도메인을 조합해 서비스 URL을 만듭니다.",
                  })}
                </div>
                <Code.Snippet
                  className="w-full"
                  title="cloud / edge"
                  language="bash"
                  code={`AKAN_PUBLIC_APP_NAME=myapp
AKAN_PUBLIC_ENV=main
AKAN_PUBLIC_SERVE_DOMAIN=akanjs.com

serverHttpUri=https://myapp-main.mydomain.com/api
serverWsUri=wss://myapp-main.mydomain.com`}
                />
              </div>
            </div>
            <Docs.Alert type="info">
              {l.trans({
                en: "Use getEnv() when application code needs runtime addresses or environment identity. It keeps URL decisions in one place and makes local, cloud, and edge modes easier to switch.",
                ko: "앱 코드에서 런타임 주소나 환경 식별 정보가 필요할 때는 getEnv()를 사용하세요. URL 결정이 한곳에 모이기 때문에 local, cloud, edge 모드를 더 쉽게 전환할 수 있습니다.",
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />
        <Scroll.Slide id="openapi-json" title={l.trans({ en: "OpenAPI JSON", ko: "OpenAPI JSON" })}>
          <Docs.Title>{l.trans({ en: "OpenAPI JSON", ko: "OpenAPI JSON" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Akan can expose the HTTP query and mutation surface declared in signal files as an OpenAPI 3.1 document. This is useful when you want to connect Swagger, Redoc, external clients, or SDK generation tools to the same API shape Akan already uses.",
                ko: "Akan은 signal 파일에 선언된 HTTP query/mutation 표면을 OpenAPI 3.1 문서로 노출할 수 있습니다. Swagger, Redoc, 외부 클라이언트, SDK 생성 도구를 Akan이 이미 사용하는 API 형태에 연결할 때 유용합니다.",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/main.ts"
              code={`import { AkanApp } from "akanjs/server/akanApp";

const run = async () => {
  await new AkanApp("./server", { openapi: true }).start();
};
void run();`}
            />
            <div>
              {l.trans({
                en: "The document is at the root of the app, beside the API prefix: localhost:8282/openapi.json in local mode.",
                ko: "문서는 API prefix 안이 아니라 앱의 루트에 있습니다. 로컬 모드에서는 localhost:8282/openapi.json입니다.",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="Read the OpenAPI document"
              language="bash"
              code={`curl http://localhost:8282/openapi.json`}
            />
            <ul className="my-4 list-disc space-y-2 pl-5">
              <li>
                <Docs.CodeText>
                  {l.trans({
                    en: "It names the address you read it at, such as `https://myapp.com/api`, so a client made from it needs no base URL. Where a proxy does not pass on the host and the scheme, or the app does not declare the domain, it says `./api`, and some generators then need the address by hand.",
                    ko: "문서에는 읽은 주소가 `https://myapp.com/api`처럼 그대로 적히므로, 만든 클라이언트에 base URL을 넣을 필요가 없습니다. 프록시가 host와 scheme을 전달하지 않거나 앱에 선언하지 않은 도메인이면 `./api`로 적히고, 생성기에 따라 주소를 직접 넣어야 합니다.",
                  })}
                </Docs.CodeText>
              </li>
              <li>
                <Docs.CodeText>
                  {l.trans({
                    en: "A query argument declared `Any`, such as the `args` of a root list, is one string of JSON text: `JSON.stringify(value)`.",
                    ko: "root 목록의 `args`처럼 `Any`로 선언한 query 인자는 JSON 문자열 하나입니다. `JSON.stringify(value)`로 보냅니다.",
                  })}
                </Docs.CodeText>
              </li>
              <li>
                <Docs.CodeText>
                  {l.trans({
                    en: "A model that a request and an answer describe differently appears twice, the request's as `<Name>Request`.",
                    ko: "요청과 응답에서 모양이 다른 모델은 두 번 나오며, 요청 쪽 이름은 `<Name>Request`입니다.",
                  })}
                </Docs.CodeText>
              </li>
            </ul>
            <div className="space-y-1">
              {[
                {
                  title: l.trans({ en: "App option", ko: "앱 옵션" }),
                  desc: l.trans({
                    en: "Use this when the app should always expose OpenAPI JSON in that entry point.",
                    ko: "해당 앱 엔트리 포인트에서 항상 OpenAPI JSON을 노출해야 할 때 사용합니다.",
                  }),
                  value: `new AkanApp("./server", { openapi: true })`,
                },
                {
                  title: l.trans({ en: "Environment variable", ko: "환경변수" }),
                  desc: l.trans({
                    en: "Use this when deployment or local scripts should decide whether the endpoint is available.",
                    ko: "배포 환경이나 로컬 스크립트에서 endpoint 노출 여부를 결정해야 할 때 사용합니다.",
                  }),
                  value: "AKAN_OPENAPI=true",
                },
                {
                  title: l.trans({ en: "Server option", ko: "서버 옵션" }),
                  desc: l.trans({
                    en: "Use this when you start AkanServer directly instead of going through AkanApp.",
                    ko: "AkanApp을 거치지 않고 AkanServer를 직접 시작할 때 사용합니다.",
                  }),
                  value: `new AkanServer("myapp", env, "all", lib, { openapi: true })`,
                },
              ].map(({ title, desc, value }) => (
                <div key={title} className={panelRecipe()}>
                  <div className="font-bold text-foreground">{title}</div>
                  <div className="mt-2 text-sm leading-relaxed text-foreground/70">{desc}</div>
                  <div className="mt-3 rounded bg-muted px-2 py-1 font-mono text-xs break-all text-foreground/80">
                    {value}
                  </div>
                </div>
              ))}
            </div>
            <Docs.Alert type="warning">
              {l.trans({
                en: "OpenAPI JSON is opt-in. Enable it only for environments where exposing API structure is acceptable, because it describes routes, request fields, response schemas, and guard metadata.",
                ko: "OpenAPI JSON은 명시적으로 켜야 노출됩니다. route, 요청 필드, 응답 schema, guard 메타데이터를 설명하므로 API 구조 노출이 허용되는 환경에서만 켜세요.",
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />
        <Scroll.Slide id="module-selection" title={l.trans({ en: "Selective Module Boot", ko: "모듈 선택 실행" })}>
          <Docs.Title>{l.trans({ en: "Selective Module Boot", ko: "모듈 선택 실행" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "An app mounts every module its libraries declare. The modules option narrows that: name the modules a process serves and Akan boots only those and their dependencies. A module left out has no service, signal, route or scheduled job, so one codebase can run as small processes, such as a batch worker with only its own domain.",
                ko: "앱은 라이브러리가 선언한 모든 모듈을 마운트합니다. modules 옵션은 범위를 좁힙니다. 프로세스가 담당할 모듈을 지정하면 Akan은 그 모듈과 의존하는 모듈만 부팅합니다. 빠진 모듈은 service, signal, route, 예약 작업이 모두 없으므로, 하나의 코드베이스를 자기 도메인만 가진 batch worker 같은 작은 프로세스로 나눠 실행할 수 있습니다.",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/main.ts"
              code={`import { AkanApp } from "akanjs/server/akanApp";

const run = async () => {
  await new AkanApp("./server", { modules: ["article"] }).start();
};
void run();`}
            />
            <div>
              {l.trans({
                en: "Dependencies are followed for you, so you list entry points instead of the whole graph. A named module pulls in every service and signal it injects, and every model its cascade removes or its relation fields point to.",
                ko: "의존성은 프레임워크가 따라가므로 전체 그래프가 아니라 진입점만 적으면 됩니다. 지정한 모듈은 자신이 주입하는 service와 signal, 그리고 cascade로 삭제하거나 relation 필드가 가리키는 model을 함께 끌어옵니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "disableModules and disableLibs work from the other end: mount everything except what you name and whatever reaches it. disableLibs takes a library's name and stands for every module it registers. Both are accepted wherever modules is, and as AKAN_DISABLE_MODULES and AKAN_DISABLE_LIBS in the environment. A module named in both modules and an exclusion is left out.",
                ko: "disableModules와 disableLibs는 반대편에서 좁힙니다. 지정한 대상과 그것을 참조하는 모듈만 빼고 전부 마운트합니다. disableLibs는 라이브러리 이름을 받아 그 라이브러리가 등록한 모듈 전부를 뜻합니다. 둘 다 modules를 쓰는 곳 어디서나 쓸 수 있고, 환경변수로는 AKAN_DISABLE_MODULES와 AKAN_DISABLE_LIBS입니다. modules와 제외 옵션에 같은 모듈을 적으면 빠집니다.",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/main.ts"
              code={`import { AkanApp } from "akanjs/server/akanApp";

const run = async () => {
  await new AkanApp("./server", { disableLibs: ["social"], disableModules: ["legacyImport"] }).start();
};
void run();`}
            />
            <div className="space-y-1">
              {[
                {
                  title: l.trans({ en: "App option", ko: "앱 옵션" }),
                  desc: l.trans({
                    en: "Use this when the entry point itself decides which modules the process serves. Every replica it spawns gets the same selection.",
                    ko: "이 엔트리 포인트가 담당할 모듈을 코드에서 정할 때 사용합니다. 여기서 생성되는 모든 replica가 같은 선택을 받습니다.",
                  }),
                  value: `new AkanApp("./server", { modules: ["article"] })`,
                },
                {
                  title: l.trans({ en: "Environment variable", ko: "환경변수" }),
                  desc: l.trans({
                    en: "Use this when deployment decides the split, so one image can run as different processes without a second entry point.",
                    ko: "배포 환경에서 분리 방식을 정할 때 사용합니다. 엔트리 포인트를 새로 만들지 않고 같은 이미지를 다른 프로세스로 실행할 수 있습니다.",
                  }),
                  value: "AKAN_MODULES=article,file",
                },
                {
                  title: l.trans({ en: "Server option", ko: "서버 옵션" }),
                  desc: l.trans({
                    en: "Use this when you start AkanServer directly instead of going through AkanApp.",
                    ko: "AkanApp을 거치지 않고 AkanServer를 직접 시작할 때 사용합니다.",
                  }),
                  value: `new AkanServer("myapp", env, "all", lib, { modules: ["article"] })`,
                },
              ].map(({ title, desc, value }) => (
                <div key={title} className={panelRecipe()}>
                  <div className="font-bold text-foreground">{title}</div>
                  <div className="mt-2 text-sm leading-relaxed text-foreground/70">{desc}</div>
                  <div className="mt-3 rounded bg-muted px-2 py-1 font-mono text-xs break-all text-foreground/80">
                    {value}
                  </div>
                </div>
              ))}
            </div>
            <Docs.Alert type="warning">
              {l.trans({
                en: "Selection narrows the enabled set rather than replacing it, so it never turns on a module whose service is disabled. A module that reaches a disabled one goes with it. Endpoints of a module left out do not exist, so a client that calls one gets a 404.",
                ko: "선택은 활성화된 모듈 집합을 좁힐 뿐이라 service가 비활성화된 모듈을 켜지는 않습니다. 빠진 모듈을 참조하는 모듈은 함께 빠집니다. 빠진 모듈의 endpoint는 존재하지 않으므로 클라이언트가 호출하면 404가 됩니다.",
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />
        <Scroll.Slide
          id="health-metrics-logs"
          title={l.trans({ en: "Health, Metrics, Logs", ko: "상태 확인, 메트릭, 로그" })}
        >
          <Docs.Title>{l.trans({ en: "Health, Metrics, Logs", ko: "상태 확인, 메트릭, 로그" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Akan runtime exposes simple ways to check whether the app is alive, how busy it is, and what it is doing. In local development, these are mostly useful when a page does not load or a background job seems stuck.",
                ko: "Akan 런타임은 앱이 살아있는지, 얼마나 바쁜지, 지금 무엇을 하고 있는지 확인할 수 있는 간단한 방법을 제공합니다. 로컬 개발에서는 페이지가 열리지 않거나 백그라운드 작업이 멈춘 것처럼 보일 때 유용합니다.",
              })}
            </div>
            <div className="space-y-1">
              <div className={panelRecipe({ padding: "row" })}>
                <div className="font-bold">{l.trans({ en: "Health", ko: "상태 확인" })}</div>
                <div className="mt-2 text-sm leading-relaxed text-foreground/70">
                  {l.trans({
                    en: "Use this to check whether the server processes are running and ready. A solo replica answers it itself, in the same shape the gateway uses, so a probe reads one contract either way. Outside local, a caller without the AKAN_STATUS_TOKEN (or log stream token) bearer gets only { status }.",
                    ko: "서버 프로세스가 실행 중이고 준비되었는지 확인할 때 사용합니다. solo replica는 gateway와 같은 형태로 직접 응답하므로, probe는 두 경우 모두 같은 형식을 읽습니다. local이 아니면 AKAN_STATUS_TOKEN(또는 로그 스트림 토큰) bearer가 없는 호출은 { status }만 받습니다.",
                  })}
                </div>
                <Code.Snippet
                  className="w-full"
                  title="health"
                  language="bash"
                  code={`curl -H "Authorization: Bearer $AKAN_STATUS_TOKEN" http://localhost:8282/_akan/app/health`}
                />
              </div>
              <div className={panelRecipe({ padding: "row" })}>
                <div className="font-bold">{l.trans({ en: "Metrics", ko: "메트릭" })}</div>
                <div className="mt-2 text-sm leading-relaxed text-foreground/70">
                  {l.trans({
                    en: "Use this to see runtime counts such as active requests, WebSocket connections, rooms, and process metrics. Outside local it answers 401 without the same bearer.",
                    ko: "활성 요청, 웹소켓 연결, room, 프로세스 지표 같은 런타임 수치를 확인할 때 사용합니다. local이 아니면 같은 bearer 없이는 401로 답합니다.",
                  })}
                </div>
                <Code.Snippet
                  className="w-full"
                  title="metrics"
                  language="bash"
                  code={`curl -H "Authorization: Bearer $AKAN_STATUS_TOKEN" http://localhost:8282/_akan/app/metrics`}
                />
              </div>
              <div className={panelRecipe({ padding: "row" })}>
                <div className="font-bold">{l.trans({ en: "Logs", ko: "로그" })}</div>
                <div className="mt-2 text-sm leading-relaxed text-foreground/70">
                  {l.trans({
                    en: "Use AKAN_PUBLIC_LOG_LEVEL to choose how much detail appears in the terminal. AkanApp also stores gateway and child process output in runtime/logs by default, using AKAN_LOG_FILE_LEVEL for structured Logger output and rotating files by date and size.",
                    ko: "터미널에 어느 정도 자세한 로그를 볼지는 AKAN_PUBLIC_LOG_LEVEL로 조절합니다. AkanApp은 기본적으로 gateway와 child process 출력을 runtime/logs에 저장하며, structured Logger 출력은 AKAN_LOG_FILE_LEVEL 기준으로 저장하고 날짜와 크기 기준으로 파일을 회전합니다.",
                  })}
                </div>
                <Code.Snippet
                  className="w-full"
                  title="logs"
                  language="bash"
                  code={`AKAN_PUBLIC_LOG_LEVEL=debug
AKAN_LOG_FILE_LEVEL=trace
AKAN_MEMORY_LOG=1
AKAN_LOG_MAX_SIZE_MB=50
AKAN_LOG_MAX_FILES=100`}
                />
                <div className="mt-2 text-sm leading-relaxed text-foreground/70">
                  {l.trans({
                    en: "File names include app name, environment, operation mode, local date, process key, and sequence. Direct console.log calls from child servers are captured through stdout/stderr pipes; direct gateway console.log calls are not part of Logger sink capture.",
                    ko: "파일명에는 app name, environment, operation mode, 로컬 날짜, process key, sequence가 포함됩니다. child server의 직접 console.log 호출은 stdout/stderr pipe를 통해 저장되지만, gateway process의 직접 console.log 호출은 Logger sink 캡처 대상이 아닙니다.",
                  })}
                </div>
              </div>
            </div>
            <Docs.Flow
              title={l.trans({ en: "Runtime checks", ko: "런타임 점검" })}
              nodes={{
                developer: { label: l.trans({ en: "Developer", ko: "개발자" }) },
                gateway: {
                  label: l.trans({ en: "Akan App", ko: "Akan 앱" }),
                  lines: [l.trans({ en: "(gateway or solo)", ko: "(게이트웨이 또는 솔로)" })],
                },
                health: { label: "/_akan/app/health" },
                metrics: { label: "/_akan/app/metrics" },
                logs: { label: l.trans({ en: "Terminal Logs", ko: "터미널 로그" }) },
                status: { label: l.trans({ en: "Running / Ready", ko: "실행 중 / 준비 완료" }) },
                numbers: { label: l.trans({ en: "Requests, Sockets, Memory", ko: "요청, 소켓, 메모리" }) },
                details: { label: l.trans({ en: "Debug Details", ko: "디버그 상세" }) },
              }}
              edges={[
                ["developer", "gateway"],
                ["gateway", "health"],
                ["gateway", "metrics"],
                ["gateway", "logs"],
                ["health", "status"],
                ["metrics", "numbers"],
                ["logs", "details"],
              ]}
            />
            <Docs.Alert type="info">
              {l.trans({
                en: "Start with health when the app does not respond. Use metrics when the app responds but feels busy. Increase LOG_LEVEL or enable AKAN_MEMORY_LOG when you need more terminal detail.",
                ko: "앱이 응답하지 않으면 먼저 health를 확인하세요. 응답은 하지만 바빠 보이면 metrics를 확인합니다. 더 자세한 터미널 정보가 필요할 때는 LOG_LEVEL을 올리거나 AKAN_MEMORY_LOG를 켭니다.",
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Scroll.Slide id="memory" title={l.trans({ en: "Memory And Replicas", ko: "메모리와 replica" })}>
          <Docs.Title>{l.trans({ en: "Memory And Replicas", ko: "메모리와 replica" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A replica that serves pages is two processes: the server and its RSC worker. This is what this docs site, with 203 pages, used on Linux with 4 CPUs.",
                ko: "페이지를 서비스하는 replica는 서버와 RSC worker, 두 프로세스입니다. 아래는 203개 페이지가 있는 이 문서 사이트가 Linux(CPU 4개)에서 쓴 메모리입니다.",
              })}
            </div>
            <Docs.Table columns={memoryColumns} rows={memoryRows} />
            <ul className="list-disc space-y-1 pl-5">
              <li>
                {l.trans({
                  en: "Give one replica a limit of 1 GB, and more when many pages render at once: each one in progress adds 4 to 7 MB.",
                  ko: "replica 하나에는 1GB 한도를 주고, 동시에 렌더링하는 페이지가 많으면 늘립니다. 렌더링 중인 페이지 하나가 4~7MB를 더 씁니다.",
                })}
              </li>
              <li>
                {l.trans({
                  en: "The replica count decides most of the memory: each further replica adds about 400 MB. Add one when the CPU is busy, not to be safe.",
                  ko: "메모리는 대부분 replica 수가 결정합니다. 하나 늘릴 때마다 약 400MB가 더 듭니다. 여유분이 아니라 CPU가 바쁠 때 늘립니다.",
                })}
              </li>
              <li>
                {l.trans({
                  en: "Two replicas and the gateway of an app with about 30 pages run in 512 MB, up to about 40 pages a second beside 20 slow downloads. Set 1 GB for twice that. 256 MB is too little for two replicas.",
                  ko: "페이지가 30개쯤인 앱은 512MB에서 replica 2개와 gateway를 돌리며, 초당 40페이지쯤과 느린 다운로드 20개까지 감당합니다. 그 두 배라면 1GB를 줍니다. 256MB는 replica 2개에 부족합니다.",
                })}
              </li>
              <li>
                {l.trans({
                  en: "A page worker is replaced before the container runs out of memory. The workers of all replicas share 55% of it; `AKAN_RSC_WORKER_MAX_RSS_MB` sets a limit for each instead.",
                  ko: "컨테이너의 메모리가 바닥나기 전에 page worker를 교체합니다. 모든 replica의 worker가 컨테이너 메모리의 55%를 나눠 쓰며, `AKAN_RSC_WORKER_MAX_RSS_MB`로 worker마다 한도를 직접 정할 수 있습니다.",
                })}
              </li>
              <li>
                {l.trans({
                  en: "Memory that stays high right after a burst is not a leak. It falls once requests stop; watch the level it returns to.",
                  ko: "요청이 몰린 직후 메모리가 높은 것은 누수가 아닙니다. 요청이 멈추면 내려가므로, 내려온 뒤의 값을 지켜봅니다.",
                })}
              </li>
            </ul>
            <div>{l.trans({ en: "When a process fails:", ko: "프로세스가 실패할 때:" })}</div>
            <Docs.OptionTable
              items={[
                {
                  key: "AKAN_UPSTREAM_WAIT_MS",
                  type: "number (ms)",
                  default: "5000",
                  desc: l.trans({
                    en: "How long the gateway holds a request for a replica to be ready before it answers 503.",
                    ko: "준비된 replica가 없을 때 gateway가 요청을 붙들고 기다리는 시간입니다. 지나면 503입니다.",
                  }),
                },
                {
                  key: "AKAN_FATAL_UNHANDLED_REJECTION",
                  type: "0 | 1",
                  default: "0",
                  desc: l.trans({
                    en: "1 ends the process on an unhandled rejection, where it is only logged and reported.",
                    ko: "1이면 처리되지 않은 rejection에서 프로세스를 끝냅니다. 기본은 기록하고 보고만 합니다.",
                  }),
                },
              ]}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />
        <Scroll.Slide id="hosted-apps" title={l.trans({ en: "Hosted Apps", ko: "호스팅 앱" })}>
          <Docs.Title>{l.trans({ en: "Hosted Apps", ko: "호스팅 앱" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A server can serve other built apps under a path of its own. Each hosted app is a separate process with its own env and database. It starts on the first request under its path and stops after idleMs with no open request or socket, so an unused app takes no memory; the next request starts it again.",
                ko: "서버는 다른 빌드된 앱을 자기 경로 아래에서 서비스할 수 있습니다. 호스팅되는 앱은 env와 데이터베이스를 따로 가진 별도 프로세스입니다. 그 경로로 첫 요청이 오면 시작하고 idleMs 동안 열린 요청과 소켓이 없으면 멈추므로, 쓰지 않는 앱은 메모리를 차지하지 않습니다. 다음 요청이 오면 다시 시작합니다.",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/lib/option.ts"
              code={`import { AkanOption } from "akanjs/server";

export const option = new AkanOption().hostApps({
  path: "/apps",
  apps: {
    ticket: {
      dir: "/srv/apps/ticket",
      env: { AKAN_PUBLIC_APP_NAME: "ticket", AKAN_PUBLIC_ENV: "main", AKAN_SSR: "false", AKAN_CSR: "true" },
    },
  },
  admit: (req) => (req.headers.has("cookie") ? undefined : new Response("Sign in first", { status: 401 })),
});`}
            />
            <div>
              <div>
                {l.trans({
                  en: "/apps/ticket/api/list reaches the ticket app as /api/list, and its websocket and /mcp travel the same way. A redirect or cookie the app sends back is moved under /apps/ticket.",
                  ko: "/apps/ticket/api/list는 ticket 앱에 /api/list로 도착하고, 웹소켓과 /mcp도 같은 방식으로 전달됩니다. 앱이 돌려준 redirect와 쿠키는 /apps/ticket 아래로 옮겨집니다.",
                })}
              </div>
              <div className="mt-2">
                {l.trans({
                  en: "apps is a record, or a function from a name to its spec for apps decided at run time; a name is lowercase letters, digits, - and _, and one apps does not know answers 404.",
                  ko: "apps는 record이거나, 실행 중에 정해지는 앱을 위해 이름을 받아 spec을 돌려주는 함수입니다. 이름은 영문 소문자·숫자·-·_만 쓰고, 모르는 이름은 404로 답합니다.",
                })}
              </div>
              <div className="mt-2">
                {l.trans({
                  en: "admit runs before every request and socket: return a Response to answer it yourself, or { headers, context } to add headers to what the app receives and to name the caller.",
                  ko: "admit은 모든 요청과 소켓보다 먼저 실행됩니다. Response를 돌려주면 직접 답하고, { headers, context }를 돌려주면 앱이 받는 요청에 헤더를 더하고 호출자를 알려줍니다.",
                })}
              </div>
            </div>
            <div>
              {l.trans({
                en: "A hosted app runs on the host's origin, so host only apps you trust as much as the host: the app receives the host's cookies and Authorization, and its pages can read the host's pages and the other apps'. Decide who may reach an app in admit, and give an app that must stay apart a host of its own.",
                ko: "호스팅되는 앱은 호스트의 origin에서 실행되므로 호스트만큼 신뢰하는 앱만 올리세요. 앱은 호스트의 쿠키와 Authorization을 받고, 앱의 페이지는 호스트와 다른 앱의 페이지를 읽을 수 있습니다. 누가 앱에 닿을 수 있는지는 admit에서 정하고, 분리해야 하는 앱은 별도 호스트에 올리세요.",
              })}
            </div>
            <Docs.OptionTable
              items={[
                {
                  key: "dir",
                  type: "string",
                  tags: [l.trans({ en: "required", ko: "필수" })],
                  desc: l.trans({
                    en: "The built app's folder, such as dist/apps/ticket.",
                    ko: "빌드된 앱의 폴더입니다. 예: dist/apps/ticket.",
                  }),
                },
                {
                  key: "entry",
                  type: "string",
                  default: "main.js",
                  desc: l.trans({
                    en: "The file to start, relative to dir. A source folder with no main.js starts main.ts.",
                    ko: "dir 기준으로 시작할 파일입니다. main.js가 없는 소스 폴더는 main.ts로 시작합니다.",
                  }),
                },
                {
                  key: "env",
                  type: "Record<string, string>",
                  desc: l.trans({
                    en: "The app's own variables. The host passes on PATH, HOME and the like, and none of its own env or secrets.",
                    ko: "앱 자신의 환경변수입니다. 호스트는 PATH, HOME 같은 것만 넘기고 자기 env와 secret은 넘기지 않습니다.",
                  }),
                },
                {
                  key: "idleMs",
                  type: "number",
                  default: l.trans({ en: "300000 (5 minutes)", ko: "300000 (5분)" }),
                  desc: l.trans({
                    en: "How long the app stays up with nothing open. 0 never stops it.",
                    ko: "열린 것이 없을 때 앱을 유지하는 시간입니다. 0이면 멈추지 않습니다.",
                  }),
                },
                {
                  key: "startTimeoutMs",
                  type: "number",
                  default: l.trans({ en: "15000 (15 seconds)", ko: "15000 (15초)" }),
                  desc: l.trans({
                    en: "How long a request waits for the app to start before it answers 503.",
                    ko: "요청이 앱의 시작을 기다리는 시간입니다. 넘으면 503으로 답합니다.",
                  }),
                },
              ]}
            />
            <div>
              {l.trans({
                en: "The host counts open requests and sockets, and a scheduled job keeps its app up while it runs. Work that nothing open shows, such as a save debounced after the last socket closed, holds the app up with ServerHold. A stop waits for held work too, up to the shutdown timeout.",
                ko: "호스트는 열린 요청과 소켓을 세고, 예약 작업은 실행되는 동안 자기 앱을 유지합니다. 마지막 소켓이 닫힌 뒤 debounce된 저장처럼 열린 것으로 드러나지 않는 작업은 ServerHold로 앱을 붙잡습니다. 종료도 붙잡힌 작업을 shutdown timeout까지 기다립니다.",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/ticket/lib/_export/export.service.ts"
              code={`import { ServerHold } from "akanjs/service";

await ServerHold.during("export", () => this.writeExport(exportId));`}
            />
            <div>
              <div>
                {l.trans({
                  en: "With AKAN_SSR=false and AKAN_CSR=true the app serves its screens too: /apps/ticket/ opens its CSR document, and its routes, links, API calls, sockets, fonts and Image files all stay below /apps/ticket, so it also runs in an iframe of the host's page.",
                  ko: "AKAN_SSR=false와 AKAN_CSR=true를 주면 앱이 화면도 서빙합니다. /apps/ticket/은 앱의 CSR 문서를 열고, 라우트·링크·API 호출·소켓·폰트·Image 파일이 모두 /apps/ticket 아래에 머물러 호스트 페이지의 iframe 안에서도 동작합니다.",
                })}
              </div>
              <div className="mt-2">
                {l.trans({
                  en: "The app's code names no mount: it writes /list and the browser shows /apps/ticket/en/list. A root URL written by hand, such as an img src of /logo.png or a fetch of /api, is not moved, so use Image and the generated fetch. Pages rendered on the server are not served under a mount.",
                  ko: "앱 코드는 마운트를 쓰지 않습니다. /list라고 쓰면 브라우저는 /apps/ticket/en/list를 보여줍니다. img src에 직접 쓴 /logo.png나 fetch의 /api처럼 손으로 쓴 루트 URL은 옮겨지지 않으므로 Image와 생성된 fetch를 쓰세요. 서버에서 렌더링하는 페이지는 마운트 아래에서 서빙하지 않습니다.",
                })}
              </div>
            </div>
            <div>
              <div>
                {l.trans({
                  en: "A hosted app needs no sign-in of its own. The host checks its session in admit and returns context, any JSON value naming the caller, and the app reads it as HostContext: an argument with .with(HostContext), or HostContext.of(context) in a guard.",
                  ko: "호스팅 앱은 자체 로그인이 필요 없습니다. 호스트가 admit에서 세션을 확인하고 호출자를 나타내는 JSON 값을 context로 돌려주면, 앱은 이를 HostContext로 읽습니다. 인자는 .with(HostContext)로, 가드에서는 HostContext.of(context)로 읽습니다.",
                })}
              </div>
              <div className="mt-2">
                {l.trans({
                  en: "A caller cannot send one. The host drops every x-akan-host-* header it receives, and the app believes the value only with a token its host made when it started the app. A fetch call a page makes while rendering on the server carries the same value to the app's own API, and never to another origin.",
                  ko: "호출자는 이 값을 보낼 수 없습니다. 호스트는 받은 x-akan-host-* 헤더를 모두 버리고, 앱은 호스트가 앱을 시작할 때 만든 토큰이 함께 온 값만 믿습니다. 페이지가 서버에서 렌더링하며 보내는 fetch 호출도 같은 값을 앱 자신의 API에 전달하고, 다른 origin에는 보내지 않습니다.",
                })}
              </div>
              <div className="mt-2">
                {l.trans({
                  en: "An endpoint taking .with(HostContext) refuses a call that has none, so a public endpoint declares { nullable: true } or leaves it out. A socket keeps the value its handshake had.",
                  ko: ".with(HostContext)를 받는 엔드포인트는 값이 없는 호출을 거부하므로, 공개 엔드포인트는 { nullable: true }로 선언하거나 받지 않습니다. 소켓은 handshake 때의 값을 유지합니다.",
                })}
              </div>
            </div>
            <Code.Snippet
              className="w-full"
              title="host: lib/option.ts"
              code={`admit: async (req) => {
  const session = await sessionOf(req);
  if (!session) return new Response("Sign in first", { status: 401 });
  return { context: { userId: session.userId, role: session.role } };
},`}
            />
            <Code.Snippet
              className="w-full"
              title="app: lib/ticket/ticket.signal.ts"
              code={`export class TicketEndpoint extends endpoint(srv.ticket, ({ query }) => ({
  myTickets: query([cnst.LightTicket], { guards: [Public] })
    .with(HostContext)
    .exec(async function (host) {
      const { userId } = host as { userId: string; role: string };
      return await this.ticketService.listOf(userId);
    }),
})) {}`}
            />
            <div>
              <div>
                {l.trans({
                  en: "The app's MCP endpoint is reached the same way, at /apps/ticket/mcp: admit runs first, so a tool reads the caller the host named as HostContext, and the host can name an agent there. When the app asks for a token itself, its resource and the metadata document its challenge points at are named below the mount.",
                  ko: "앱의 MCP 엔드포인트도 같은 방식으로 /apps/ticket/mcp에서 닿습니다. admit이 먼저 실행되므로 도구는 호스트가 지정한 호출자를 HostContext로 읽고, 호스트는 여기서 에이전트를 지정할 수 있습니다. 앱이 직접 토큰을 요구할 때는 리소스와 challenge가 가리키는 메타데이터 문서가 마운트 아래 주소로 표기됩니다.",
                })}
              </div>
              <div className="mt-2">
                {l.trans({
                  en: "Where the app issues no token itself, admit has to sign MCP clients in: answer a call without a valid token with 401, and name the caller of any other in context. A client nobody signed in does not see the guarded tools, and the host's log says so once.",
                  ko: "앱이 토큰을 직접 발급하지 않으면 admit이 MCP 클라이언트를 로그인시켜야 합니다. 유효한 토큰이 없는 호출에는 401로 답하고, 나머지는 호출자를 context로 알려 주세요. 로그인하지 않은 클라이언트에는 guard가 있는 도구가 보이지 않으며, 호스트 로그가 이를 한 번 알립니다.",
                })}
              </div>
            </div>
            <div>
              <div>
                {l.trans({
                  en: "A page on another origin, such as a native app's, can frame a hosted app, but the host's cookie is not sent in that frame. Put a short-lived pass right after the app's name, as in /apps/ticket/~<pass>/en, and return it from admit as segment. The app gets /en, and every address its page builds keeps the pass.",
                  ko: "네이티브 앱처럼 origin이 다른 페이지도 호스팅 앱을 iframe으로 열 수 있지만, 그 안에서는 호스트의 쿠키가 전송되지 않습니다. /apps/ticket/~<pass>/ko처럼 앱 이름 바로 뒤에 수명이 짧은 pass를 넣고, admit에서 segment로 돌려주세요. 앱은 /ko를 받고, 앱의 페이지가 만드는 주소는 모두 pass를 유지합니다.",
                })}
              </div>
              <div className="mt-2">
                {l.trans({
                  en: "frameAncestors names who may frame that response. Anyone holding the address holds the pass, so bind it to one app and let it expire soon.",
                  ko: "frameAncestors에는 그 응답을 iframe으로 열 수 있는 곳을 적습니다. 주소를 가진 사람은 pass도 가지므로, 앱 하나에만 쓰이고 곧 만료되게 하세요.",
                })}
              </div>
            </div>
            <Code.Snippet
              className="w-full"
              title="host: lib/option.ts"
              code={`admit: async (req, name) => {
  const segment = new URL(req.url).pathname.split("/")[3] ?? "";
  if (!segment.startsWith("~")) return await admitBySession(req);
  const pass = await verifyPass(segment.slice(1), name);
  if (!pass) return new Response("Expired", { status: 401 });
  return { segment, frameAncestors: ["app://localhost", "https://app.localhost"], context: { userId: pass.userId } };
},`}
            />
            <div>
              <div>
                {l.trans({
                  en: "One build can serve many tenants, each on its own data. admit returns tenant beside context, and the host starts a process per tenant with the spec apps(name, tenant) returns, so that spec's env names the tenant's folders: AKAN_SQLITE_DIR for its databases, AKAN_WORKSPACE_ROOT for its stored files.",
                  ko: "빌드 하나로 여러 테넌트를 각자의 데이터 위에서 서빙할 수 있습니다. admit이 context와 함께 tenant를 돌려주면 호스트는 apps(name, tenant)가 돌려준 spec으로 테넌트마다 프로세스를 시작하므로, 그 spec의 env가 테넌트의 폴더를 정합니다. 데이터베이스는 AKAN_SQLITE_DIR, 저장 파일은 AKAN_WORKSPACE_ROOT입니다.",
                })}
              </div>
              <div className="mt-2">
                {l.trans({
                  en: "Tenants share the app's URL, each stops when idle and wakes for its own cron jobs, and the app's code reads and writes as if it were alone. A tenant name is up to 64 letters, digits, - and _, and apps must be a function once admit names one.",
                  ko: "테넌트들은 앱의 URL을 공유하고, 각자 유휴 시 멈추고 자기 cron 작업에 맞춰 깨어나며, 앱 코드는 혼자인 것처럼 읽고 씁니다. 테넌트 이름은 64자 이하의 영문자·숫자·-·_만 쓰고, admit이 테넌트를 지정하면 apps는 함수여야 합니다.",
                })}
              </div>
              <div className="mt-2">
                {l.trans({
                  en: "Tenants run one build, so an app that signs users in itself gets its own signing secret per tenant in env, or takes the caller from HostContext.",
                  ko: "테넌트들은 같은 빌드를 실행하므로, 직접 로그인을 처리하는 앱은 env로 테넌트마다 다른 서명 secret을 주거나 호출자를 HostContext에서 읽으세요.",
                })}
              </div>
            </div>
            <Code.Snippet
              className="w-full"
              title="host: lib/option.ts"
              code={`option.hostApps({
  path: "/apps",
  apps: (name, tenant) =>
    name === "ticket" && tenant
      ? {
          dir: "/srv/apps/ticket",
          env: { ...ticketEnv, AKAN_SQLITE_DIR: \`/data/\${tenant}/ticket\`, AKAN_WORKSPACE_ROOT: \`/data/\${tenant}/ticket\` },
        }
      : null,
  admit: async (req) => {
    const session = await sessionOf(req);
    if (!session) return new Response("Sign in first", { status: 401 });
    return { tenant: session.orgId, context: { userId: session.userId, role: session.role } };
  },
});`}
            />
            <div>
              <div>
                {l.trans({
                  en: "A stopped app still runs its cron jobs: the host starts it shortly before a job's next tick, and it stops again once the job is done. A job that fires every minute would keep the app from ever resting, so give it wake.",
                  ko: "멈춘 앱도 cron 작업은 실행합니다. 호스트가 작업의 다음 tick 직전에 앱을 시작하고, 작업이 끝나면 다시 멈춥니다. 매분 실행되는 작업은 앱이 쉴 틈을 없애므로 wake를 지정하세요.",
                })}
              </div>
              <div className="mt-2">
                {l.trans({
                  en: "wake: false runs the job only while the app is up, and a function names when the job next has work (null for none), so the app is started for the first tick at or after it.",
                  ko: "wake: false면 앱이 떠 있을 때만 실행하고, 함수는 작업에 다음 할 일이 생기는 시각을 알려줍니다(없으면 null). 앱은 그 시각 이후 첫 tick에 맞춰 시작됩니다.",
                })}
              </div>
              <div className="mt-2">
                {l.trans({
                  en: "A queue job keeps the app up until it ends, and a delayed or retried job on the SQLite queue starts the app for its time. An interval, a timeout and a job waiting on the Redis queue run only while the app is up.",
                  ko: "큐 작업은 끝날 때까지 앱을 띄워 두고, SQLite 큐의 지연·재시도 작업은 그 시각에 맞춰 앱을 시작합니다. interval과 timeout, Redis 큐에서 기다리는 작업은 앱이 떠 있을 때만 실행됩니다.",
                })}
              </div>
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/calendar/lib/calEvent/calEvent.signal.ts"
              code={`export class CalEventInternal extends internal(srv.calEvent, ({ cron }) => ({
  remind: cron("* * * * *", {
    async wake() {
      return await this.calEventService.nextReminderAt();
    },
  }).exec(async function () {
    await this.calEventService.sendDueReminders();
  }),
  purge: cron("0 4 * * *", { wake: false }).exec(async function () {
    await this.calEventService.purgeExpired();
  }),
})) {}`}
            />
            <div>
              {l.trans({
                en: "The host keeps each stopped app's wake time in its runtime folder, so a host that restarts still starts the app for it. Code outside a cron names its own time with ServerWake.watch(() => epochMsOrNull) from akanjs/service.",
                ko: "호스트는 멈춘 앱의 깨울 시각을 runtime 폴더에 보관하므로, 호스트가 재시작해도 그 시각에 앱을 시작합니다. cron 밖의 코드는 akanjs/service의 ServerWake.watch(() => epochMsOrNull)로 자기 시각을 알립니다.",
              })}
            </div>
            <Docs.Alert type="warning">
              {l.trans({
                en: "A hosted app answers its API, websocket, MCP and CSR screens under the path. Server-rendered pages are not rewritten for the prefix, so keep AKAN_SSR=false. A host with hosted apps runs one traffic replica; a batch replica beside it is fine.",
                ko: "호스팅되는 앱은 그 경로 아래에서 API, 웹소켓, MCP, CSR 화면에 답합니다. 서버 렌더링 페이지는 prefix에 맞게 바뀌지 않으므로 AKAN_SSR=false를 유지하세요. 앱을 호스팅하는 서버는 트래픽 replica 하나로 실행합니다. batch replica를 옆에 두는 것은 괜찮습니다.",
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
