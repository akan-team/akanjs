import { usePage } from "@apps/akan/client";
import { cardGridRecipe, Code, Divider, Docs, DocsToc, type MatrixGroup, panelRecipe } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "akanjs/server | Akan.js" : "akanjs/server | Akan.js";
    const description =
      lang === "ko" ? "AkanApp과 서버 옵션, 응답, WebProxy." : "AkanApp, the server options, responses and WebProxy.";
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

    const bulletList = "my-4 list-disc space-y-2 pl-5";
    const chip = "mt-2 block overflow-x-auto whitespace-nowrap rounded-md bg-muted/60 px-2.5 py-1.5 font-mono text-xs";
    const card = panelRecipe({ radius: "lg", padding: "sm" }, "min-w-0");
    const surfacesTitle = l.trans({ en: "AkanServer Web Surfaces", ko: "AkanServer 웹 표면" });
    const operatorTitle = l.trans({ en: "Operator Variables", ko: "운영 환경변수" });

    const termRows = [
      {
        name: "gateway",
        desc: l.trans({
          en: "The front process: it starts the replicas and relays HTTP and WebSocket traffic to them.",
          ko: "앞단 프로세스입니다. replica를 띄우고 HTTP와 WebSocket 요청을 replica로 넘깁니다.",
        }),
      },
      {
        name: "replica",
        desc: l.trans({
          en: "One server process that runs your modules. It takes traffic, runs batch work, or both.",
          ko: "모듈을 실행하는 서버 프로세스 하나입니다. 요청을 받거나, batch 작업을 돌리거나, 둘 다 합니다.",
        }),
      },
      {
        name: "solo",
        desc: l.trans({
          en: "A single replica running inside the `main.ts` process itself, with no gateway in front.",
          ko: "gateway 없이 `main.ts` 프로세스 안에서 바로 도는 replica 하나입니다.",
        }),
      },
      {
        name: "RSC worker",
        desc: l.trans({
          en: "A process that renders pages, one per serving replica. When it dies, the next renders again a page not yet begun.",
          ko: "페이지를 그리는 별도 프로세스로, 페이지를 서비스하는 replica마다 하나씩 있습니다. 죽으면 아직 보내기 시작하지 않은 페이지를 다음 worker가 다시 그립니다.",
        }),
      },
      {
        name: "web proxy",
        desc: l.trans({
          en: "A class that sees each page load before the router and can redirect, rewrite or answer it.",
          ko: "라우터보다 먼저 페이지 로드를 받아 redirect하거나, rewrite하거나, 직접 응답하는 class입니다.",
        }),
      },
    ];

    const exportRows = [
      {
        name: "AkanApp",
        href: "#AkanApp",
        desc: l.trans({
          en: "Starts the app from `main.ts`: one process, or a gateway with replicas.",
          ko: "`main.ts`에서 앱을 띄웁니다. 프로세스 하나로, 또는 gateway와 replica로 실행합니다.",
        }),
      },
      {
        name: "AkanAppOptions",
        href: "#AkanAppOptions",
        desc: l.trans({
          en: "What `new AkanApp()` takes: replicas, port, route prefixes and which modules boot.",
          ko: "`new AkanApp()`이 받는 옵션입니다. replica 수, 포트, 경로 prefix, 부팅할 모듈을 정합니다.",
        }),
      },
      {
        name: "AkanServer",
        desc: l.trans({
          en: "One replica's server, generated into `server.ts`. It decides which web surfaces are served.",
          ko: "replica 하나의 서버입니다. `server.ts`에 생성되며, 어떤 웹 표면을 서비스할지 정합니다.",
        }),
      },
      {
        name: "AkanLib",
        desc: l.trans({
          en: "Bundles one app's or lib's modules and option. Also generated into `server.ts`.",
          ko: "앱이나 lib 하나의 모듈과 option을 묶습니다. 이것도 `server.ts`에 생성됩니다.",
        }),
      },
      {
        name: "AkanOption",
        href: "#AkanOption",
        desc: l.trans({
          en: "The builder `lib/option.ts` exports: injected values, middleware, proxies, MCP and LLM settings.",
          ko: "`lib/option.ts`가 export하는 builder입니다. 주입 값, middleware, proxy, MCP·LLM 설정을 담습니다.",
        }),
      },
      {
        name: "AkanResponse",
        href: "#AkanResponse",
        desc: l.trans({
          en: "Helpers a web proxy returns to continue, rewrite or redirect a request.",
          ko: "web proxy가 돌려주는 helper입니다. 요청을 계속 보내거나, rewrite하거나, redirect합니다.",
        }),
      },
      {
        name: "WebProxy",
        href: "#WebProxy",
        desc: l.trans({
          en: "The interface a web proxy class implements: one `use(request)` method.",
          ko: "web proxy class가 구현하는 interface입니다. `use(request)` 메서드 하나뿐입니다.",
        }),
      },
      {
        name: ["LocaleWebProxy", "HostBasePathWebProxy"],
        href: ["#WebProxy", "#WebProxy"],
        desc: l.trans({
          en: "The two built-in proxies. Every app runs them before its own.",
          ko: "기본 proxy 두 개입니다. 모든 앱이 자기 proxy보다 먼저 실행합니다.",
        }),
      },
      {
        name: "migration",
        href: "/cheatsheet/dev/migration",
        desc: l.trans({
          en: "Declares a data migration in `script/migration/`, which `akan migrate` runs.",
          ko: "`script/migration/`의 데이터 마이그레이션을 선언합니다. `akan migrate`가 실행합니다.",
        }),
      },
      {
        name: "outsideCall",
        href: "/conventions/applib/srvkit#adaptor-plug",
        desc: l.trans({
          en: "Runs a call to another service and shows its time in the trace and in the metrics.",
          ko: "다른 서비스를 부르는 호출을 실행하고, 걸린 시간을 trace와 metrics에 남깁니다.",
        }),
      },
      {
        name: <span className="font-sans">{l.trans({ en: "Everything else", ko: "그 밖의 export" })}</span>,
        desc: l.trans({
          en: "Build-artifact types and console, OAuth, sitemap and metrics helpers the framework and CLI use.",
          ko: "빌드 artifact 타입과 console·OAuth·sitemap·metrics helper입니다. 프레임워크와 CLI가 씁니다.",
        }),
      },
    ];

    const importRows = [
      {
        name: "main.ts",
        desc: l.trans({
          en: "Use the leaf path, which keeps the SSR renderer out of the gateway.",
          ko: "이 경로로 import해야 gateway가 SSR 렌더러를 싣지 않습니다.",
        }),
        example: 'import { AkanApp } from "akanjs/server/akanApp";',
      },
      {
        name: "server.ts",
        desc: l.trans({ en: "Generated; never edit it by hand.", ko: "생성되는 파일이므로 직접 고치지 않습니다." }),
        example: 'import { AkanLib, AkanServer } from "akanjs/server";',
      },
      {
        name: "lib/option.ts",
        desc: l.trans({ en: "One per app and one per lib.", ko: "앱마다, lib마다 하나씩 있습니다." }),
        example: 'import { AkanOption } from "akanjs/server";',
      },
      {
        name: "srvkit/*.ts",
        desc: l.trans({
          en: "Server-only helpers such as proxy classes.",
          ko: "proxy class 같은 서버 전용 helper입니다.",
        }),
        example: 'import { AkanResponse, type WebProxy } from "akanjs/server";',
      },
      {
        name: "script/migration/*.ts",
        desc: l.trans({ en: "One data migration per file.", ko: "파일 하나에 데이터 마이그레이션 하나입니다." }),
        example: 'import { migration } from "akanjs/server";',
      },
    ];

    const onlySolo = { solo: true };
    const onlyGateway = { gateway: true };
    const soloColumns = [
      { key: "solo", label: l.trans({ en: "Solo", ko: "solo 실행" }) },
      { key: "gateway", label: l.trans({ en: "Gateway", ko: "gateway 실행" }) },
    ];
    const soloGroups: MatrixGroup[] = [
      {
        label: l.trans({ en: "Default", ko: "기본값" }),
        rows: [
          {
            name: "AKAN_REPLICA=0,0,1",
            desc: l.trans({
              en: "One replica that takes traffic and runs batch work. There is nothing to balance.",
              ko: "요청과 batch 작업을 모두 맡는 replica 하나입니다. 나눠 줄 대상이 없습니다.",
            }),
            marks: onlySolo,
          },
        ],
      },
      {
        label: l.trans({ en: "Brings the gateway back", ko: "gateway가 다시 필요한 경우" }),
        rows: [
          {
            name: "AKAN_REPLICA=0,0,2",
            desc: l.trans({
              en: "Two or more replicas: the gateway spreads traffic across them.",
              ko: "replica가 둘 이상이면 gateway가 요청을 나눠 줍니다.",
            }),
            marks: onlyGateway,
          },
          {
            name: "AKAN_REPLICA=0,1,0",
            desc: l.trans({
              en: "A batch-only replica never listens, so the gateway answers health checks.",
              ko: "batch 전용 replica는 요청을 받지 않으므로 health check는 gateway가 답합니다.",
            }),
            marks: onlyGateway,
          },
          {
            name: "new AkanApp({ replica })",
            desc: l.trans({
              en: "Stating a replica layout in code asks for the gateway that serves it.",
              ko: "코드에 replica 구성을 적으면 그 구성을 위한 gateway를 띄웁니다.",
            }),
            marks: onlyGateway,
          },
          {
            name: "AKAN_SOLO=false",
            desc: l.trans({
              en: "Forces the gateway even for one replica.",
              ko: "replica가 하나여도 gateway를 띄웁니다.",
            }),
            marks: onlyGateway,
          },
          {
            name: "akan start",
            desc: l.trans({
              en: "The dev server always runs the gateway.",
              ko: "개발 서버는 항상 gateway로 실행합니다.",
            }),
            marks: onlyGateway,
          },
        ],
      },
    ];

    const appOptionRows = [
      {
        key: "replica",
        type: "number | string",
        default: '"0,0,1"',
        tags: ["AKAN_REPLICA"],
        desc: l.trans({
          en: "Replica counts as `federation,batch,all`. Passing it here keeps the gateway on.",
          ko: "`federation,batch,all` 순서의 replica 수입니다. 여기에 적으면 gateway가 켜집니다.",
        }),
      },
      {
        key: "serverPath",
        type: "string",
        default: '"./server"',
        desc: l.trans({
          en: "The server module each replica runs, resolved next to `main.ts`.",
          ko: "replica가 실행할 server 모듈입니다. `main.ts` 옆에서 찾습니다.",
        }),
      },
      {
        key: "runtimeDir",
        type: "string",
        default: "local/apps/<app>/runtime",
        tags: ["AKAN_RUNTIME_DIR"],
        desc: l.trans({
          en: "Replica sockets and rotating logs, under the workspace root's `local/` even when started inside the app. It is `./runtime` when `NODE_ENV=production`.",
          ko: "replica 소켓과 순환 로그 파일을 두는 곳으로, 앱 폴더 안에서 띄워도 워크스페이스 루트의 `local/` 아래입니다. `NODE_ENV=production`이면 `./runtime`입니다.",
        }),
      },
      {
        key: "port",
        type: "number",
        default: "8282",
        tags: ["PORT"],
        desc: l.trans({
          en: "The port the app listens on. A replica calling itself uses it too.",
          ko: "앱이 요청을 받는 포트입니다. 서버가 자기 자신을 호출할 때도 이 포트를 씁니다.",
        }),
      },
      {
        key: "wsBasePort",
        type: "number",
        default: "port + 10000",
        tags: ["AKAN_WS_BASE_PORT"],
        desc: l.trans({
          en: "Replica `i` takes WebSocket traffic from the gateway on this port plus `i`, or on any free port past 65535.",
          ko: "`i`번 replica는 이 포트에 `i`를 더한 포트로 gateway의 WebSocket 요청을 받습니다. 65535를 넘으면 비어 있는 포트를 씁니다.",
        }),
      },
      {
        key: "openapi",
        type: "boolean",
        default: "false",
        tags: ["AKAN_OPENAPI"],
        desc: l.trans({
          en: "Serves `/openapi.json`, a description of every endpoint.",
          ko: "모든 endpoint를 설명하는 `/openapi.json`을 제공합니다.",
        }),
      },
      {
        key: "prefix",
        type: "string",
        default: '"/api"',
        tags: ["AKAN_API_PREFIX"],
        desc: l.trans({
          en: "Where endpoints are mounted. CSR and mobile bundles follow `api.prefix` in `akan.config.ts`.",
          ko: "endpoint가 붙는 경로입니다. CSR·모바일 번들은 `akan.config.ts`의 `api.prefix`를 따릅니다.",
        }),
      },
      {
        key: "websocketPrefix",
        type: "string",
        default: '"/ws"',
        tags: ["AKAN_WS_PREFIX"],
        desc: l.trans({
          en: "Where the WebSocket upgrade sits, under `prefix`.",
          ko: "`prefix` 아래에서 WebSocket 연결을 받는 경로입니다.",
        }),
      },
      {
        key: "modules",
        type: "string[]",
        tags: ["AKAN_MODULES"],
        desc: l.trans({
          en: "Boot only these modules and the ones they reach. Empty boots every enabled module.",
          ko: "이 모듈과 이 모듈이 닿는 모듈만 부팅합니다. 비워 두면 활성화된 모듈을 전부 부팅합니다.",
        }),
      },
      {
        key: "enableModules",
        type: "string[]",
        desc: l.trans({
          en: "Mount these whatever their `enabled` or `operationMode` says. A signal test sets it with `configureSignalTest`.",
          ko: "`enabled`나 `operationMode`와 상관없이 이 모듈을 마운트합니다. 시그널 테스트는 `configureSignalTest`로 지정합니다.",
        }),
      },
      {
        key: "disableModules",
        type: "string[]",
        tags: ["AKAN_DISABLE_MODULES"],
        desc: l.trans({
          en: "Boot everything except these and whatever reaches them. Applied after `modules`.",
          ko: "이 모듈과 이 모듈에 닿는 모듈만 빼고 전부 부팅합니다. `modules` 다음에 적용됩니다.",
        }),
      },
      {
        key: "disableLibs",
        type: "string[]",
        tags: ["AKAN_DISABLE_LIBS"],
        desc: l.trans({
          en: "Leave out every module the named libs registered, and whatever reaches them.",
          ko: "지정한 lib이 등록한 모듈 전부와, 그 모듈에 닿는 모듈을 뺍니다.",
        }),
      },
      {
        key: "solo",
        type: "boolean",
        tags: ["AKAN_SOLO"],
        desc: l.trans({
          en: "Overrides the automatic solo or gateway choice. The env can turn solo off, never on.",
          ko: "solo·gateway 자동 선택을 덮어씁니다. 환경변수로는 solo를 끌 수만 있고 켤 수는 없습니다.",
        }),
      },
    ];

    const connectionEnvRows = [
      {
        key: "AKAN_IDLE_TIMEOUT",
        type: "0–255 seconds",
        default: "120",
        desc: l.trans({
          en: "Closes a connection on which nothing was sent this long, an open stream too. `0` never closes one.",
          ko: "이 시간 동안 아무것도 오가지 않은 연결을 닫습니다. 열려 있는 스트림도 닫습니다. `0`이면 닫지 않습니다.",
        }),
      },
      {
        key: "AKAN_WS_IDLE_TIMEOUT",
        type: "0–255 seconds",
        default: "120",
        desc: l.trans({
          en: "Closes a WebSocket whose other end has not even answered a ping this long.",
          ko: "상대가 이 시간 동안 ping에도 답하지 않은 WebSocket을 닫습니다.",
        }),
      },
      {
        key: "AKAN_MAX_WEBSOCKETS",
        type: "number",
        desc: l.trans({
          en: "Most WebSockets a server holds at once. The next one gets 503.",
          ko: "서버가 동시에 유지하는 WebSocket의 최대 수입니다. 넘으면 503으로 답합니다.",
        }),
      },
      {
        key: "AKAN_MAX_WEBSOCKETS_PER_IP",
        type: "number",
        desc: l.trans({
          en: "The same for one address. The next one gets 429.",
          ko: "주소 하나에 적용하는 최대 수입니다. 넘으면 429로 답합니다.",
        }),
      },
      {
        key: "AKAN_LIVE_ROOMS_PER_SOCKET",
        type: "number | off",
        default: "256",
        desc: l.trans({
          en: "Most rooms one WebSocket may join. The next subscribe is refused with 429, as for the two below.",
          ko: "WebSocket 하나가 참여할 수 있는 room의 최대 수입니다. 넘으면 아래 두 값과 마찬가지로 구독을 429로 거절합니다.",
        }),
      },
      {
        key: "AKAN_LIVE_ROOMS_PER_CALLER",
        type: "number | off",
        default: "2000",
        desc: l.trans({
          en: "Most rooms one account, or one address without an account, may join on a server.",
          ko: "계정 하나, 계정이 없으면 주소 하나가 서버 하나에서 참여할 수 있는 room의 최대 수입니다.",
        }),
      },
      {
        key: "AKAN_LIVE_ROOMS_PER_MODEL",
        type: "number | off",
        default: "50000",
        desc: l.trans({
          en: "Most live rooms of one model that every write has to be tested against, on a server.",
          ko: "서버 하나에서 write마다 검사해야 하는, 모델 하나의 live room 최대 수입니다.",
        }),
      },
      {
        key: "AKAN_RATE_LIMIT",
        type: "on | off | calls/seconds",
        default: "on, off in local",
        desc: l.trans({
          en: "`off` lifts every endpoint budget. `300/60` is the budget of endpoints that declare none.",
          ko: "`off`는 모든 엔드포인트의 호출 한도를 없앱니다. `300/60`은 한도를 선언하지 않은 엔드포인트의 한도가 됩니다.",
        }),
      },
      {
        key: "AKAN_HTTP_COMPRESS",
        type: "true | false",
        default: "true",
        desc: l.trans({
          en: "`false` leaves compression to the proxy in front.",
          ko: "`false`이면 압축을 앞단 프록시에 맡깁니다.",
        }),
      },
      {
        key: "AKAN_HSTS",
        type: "string | off",
        default: "max-age=31536000",
        desc: l.trans({
          en: "The `Strict-Transport-Security` header. `off` leaves it out.",
          ko: "`Strict-Transport-Security` 헤더의 값입니다. `off`이면 헤더를 넣지 않습니다.",
        }),
      },
    ];

    const gatewayEnvRows = [
      {
        key: "AKAN_MAX_OPEN_REQUESTS",
        type: "number",
        default: "512 per GB, 256 to 4096",
        desc: l.trans({
          en: "Most requests under way at once. The next one gets 503. At most one in eight may be a long answer, such as a video.",
          ko: "동시에 처리하는 요청의 최대 수입니다. 넘으면 503으로 답합니다. 동영상처럼 긴 응답은 많아야 그중 8분의 1입니다.",
        }),
      },
      {
        key: "AKAN_MAX_OPEN_REQUESTS_PER_IP",
        type: "number | off",
        default: "as many as are free",
        desc: l.trans({
          en: "The same for one address. The next one gets 429. Set `off` when your proxy does not pass the caller's address on.",
          ko: "주소 하나에 적용하는 최대 수입니다. 넘으면 429로 답합니다. 프록시가 호출자 주소를 넘기지 않으면 `off`로 둡니다.",
        }),
      },
      {
        key: "BUN_CONFIG_MAX_HTTP_REQUESTS",
        type: "number",
        default: "65535 in the image",
        desc: l.trans({
          en: "Requests Bun sends at a time. Set 65535 on Windows and under pm2, or the gateway takes only 120.",
          ko: "Bun이 동시에 보내는 요청 수입니다. Windows와 pm2에서는 65535로 둡니다. 없으면 gateway가 요청을 120개만 받습니다.",
        }),
      },
      {
        key: "AKAN_HEALTH_TIMEOUT_MS",
        type: "number",
        default: "5000",
        desc: l.trans({
          en: "Restarts a replica that has not answered the gateway this long.",
          ko: "이 시간 동안 gateway에 답하지 않은 replica를 재시작합니다.",
        }),
      },
      {
        key: "AKAN_UPSTREAM_WAIT_MS",
        type: "number",
        default: "5000",
        desc: l.trans({
          en: "How long a request waits for a replica to be ready before it gets 503.",
          ko: "준비된 replica가 없을 때 요청이 503을 받기 전까지 기다리는 시간입니다.",
        }),
      },
      {
        key: "AKAN_CHILD_SHUTDOWN_WAIT_MS",
        type: "number",
        default: "30000",
        desc: l.trans({
          en: "How long the gateway waits for its replicas to stop, their queue jobs included, before it kills them.",
          ko: "gateway가 replica의 종료를 기다리는 시간입니다. 큐 작업도 이 안에 끝나야 하고, 지나면 강제로 끝냅니다.",
        }),
      },
      {
        key: "AKAN_FATAL_UNHANDLED_REJECTION",
        type: "0 | 1",
        default: "0",
        desc: l.trans({
          en: "`1` ends the process on an unhandled rejection. Otherwise it is only logged and reported.",
          ko: "`1`이면 처리되지 않은 rejection에서 프로세스를 끝냅니다. 아니면 로그와 보고만 남깁니다.",
        }),
      },
    ];

    const pageWorkerEnvRows = [
      {
        key: "AKAN_RSC_WORKER_HUNG_SECONDS",
        type: "number",
        default: "60",
        desc: l.trans({
          en: "Replaces a page worker that has answered nothing this long, such as one stuck in a loop. `0` never does.",
          ko: "무한 루프에 빠진 경우처럼 이 시간 동안 아무 답이 없는 page worker를 교체합니다. `0`이면 교체하지 않습니다.",
        }),
      },
      {
        key: "AKAN_RSC_WORKER_MAX_RSS_MB",
        type: "number",
        default: "55% of the container",
        tags: ["AKAN_RSC_WORKER_MAX_RSS=512mb"],
        desc: l.trans({
          en: "Replaces a page worker at this memory. The default is shared by the workers of all replicas, 256 MB each at least.",
          ko: "page worker의 메모리가 이 값에 닿으면 교체합니다. 기본값은 모든 replica의 worker가 나눠 쓰고, 하나에 최소 256MB입니다.",
        }),
      },
      {
        key: "AKAN_RSC_WORKER_MAX_RENDER_COUNT",
        type: "number",
        desc: l.trans({
          en: "Replaces a page worker after this many renders.",
          ko: "page worker가 이만큼 렌더링하면 교체합니다.",
        }),
      },
      {
        key: "AKAN_RSC_WORKER_MAX_ROUTE_MODULES",
        type: "number",
        desc: l.trans({
          en: "Replaces a page worker once it has loaded this many route files.",
          ko: "page worker가 라우트 파일을 이만큼 불러오면 교체합니다.",
        }),
      },
      {
        key: "AKAN_RSC_WORKER_RECYCLE_GRACE_MS",
        type: "number",
        default: "5000",
        desc: l.trans({
          en: "How long a busy worker over a limit goes on before its replacement starts.",
          ko: "한도를 넘은 worker가 일하는 중이면, 이 시간이 지난 뒤 교체를 시작합니다.",
        }),
      },
      {
        key: "AKAN_SSR_WAIT_FOR_ALL_READY",
        type: "0 | 1",
        default: "0",
        desc: l.trans({
          en: "`1` sends a page once all of it is rendered instead of streaming it.",
          ko: "`1`이면 페이지를 스트리밍하지 않고 전부 렌더링한 뒤에 보냅니다.",
        }),
      },
    ];

    const opsEnvRows = [
      {
        key: "AKAN_OPS_PUBLIC_KEY",
        type: "Ed25519 public key",
        desc: l.trans({
          en: "Opens `/_akan/ops/*` for snapshots and migrations to calls signed with its private key. Unset, it is closed.",
          ko: "스냅샷과 마이그레이션을 위한 `/_akan/ops/*`를, 짝이 되는 개인키로 서명한 호출에 엽니다. 없으면 닫혀 있습니다.",
        }),
      },
      {
        key: "AKAN_OPS_INSTANCE",
        type: "string",
        desc: l.trans({
          en: "Names this instance. Its folder of backups has the name, and it takes only a token made for it.",
          ko: "이 인스턴스의 이름입니다. 백업 폴더에 이 이름이 들어가고, 이 이름으로 만든 토큰만 받습니다.",
        }),
      },
      {
        key: "AKAN_OPS_SNAPSHOT_DIR",
        type: "string",
        default: "snapshots/ beside the database",
        desc: l.trans({
          en: "Where snapshots are written.",
          ko: "스냅샷을 쓰는 폴더입니다.",
        }),
      },
      {
        key: "AKAN_OPS_SNAPSHOT_KEEP",
        type: "number",
        default: "2",
        desc: l.trans({
          en: "How many snapshots stay in that folder.",
          ko: "그 폴더에 남겨 두는 스냅샷의 수입니다.",
        }),
      },
      {
        key: "AKAN_OPS_SNAPSHOT_FILE_MODE",
        type: "octal",
        default: "600",
        desc: l.trans({
          en: "The file mode of a snapshot.",
          ko: "스냅샷 파일의 권한입니다.",
        }),
      },
      {
        key: "AKAN_BACKUP_SCHEDULE",
        type: "cron",
        desc: l.trans({
          en: "Has the server take a backup at these times, as `0 3 * * *`. Unset, it takes none by itself.",
          ko: "`0 3 * * *`처럼 적은 시각마다 서버가 백업을 뜹니다. 없으면 스스로 뜨지 않습니다.",
        }),
      },
      {
        key: "AKAN_BACKUP_TARGET",
        type: "folder | s3://<bucket>/<prefix>",
        default: "scheduled/ in the snapshot folder",
        desc: l.trans({
          en: "Where those backups go, each server's into a folder of its own. The target has to be there already.",
          ko: "그 백업을 두는 곳입니다. 서버마다 그 안의 자기 폴더를 씁니다. 대상은 미리 있어야 합니다.",
        }),
      },
      {
        key: "AKAN_BACKUP_KEEP",
        type: "number",
        default: "7",
        desc: l.trans({
          en: "How many of its own a server keeps there. `0` removes none.",
          ko: "서버가 자기 백업 중 남겨 두는 수입니다. `0`이면 지우지 않습니다.",
        }),
      },
      {
        key: "AKAN_BACKUP_HASH_MINUTES",
        type: "number",
        default: "10",
        desc: l.trans({
          en: "How long a backup may read new uploads for their hashes. `0` lists them by size alone.",
          ko: "백업이 새 업로드 파일의 해시를 구하느라 읽는 시간의 한도입니다. `0`이면 크기만 적습니다.",
        }),
      },
      {
        key: "AKAN_BACKUP_S3_ENDPOINT",
        type: "https URL",
        default: "AWS, by the region",
        desc: l.trans({
          en: "The service of the bucket, where that is not AWS.",
          ko: "AWS가 아닌 버킷의 서비스 주소입니다.",
        }),
      },
      {
        key: "AKAN_BACKUP_S3_REGION",
        type: "string",
        default: "auto",
        desc: l.trans({
          en: "The bucket's region. AWS needs it.",
          ko: "버킷의 리전입니다. AWS라면 필요합니다.",
        }),
      },
      {
        key: "AKAN_BACKUP_S3_ACCESS_KEY_ID",
        type: "string",
        desc: l.trans({
          en: "The key of the bucket, with `AKAN_BACKUP_S3_SECRET_ACCESS_KEY`. It lists, writes, reads and deletes there.",
          ko: "버킷의 키입니다. `AKAN_BACKUP_S3_SECRET_ACCESS_KEY`와 함께 줍니다. 그 버킷에서 목록, 쓰기, 읽기, 삭제를 합니다.",
        }),
      },
      {
        key: "AKAN_BACKUP_RECIPIENT",
        type: "age recipient",
        desc: l.trans({
          en: "Encrypts each snapshot for this key. Without it a snapshot is refused outside `local`.",
          ko: "스냅샷을 이 키로 암호화합니다. 없으면 `local`이 아닌 환경에서는 스냅샷을 거절합니다.",
        }),
      },
      {
        key: "AKAN_BACKUP_PLAINTEXT",
        type: "0 | 1",
        default: "0",
        desc: l.trans({
          en: "`1` allows a snapshot that is not encrypted.",
          ko: "`1`이면 암호화하지 않은 스냅샷을 허용합니다.",
        }),
      },
      {
        key: "AKAN_BACKUP_IDENTITY_FILE",
        type: "string",
        desc: l.trans({
          en: "The age identity file `bun main.js ops restore` decrypts with.",
          ko: "`bun main.js ops restore`가 복호화에 쓰는 age identity 파일입니다.",
        }),
      },
    ];

    const replicaRows = [
      {
        name: ["1", "federation"],
        desc: l.trans({
          en: 'Takes traffic. Skips work declared `serverMode: "batch"`.',
          ko: '요청을 받습니다. `serverMode: "batch"`로 선언한 작업은 건너뜁니다.',
        }),
      },
      {
        name: ["2", "batch"],
        desc: l.trans({
          en: 'Never listens. Skips work declared `serverMode: "federation"`.',
          ko: '요청을 받지 않습니다. `serverMode: "federation"`으로 선언한 작업은 건너뜁니다.',
        }),
      },
      {
        name: ["3", "all"],
        desc: l.trans({ en: "Takes traffic and runs every kind of work.", ko: "요청도 받고 모든 작업을 실행합니다." }),
      },
    ];

    const surfaceColumns = [
      { key: "api", label: "API", caption: "/api" },
      { key: "ssr", label: "SSR", caption: "RSC worker" },
      { key: "csr", label: "CSR", caption: "/__csr" },
    ];
    const surfaceGroups: MatrixGroup[] = [
      {
        label: l.trans({ en: "At build — `akan.config.ts`", ko: "빌드 — `akan.config.ts`" }),
        rows: [
          {
            name: "web: true",
            desc: l.trans({
              en: "The default: pages, the mobile bundle and the API.",
              ko: "기본값입니다. 페이지, 모바일 번들, API를 모두 제공합니다.",
            }),
            marks: { api: true, ssr: true, csr: true },
          },
          {
            name: "web: { csr: false }",
            desc: l.trans({
              en: "No mobile bundle, so `/__csr` and `?csr=true` are gone. Not allowed with a `native` section.",
              ko: "모바일 번들이 없어 `/__csr`와 `?csr=true`가 사라집니다. `native` 설정이 있으면 쓸 수 없습니다.",
            }),
            marks: { api: true, ssr: true },
          },
          {
            name: "web: false",
            desc: l.trans({
              en: "An API-only build. Nothing under `page/` is served.",
              ko: "API 전용 빌드입니다. `page/` 아래는 아무것도 제공하지 않습니다.",
            }),
            marks: { api: true },
          },
        ],
      },
      {
        label: l.trans({ en: "At runtime — env", ko: "실행 중 — 환경변수" }),
        rows: [
          {
            name: "AKAN_CSR=false",
            desc: l.trans({
              en: "Drops the CSR bundle for this deployment.",
              ko: "이 배포에서 CSR 번들만 끕니다.",
            }),
            marks: { api: true, ssr: true },
          },
          {
            name: "AKAN_SSR=false",
            desc: l.trans({
              en: "Drops pages and the RSC worker, and CSR with them.",
              ko: "페이지와 RSC worker를 끄고, CSR도 함께 끕니다.",
            }),
            marks: { api: true },
          },
          {
            name: "AKAN_SSR=false AKAN_CSR=true",
            desc: l.trans({
              en: "Keeps CSR without SSR: every page path answers the built CSR document, and no RSC worker starts.",
              ko: "SSR 없이 CSR만 남깁니다. 모든 페이지 경로가 빌드된 CSR 문서로 응답하고 RSC worker는 시작하지 않습니다.",
            }),
            marks: { api: true, csr: true },
          },
        ],
      },
    ];

    const optionMethodRows = [
      {
        name: "use(fn | object)",
        desc: l.trans({
          en: "Registers values a service reads with `use<T>()`. A function gets the env; a Promise is awaited.",
          ko: "service가 `use<T>()`로 읽을 값을 등록합니다. 함수는 env를 받고, Promise 값은 기다렸다가 씁니다.",
        }),
      },
      {
        name: "applyMiddleware(...classes)",
        desc: l.trans({
          en: "Adds signal middleware. `Logging` and `Timeout` are already registered.",
          ko: "signal middleware를 추가합니다. `Logging`과 `Timeout`은 이미 등록되어 있습니다.",
        }),
      },
      {
        name: "applyAdaptor(role, adaptor)",
        desc: l.trans({
          en: "Swaps a built-in adaptor role, such as `LlmAdaptorRole`, for your own class.",
          ko: "`LlmAdaptorRole` 같은 기본 adaptor 역할을 내 class로 바꿉니다.",
        }),
      },
      {
        name: "applyWebProxy(...proxies)",
        desc: l.trans({
          en: "Adds web proxies, each as a class or `{ proxy, matcher }`.",
          ko: "web proxy를 추가합니다. class 또는 `{ proxy, matcher }` 형태로 넘깁니다.",
        }),
      },
      {
        name: "setMcp(option | fn)",
        desc: l.trans({
          en: "Settings for the MCP server at `/mcp`; `false` takes it off. Off on an edge server until `true` or `AKAN_MCP=true`.",
          ko: "`/mcp`에 뜨는 MCP 서버의 설정입니다. `false`를 주면 내립니다. 엣지 서버에서는 꺼진 채 시작하며 `true`나 `AKAN_MCP=true`로 켭니다.",
        }),
      },
      {
        name: "setAgentAccess(guards)",
        desc: l.trans({
          en: "Guards a caller must pass to spend the LLM key through the agent chat. Several are ANDed.",
          ko: "agent 채팅으로 LLM 키를 쓰려면 통과해야 하는 guard입니다. 여러 개면 모두 통과해야 합니다.",
        }),
      },
      {
        name: "setAgentRequestPolicy(fn)",
        desc: l.trans({
          en: "Sees each agent turn before the model and returns what is sent, or throws an `Err` to refuse it.",
          ko: "모델에 가기 전의 agent 턴을 받아 보낼 요청을 돌려줍니다. `Err`를 던지면 거절합니다.",
        }),
      },
      {
        name: "setAgentQuota(fn)",
        desc: l.trans({
          en: "Asked with `{ account, turn }` before each model call, chat and `agentService.loop` alike; `false` refuses it.",
          ko: "채팅과 `agentService.loop`가 모델을 부를 때마다 `{ account, turn }`으로 물어봅니다. `false`면 거절합니다.",
        }),
      },
      {
        name: "setAgentUsage(fn)",
        desc: l.trans({
          en: "Told what each of those calls spent: `account`, `model`, `usage`, `outcome`, and `estimated` for a guessed count.",
          ko: "그 호출마다 쓴 양을 받습니다. `account`, `model`, `usage`, `outcome`, 추정치면 `estimated`가 들어 있습니다.",
        }),
      },
      {
        name: "setLlm(option | fn)",
        desc: l.trans({
          en: "The model the agent relay talks to: `apiKey`, `model`, `host` and more.",
          ko: "agent relay가 말을 거는 모델입니다. `apiKey`, `model`, `host` 등을 줍니다.",
        }),
      },
      {
        name: "transformEnv(fn)",
        desc: l.trans({
          en: "Rewrites the server env once, before any option, lib or `env(...)` injection reads it. `fn` gets a copy and returns the env to use; code that imports the env file itself still reads the original.",
          ko: "option, lib, `env(...)` 주입이 읽기 전에 서버 env를 한 번 고칩니다. `fn`은 사본을 받아 쓸 env를 돌려줍니다. env 파일을 직접 import하는 코드는 원래 값을 읽습니다.",
        }),
      },
      {
        name: "setCrossSite(option)",
        desc: l.trans({
          en: "Other origins a browser may write from; `enabled: false` is no check, `enclosedCalls` no preflight for native pages.",
          ko: "브라우저가 쓰기를 보내도 되는 다른 origin입니다. `enabled: false`는 검사를 끄고, `enclosedCalls`는 네이티브 앱의 preflight를 없앱니다.",
        }),
      },
      {
        name: "setSessionRefresh(fn)",
        desc: l.trans({
          en: "Runs before a page or RSC navigation renders and returns `Set-Cookie` values, such as a renewed session. The render reads those cookies and the response carries them.",
          ko: "페이지나 RSC 이동이 렌더되기 전에 실행되어 갱신한 세션 같은 `Set-Cookie` 값을 돌려줍니다. 렌더는 그 쿠키를 읽고 응답이 그 쿠키를 싣습니다.",
        }),
      },
      {
        name: "setCsrHead(fn)",
        desc: l.trans({
          en: "With `AKAN_SSR=false AKAN_CSR=true`, names the `title`, `meta` tags and `canonical` link of the CSR document for a page request, so a link preview or crawler reads them without a render. That title stands while the address is open; any other page has its `.head()`'s. A `Response` answers instead, such as a 404.",
          ko: "`AKAN_SSR=false AKAN_CSR=true`에서 페이지 요청에 답하는 CSR 문서의 `title`, `meta` 태그, `canonical` 링크를 정합니다. 링크 미리보기나 크롤러가 렌더 없이 읽습니다. 이 제목은 그 주소에 있는 동안 쓰이고, 다른 페이지는 자기 `.head()`의 제목을 씁니다. `Response`를 돌려주면 404처럼 그 응답이 대신 나갑니다.",
        }),
      },
      {
        name: "hostApps(option)",
        desc: l.trans({
          en: "Serves other built apps under `path`: each starts on its first request as its own process, gets `<path>/<name>/…` with that prefix removed, and stops once idle. `admit` runs before every request and socket.",
          ko: "다른 빌드된 앱을 `path` 아래에서 서비스합니다. 앱마다 첫 요청에 별도 프로세스로 시작하고, `<path>/<name>/…`을 그 prefix 없이 받으며, 유휴 상태가 되면 멈춥니다. `admit`은 모든 요청과 소켓보다 먼저 실행됩니다.",
        }),
      },
      {
        name: "setErrorReporter(fn)",
        desc: l.trans({
          en: "Gets each server 5xx, failed job, render error, uncaught exception and unhandled rejection, and each browser report, once, after the response, as an `Error` with its request id: at most 600 a minute per process.",
          ko: "서버 5xx, 실패한 작업, 렌더 에러, 잡히지 않은 예외와 처리되지 않은 rejection, 브라우저 보고를 응답이 나간 뒤 한 번씩 요청 id와 함께 `Error`로 받습니다. 프로세스마다 1분에 600개까지입니다.",
        }),
      },
      {
        name: "setClientReport(setting?)",
        desc: l.trans({
          en: "Opens `/_akan/client-report` and has pages send the errors their browser hit to `setErrorReporter`, each with a signed id the server gave that page. A native app's page asks the route for its first, and a page whose id is too old is answered with the next. Off unless set.",
          ko: "`/_akan/client-report`를 열고, 페이지가 브라우저에서 난 에러를 서버가 그 페이지에 준 서명된 id와 함께 보내 `setErrorReporter`로 전하게 합니다. 네이티브 앱의 페이지는 첫 id를 route에 요청하고, id가 오래된 페이지는 응답으로 새 id를 받습니다. 설정하지 않으면 꺼져 있습니다.",
        }),
      },
    ];

    const mergeRows = [
      {
        name: "use",
        desc: l.trans({
          en: "Keys must be unique across all libs. `llmOption` is reserved.",
          ko: "키는 모든 lib을 통틀어 겹치면 안 됩니다. `llmOption`은 예약된 키입니다.",
        }),
      },
      {
        name: "applyMiddleware",
        desc: l.trans({
          en: "One per `refName`; the later registration wins.",
          ko: "`refName`마다 하나입니다. 나중에 등록한 것이 이깁니다.",
        }),
      },
      {
        name: "applyAdaptor",
        desc: l.trans({ en: "The last override of a role wins.", ko: "같은 역할이면 마지막 override가 이깁니다." }),
      },
      {
        name: "applyWebProxy",
        desc: l.trans({
          en: "All run: the two built-ins first, then each lib's in order.",
          ko: "모두 실행됩니다. 기본 proxy 두 개가 먼저, 그다음 lib 순서대로입니다.",
        }),
      },
      {
        name: "setMcp",
        desc: l.trans({
          en: "Merged field by field; the app's values win, but `excludeSignals` and `excludeEndpoints` add up and `shelves` merge by name.",
          ko: "필드 단위로 합쳐지고 앱의 값이 이깁니다. 단 `excludeSignals`·`excludeEndpoints`는 누적되고 `shelves`는 이름별로 합쳐집니다.",
        }),
      },
      {
        name: "setLlm",
        desc: l.trans({
          en: "Merged field by field, so a lib may name the host and the app the key.",
          ko: "필드 단위로 합쳐집니다. lib이 host를, 앱이 키를 정할 수 있습니다.",
        }),
      },
      {
        name: "setAgentAccess, setAgentRequestPolicy, setAgentQuota, setAgentUsage",
        desc: l.trans({
          en: "The last call wins; `null` clears what a lib set.",
          ko: "마지막 호출이 이깁니다. `null`은 lib이 정한 값을 지웁니다.",
        }),
      },
      {
        name: "setCrossSite",
        desc: l.trans({ en: "The last call wins.", ko: "마지막 호출이 이깁니다." }),
      },
      {
        name: "setSessionRefresh",
        desc: l.trans({
          en: "The last call wins; `null` clears what a lib set.",
          ko: "마지막 호출이 이깁니다. `null`은 lib이 정한 값을 지웁니다.",
        }),
      },
      {
        name: "setCsrHead",
        desc: l.trans({
          en: "The last call wins; `null` clears what a lib set.",
          ko: "마지막 호출이 이깁니다. `null`은 lib이 정한 값을 지웁니다.",
        }),
      },
      {
        name: "hostApps",
        desc: l.trans({
          en: "Every call adds a path; two calls naming one path refuse to boot.",
          ko: "호출할 때마다 경로가 더해집니다. 같은 경로를 두 번 지정하면 부팅을 거부합니다.",
        }),
      },
      {
        name: "setErrorReporter, setClientReport",
        desc: l.trans({
          en: "The last call wins; `null` clears a lib's reporter and `false` turns a lib's reports off.",
          ko: "마지막 호출이 이깁니다. `null`은 lib의 reporter를 지우고, `false`는 lib이 켠 보고를 끕니다.",
        }),
      },
      {
        name: "transformEnv",
        desc: l.trans({
          en: "All run, the libs' in mount order and the app's last; each gets what the one before returned.",
          ko: "모두 실행됩니다. lib 순서대로, 앱이 마지막이며 각자 앞의 결과를 받습니다.",
        }),
      },
    ];

    const optionLinks = [
      {
        href: "/cheatsheet/interface/mcp#enable",
        title: l.trans({ en: "MCP Server", ko: "MCP 서버" }),
        desc: l.trans({
          en: "Turning `/mcp` on and off, and what `setMcp` configures.",
          ko: "`/mcp`를 켜고 끄는 법과 `setMcp`로 정하는 것들입니다.",
        }),
      },
      {
        href: "/cheatsheet/interface/agent-chat#mount",
        title: l.trans({ en: "Agent Chat", ko: "agent 채팅" }),
        desc: l.trans({
          en: "Mounting the chat, then `setLlm` and `setAgentAccess`.",
          ko: "채팅을 마운트하고 `setLlm`, `setAgentAccess`를 설정합니다.",
        }),
      },
      {
        href: "/cheatsheet/observability/error#report-errors",
        title: l.trans({ en: "Report Errors", ko: "에러 보고하기" }),
        desc: l.trans({
          en: "Sending errors to a reporting service with `setErrorReporter` and `setClientReport`.",
          ko: "`setErrorReporter`와 `setClientReport`로 에러를 보고 서비스에 보냅니다.",
        }),
      },
      {
        href: "/conventions/applib/srvkit#server-level-appliance",
        title: l.trans({ en: "Middleware And Web Proxies", ko: "middleware와 web proxy" }),
        desc: l.trans({
          en: "Writing the classes `applyMiddleware` and `applyWebProxy` take.",
          ko: "`applyMiddleware`, `applyWebProxy`에 넘길 class를 작성합니다.",
        }),
      },
    ];

    const helperColumns = [
      { key: "helper", label: l.trans({ en: "Helper", ko: "helper" }), code: true },
      { key: "effect", label: l.trans({ en: "What happens", ko: "결과" }) },
    ];
    const helperRows = [
      {
        helper: "AkanResponse.next({ request: { headers } })",
        effect: l.trans({
          en: "Goes on to the next proxy and the page, carrying the headers you set.",
          ko: "바꾼 header를 들고 다음 proxy와 page로 넘어갑니다.",
        }),
      },
      {
        helper: "AkanResponse.next({ response: { headers } })",
        effect: l.trans({
          en: "Goes on, and puts these headers on the answer. `rewrite` takes them too.",
          ko: "계속 진행하고, 응답에 이 header를 붙입니다. `rewrite`에도 넘길 수 있습니다.",
        }),
      },
      {
        helper: "AkanResponse.rewrite(url, { request?, response? })",
        effect: l.trans({
          en: "Goes on with a new URL. The browser's address bar keeps the old one.",
          ko: "새 URL로 계속 진행합니다. 브라우저 주소창은 원래 URL 그대로입니다.",
        }),
      },
      {
        helper: "AkanResponse.redirect(url, status = 307)",
        effect: l.trans({
          en: "Returns a redirect `Response`. Later proxies and the page do not run.",
          ko: "redirect `Response`를 돌려줍니다. 뒤의 proxy와 page는 실행되지 않습니다.",
        }),
      },
    ];

    const returnRows = [
      {
        name: "undefined",
        desc: l.trans({ en: "Passes the request on unchanged.", ko: "요청을 손대지 않고 넘깁니다." }),
      },
      {
        name: "Response",
        desc: l.trans({
          en: "Answers right away. Later proxies and the page do not run.",
          ko: "바로 응답합니다. 뒤의 proxy와 page는 실행되지 않습니다.",
        }),
      },
      {
        name: ["AkanResponse.next", "AkanResponse.rewrite"],
        desc: l.trans({
          en: "Goes on with new headers or a new URL, as the AkanResponse section shows.",
          ko: "새 header나 새 URL로 계속 진행합니다. 자세한 내용은 AkanResponse 절에 있습니다.",
        }),
      },
    ];

    const matcherRows = [
      {
        name: <span className="font-sans">{l.trans({ en: "(omitted)", ko: "(생략)" })}</span>,
        desc: l.trans({
          en: "Page paths only: skips `/__csr`, `/_akan/*` and paths with a file extension.",
          ko: "페이지 경로만 받습니다. `/__csr`, `/_akan/*`, 확장자가 붙은 경로는 건너뜁니다.",
        }),
      },
      {
        name: '"/ko/shop"',
        desc: l.trans({ en: "That path and everything under it.", ko: "그 경로와 그 아래 전부입니다." }),
      },
      {
        name: "/^\\/[a-z]{2}\\/shop/",
        desc: l.trans({
          en: "A `RegExp`, tested against the pathname.",
          ko: "pathname에 대해 검사하는 `RegExp`입니다.",
        }),
      },
      {
        name: "(request) => boolean",
        desc: l.trans({ en: "Your own test on the whole request.", ko: "요청 전체를 보고 직접 판단하는 함수입니다." }),
      },
    ];

    const builtinProxyRows = [
      {
        name: "LocaleWebProxy",
        desc: l.trans({
          en: "Redirects a path with no locale to `/<locale>/…` (307) and sets `x-locale` and `x-path`.",
          ko: "locale이 없는 경로를 `/<locale>/…`로 redirect(307)하고 `x-locale`, `x-path` header를 붙입니다.",
        }),
      },
      {
        name: "HostBasePathWebProxy",
        desc: l.trans({
          en: "Maps the host to a basePath from `routes` in `akan.config.ts` and rewrites into it.",
          ko: "요청 host를 `akan.config.ts`의 `routes`에 적은 basePath로 연결하고 그 경로로 rewrite합니다.",
        }),
      },
    ];

    const proxyTypeRows = [
      {
        name: "WebProxy",
        desc: l.trans({
          en: "The interface. `use(request)` returns a `WebProxyReturn`, sync or async.",
          ko: "interface입니다. `use(request)`는 `WebProxyReturn`을 동기나 비동기로 돌려줍니다.",
        }),
      },
      {
        name: "WebProxyCls",
        desc: l.trans({
          en: "A proxy class: constructed with no arguments, with a `static refName`.",
          ko: "proxy class입니다. 인자 없이 생성되고 `static refName`을 가집니다.",
        }),
      },
      {
        name: "WebProxyRegistration",
        desc: l.trans({
          en: "What `applyWebProxy` takes: a class, or `{ proxy, matcher? }`.",
          ko: "`applyWebProxy`가 받는 값입니다. class 또는 `{ proxy, matcher? }`입니다.",
        }),
      },
      {
        name: "WebProxyMatcher",
        desc: l.trans({
          en: "A path prefix `string`, a `RegExp`, or `(request) => boolean`.",
          ko: "경로 prefix `string`, `RegExp`, `(request) => boolean` 중 하나입니다.",
        }),
      },
      {
        name: "WebProxyReturn",
        desc: l.trans({
          en: "`Response`, a `WebProxyResult`, or `undefined`.",
          ko: "`Response`, `WebProxyResult`, `undefined` 중 하나입니다.",
        }),
      },
      {
        name: ["WebProxyResult", "WebProxyNextInit"],
        desc: l.trans({
          en: "What `next` and `rewrite` return, and the `{ request: { headers } }` they take.",
          ko: "`next`와 `rewrite`가 돌려주는 값, 그리고 두 helper가 받는 `{ request: { headers } }`입니다.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="akanjs-server" title="akanjs/server">
          <Docs.Title>akanjs/server</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`akanjs/server` is the server half of Akan: it starts the app, holds the server settings, and sees page loads before the router. Import it only from server files — `main.ts`, `lib/option.ts`, `srvkit/` and `script/`.",
                ko: "`akanjs/server`는 Akan의 서버 쪽 패키지입니다. 앱을 띄우고, 서버 설정을 담고, 라우터보다 먼저 페이지 로드를 봅니다. `main.ts`, `lib/option.ts`, `srvkit/`, `script/` 같은 서버 파일에서만 import합니다.",
              })}
            </div>
            <Docs.SubSubTitle>
              {l.trans({ en: "Words Used On This Page", ko: "이 페이지에서 쓰는 말" })}
            </Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Term", ko: "용어" })} items={termRows} />
            <Docs.SubSubTitle>{l.trans({ en: "Exports", ko: "export 목록" })}</Docs.SubSubTitle>
            <Docs.IntroTable type="export" items={exportRows} />
            <Docs.SubSubTitle>{l.trans({ en: "Where It Is Imported", ko: "어디서 import하나" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "File", ko: "파일" })} items={importRows} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="AkanApp" title="AkanApp">
          <Docs.Title>AkanApp</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`AkanApp` is what `main.ts` starts. It decides how many server processes run, and keeps them running until the container stops.",
                ko: "`AkanApp`은 `main.ts`가 실행하는 객체입니다. 서버 프로세스를 몇 개 띄울지 정하고, 컨테이너가 멈출 때까지 그 프로세스들을 살려 둡니다.",
              })}
            </div>
            <div>{l.trans({ en: "A whole `main.ts`:", ko: "`main.ts` 전체는 이 정도입니다:" })}</div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/main.ts"
            code={`import { AkanApp } from "akanjs/server/akanApp";

const run = async () => {
  await new AkanApp("./server", { openapi: true }).start();
};
void run();`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Two call shapes.</strong> <code>new AkanApp(serverPath?, options?)</code> or{" "}
                      <code>new AkanApp(options)</code>. The server path defaults to <code>./server</code>, next to{" "}
                      <code>main.ts</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>두 가지로 부릅니다.</strong> <code>new AkanApp(serverPath?, options?)</code> 또는{" "}
                      <code>new AkanApp(options)</code>입니다. server 경로 기본값은 <code>main.ts</code> 옆의{" "}
                      <code>./server</code>입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>start()</code> boots everything.
                      </strong>{" "}
                      In solo mode it loads <code>server.ts</code> in the same process; otherwise it spawns one child
                      per replica.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>start()</code>가 전부 띄웁니다.
                      </strong>{" "}
                      solo일 때는 같은 프로세스에서 <code>server.ts</code>를 불러오고, 아니면 replica마다 자식
                      프로세스를 하나씩 띄웁니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.SubSubTitle>
              {l.trans({ en: "One Process Or A Gateway", ko: "프로세스 하나, 또는 gateway" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "With one replica that takes traffic there is nothing to balance, so `AkanApp` runs it inside its own process. Anything else puts a gateway in front:",
                ko: "요청을 받는 replica가 하나뿐이면 나눠 줄 대상이 없으므로, `AkanApp`은 그 replica를 자기 프로세스 안에서 실행합니다. 그 밖의 경우에는 앞에 gateway를 둡니다:",
              })}
            </div>
            <Docs.Matrix
              type={l.trans({ en: "Setting", ko: "설정" })}
              columns={soloColumns}
              groups={soloGroups}
              markLabel={l.trans({ en: "runs this way", ko: "이렇게 실행" })}
              emptyLabel={l.trans({ en: "does not", ko: "해당 없음" })}
            />
            <div>{l.trans({ en: "What the gateway does:", ko: "gateway가 하는 일은 네 가지입니다:" })}</div>
            <div className={cardGridRecipe({ cols: "mdTwo" }, "my-4")}>
              <div className={card}>
                <div className="font-semibold text-primary">
                  {l.trans({ en: "Starts Replicas", ko: "replica 실행" })}
                </div>
                <div className="text-sm text-foreground/70">
                  {l.trans({
                    en: "Spawns each replica and restarts one that crashes, waiting 1s, 2s, 4s… up to 30s. One that refuses to start, for a missing env value or the like, ends the gateway with 1.",
                    ko: "replica를 자식 프로세스로 띄우고, 죽으면 1초, 2초, 4초… 최대 30초 간격으로 다시 띄웁니다. 빠진 env 값 같은 이유로 replica가 시작을 거부하면 gateway도 1로 종료합니다.",
                  })}
                </div>
              </div>
              <div className={card}>
                <div className="font-semibold text-primary">{l.trans({ en: "Relays Traffic", ko: "요청 중계" })}</div>
                <div className="text-sm text-foreground/70">
                  {l.trans({
                    en: "Forwards HTTP over a unix socket and WebSocket over a local port to each replica.",
                    ko: "HTTP는 unix socket으로, WebSocket은 로컬 포트로 각 replica에 넘깁니다.",
                  })}
                </div>
              </div>
              <div className={card}>
                <div className="font-semibold text-primary">{l.trans({ en: "Reports Health", ko: "상태 보고" })}</div>
                <div className="text-sm text-foreground/70">
                  {l.trans({
                    en: "Collects each replica's metrics and answers for the whole tree.",
                    ko: "replica마다 metrics를 모아 전체 프로세스의 상태를 알려 줍니다.",
                  })}
                </div>
                <code className={chip}>/_akan/app/health · /_akan/app/metrics · /_akan/app/statements</code>
              </div>
              <div className={card}>
                <div className="font-semibold text-primary">{l.trans({ en: "Stops Cleanly", ko: "깔끔한 종료" })}</div>
                <div className="text-sm text-foreground/70">
                  {l.trans({
                    en: "On SIGINT or SIGTERM it asks each replica to stop, then kills what is left after 30s.",
                    ko: "SIGINT나 SIGTERM을 받으면 replica마다 종료를 요청하고, 30초 뒤에도 남은 프로세스는 강제로 끝냅니다.",
                  })}
                </div>
              </div>
            </div>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Solo answers the same routes.</strong> A solo process serves{" "}
                      <code>/_akan/app/health</code>, <code>/_akan/app/ready</code>, <code>/_akan/app/metrics</code> and{" "}
                      <code>/_akan/app/statements</code> in the gateway's shape, so a probe reads one contract either
                      way.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>solo도 같은 경로에 답합니다.</strong> solo 프로세스도 <code>/_akan/app/health</code>,{" "}
                      <code>/_akan/app/ready</code>, <code>/_akan/app/metrics</code>, <code>/_akan/app/statements</code>
                      를 gateway와 같은 모양으로 제공하므로, probe는 어느 쪽이든 똑같이 읽습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The detail takes a token.</strong> Outside <code>local</code>, health answers only{" "}
                      <code>{"{ status }"}</code> and metrics 401 unless the caller sends{" "}
                      <code>Authorization: Bearer $AKAN_STATUS_TOKEN</code>, which unlocks nothing else; the log stream
                      token works too.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>상세 정보는 토큰이 필요합니다.</strong> <code>local</code>이 아니면{" "}
                      <code>Authorization: Bearer $AKAN_STATUS_TOKEN</code>을 보내지 않는 호출에 health는{" "}
                      <code>{"{ status }"}</code>만, metrics는 401로 답합니다. 이 토큰은 다른 것을 열지 않으며, 로그
                      스트림 토큰도 통합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Nothing restarts a solo process but your orchestrator.</strong> Keep liveness and
                      readiness probes on the container.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>solo 프로세스를 다시 띄우는 것은 오케스트레이터뿐입니다.</strong> 컨테이너에 liveness,
                      readiness probe를 걸어 둡니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>
                      Import <code>AkanApp</code> from <code>akanjs/server/akanApp</code>.
                    </strong>{" "}
                    The <code>akanjs/server</code> barrel also loads <code>AkanServer</code> with the SSR renderer and
                    the database driver, which the gateway never runs.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>
                      <code>AkanApp</code>은 <code>akanjs/server/akanApp</code>에서 import합니다.
                    </strong>{" "}
                    <code>akanjs/server</code> barrel은 <code>AkanServer</code>와 함께 SSR 렌더러, DB 드라이버까지
                    불러오는데, gateway는 이것들을 전혀 쓰지 않습니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="AkanAppOptions" title="AkanAppOptions">
          <Docs.Title>AkanAppOptions</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Every field is optional. With none, `AkanApp` runs one replica on port 8282, and each field can also come from the env named beside it; the option wins.",
                ko: "모든 필드는 선택입니다. 아무것도 주지 않으면 8282 포트에서 replica 하나로 실행합니다. 각 필드는 옆에 적힌 환경변수로도 줄 수 있고, 둘 다 있으면 옵션이 이깁니다.",
              })}
            </div>
            <Docs.OptionTable items={appOptionRows} />
            <Docs.SubSubTitle>{l.trans({ en: "Reading replica", ko: "replica 값 읽는 법" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "`replica` is three counts separated by commas, one per role:",
                ko: "`replica`는 쉼표로 나눈 숫자 세 개이고, 자리마다 역할이 다릅니다:",
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Position · role", ko: "자리 · 역할" })} items={replicaRows} />
            <div>
              {l.trans({
                en: "Three replicas behind a gateway, all booting only the `article` module:",
                ko: "gateway 뒤에 replica 세 개를 두고, 모두 `article` 모듈만 부팅하는 예시입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/main.ts"
            code={`import { AkanApp, type AkanAppOptions } from "akanjs/server/akanApp";

const options: AkanAppOptions = {
  replica: "1,0,2",
  runtimeDir: "./runtime",
  modules: ["article"],
};

const run = async () => {
  await new AkanApp(options).start();
};
void run();`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>1,0,2</code> is three processes.
                      </strong>{" "}
                      One <code>federation</code> replica and two <code>all</code> replicas, with the gateway in front.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>1,0,2</code>는 프로세스 세 개입니다.
                      </strong>{" "}
                      <code>federation</code> replica 하나와 <code>all</code> replica 둘이고, 앞에 gateway가 섭니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A bare number means federation.</strong> <code>replica: 3</code> is <code>3,0,0</code>, so
                      work declared <code>{'serverMode: "batch"'}</code> runs nowhere.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>숫자 하나만 쓰면 federation입니다.</strong> <code>replica: 3</code>은 <code>3,0,0</code>
                      이므로, <code>{'serverMode: "batch"'}</code>로 선언한 작업은 어디서도 돌지 않습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Modules bring their dependencies.</strong> <code>{'modules: ["article"]'}</code> also
                      boots every service and signal that <code>article</code> injects, in every replica.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>모듈은 의존하는 모듈을 데려옵니다.</strong> <code>{'modules: ["article"]'}</code>는{" "}
                      <code>article</code>이 주입받는 service와 signal까지 모든 replica에서 함께 부팅합니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.LinkGrid
              items={[
                {
                  href: "/docs/core/runtime#module-selection",
                  title: l.trans({ en: "Selective Module Boot", ko: "모듈 선택 실행" }),
                  desc: l.trans({
                    en: "`modules`, `disableModules` and `disableLibs` in depth.",
                    ko: "`modules`, `disableModules`, `disableLibs`를 자세히 다룹니다.",
                  }),
                },
                {
                  href: "/docs/core/runtime#openapi-json",
                  title: "OpenAPI JSON",
                  desc: l.trans({
                    en: "What `openapi: true` serves at `/openapi.json`.",
                    ko: "`openapi: true`가 `/openapi.json`에서 제공하는 문서입니다.",
                  }),
                },
              ]}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="operator-variables" title={operatorTitle}>
          <Docs.Title>{operatorTitle}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "What an operator turns when a server is under load or in trouble. Each is read when the process starts, so a change needs a restart.",
                ko: "서버에 부하가 몰리거나 문제가 생겼을 때 운영자가 조정하는 값입니다. 프로세스가 시작할 때 읽으므로 바꾸면 재시작해야 합니다.",
              })}
            </div>
            <Docs.SubSubTitle>{l.trans({ en: "Connections And Limits", ko: "연결과 한도" })}</Docs.SubSubTitle>
            <Docs.OptionTable items={connectionEnvRows} />
            <Docs.SubSubTitle>{l.trans({ en: "Gateway And Shutdown", ko: "gateway와 종료" })}</Docs.SubSubTitle>
            <Docs.OptionTable items={gatewayEnvRows} />
            <Docs.SubSubTitle>{l.trans({ en: "Page Worker", ko: "page worker" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "The RSC worker of a replica. A replaced one finishes its renders first, unless it no longer answers.",
                ko: "replica마다 하나씩 있는 RSC worker입니다. 교체할 때는 하던 렌더링을 먼저 끝내지만, 답이 없는 worker는 바로 끝냅니다.",
              })}
            </div>
            <Docs.OptionTable items={pageWorkerEnvRows} />
            <Docs.SubSubTitle>
              {l.trans({ en: "Snapshots And The Ops Channel", ko: "스냅샷과 ops 채널" })}
            </Docs.SubSubTitle>
            <Docs.OptionTable items={opsEnvRows} />
            <Docs.LinkGrid
              items={[
                {
                  href: "/docs/core/runtime#env-logging",
                  title: l.trans({ en: "Logging Variables", ko: "로깅 환경변수" }),
                  desc: l.trans({
                    en: "Levels, formats, files and the log stream.",
                    ko: "로그 레벨, 형식, 파일, 로그 스트림을 정합니다.",
                  }),
                },
                {
                  href: "/cheatsheet/performance/caching#page-cache",
                  title: l.trans({ en: "Page Cache", ko: "페이지 캐시" }),
                  desc: l.trans({
                    en: "How long pages are kept, which ones, and how much memory they take.",
                    ko: "페이지를 얼마나 오래, 무엇을, 메모리를 얼마나 써서 보관할지 정합니다.",
                  }),
                },
                {
                  href: "/docs/core/runtime#memory",
                  title: l.trans({ en: "Memory And Replicas", ko: "메모리와 replica" }),
                  desc: l.trans({
                    en: "How much memory a container needs.",
                    ko: "컨테이너에 메모리가 얼마나 필요한지 다룹니다.",
                  }),
                },
              ]}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="AkanServer-web-surfaces" title={surfacesTitle}>
          <Docs.Title>{surfacesTitle}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Besides its API, an app serves up to two web surfaces: SSR pages, and the CSR bundle the mobile app ships. The build decides which exist; at runtime you can only turn them off.",
                ko: "앱은 API 말고도 웹 표면을 최대 두 개 제공합니다. SSR 페이지와, 모바일 앱에 들어가는 CSR 번들입니다. 무엇이 있을지는 빌드가 정하고, 실행 중에는 끄는 것만 할 수 있습니다.",
              })}
            </div>
            <Docs.Matrix
              type={l.trans({ en: "Setting", ko: "설정" })}
              columns={surfaceColumns}
              groups={surfaceGroups}
              markLabel={l.trans({ en: "served", ko: "제공함" })}
              emptyLabel={l.trans({ en: "not served", ko: "제공 안 함" })}
            />
            <div>
              {l.trans({
                en: "To turn a surface off for one deployment, set the env:",
                ko: "배포 하나에서만 표면을 끌 때는 환경변수를 씁니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="Terminal"
            language="bash"
            code={`# api only, no RSC worker process
AKAN_SSR=false bun main.js

# web without the mobile SPA bundle
AKAN_CSR=false bun main.js

# the CSR document on every page path, no RSC worker process
AKAN_SSR=false AKAN_CSR=true bun main.js`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Runtime only narrows.</strong> <code>false</code> or <code>0</code> turns a surface off,
                      and a surface the build left out never comes back.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>실행 중에는 좁히기만 합니다.</strong> <code>false</code>나 <code>0</code>이면 표면을 끄고,
                      빌드에서 뺀 표면은 다시 켤 수 없습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The same from code.</strong> <code>{"server.setWeb(true | false | { csr })"}</code> or{" "}
                      <code>{"server.init({ web })"}</code> narrows the same way, before the server starts.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>코드로도 똑같이 합니다.</strong> <code>{"server.setWeb(true | false | { csr })"}</code>나{" "}
                      <code>{"server.init({ web })"}</code>로, 서버가 시작하기 전에 같은 방식으로 좁힙니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Why turn SSR off.</strong> SSR is the RSC renderer plus its own RSC worker process per
                      replica; an API-only process runs neither.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>SSR을 끄는 이유.</strong> SSR은 RSC 렌더러와, replica마다 따로 도는 RSC worker 프로세스로
                      이뤄집니다. API 전용 프로세스는 둘 다 띄우지 않습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Dev ignores it.</strong> <code>akan start</code> serves every surface, whatever{" "}
                      <code>web</code> says.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>개발 서버는 무시합니다.</strong> <code>akan start</code>는 <code>web</code> 설정과
                      상관없이 모든 표면을 제공합니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.LinkGrid
              items={[
                {
                  href: "/docs/core/config#web-surfaces",
                  title: l.trans({ en: "Web Surfaces And Prefixes", ko: "웹 표면과 경로 접두사" }),
                  desc: l.trans({
                    en: "Declaring `web` and `api` in `akan.config.ts`.",
                    ko: "`akan.config.ts`에 `web`과 `api`를 선언하는 법입니다.",
                  }),
                },
              ]}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="AkanOption" title="AkanOption">
          <Docs.Title>AkanOption</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`lib/option.ts` exports one `AkanOption`. It carries the server settings a lib or app owns, from injected values to MCP and LLM settings.",
                ko: "`lib/option.ts`는 `AkanOption` 하나를 export합니다. 주입할 값부터 MCP·LLM 설정까지, lib이나 앱이 가진 서버 설정을 담습니다.",
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Method", ko: "메서드" })} items={optionMethodRows} />
            <div>{l.trans({ en: "A typical app option:", ko: "앱의 option은 보통 이렇게 생겼습니다:" })}</div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/option.ts"
            code={`import { AkanOption } from "akanjs/server";
import type { LlmOption } from "akanjs/service";

import {
  AuditMiddleware,
  LegacyPageRedirect,
  PartnerApi,
  type PartnerApiOptions,
  SignedIn,
} from "../srvkit";
import type { LibOptions } from "./srv";

export type ModulesOptions = LibOptions & {
  partner?: PartnerApiOptions;
  llm?: LlmOption;
};

export const option = new AkanOption<ModulesOptions>()
  .use((options) => ({ partnerApi: new PartnerApi(options.partner) }))
  .applyMiddleware(AuditMiddleware)
  .applyWebProxy(LegacyPageRedirect)
  .setMcp({ instructions: "Domain tools for the myapp app." })
  .setLlm((options) => options.llm ?? {})
  .setAgentAccess(SignedIn);`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The type parameter is the env.</strong> <code>{"AkanOption<ModulesOptions>"}</code> types
                      what every function form receives, so keys and secrets come from the app's server env.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>타입 인자는 env의 모양입니다.</strong> <code>{"AkanOption<ModulesOptions>"}</code>가 함수
                      형태가 받는 값의 타입을 정하므로, 키와 secret은 앱의 서버 env에서 꺼냅니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>use</code> is for constructor-style clients.
                      </strong>{" "}
                      An <code>adapt()</code> adaptor registers itself, so never list one here.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>use</code>는 생성자 방식 client용입니다.
                      </strong>{" "}
                      <code>adapt()</code> adaptor는 스스로 등록되므로 여기에 적지 않습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.SubSubTitle>
              {l.trans({ en: "When Several Libs Set It", ko: "여러 lib이 같은 설정을 하면" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "Every lib's option is read in mount order, and the app's comes last:",
                ko: "lib의 option은 마운트 순서대로 읽고, 앱의 option을 마지막에 읽습니다:",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "Method", ko: "메서드" })}
              descLabel={l.trans({ en: "When several libs set it", ko: "여러 lib이 설정하면" })}
              items={mergeRows}
            />
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>
                      Without <code>setAgentAccess</code>, the agent chat refuses every call.
                    </strong>{" "}
                    No guard means nobody may spend the LLM key; name the guard your app already uses, such as{" "}
                    <code>SignedIn</code>.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>
                      <code>setAgentAccess</code>가 없으면 agent 채팅은 모든 호출을 거절합니다.
                    </strong>{" "}
                    guard가 없으면 아무도 LLM 키를 쓸 수 없습니다. <code>SignedIn</code>처럼 앱이 이미 쓰는 guard를
                    지정합니다.
                  </span>
                ),
              })}
            </Docs.Alert>
            <Docs.LinkGrid items={optionLinks} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="AkanResponse" title="AkanResponse">
          <Docs.Title>AkanResponse</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`AkanResponse` builds what a web proxy's `use()` returns. Each helper says whether the request goes on, moves to another URL, or ends here.",
                ko: "`AkanResponse`는 web proxy의 `use()`가 돌려줄 값을 만듭니다. 요청을 계속 보낼지, 다른 URL로 옮길지, 여기서 끝낼지를 정합니다.",
              })}
            </div>
            <Docs.Table columns={helperColumns} rows={helperRows} stacked />
            <div>{l.trans({ en: "A proxy that uses all three:", ko: "세 helper를 모두 쓰는 proxy입니다:" })}</div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/srvkit/docsRoutingProxy.ts"
            code={`import { AkanResponse, type WebProxy } from "akanjs/server";

export class DocsRoutingProxy implements WebProxy {
  static readonly refName = "DocsRoutingProxy";

  use(request: Bun.BunRequest) {
    const url = new URL(request.url);
    const [, lang, section] = url.pathname.split("/");
    if (section === "old-docs") {
      return AkanResponse.redirect(new URL(\`/\${lang}/docs\`, url), 308);
    }
    if (section === "help") {
      return AkanResponse.rewrite(new URL(\`/\${lang}/docs/intro\`, url));
    }
    const headers = new Headers(request.headers);
    headers.set("x-docs-section", section ?? "");
    return AkanResponse.next({ request: { headers } });
  }
}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Headers you pass replace the originals.</strong> Start from{" "}
                      <code>new Headers(request.headers)</code>; pass none and the originals go on unchanged.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>넘긴 header는 원래 header를 통째로 대신합니다.</strong>{" "}
                      <code>new Headers(request.headers)</code>에서 시작하고, 아무것도 넘기지 않으면 원래 header가
                      그대로 갑니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Response headers replace the page's own.</strong> <code>Set-Cookie</code> and{" "}
                      <code>Vary</code> are added instead. An answer that sets a cookie becomes{" "}
                      <code>private, no-store</code> unless you name its <code>Cache-Control</code>, so no shared cache
                      hands one visitor's cookie to another. Pages opened inside the app do not pass a proxy.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>response header는 page의 header를 대신합니다.</strong> <code>Set-Cookie</code>와{" "}
                      <code>Vary</code>는 더해집니다. cookie를 붙인 응답은 <code>Cache-Control</code>을 직접 적지 않으면{" "}
                      <code>private, no-store</code>가 되어, 공유 캐시가 한 방문자의 cookie를 다른 방문자에게 주지
                      않습니다. 앱 안에서 이동한 page는 proxy를 거치지 않습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A language a proxy picks is kept with</strong> <code>LangChoice.cookieLine(lang)</code>{" "}
                      from <code>akanjs/common</code>, the <code>Set-Cookie</code> value <code>router.setLang</code> and{" "}
                      <code>router.keepLang</code> write in the browser.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>proxy가 고른 언어를 저장하려면</strong> <code>akanjs/common</code>의{" "}
                      <code>LangChoice.cookieLine(lang)</code>을 <code>Set-Cookie</code> 값으로 씁니다. 브라우저의{" "}
                      <code>router.setLang</code>, <code>router.keepLang</code>이 쓰는 cookie와 같습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A rewrite keeps the request.</strong> The method, the body and the route{" "}
                      <code>params</code> carry over; only the URL changes.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>rewrite는 요청을 그대로 둡니다.</strong> method, body, route <code>params</code>는
                      유지되고 URL만 바뀝니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>redirect</code> is a plain <code>Response</code>.
                      </strong>{" "}
                      Returning any <code>Response</code> ends the chain the same way.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>redirect</code>는 평범한 <code>Response</code>입니다.
                      </strong>{" "}
                      어떤 <code>Response</code>든 돌려주면 똑같이 거기서 끝납니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A client-side navigation gets none of it.</strong> A <code>{"<Link>"}</code> to{" "}
                      <code>/en/help</code> renders <code>/en/help</code> itself, neither redirected nor rewritten, so
                      link to the page the proxy would have chosen.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>클라이언트 쪽 이동에는 하나도 적용되지 않습니다.</strong> <code>/en/help</code>로 가는{" "}
                      <code>{"<Link>"}</code>는 redirect도 rewrite도 없이 <code>/en/help</code> 자체를 그리므로, proxy가
                      골랐을 페이지로 바로 링크합니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="WebProxy" title="WebProxy">
          <Docs.Title>WebProxy</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A `WebProxy` is a class with one `use(request)` method. It sees every page load before the router, so it suits redirects, host-based routing and headers a page reads. A client-side navigation, a `<Link>` click or `router.push`, is not a page load and never reaches it.",
                ko: "`WebProxy`는 `use(request)` 메서드 하나를 가진 class입니다. 라우터보다 먼저 모든 페이지 로드를 보므로, redirect, host 기반 라우팅, page가 읽을 header 설정에 알맞습니다. `<Link>` 클릭이나 `router.push` 같은 클라이언트 쪽 이동은 페이지 로드가 아니어서 proxy에 닿지 않습니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "A proxy that closes the shop pages during maintenance:",
                ko: "점검 중에 shop 페이지를 닫는 proxy입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/srvkit/maintenanceProxy.ts"
            code={`import type { WebProxy } from "akanjs/server";

export class MaintenanceProxy implements WebProxy {
  static readonly refName = "MaintenanceProxy";

  use() {
    if (process.env.SHOP_MAINTENANCE !== "1") return;
    return new Response("Shop is under maintenance", { status: 503 });
  }
}`}
          />
          <Docs.Description>
            <div>
              {l.trans({
                en: "Register it in `lib/option.ts`, narrowed to the shop pages with a matcher:",
                ko: "`lib/option.ts`에 등록하고, matcher로 shop 페이지만 걸러냅니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/option.ts"
            code={`import { AkanOption } from "akanjs/server";

import { MaintenanceProxy } from "../srvkit";
import type { LibOptions } from "./srv";

export type ModulesOptions = LibOptions;

export const option = new AkanOption<ModulesOptions>().applyWebProxy({
  proxy: MaintenanceProxy,
  matcher: /^\\/[a-z]{2}\\/shop(\\/|$)/,
});`}
          />
          <Docs.Description>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>A client-side navigation into the shop still opens it.</strong> The proxy answers page
                    loads, so a visitor already in the app reaches the shop through a <code>{"<Link>"}</code>. Block
                    content with guards on the endpoints it reads, and require sign-in with{" "}
                    <code>{".guard(() => signedIn())"}</code> on the section's <code>_layout.tsx</code>; both apply to a
                    client-side navigation too.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>클라이언트 쪽 이동으로는 shop에 그대로 들어갑니다.</strong> proxy는 페이지 로드에만
                    응답하므로, 이미 앱 안에 있는 방문자는 <code>{"<Link>"}</code>로 shop에 들어갑니다. 콘텐츠는 그
                    페이지가 읽는 endpoint의 guard로 막고, 로그인은 해당 구역 <code>_layout.tsx</code>의{" "}
                    <code>{".guard(() => signedIn())"}</code>로 요구합니다. 둘 다 클라이언트 쪽 이동에도 적용됩니다.
                  </span>
                ),
              })}
            </Docs.Alert>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Page loads only.</strong> Endpoints under the API prefix, the WebSocket,{" "}
                      <code>/_akan/*</code> and client-side navigations, which load from <code>/__rsc</code>, never
                      reach a proxy. A navigation still gets the built-in locale and basePath handling.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>페이지 로드에만 적용됩니다.</strong> API prefix 아래 endpoint, WebSocket,{" "}
                      <code>/_akan/*</code>, 그리고 <code>/__rsc</code>로 불러오는 클라이언트 쪽 이동은 proxy를 거치지
                      않습니다. 이동에도 기본 locale·basePath 처리는 그대로 적용됩니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Built-ins run first.</strong> <code>LocaleWebProxy</code> and{" "}
                      <code>HostBasePathWebProxy</code> run before yours, so the path you see already starts with a
                      locale.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>기본 proxy가 먼저 돕니다.</strong> <code>LocaleWebProxy</code>와{" "}
                      <code>HostBasePathWebProxy</code>가 내 proxy보다 먼저 실행되므로, 내가 받는 경로는 이미 locale로
                      시작합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Each proxy sees the previous one's request.</strong> Proxies run in registration order,
                      and the headers or URL one sets are what the next one reads.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>proxy는 앞 proxy가 넘긴 요청을 받습니다.</strong> 등록한 순서대로 실행되며, 앞에서 바꾼
                      header나 URL을 다음 proxy가 그대로 읽습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>static refName</code> is required.
                      </strong>{" "}
                      It names the proxy, and the class type demands it.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>static refName</code>은 꼭 있어야 합니다.
                      </strong>{" "}
                      proxy의 이름이며, class 타입이 이 값을 요구합니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.SubSubTitle>{l.trans({ en: "What use() Returns", ko: "use()의 반환값" })}</Docs.SubSubTitle>
            <Docs.IntroTable
              type={l.trans({ en: "Return value", ko: "반환값" })}
              descLabel={l.trans({ en: "What happens", ko: "결과" })}
              items={returnRows}
            />
            <Docs.SubSubTitle>{l.trans({ en: "Matchers", ko: "matcher" })}</Docs.SubSubTitle>
            <Docs.IntroTable
              type="matcher"
              descLabel={l.trans({ en: "What it matches", ko: "걸리는 요청" })}
              items={matcherRows}
            />
            <Docs.SubSubTitle>{l.trans({ en: "Built-In Proxies", ko: "기본 proxy" })}</Docs.SubSubTitle>
            <Docs.IntroTable type="proxy" items={builtinProxyRows} />
            <Docs.SubSubTitle>{l.trans({ en: "Types", ko: "타입" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Type", ko: "타입" })} items={proxyTypeRows} />
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
