import { usePage } from "@apps/akan/client";
import { Code, Divider, Docs, DocsToc } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "Observability: 메트릭 | Akan.js" : "Observability: Metrics | Akan.js";
    const description =
      lang === "ko"
        ? "실행 중인 앱에서 health와 metrics를 읽고, 문제를 좁혀 가는 순서."
        : "Read health and metrics from the running app, and the order to troubleshoot in.";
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
    const off = l.trans({ en: "off", ko: "꺼짐" });

    const questionRows = [
      {
        name: "GET /_akan/app/health",
        desc: l.trans({
          en: (
            <span>
              <strong>Is it alive?</strong> Whether each replica is up and ready to take requests.
            </span>
          ),
          ko: (
            <span>
              <strong>살아 있나요?</strong> replica마다 떠 있는지, 요청을 받을 준비가 됐는지 보여 줍니다.
            </span>
          ),
        }),
      },
      {
        name: "GET /_akan/app/metrics",
        desc: l.trans({
          en: (
            <span>
              <strong>How busy is it?</strong> Requests in flight, calls and errors per endpoint, WebSocket load, memory
              and the render queue.
            </span>
          ),
          ko: (
            <span>
              <strong>얼마나 바쁜가요?</strong> 처리 중인 요청, endpoint별 호출과 에러, WebSocket 부하, 메모리, 렌더링
              대기열을 보여 줍니다.
            </span>
          ),
        }),
      },
      {
        name: "GET /_akan/app/statements",
        desc: l.trans({
          en: (
            <span>
              <strong>Which query is slow?</strong> The SQL statements that took the most time, with the model call and
              the endpoint that sent each.
            </span>
          ),
          ko: (
            <span>
              <strong>어느 쿼리가 느린가요?</strong> 시간을 가장 많이 쓴 SQL 문을, 각 문을 보낸 model 호출과 endpoint와
              함께 보여 줍니다.
            </span>
          ),
        }),
      },
      {
        name: "akan logs <app>",
        desc: l.trans({
          en: (
            <span>
              <strong>Why?</strong> Which endpoint, queue or render path produced those numbers.
            </span>
          ),
          ko: (
            <span>
              <strong>왜 그런가요?</strong> 그 숫자를 만든 endpoint, 큐, 렌더링 경로를 로그에서 찾습니다.
            </span>
          ),
        }),
      },
    ];

    const termRows = [
      {
        name: "gateway",
        desc: l.trans({
          en: "A front process that hands requests to replicas, e.g. under `akan start` or with 2+ replicas.",
          ko: "요청을 replica에게 나눠 주는 앞단 프로세스입니다. `akan start`로 띄우거나 replica가 둘 이상일 때 생깁니다.",
        }),
      },
      {
        name: "replica",
        desc: l.trans({
          en: "A server process that handles requests or jobs; each one is an entry in `children`.",
          ko: "요청이나 작업을 처리하는 서버 프로세스입니다. 응답의 `children` 배열에 하나씩 들어갑니다.",
        }),
      },
      {
        name: "solo",
        desc: l.trans({
          en: "One replica with no gateway in front, the container default; it answers both endpoints itself.",
          ko: "gateway 없이 replica 하나만 도는 형태로, 컨테이너의 기본값입니다. replica가 두 endpoint에 직접 답합니다.",
        }),
      },
      {
        name: "RSC worker",
        desc: l.trans({
          en: "The separate process that renders pages, one per web-serving replica.",
          ko: "페이지를 렌더링하는 별도 프로세스입니다. 웹을 서빙하는 replica마다 하나씩 붙습니다.",
        }),
      },
    ];

    const healthFieldRows = [
      {
        name: "status",
        desc: l.trans({
          en: "`running`, or `stopping` while the server shuts down.",
          ko: "평소에는 `running`이고, 서버가 내려가는 동안에는 `stopping`입니다.",
        }),
      },
      {
        name: "children[].role",
        desc: l.trans({
          en: "`all` does both, `federation` serves requests, `batch` runs background internals only.",
          ko: "`all`은 요청과 작업을 모두, `federation`은 요청을, `batch`는 백그라운드 internal만 맡습니다.",
        }),
      },
      {
        name: "children[].ready",
        desc: l.trans({
          en: "`true` once the replica has booted and can take requests or jobs.",
          ko: "replica가 부팅을 마치고 요청이나 작업을 받을 수 있게 되면 `true`가 됩니다.",
        }),
      },
      {
        name: "children[].status",
        desc: l.trans({
          en: "Where the replica is in its lifecycle; see the table below.",
          ko: "replica가 지금 어느 단계에 있는지입니다. 아래 표를 보세요.",
        }),
      },
      {
        name: ["restartCount", "lastRestartReason", "lastErrorMessage"],
        desc: l.trans({
          en: "How often the replica restarted and why; read these first when it keeps coming back.",
          ko: "replica가 몇 번, 왜 재시작했는지 알려 주므로 계속 재시작된다면 여기부터 봅니다.",
        }),
      },
      {
        name: "solo",
        desc: l.trans({
          en: "Appears only in solo, where the replica's entry carries no restart fields.",
          ko: "solo일 때만 붙고, 이때 replica 항목에는 재시작 필드가 없습니다.",
        }),
      },
    ];

    const statusColumns = [
      { key: "status", label: "status", code: true },
      { key: "desc", label: l.trans({ en: "Meaning", ko: "뜻" }) },
    ];

    const statusRows = [
      {
        status: "starting",
        desc: l.trans({
          en: "The process was spawned and is still booting.",
          ko: "프로세스가 떴고 아직 부팅 중입니다.",
        }),
      },
      {
        status: "ready",
        desc: l.trans({
          en: "It takes requests, but the gateway's first health ping has not come back yet.",
          ko: "요청을 받을 수 있지만, gateway가 보낸 첫 health ping의 응답은 아직 오지 않았습니다.",
        }),
      },
      {
        status: "healthy",
        desc: l.trans({
          en: "It answers the gateway's health ping, sent every 2 seconds.",
          ko: "2초마다 오는 gateway의 health ping에 응답하고 있습니다.",
        }),
      },
      {
        status: "unhealthy",
        desc: l.trans({
          en: "It missed pings for 5 s (15 s under `akan start`) or was unreachable; the gateway restarts it.",
          ko: "5초(`akan start`에서는 15초) 동안 ping에 답하지 않았거나 연결할 수 없어서, gateway가 재시작합니다.",
        }),
      },
      {
        status: "exited",
        desc: l.trans({
          en: "The process ended, and the gateway starts it again.",
          ko: "프로세스가 종료됐고, gateway가 다시 띄웁니다.",
        }),
      },
      {
        status: "crashed",
        desc: l.trans({
          en: "`akan start` only: boot failed three times in a row, so it waits for your next save.",
          ko: "`akan start` 전용입니다. 부팅이 세 번 연속 실패해 다음 코드 저장을 기다립니다.",
        }),
      },
    ];

    const sideColumns = [
      { key: "gateway", label: l.trans({ en: "Gateway", ko: "gateway" }) },
      { key: "solo", label: l.trans({ en: "Solo", ko: "solo" }) },
    ];
    const both = { gateway: true, solo: true };
    const gatewayOnly = { gateway: true, solo: false };

    const metricGroups = [
      {
        label: l.trans({ en: "Top level", ko: "최상위" }),
        rows: [
          {
            name: "rooms · sockets",
            desc: l.trans({
              en: "Pubsub rooms with a subscriber, and the sockets subscribed to them.",
              ko: "구독자가 있는 pubsub room 수와, 그 room을 구독한 소켓 수입니다.",
            }),
            marks: gatewayOnly,
          },
          {
            name: "gateway",
            desc: l.trans({
              en: "The gateway process's own memory and event-loop sample.",
              ko: "gateway 프로세스 자신의 메모리와 이벤트 루프 샘플입니다.",
            }),
            marks: gatewayOnly,
          },
          {
            name: "proxyHop",
            desc: l.trans({
              en: "Time to hand a request from the gateway to a replica, only with `AKAN_TRACE=1`.",
              ko: "gateway가 요청을 replica로 넘기는 데 걸린 시간입니다. `AKAN_TRACE=1`일 때만 채워집니다.",
            }),
            marks: gatewayOnly,
          },
        ],
      },
      {
        label: l.trans({ en: "Each replica, in children[]", ko: "replica별 (children[] 안)" }),
        rows: [
          {
            name: "activeRequests · totalRequests",
            desc: l.trans({
              en: "Requests in flight now, and requests since the replica started.",
              ko: "지금 처리 중인 요청과, replica가 뜬 뒤 받은 전체 요청 수입니다.",
            }),
            marks: gatewayOnly,
          },
          {
            name: "activeWebSockets",
            desc: l.trans({
              en: "Open WebSocket connections passed to this replica.",
              ko: "이 replica로 이어진 WebSocket 연결 수입니다.",
            }),
            marks: gatewayOnly,
          },
          {
            name: "restartCount · lastRestartReason",
            desc: l.trans({
              en: "How often the replica restarted, and why the last time.",
              ko: "replica가 재시작한 횟수와 마지막 이유입니다.",
            }),
            marks: gatewayOnly,
          },
          {
            name: "rssBytes · heapUsedBytes",
            desc: l.trans({
              en: "The replica's memory in the last sample.",
              ko: "마지막 샘플 시점의 replica 메모리입니다.",
            }),
            marks: both,
          },
          {
            name: "rscWorkerRssBytes",
            desc: l.trans({
              en: "Memory of the replica's RSC worker, which is a separate process.",
              ko: "replica에 딸린 RSC worker의 메모리입니다. 별도 프로세스라 따로 잡힙니다.",
            }),
            marks: both,
          },
          {
            name: "eventLoopLagP99Ms",
            desc: l.trans({
              en: "How late timers fired in the last window; high means something blocks the process.",
              ko: "직전 구간에서 타이머가 늦게 실행된 정도입니다. 높으면 무언가 프로세스를 막고 있습니다.",
            }),
            marks: both,
          },
          {
            name: "rscPendingRenderCount",
            desc: l.trans({
              en: "Renders sent to the RSC worker that have not come back yet.",
              ko: "RSC worker에 보냈지만 아직 돌아오지 않은 렌더링 수입니다.",
            }),
            marks: both,
          },
          {
            name: "trace",
            desc: l.trans({
              en: "Per-endpoint timings and query counts, only with `AKAN_TRACE=1`.",
              ko: "endpoint별 소요 시간과 쿼리 수입니다. `AKAN_TRACE=1`일 때만 붙습니다.",
            }),
            marks: both,
          },
        ],
      },
    ];

    const readRows = [
      {
        name: "activeRequests",
        desc: l.trans({
          en: "Requests being handled now; if it stays high, a slow endpoint may be holding work.",
          ko: "지금 처리 중인 요청입니다. 계속 높다면 느린 endpoint가 작업을 붙잡고 있을 수 있습니다.",
        }),
      },
      {
        name: ["activeWebSockets", "rooms", "sockets"],
        desc: l.trans({
          en: "Realtime load: open connections, and the rooms they subscribe to.",
          ko: "실시간 부하입니다. 열린 연결 수와, 그 연결이 구독한 room 수를 봅니다.",
        }),
      },
      {
        name: ["rssBytes", "heapUsedBytes"],
        desc: l.trans({
          en: "Memory size; watch the trend across samples, not one value.",
          ko: "메모리 크기입니다. 값 하나보다 여러 샘플에 걸친 추세를 보세요.",
        }),
      },
      {
        name: "rscWorkerRssBytes",
        desc: l.trans({
          en: "Add it to the replica's `rssBytes`; the sum is what the replica really costs.",
          ko: "replica의 `rssBytes`에 더해서 보세요. 그 합이 replica가 실제로 쓰는 메모리입니다.",
        }),
      },
      {
        name: "rscPendingRenderCount",
        desc: l.trans({
          en: "Server renders waiting on the RSC worker; a rising value means render work is queuing.",
          ko: "RSC worker를 기다리는 서버 렌더링입니다. 값이 오르면 렌더링 작업이 밀리고 있습니다.",
        }),
      },
      {
        name: "eventLoopLagP99Ms",
        desc: l.trans({
          en: "How late the event loop ran its timers; a high value means work is blocking requests.",
          ko: "이벤트 루프가 타이머를 얼마나 늦게 돌렸는지입니다. 높으면 어떤 작업이 요청을 막고 있습니다.",
        }),
      },
      {
        name: ["restartCount", "lastRestartReason"],
        desc: l.trans({
          en: "Replica restarts and the last reason; a rising count means the replica keeps failing.",
          ko: "replica 재시작 횟수와 마지막 이유입니다. 계속 오르면 replica가 반복해서 죽고 있습니다.",
        }),
      },
      {
        name: ["rscWorkerRecycleCount", "rscWorkerLastRecycleReason"],
        desc: l.trans({
          en: "Planned RSC worker swaps at a limit such as `rss>…MiB`; frequent swaps point at render memory.",
          ko: "RSC worker가 `rss>…MiB` 같은 한도에 닿아 교체된 횟수와 이유입니다. 잦다면 렌더링 메모리를 의심하세요.",
        }),
      },
    ];

    const seriesRows = [
      {
        name: ["akan_endpoint_requests_total", "akan_endpoint_request_duration_seconds"],
        desc: l.trans({
          en: "Calls and their latency per endpoint over HTTP, websocket and MCP, labelled `endpoint` (`query:getUser`, as a trace names it) and `status_class` (`2xx` to `5xx`).",
          ko: "HTTP, websocket, MCP로 들어온 endpoint 호출 수와 지연 시간입니다. `endpoint`(trace와 같은 `query:getUser` 형태)와 `status_class`(`2xx`~`5xx`) label이 붙습니다.",
        }),
      },
      {
        name: ["akan_page_requests_total", "akan_page_request_duration_seconds"],
        desc: l.trans({
          en: "Page documents and RSC payloads per `route` id (`/:lang/blog`), timed to the start of the response; a path no route matches counts as `unmatched`.",
          ko: "페이지 문서와 RSC payload를 `route` id(`/:lang/blog`)별로 셉니다. 시간은 응답이 시작될 때까지이고, 어느 route에도 맞지 않는 경로는 `unmatched`로 셉니다.",
        }),
      },
      {
        name: ["akan_outside_calls_total", "akan_outside_call_duration_seconds"],
        desc: l.trans({
          en: "Calls to other services, labelled `service` and `outcome`: `ok`, `failed`, `timeout` when it said nothing in time, or `cancelled` by your own `abort()`. Counted for `outsideCall(name, fn)`, a `RestClient` with a `name`, and the senders, file storage and sign-in of `util` and `shared`.",
          ko: "다른 서비스를 부른 횟수와 시간입니다. `service`와 `outcome`(`ok`, `failed`, 제때 답이 없는 `timeout`, 내 `abort()`가 끊은 `cancelled`) label이 붙습니다. `outsideCall(name, fn)`, `name`을 준 `RestClient`, `util`·`shared`의 발송·파일 저장소·소셜 로그인 호출을 셉니다.",
        }),
      },
      {
        name: ["akan_route_cache_lookups_total"],
        desc: l.trans({
          en: "Route cache lookups by `cache` (`rsc` in the render worker, `html` in the web server) and `outcome`: a `hit` or `miss` whose `reason` is `requested-query` or `rewritten-query`, or a `bypass` whose `reason` says why the request skipped the cache, such as `request-not-public`.",
          ko: "route cache 조회 수를 `cache`(render worker의 `rsc`, 웹 서버의 `html`)와 `outcome`별로 셉니다. `hit`과 `miss`의 `reason`은 `requested-query` 또는 `rewritten-query`이고, `bypass`의 `reason`은 `request-not-public`처럼 요청이 cache를 건너뛴 이유입니다.",
        }),
      },
      {
        name: ["akan_rsc_workers", "akan_rsc_workers_ready"],
        desc: l.trans({
          en: "RSC workers the app runs, and those ready to render; fewer ready than running means pages wait or fail.",
          ko: "앱이 띄운 RSC worker 수와, 그중 렌더링할 준비가 된 수입니다. 준비된 수가 적으면 페이지가 기다리거나 실패합니다.",
        }),
      },
      {
        name: ["akan_replicas", "akan_replicas_ready"],
        desc: l.trans({
          en: "Replicas the gateway is set to run, and those that can serve; a start that hangs shows here.",
          ko: "gateway가 띄우기로 한 replica 수와, 그중 요청을 받을 수 있는 수입니다. 끝나지 않는 부팅이 여기서 보입니다.",
        }),
      },
      {
        name: "akan_gateway_failures_total",
        desc: l.trans({
          en: "Requests the gateway refused, or whose answer it lost, by `reason` and `status_class`; no replica counts them.",
          ko: "gateway가 거절했거나 응답을 잃은 요청 수입니다. `reason`과 `status_class` label이 붙고, replica는 세지 않는 요청입니다.",
        }),
      },
      {
        name: ["akan_gateway_open_requests", "akan_gateway_open_requests_limit"],
        desc: l.trans({
          en: "Requests under way through the gateway, and how many it takes before it answers 503.",
          ko: "gateway를 지나 진행 중인 요청 수와, 503으로 답하기 전까지 받는 최대 수입니다.",
        }),
      },
      {
        name: ["akan_gateway_answer_places", "akan_gateway_answer_places_limit", "akan_gateway_waiting_answers"],
        desc: l.trans({
          en: "Places taken by answers over 256 KB, places in all, and answers waiting for one. If some always wait, add memory.",
          ko: "256 KB 넘는 응답이 쓰는 자리 수, 전체 자리 수, 자리를 기다리는 응답 수입니다. 계속 기다리는 응답이 있으면 메모리를 늘립니다.",
        }),
      },
      {
        name: ["akan_rsc_renders_pending", "akan_rsc_sends_queued", "akan_rsc_worker_resident_memory_bytes"],
        desc: l.trans({
          en: "The worker's render queue, its unsent messages and its memory, sampled like the JSON fields.",
          ko: "worker의 렌더링 대기열, 아직 못 보낸 메시지, 메모리입니다. JSON 필드와 같은 주기로 샘플링합니다.",
        }),
      },
      {
        name: ["akan_rsc_worker_restarts_total", "akan_rsc_worker_recycles_total"],
        desc: l.trans({
          en: "Worker restarts after it exited or hung, and planned swaps at a memory limit.",
          ko: "worker가 죽거나 멈춰서 재시작한 횟수와, 메모리 한도에 닿아 계획대로 교체된 횟수입니다.",
        }),
      },
      {
        name: [
          "akan_db_statements_total",
          "akan_db_statement_seconds_total",
          "akan_db_statement_wait_seconds_total",
          "akan_db_statement_rows_total",
          "akan_db_statement_duration_seconds",
        ],
        desc: l.trans({
          en: "SQL statements' runs, run time, wait, rows and latency (16 buckets, 0.1 ms to 10 s), labelled `model` and `op` only; the per-statement detail is in Find Slow Statements below.",
          ko: "SQL 문의 실행 수, 실행 시간, 기다린 시간, 행 수, 지연 시간(bucket 16개, 0.1ms~10s)입니다. `model`, `op` label만 붙고, 문마다의 자세한 내용은 아래 느린 SQL 문 찾기에 있습니다.",
        }),
      },
      {
        name: "akan_queue_jobs",
        desc: l.trans({
          en: "Jobs per `queue` (the `process`) and `state`: `waiting`, `delayed`, `running`, `failed`. On SQLite up to 100,000.",
          ko: "`queue`(`process` 이름)와 `state`(`waiting`, `delayed`, `running`, `failed`)별 job 수입니다. SQLite에서는 100,000까지 셉니다.",
        }),
      },
      {
        name: "akan_queue_oldest_waiting_seconds",
        desc: l.trans({
          en: "How long the first job has been due. Hosts that share a queue each report all of it: take `max`, not `sum`.",
          ko: "가장 오래 기다린 job의 대기 시간입니다. 큐를 함께 쓰는 host는 저마다 전체를 보고하므로 `sum`이 아니라 `max`를 씁니다.",
        }),
      },
      {
        name: "akan_live_rooms",
        desc: l.trans({
          en: "Live-query rooms a process holds, one per room id. Behind a gateway the sum counts a room once per replica holding it, not distinct rooms; the gateway's `rooms` counts distinct pubsub rooms.",
          ko: "프로세스가 들고 있는 live 쿼리 room 수이며, room id 하나에 하나입니다. gateway 뒤의 합계는 room을 들고 있는 replica마다 한 번씩 세므로 고유 room 수가 아니고, 고유한 pubsub room 수는 gateway의 `rooms`입니다.",
        }),
      },
      {
        name: ["akan_room_replay_bytes", "akan_pubsub_buffered_messages"],
        desc: l.trans({
          en: "Frame bytes kept to send a reconnecting socket what it missed (at most 64 MiB a process), and publishes waiting for the Redis link (at most 10,000); one total each, next to `rooms`.",
          ko: "다시 연결한 소켓에 놓친 frame을 보내려고 들고 있는 바이트(프로세스당 최대 64MiB)와, Redis 연결을 기다리는 publish 수(최대 10,000)입니다. `rooms`와 나란히 프로세스마다 합계 하나씩입니다.",
        }),
      },
      {
        name: ["akan_build_info", "process_start_time_seconds"],
        desc: l.trans({
          en: "The akanjs release and app name as labels, and when the answering process started; a new start time means its counters began again.",
          ko: "akanjs 버전과 앱 이름을 label로 싣고, 응답한 프로세스가 언제 시작했는지 알려 줍니다. 시작 시각이 바뀌면 카운터도 처음부터 다시 셉니다.",
        }),
      },
    ];

    const alertColumns = [
      { key: "alert", label: l.trans({ en: "Alert", ko: "알림" }), code: true },
      { key: "when", label: l.trans({ en: "Fires when", ko: "울리는 조건" }) },
      { key: "check", label: l.trans({ en: "Look at", ko: "확인할 곳" }) },
    ];

    const alertRows = [
      {
        alert: "AkanEndpointErrorRatioHigh",
        when: l.trans({
          en: "More than 5% of an endpoint's calls answer 5xx for 15 minutes, at six calls a minute or more.",
          ko: "endpoint 호출의 5% 넘게 15분 동안 5xx로 답할 때입니다. 분당 6회 이상 호출될 때만 봅니다.",
        }),
        check: l.trans({
          en: "`akan logs` for that endpoint; a 4xx is the caller's and never counts.",
          ko: "그 endpoint의 `akan logs`를 봅니다. 4xx는 호출한 쪽 문제라 세지 않습니다.",
        }),
      },
      {
        alert: "AkanPageErrorRatioHigh",
        when: l.trans({
          en: "The same, for a route's documents and RSC payloads.",
          ko: "같은 조건을 route의 문서와 RSC payload에 적용합니다.",
        }),
        check: l.trans({
          en: "The render path in the logs, and the RSC worker panels.",
          ko: "로그의 렌더링 경로와 RSC worker 패널을 봅니다.",
        }),
      },
      {
        alert: "AkanEndpointLatencyHigh · AkanPageLatencyHigh",
        when: l.trans({
          en: "The 95th percentile stays above 2.5 s for 15 minutes, at six calls a minute or more.",
          ko: "95번째 percentile이 15분 동안 2.5초를 넘을 때입니다. 분당 6회 이상일 때만 봅니다.",
        }),
        check: l.trans({
          en: "`eventLoopLagP99Ms` and the render queue first, then `AKAN_TRACE=1` for that endpoint's steps.",
          ko: "먼저 `eventLoopLagP99Ms`와 렌더링 대기열을 보고, 그다음 `AKAN_TRACE=1`로 그 endpoint의 단계를 봅니다.",
        }),
      },
      {
        alert: "AkanRscWorkerUnavailable",
        when: l.trans({
          en: "warning: a process runs more RSC workers than are ready for 10 minutes; critical: none is ready for 3.",
          ko: "warning은 준비된 RSC worker가 띄운 수보다 적은 상태가 10분 갈 때, critical은 하나도 준비되지 않은 상태가 3분 갈 때입니다.",
        }),
        check: l.trans({
          en: "`rscWorkerStatus` and the restarts in health; frequent recycles point at render memory.",
          ko: "health의 `rscWorkerStatus`와 재시작 횟수를 봅니다. 교체가 잦다면 렌더링 메모리를 의심하세요.",
        }),
      },
    ];

    const memoryEnvItems = [
      {
        key: "AKAN_MEMORY_LOG",
        type: '"1"',
        default: off,
        desc: l.trans({
          en: "Logs one `memory role=…` line per process on every sample, and adds the JSC heap walk (`jscHeapSizeBytes`, `jscObjectCount`, …) to each.",
          ko: "샘플마다 프로세스당 `memory role=…` 줄 하나를 로그로 남기고, 샘플에 JSC heap 전체를 훑은 값(`jscHeapSizeBytes`, `jscObjectCount` 등)을 더합니다.",
        }),
      },
      {
        key: "AKAN_MEMORY_LOG_INTERVAL_MS",
        type: "number (ms)",
        default: "60000",
        desc: l.trans({
          en: "Sample interval for these lines and for the numbers in `/_akan/app/metrics`.",
          ko: "이 로그 줄과 `/_akan/app/metrics` 수치가 함께 쓰는 샘플 주기입니다.",
        }),
      },
      {
        key: "AKAN_RSC_WORKER_IDLE_SECONDS",
        type: "number (s)",
        default: off,
        desc: l.trans({
          en: "Production: stops the RSC worker after this long without a render. The next page starts it and waits.",
          ko: "운영 전용입니다. 이 시간 동안 렌더링이 없으면 RSC worker를 멈추고, 다음 페이지 요청이 다시 띄웁니다.",
        }),
      },
      {
        key: "AKAN_RSC_WORKER_MAX_RSS_MB",
        type: "number (MB)",
        default: l.trans({ en: "55% of the memory limit", ko: "메모리 한도의 55%" }),
        desc: l.trans({
          en: "Replaces the RSC worker past this size: a new one takes the new renders while the old one finishes its own.",
          ko: "RSC worker가 이 크기를 넘으면 교체합니다. 새 worker가 새 렌더링을 맡고, 이전 worker는 맡은 것을 끝냅니다.",
        }),
      },
      {
        key: "AKAN_RSC_WORKER_RECYCLE_GRACE_MS",
        type: "number (ms)",
        default: "5000",
        desc: l.trans({
          en: "How long that replacement waits for a moment with nothing rendering.",
          ko: "렌더링이 없는 순간을 기다렸다가 교체하는 최대 시간입니다.",
        }),
      },
      {
        key: "AKAN_EVENT_LOOP_LAG_WARN_MS",
        type: "number (ms)",
        default: "1000",
        desc: l.trans({
          en: "Warns once per sample when the event loop stalled this long since the last one; `0` turns the warning off.",
          ko: "직전 샘플 이후 이벤트 루프가 이만큼 멈췄으면 샘플마다 한 번 경고합니다. `0`이면 끕니다.",
        }),
      },
      {
        key: "AKAN_MEMORY_GC_ON_REPORT",
        type: '"1"',
        default: off,
        desc: l.trans({
          en: "Forces a full GC before each sample so heap numbers show live memory, and adds `gcDurationMs`.",
          ko: "샘플마다 먼저 전체 GC를 돌려 heap 수치가 살아 있는 메모리만 보이게 하고, `gcDurationMs`를 더합니다.",
        }),
      },
    ];

    const statementEnvItems = [
      {
        key: "AKAN_LOG_SLOW_STATEMENT_MS",
        type: "number (ms) | off",
        default: "200",
        desc: l.trans({
          en: "A statement whose wait and run add up to this writes one `SlowStatement` warning; `off` or `0` turns the log off.",
          ko: "기다린 시간과 실행 시간을 더해 이 값에 닿은 문은 `SlowStatement` 경고 한 줄을 씁니다. `off`나 `0`이면 끕니다.",
        }),
      },
      {
        key: "AKAN_QUERY_PLAN_IGNORE",
        type: "fingerprint,… | all",
        default: l.trans({ en: "unset", ko: "미설정" }),
        desc: l.trans({
          en: "Fingerprints the query-plan check (local dev, signal tests) leaves alone; `all` turns it off.",
          ko: "쿼리 플랜 검사(local 개발, signal 테스트)가 건너뛸 문의 fingerprint입니다. `all`이면 검사를 끕니다.",
        }),
      },
    ];

    const nextReads = [
      {
        href: "/cheatsheet/observability/logging#live-tail",
        title: l.trans({ en: "Live Tail", ko: "실시간 로그 보기" }),
        desc: l.trans({
          en: "Filter `akan logs` by level, endpoint, trace and role.",
          ko: "`akan logs`를 레벨, endpoint, trace, role로 걸러 봅니다.",
        }),
      },
      {
        href: "/cheatsheet/observability/logging#request-line",
        title: l.trans({ en: "Request Line And AKAN_TRACE", ko: "요청 요약 줄과 AKAN_TRACE" }),
        desc: l.trans({
          en: "One summary line per call, and what `AKAN_TRACE=1` adds.",
          ko: "호출마다 남는 요약 줄과, `AKAN_TRACE=1`이 더하는 값을 정리했습니다.",
        }),
      },
      {
        href: "/cheatsheet/dev/docker#replica",
        title: l.trans({ en: "Scale With AKAN_REPLICA", ko: "AKAN_REPLICA로 확장" }),
        desc: l.trans({
          en: "Replica slots, and exactly when a gateway appears.",
          ko: "replica 자리별 의미와, gateway가 생기는 조건입니다.",
        }),
      },
      {
        href: "/cheatsheet/dev/k8s#scale",
        title: l.trans({ en: "Kubernetes Probes", ko: "Kubernetes probe" }),
        desc: l.trans({
          en: "Which route each of the pod's probes calls.",
          ko: "pod의 probe가 각각 어느 경로를 부르는지 봅니다.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="overview" title={l.trans({ en: "Health And Metrics", ko: "상태와 메트릭" })}>
          <Docs.Title>{l.trans({ en: "Health And Metrics", ko: "상태와 메트릭" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "When an app feels slow or stops answering, ask the running app before you guess. Two endpoints are built in and need no setup.",
                ko: "앱이 느리거나 응답하지 않을 때는 추측하기 전에 실행 중인 앱에게 먼저 물어보세요. 설정 없이 바로 쓸 수 있는 endpoint 두 개가 들어 있습니다.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "Where to look", ko: "볼 곳" })}
              descLabel={l.trans({ en: "What it answers", ko: "답해 주는 질문" })}
              items={questionRows}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>No setup, no token.</strong> Both are plain GET routes at the root of the app port (
                      <code>8282</code> by default), not under the API prefix.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>설정도 토큰도 필요 없습니다.</strong> 둘 다 앱 포트(기본 <code>8282</code>)의 루트에 있는
                      GET 경로이고, API prefix 아래에 있지 않습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Same shape with or without a gateway.</strong> A solo replica answers in the gateway's
                      shape and adds <code>{'"solo": true'}</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>gateway가 있든 없든 형태가 같습니다.</strong> solo replica도 gateway와 같은 형태로 답하고{" "}
                      <code>{'"solo": true'}</code>를 덧붙입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Only checking the port?</strong> <code>/_akan/bench/ping</code> answers a plain{" "}
                      <code>ok</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>포트만 확인하려면</strong> <code>/_akan/bench/ping</code>을 부르세요. <code>ok</code> 한
                      단어로 답합니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.SubSubTitle>
              {l.trans({ en: "Words used on this page", ko: "이 페이지에서 쓰는 말" })}
            </Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Term", ko: "용어" })} items={termRows} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="health" title={l.trans({ en: "Check Health", ko: "Health 확인" })}>
          <Docs.Title>{l.trans({ en: "Check Health", ko: "Health 확인" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Open health first when the app does not load. It tells you whether the server answers and whether each replica is ready.",
                ko: "앱이 열리지 않으면 health부터 보세요. 서버가 응답하는지, replica마다 요청을 받을 준비가 됐는지 알려 줍니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: (
                  <span>
                    Call it on the app port with the <code>AKAN_STATUS_TOKEN</code> bearer; outside <code>local</code>,
                    a caller without it gets only <code>{"{ status }"}</code>. The second line prints only the replica
                    summary and needs <code>jq</code>:
                  </span>
                ),
                ko: (
                  <span>
                    앱 포트로 <code>AKAN_STATUS_TOKEN</code> bearer와 함께 호출합니다. <code>local</code>이 아니면 토큰
                    없는 호출은 <code>{"{ status }"}</code>만 받습니다. 두 번째 줄은 replica 요약만 뽑아 보며,{" "}
                    <code>jq</code>가 필요합니다:
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            language="bash"
            title="Terminal"
            code={`curl -s -H "Authorization: Bearer $AKAN_STATUS_TOKEN" http://localhost:8282/_akan/app/health
curl -s -H "Authorization: Bearer $AKAN_STATUS_TOKEN" localhost:8282/_akan/app/health | jq '.children[] | {role, status, ready}'`}
          />
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    Under <code>akan start</code>, a gateway runs one replica, and the response looks like this
                    (trimmed):
                  </span>
                ),
                ko: (
                  <span>
                    <code>akan start</code>에서는 gateway가 replica 하나를 띄우고, 응답은 다음과 같습니다(일부 생략):
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            language="json"
            title={l.trans({ en: "Response", ko: "응답" })}
            code={`{
  "status": "running",
  "pid": 72128,
  "children": [
    {
      "idx": 0,
      "role": "all",
      "status": "healthy",
      "ready": true,
      "pid": 72129,
      "restartCount": 0,
      "restartPending": false
    }
  ]
}`}
          />
          <Docs.Description>
            <Docs.SubSubTitle>{l.trans({ en: "Reading the fields", ko: "필드 읽기" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Field", ko: "필드" })} items={healthFieldRows} />
            <Docs.SubSubTitle>{l.trans({ en: "Replica status", ko: "replica 상태값" })}</Docs.SubSubTitle>
            <Docs.Table columns={statusColumns} rows={statusRows} />
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>A 200 does not mean ready.</strong> Health answers 200 while the process is up, even while a
                    replica is <code>starting</code> or restarting. For readiness, call <code>/_akan/app/ready</code>,
                    which answers 503 until the app can serve, and takes the same token for the detail.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>200이 곧 준비 완료는 아닙니다.</strong> health는 프로세스가 떠 있으면 replica가{" "}
                    <code>starting</code>이거나 재시작 중이어도 200으로 답합니다. 준비 여부는{" "}
                    <code>/_akan/app/ready</code>로 확인하세요. 앱이 요청을 처리할 수 있을 때까지 503으로 답하며, 같은
                    토큰을 주면 자세한 내용도 보여 줍니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="metrics" title={l.trans({ en: "Check Metrics", ko: "Metrics 확인" })}>
          <Docs.Title>{l.trans({ en: "Check Metrics", ko: "Metrics 확인" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Open metrics when the app answers but feels busy. It shows traffic, WebSocket load, memory and the render queue for every process.",
                ko: "앱은 응답하는데 바빠 보이면 metrics를 보세요. 트래픽, WebSocket 부하, 메모리, 렌더링 대기열을 프로세스마다 보여 줍니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "Call it the same way; outside local it answers 401 without the token, the one to give a scraper. The second line picks two numbers per replica:",
                ko: "호출 방법은 같으며, local이 아니면 토큰 없이는 401로 답합니다. scraper에는 이 토큰을 줍니다. 두 번째 줄은 replica마다 숫자 두 개만 골라 봅니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            language="bash"
            title="Terminal"
            code={`curl -s -H "Authorization: Bearer $AKAN_STATUS_TOKEN" http://localhost:8282/_akan/app/metrics
curl -s -H "Authorization: Bearer $AKAN_STATUS_TOKEN" localhost:8282/_akan/app/metrics | jq '.children[].metrics | {activeRequests, rssBytes}'`}
          />
          <Docs.Description>
            <div>
              {l.trans({
                en: "A trimmed response with a gateway in front:",
                ko: "gateway가 있을 때의 응답입니다(일부 생략):",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            language="json"
            title={l.trans({ en: "Response", ko: "응답" })}
            code={`{
  "rooms": 12,
  "sockets": 34,
  "gateway": {
    "rssBytes": 180000000,
    "heapUsedBytes": 72000000
  },
  "proxyHop": null,
  "children": [
    {
      "role": "all",
      "rooms": 12,
      "metrics": {
        "reportedAt": 1790223722512,
        "activeRequests": 2,
        "totalRequests": 136,
        "activeWebSockets": 10,
        "rssBytes": 420000000,
        "heapUsedBytes": 60000000,
        "rscWorkerRssBytes": 310000000,
        "eventLoopLagP99Ms": 6.8,
        "rscPendingRenderCount": 1
      }
    }
  ]
}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The top level is the gateway's view.</strong> <code>rooms</code> counts pubsub rooms with
                      a subscriber, and <code>sockets</code> the sockets subscribed to one.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>최상위는 gateway가 본 값입니다.</strong> <code>rooms</code>는 구독자가 있는 pubsub room
                      수, <code>sockets</code>는 room을 하나 이상 구독한 소켓 수입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>children</code> has one entry per replica.
                      </strong>{" "}
                      Its <code>metrics</code> carries that replica's traffic, memory and render numbers.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>children</code>에는 replica마다 항목이 하나씩 있습니다.
                      </strong>{" "}
                      그 안의 <code>metrics</code>에 해당 replica의 트래픽, 메모리, 렌더링 수치가 담깁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Request and socket counts are live.</strong> The gateway counts{" "}
                      <code>activeRequests</code>, <code>totalRequests</code> and <code>activeWebSockets</code> as it
                      passes traffic on; memory, lag and render numbers are periodic samples.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>요청과 소켓 수는 실시간 값입니다.</strong> <code>activeRequests</code>,{" "}
                      <code>totalRequests</code>, <code>activeWebSockets</code>는 gateway가 트래픽을 넘기면서 바로
                      셉니다. 메모리, 지연, 렌더링 수치는 주기적인 샘플입니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.SubSubTitle>
              {l.trans({ en: "With a gateway, or solo", ko: "gateway가 있을 때와 solo일 때" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "A solo replica has no gateway counting for it, so several fields come back empty:",
                ko: "solo에는 대신 세어 줄 gateway가 없어서, 몇몇 필드는 비어서 옵니다:",
              })}
            </div>
            <Docs.Matrix
              type={l.trans({ en: "Field", ko: "필드" })}
              columns={sideColumns}
              groups={metricGroups}
              markLabel={l.trans({ en: "Has a value", ko: "값이 있음" })}
              emptyLabel={l.trans({ en: "null, 0 or absent", ko: "null, 0 또는 없음" })}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="prometheus" title={l.trans({ en: "Scrape With Prometheus", ko: "Prometheus로 수집" })}>
          <Docs.Title>{l.trans({ en: "Scrape With Prometheus", ko: "Prometheus로 수집" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    The same route and token answer a Prometheus scrape. Every endpoint and page call is counted and
                    timed with tracing off, so per-endpoint rate, errors and latency need no setup.{" "}
                    <code>Accept: application/openmetrics-text</code>, which Prometheus sends, gets OpenMetrics 1.0 and{" "}
                    <code>text/plain</code> alone the 0.0.4 text. <code>*/*</code>, <code>application/json</code> or no
                    Accept keeps the JSON, whose <code>metricFamilies</code> carries the same series.
                  </span>
                ),
                ko: (
                  <span>
                    같은 경로가 같은 토큰으로 Prometheus scrape에도 답합니다. trace를 켜지 않아도 endpoint와 페이지
                    호출을 모두 세고 시간을 재므로, endpoint별 요청률, 에러율, 지연 시간에 따로 설정할 것이 없습니다.
                    Prometheus가 보내는 <code>Accept: application/openmetrics-text</code>에는 OpenMetrics 1.0으로,{" "}
                    <code>text/plain</code>만 보내면 0.0.4 텍스트로 답합니다. <code>*/*</code>,{" "}
                    <code>application/json</code>, 또는 Accept가 없으면 JSON을 그대로 받고, 그 안의{" "}
                    <code>metricFamilies</code>에 같은 series가 담깁니다.
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            language="bash"
            title="Terminal"
            code={`curl -s -H "Authorization: Bearer $AKAN_STATUS_TOKEN" -H "Accept: application/openmetrics-text" localhost:8282/_akan/app/metrics
# HELP akan_endpoint_requests Endpoint calls answered, over HTTP, websocket or MCP, by status class.
# TYPE akan_endpoint_requests counter
akan_endpoint_requests_total{role="all",endpoint="query:benchPing",status_class="2xx"} 5
# TYPE akan_endpoint_request_duration_seconds histogram
akan_endpoint_request_duration_seconds_bucket{role="all",endpoint="query:benchPing",le="0.001"} 4
akan_endpoint_request_duration_seconds_bucket{role="all",endpoint="query:benchPing",le="+Inf"} 5
akan_endpoint_request_duration_seconds_sum{role="all",endpoint="query:benchPing"} 0.0019
akan_endpoint_request_duration_seconds_count{role="all",endpoint="query:benchPing"} 5
akan_build_info{akanjs_version="3.3.0",app="minimal"} 1
# EOF`}
          />
          <Docs.Description>
            <Docs.SubSubTitle>{l.trans({ en: "Series", ko: "series" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Series", ko: "series" })} items={seriesRows} />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Labels stay bounded.</strong> No label carries a URL, user, account, query or value; each
                      takes at most 2,000 values and counts the rest as <code>other</code>. Request latency has 12
                      buckets from 1 ms to 10 s.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>label 수는 묶여 있습니다.</strong> label에 URL, 사용자, 계정, 쿼리, 값은 들어가지 않고,
                      label 하나는 값을 2,000개까지 받고 나머지는 <code>other</code>로 셉니다. 요청 지연 시간 bucket은
                      1ms부터 10s까지 12개입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        Watch a provider by <code>outcome=~"failed|timeout"</code>, as a share of its calls.
                      </strong>{" "}
                      A single <code>failed</code> is often a person's: a provider also refuses a wrong phone number or
                      a sign-in code used twice.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        제공자 상태는 전체 호출 중 <code>outcome=~"failed|timeout"</code>의 비율로 보세요.
                      </strong>{" "}
                      <code>failed</code> 한 건은 사용자 실수일 때가 많습니다. 잘못된 전화번호나 두 번 쓴 로그인 code도
                      제공자가 거절합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Behind a gateway, one scrape covers every replica.</strong> The gateway adds the replicas'
                      counters and buckets, so take a percentile with <code>histogram_quantile</code> over the sum.
                      Replicas report every <code>AKAN_MEMORY_LOG_INTERVAL_MS</code>; set it to your scrape interval.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>gateway가 있으면 scrape 한 번으로 모든 replica를 봅니다.</strong> gateway가 replica들의
                      카운터와 bucket을 더하므로 percentile은 <code>histogram_quantile</code>로 합계에서 구하세요.
                      replica는 <code>AKAN_MEMORY_LOG_INTERVAL_MS</code>마다 보고하니 scrape 주기에 맞춰 두세요.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A restart starts a replica's counters from zero.</strong> The gateway keeps the counts it
                      had, so its sum never drops; a solo process restarts with the pod, which{" "}
                      <code>process_start_time_seconds</code> shows and <code>rate()</code> already handles.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>재시작하면 replica의 카운터는 0부터 다시 셉니다.</strong> gateway는 이전 값을 그대로 더해
                      두므로 합계가 줄지 않습니다. solo 프로세스는 pod와 함께 재시작하며, 이는{" "}
                      <code>process_start_time_seconds</code>에 드러나고 <code>rate()</code>가 알아서 처리합니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="statements" title={l.trans({ en: "Find Slow Statements", ko: "느린 SQL 문 찾기" })}>
          <Docs.Title>{l.trans({ en: "Find Slow Statements", ko: "느린 SQL 문 찾기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    Each SQL statement the SQLite or Postgres driver sends is known by its <strong>fingerprint</strong>,
                    12 hex characters hashed from its normalized text: every literal becomes <code>?</code> and an{" "}
                    <code>IN (…)</code> list collapses to one, so <code>LIMIT 10</code> and <code>LIMIT 20</code>, or
                    three ids and thirty, are one statement. Filters that differ only by JSON field share one entry.
                  </span>
                ),
                ko: (
                  <span>
                    SQLite나 Postgres 드라이버가 보내는 SQL 문은 정규화한 텍스트를 해시한 16진수 12자리{" "}
                    <strong>fingerprint</strong>로 불립니다. 리터럴은 모두 <code>?</code>가 되고 <code>IN (…)</code>{" "}
                    목록은 하나로 접히므로 <code>LIMIT 10</code>과 <code>LIMIT 20</code>, id 3개와 30개는 같은 문입니다.
                    JSON field만 다른 필터도 한 항목을 씁니다.
                  </span>
                ),
              })}
            </div>
            <div>
              {l.trans({
                en: (
                  <span>
                    <code>/_akan/app/statements</code> answers behind the metrics token with the 20 statements that took
                    the most time in all and the 20 slowest at p95, each with its text, the model call that sent it, its
                    wait and rows, and the endpoints that sent it most:
                  </span>
                ),
                ko: (
                  <span>
                    <code>/_akan/app/statements</code>는 metrics와 같은 토큰 뒤에서, 총 시간을 가장 많이 쓴 문 20개와
                    p95가 가장 느린 문 20개를 돌려줍니다. 문마다 텍스트, 그 문을 보낸 model 호출, 기다린 시간과 행 수,
                    가장 많이 보낸 endpoint가 붙습니다:
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            language="bash"
            title="Terminal"
            code={`curl -s -H "Authorization: Bearer $AKAN_STATUS_TOKEN" localhost:8282/_akan/app/statements
{
  "byTotalTime": [
    {
      "fingerprint": "b37549d5817e",
      "text": "SELECT count(*) as count FROM \\"memo\\" WHERE ((\\"removedAt\\" IS NULL) AND (json_extract(\\"_doc\\", '$.ownerId') = ?))",
      "model": "memo",
      "op": "count",
      "count": 1240,
      "totalMs": 3120.4,
      "meanMs": 2.516,
      "p95Ms": 8.75,
      "waitMs": 0,
      "rows": 1240,
      "sinceMs": 86400000,
      "sentBy": [{ "endpoint": "query:memoListByOwner", "count": 1240, "totalMs": 3120.4 }]
    }
  ],
  "byP95": [ … ]
}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Model and op name the call.</strong> A model call's statement takes its name (
                      <code>memo.count</code>); others, like a <code>find</code> chain or raw query, their table and
                      verb (<code>memo.select</code>). <code>sentBy</code> lists up to 3 endpoints, slices or jobs.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>model과 op가 호출을 가리킵니다.</strong> model 호출이 보낸 문은 그 호출 이름(
                      <code>memo.count</code>)을 받고, <code>find</code> 체인이나 raw 쿼리 같은 나머지는 테이블과 동사(
                      <code>memo.select</code>)로 불립니다. <code>sentBy</code>는 endpoint, slice, job을 3개까지 보여
                      줍니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Wait is counted apart from run time.</strong> <code>waitMs</code> is the wait for SQLite's
                      write turn or a Postgres pool connection, shown on <code>BEGIN</code> for a transaction. A long
                      wait with a short run means queued writes, not a slow query.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>기다린 시간은 실행 시간과 따로 셉니다.</strong> <code>waitMs</code>는 SQLite의 write
                      차례나 Postgres pool 연결을 기다린 시간이고, 트랜잭션에서는 그 <code>BEGIN</code>에 잡힙니다.
                      기다림은 길고 실행은 짧다면 쿼리가 느린 것이 아니라 쓰기가 줄을 서고 있는 것입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The table stays bounded.</strong> A process keeps 500 statements, letting the cheapest go
                      first, and 16 senders each. Behind a gateway each replica sends its costliest 50 with every
                      report, every <code>AKAN_MEMORY_LOG_INTERVAL_MS</code>, and the gateway adds them up by
                      fingerprint.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>표의 크기는 묶여 있습니다.</strong> 프로세스는 문 500개와 문마다 보낸 곳 16개까지만 들고,
                      넘치면 가장 싼 문부터 버립니다. gateway가 있으면 replica가{" "}
                      <code>AKAN_MEMORY_LOG_INTERVAL_MS</code>마다 보고할 때 가장 비싼 문 50개를 보내고, gateway가
                      fingerprint별로 더합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The report is not a counter.</strong> Its sums cover the statements listed now over{" "}
                      <code>sinceMs</code> and fall when a statement is dropped or a replica restarts. Use the{" "}
                      <code>akan_db_statement*</code> series, which only grow, for rates and trends.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>보고서는 counter가 아닙니다.</strong> 합은 지금 목록에 있는 문을 <code>sinceMs</code> 동안
                      더한 값이며, 문이 목록에서 빠지거나 replica가 재시작하면 줄어듭니다. 비율이나 추이는 늘기만 하는{" "}
                      <code>akan_db_statement*</code> series로 보세요.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>No value leaves the driver.</strong> The series carry only model and op; the report and
                      both logs add the normalized text and the fingerprint, never a bound value, id or user data.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>값은 드라이버 밖으로 나가지 않습니다.</strong> series는 model과 op만 싣고, 보고서와 두
                      로그는 정규화한 텍스트와 fingerprint를 더해 싣되, 바인딩한 값, id, 사용자 데이터는 싣지 않습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.SubSubTitle>{l.trans({ en: "Slow-statement log", ko: "느린 문 로그" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    A statement whose wait and run reach <code>AKAN_LOG_SLOW_STATEMENT_MS</code> writes one{" "}
                    <code>SlowStatement</code> warning, at most once a minute per fingerprint; the next carries the
                    skipped count as <code>suppressed</code>. Its attrs are <code>fingerprint</code>, <code>model</code>
                    , <code>op</code>, <code>ms</code>, <code>waitMs</code>, <code>rows</code>, <code>sentBy</code> and
                    the request's <code>traceId</code>:
                  </span>
                ),
                ko: (
                  <span>
                    기다린 시간과 실행 시간을 더해 <code>AKAN_LOG_SLOW_STATEMENT_MS</code>에 닿은 문은{" "}
                    <code>SlowStatement</code> 경고 한 줄을 씁니다. fingerprint마다 1분에 한 번까지만 쓰고, 그다음 줄의{" "}
                    <code>suppressed</code>가 건너뛴 줄 수입니다. attrs는 <code>fingerprint</code>, <code>model</code>,{" "}
                    <code>op</code>, <code>ms</code>, <code>waitMs</code>, <code>rows</code>, <code>sentBy</code>,
                    요청의 <code>traceId</code>입니다:
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            language="bash"
            title="Terminal"
            showLineNumbers={false}
            code={`akan logs <app> --grep SlowStatement
# memo.count statement b37549d5817e took 412.3ms (waited 0ms, 1 rows), sent by query:memoListByOwner: SELECT count(*) as count FROM "memo" WHERE (("removedAt" IS NULL) AND (json_extract("_doc", '$.ownerId') = ?))`}
          />
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    The line of an <code>updateMany</code> or <code>removeMany</code> over 1,000 rows also names{" "}
                    <code>{"{ batches: true }"}</code>, which lets other requests in between.
                  </span>
                ),
                ko: (
                  <span>
                    1,000행을 넘는 <code>updateMany</code>나 <code>removeMany</code>의 줄에는 그 사이에 다른 요청을
                    처리하게 하는 <code>{"{ batches: true }"}</code>도 함께 나옵니다.
                  </span>
                ),
              })}
            </div>
            <Docs.OptionTable items={statementEnvItems} />
            <Docs.SubSubTitle>{l.trans({ en: "Query-plan check", ko: "쿼리 플랜 검사" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    In local dev and signal tests, the server asks how the database ran each new statement (
                    <code>EXPLAIN QUERY PLAN</code> on SQLite, <code>EXPLAIN</code> on Postgres) and warns as{" "}
                    <code>QueryPlan</code> when a filter has no index, or it reads every row or sorts in a temporary
                    table. Tests get one summary at server close, and never fail for it.
                  </span>
                ),
                ko: (
                  <span>
                    local 개발과 signal 테스트에서, 서버가 새 문마다 데이터베이스에 실행 계획을 묻고(SQLite는{" "}
                    <code>EXPLAIN QUERY PLAN</code>, Postgres는 <code>EXPLAIN</code>), 필터에 인덱스가 없거나 모든 행을
                    읽거나 임시 테이블에서 정렬하면 <code>QueryPlan</code> 경고를 씁니다. 테스트는 서버가 닫힐 때 한
                    번에 모아 알리며, 이 때문에 실패하지 않습니다.
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            language="bash"
            title="Terminal"
            showLineNumbers={false}
            code={`# memo.list statement b37549d5817e, sent by query:memoListByOwner, reads every live row of "memo" to filter on ownerId: SELECT * FROM "memo" WHERE … [plan: SEARCH memo USING INDEX memo_removedAt_createdAt (removedAt=?)]. Add to the _onSchema of "memo": schema.index({ removedAt: 1, ownerId: 1, createdAt: -1 }); or list b37549d5817e in AKAN_QUERY_PLAN_IGNORE to accept it.`}
          />
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    A missing filter index is reported at any table size. From 1,000 rows on, so are a full scan, a sort
                    and, in local dev on SQLite, a read of the rows that leave a field empty. A slow sum on SQLite names
                    the index that would hold it. Inserts, a <code>count</code> with no filter and migrations are
                    skipped. List a deliberate one in <code>AKAN_QUERY_PLAN_IGNORE</code>.
                  </span>
                ),
                ko: (
                  <span>
                    필터 인덱스 누락은 테이블 크기와 상관없이 알립니다. 전체 스캔과 정렬, 그리고 SQLite로 하는 local
                    개발에서 필드가 빈 행을 읽는 필터는 1,000행부터 알립니다. SQLite에서 합계가 느리면 필요한 인덱스를
                    알립니다. insert, 필터 없는 <code>count</code>, migration은 건너뜁니다. 의도한 문은{" "}
                    <code>AKAN_QUERY_PLAN_IGNORE</code>에 적습니다.
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="dashboard" title={l.trans({ en: "Dashboard And Alerts", ko: "대시보드와 알림" })}>
          <Docs.Title>{l.trans({ en: "Dashboard And Alerts", ko: "대시보드와 알림" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    The chart in <code>infra/app</code> marks the pod for scraping once a branch asks for it; it is off
                    by default, since the route answers 401 without the token. Keep the token in a Secret under the key{" "}
                    <code>AKAN_STATUS_TOKEN</code> and name only the Secret in the values file; <code>scrape</code>{" "}
                    requires <code>tokenSecret</code>:
                  </span>
                ),
                ko: (
                  <span>
                    <code>infra/app</code> chart는 branch가 원할 때 pod에 scrape 표시를 붙입니다. 토큰이 없으면 이
                    경로가 401로 답하므로 기본값은 꺼짐입니다. 토큰은 Secret의 <code>AKAN_STATUS_TOKEN</code> 키에 두고,
                    values 파일에는 Secret 이름만 적습니다. <code>scrape</code>에는 <code>tokenSecret</code>이
                    필요합니다:
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            language="yaml"
            title="infra/app/values/<appName>-values.yaml"
            showLineNumbers={false}
            code={`# kubectl -n <appName>-main create secret generic <appName>-status --from-literal=AKAN_STATUS_TOKEN="$(openssl rand -hex 32)"
main:
  metrics:
    scrape: true
    tokenSecret: <appName>-status`}
          />
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    The pod then carries the <code>prometheus.io/scrape</code>, <code>/path</code> and{" "}
                    <code>/port</code> annotations, which do nothing on their own: a Prometheus pod job keeps annotated
                    pods and sends the token as a bearer from a file, here a copy of the Secret mounted into
                    Prometheus's namespace. With the Prometheus Operator, a <code>PodMonitor</code> in the app's
                    namespace names the Secret in <code>authorization.credentials</code> instead.
                  </span>
                ),
                ko: (
                  <span>
                    그러면 pod에 <code>prometheus.io/scrape</code>, <code>/path</code>, <code>/port</code> annotation이
                    붙지만, 이것만으로는 아무 일도 일어나지 않습니다. Prometheus의 pod job이 annotation이 붙은 pod만
                    남기고, 토큰을 파일에서 읽어 bearer로 보내야 합니다. 이 파일은 Prometheus namespace에 복사해 mount한
                    Secret입니다. Prometheus Operator를 쓴다면 앱 namespace의 <code>PodMonitor</code>가{" "}
                    <code>authorization.credentials</code>에 그 Secret을 가리킵니다.
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            language="yaml"
            title="prometheus.yml"
            showLineNumbers={false}
            code={`scrape_configs:
  - job_name: <appName>
    kubernetes_sd_configs:
      - role: pod
        namespaces:
          names: [<appName>-main]
    authorization:
      type: Bearer
      credentials_file: /etc/prometheus/secrets/<appName>-status/AKAN_STATUS_TOKEN
    relabel_configs:
      - source_labels: [__meta_kubernetes_pod_annotation_prometheus_io_scrape]
        regex: "true"
        action: keep
      - source_labels: [__meta_kubernetes_pod_annotation_prometheus_io_path]
        target_label: __metrics_path__
      - source_labels: [__address__, __meta_kubernetes_pod_annotation_prometheus_io_port]
        regex: ([^:]+)(?::\\d+)?;(\\d+)
        replacement: $1:$2
        target_label: __address__
      - source_labels: [__meta_kubernetes_namespace]
        target_label: namespace
      - source_labels: [__meta_kubernetes_pod_name]
        target_label: pod
rule_files:
  - akan-rules.yaml`}
          />
          <Docs.Description>
            <Docs.SubSubTitle>{l.trans({ en: "Dashboard", ko: "대시보드" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    Import <code>infra/monitoring/akan-dashboard.json</code> into Grafana and pick a Prometheus data
                    source. It shows request rate, 5xx ratio and p95 latency per endpoint and per route, the route
                    caches' hit ratio, the RSC workers running and ready, their queue, memory and restarts, and the
                    build each process runs. The job, endpoint and route pickers narrow every panel.
                  </span>
                ),
                ko: (
                  <span>
                    Grafana에 <code>infra/monitoring/akan-dashboard.json</code>을 import하고 Prometheus data source를
                    고르세요. endpoint와 route별 요청률, 5xx 비율, p95 지연 시간, route cache의 hit 비율, 실행 중이고
                    준비된 RSC worker 수와 대기열, 메모리, 재시작 횟수, 프로세스마다 돌고 있는 빌드를 보여 줍니다. job,
                    endpoint, route 선택으로 모든 패널을 좁힐 수 있습니다.
                  </span>
                ),
              })}
            </div>
            <Docs.SubSubTitle>{l.trans({ en: "Alerts", ko: "알림" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    <code>infra/monitoring/akan-rules.yaml</code> is a Prometheus rules file; wrap its{" "}
                    <code>groups</code> in a <code>PrometheusRule</code> for the Operator. The thresholds are
                    conservative, so tighten them once you know your traffic:
                  </span>
                ),
                ko: (
                  <span>
                    <code>infra/monitoring/akan-rules.yaml</code>은 Prometheus rules 파일입니다. Operator를 쓴다면{" "}
                    <code>groups</code>를 <code>PrometheusRule</code>로 감싸세요. 기준값은 보수적으로 잡았으니 트래픽을
                    파악한 뒤 조이세요:
                  </span>
                ),
              })}
            </div>
            <Docs.Table columns={alertColumns} rows={alertRows} stacked />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="read" title={l.trans({ en: "How To Read", ko: "숫자 읽는 법" })}>
          <Docs.Title>{l.trans({ en: "How To Read", ko: "숫자 읽는 법" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "One snapshot rarely tells the story. Take a few samples a minute apart, and read each number against the question it answers.",
                ko: "스냅샷 하나로 알 수 있는 것은 많지 않습니다. 1분 간격으로 몇 번 받아 보고, 숫자마다 무엇을 알려 주는 값인지 따져 읽으세요.",
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "Number", ko: "수치" })}
              descLabel={l.trans({ en: "What it tells you", ko: "알 수 있는 것" })}
              items={readRows}
            />
            <Docs.Alert type="info">
              {l.trans({
                en: (
                  <span>
                    <strong>Most numbers are samples, not live values.</strong> Memory, lag and render counts refresh
                    every <code>AKAN_MEMORY_LOG_INTERVAL_MS</code> (60 s by default), and <code>reportedAt</code> says
                    when. Compare responses at least one interval apart.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>대부분의 수치는 실시간 값이 아니라 샘플입니다.</strong> 메모리, 지연, 렌더링 수치는{" "}
                    <code>AKAN_MEMORY_LOG_INTERVAL_MS</code>(기본 60초)마다 새로 잡히고, 언제 잡혔는지는{" "}
                    <code>reportedAt</code>에 있습니다. 비교할 응답은 최소 한 주기 간격을 두고 받으세요.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="memory-log" title={l.trans({ en: "Memory Logs", ko: "메모리 로그" })}>
          <Docs.Title>{l.trans({ en: "Memory Logs", ko: "메모리 로그" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "When one metrics response cannot pin down a memory problem, log every sample and watch how the values move.",
                ko: "metrics 응답 하나로 메모리 문제를 잡기 어렵다면, 샘플마다 로그를 남기고 값이 어떻게 움직이는지 보세요.",
              })}
            </div>
            <div>
              {l.trans({
                en: (
                  <span>
                    Set these in the environment the server starts with: the workspace <code>.env</code> locally, or the
                    container env in a deployment:
                  </span>
                ),
                ko: (
                  <span>
                    서버가 시작할 때 읽는 환경변수에 넣습니다. 로컬에서는 워크스페이스의 <code>.env</code>에, 배포에서는
                    컨테이너 env에 둡니다:
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            language="bash"
            title=".env"
            showLineNumbers={false}
            code={`AKAN_MEMORY_LOG=1
AKAN_MEMORY_LOG_INTERVAL_MS=10000
AKAN_MEMORY_GC_ON_REPORT=1`}
          />
          <Docs.Description>
            <Docs.OptionTable items={memoryEnvItems} />
            <div>
              {l.trans({
                en: (
                  <span>
                    Each sample then prints one line per process. Pick those lines out of the running app with{" "}
                    <code>akan logs</code>:
                  </span>
                ),
                ko: (
                  <span>
                    그러면 샘플마다 프로세스당 한 줄이 찍힙니다. 실행 중인 앱에서 <code>akan logs</code>로 이 줄만 골라
                    봅니다:
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            language="bash"
            title="Terminal"
            showLineNumbers={false}
            code={`akan logs <app> --grep "memory role="
# memory role=all pid=72129 rss=412.3MiB heapUsed=57.5MiB … rscWorkerRss=298.0MiB elLag=1.2/6.8/9.4ms`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>rss</code> and <code>rscWorkerRss</code> are two processes.
                      </strong>{" "}
                      Add them to see what the replica really costs.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>rss</code>와 <code>rscWorkerRss</code>는 서로 다른 프로세스입니다.
                      </strong>{" "}
                      둘을 더해야 replica가 실제로 쓰는 메모리가 됩니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>elLag</code> is mean/p99/max.
                      </strong>{" "}
                      It is event-loop lag in milliseconds since the previous sample. Database statements let other
                      requests in by themselves; a long loop that only computes does it with{" "}
                      <code>{"await new Promise((go) => setImmediate(() => setImmediate(go)))"}</code>, since one
                      immediate may run before the sockets are read.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>elLag</code>는 평균/p99/최대입니다.
                      </strong>{" "}
                      직전 샘플 이후 구간의 이벤트 루프 지연을 밀리초로 보여 줍니다. 데이터베이스 문은 스스로 다른
                      요청에 차례를 내주고, 계산만 하는 긴 루프는{" "}
                      <code>{"await new Promise((go) => setImmediate(() => setImmediate(go)))"}</code>로 차례를
                      내줍니다. setImmediate 하나는 소켓을 읽기 전에 실행될 수 있습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>rscFirstRenderMemory</code> names the routes that grew the RSC worker most.
                      </strong>{" "}
                      <code>/_akan/app/metrics</code> lists, for at most 20 routes, what the first render added to
                      memory and the modules it loaded. Concurrent renders share one delta, so read a quiet replica.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>rscFirstRenderMemory</code>는 RSC worker를 가장 많이 키운 라우트를 알려 줍니다.
                      </strong>{" "}
                      <code>/_akan/app/metrics</code>에서 라우트 20개까지, 첫 렌더가 메모리를 얼마나 늘렸는지와 그
                      렌더가 불러온 모듈을 보여 줍니다. 동시에 돈 렌더는 같은 증가분에 섞이므로 조용한 replica에서
                      읽으세요.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>jscObjectCount</code> tells a leak from a full cache.
                      </strong>{" "}
                      Memory climbs until the framework's caches are full. With the forced GC, compare the count in{" "}
                      <code>/_akan/app/metrics</code> at a quiet hour of several days. If it always climbs, look for a{" "}
                      <code>Map</code> or a list in the app's server code that gains an entry per visitor.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        누수와 가득 찬 캐시는 <code>jscObjectCount</code>로 구분합니다.
                      </strong>{" "}
                      메모리는 프레임워크의 캐시가 다 찰 때까지 늘어납니다. 강제 GC를 켜고{" "}
                      <code>/_akan/app/metrics</code>의 값을 며칠 동안 한가한 시간에 비교하세요. 계속 커진다면, 앱의
                      서버 코드에서 방문자마다 항목이 하나씩 느는 <code>Map</code>이나 목록을 찾아보세요.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The gateway's own line is at verbose.</strong> That is below the default <code>info</code>
                      , so set <code>AKAN_PUBLIC_LOG_LEVEL=verbose</code> to see it in the console.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>gateway 자신의 줄은 verbose 레벨입니다.</strong> 기본값 <code>info</code>보다 낮으므로
                      콘솔에서 보려면 <code>AKAN_PUBLIC_LOG_LEVEL=verbose</code>로 둡니다.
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
                      Turn <code>AKAN_MEMORY_GC_ON_REPORT</code> off once you are done.
                    </strong>{" "}
                    The forced GC pauses the process on every sample, even when <code>AKAN_MEMORY_LOG</code> is off.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>
                      진단이 끝나면 <code>AKAN_MEMORY_GC_ON_REPORT</code>를 끄세요.
                    </strong>{" "}
                    강제 GC는 샘플마다 프로세스를 멈추게 하고, <code>AKAN_MEMORY_LOG</code>가 꺼져 있어도 실행됩니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="checklist" title={l.trans({ en: "Troubleshooting Order", ko: "확인 순서" })}>
          <Docs.Title>{l.trans({ en: "Troubleshooting Order", ko: "확인 순서" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Go from the cheapest question to the most detailed one, and stop as soon as you find the cause.",
                ko: "가장 가벼운 질문부터 자세한 질문 순으로 확인하고, 원인을 찾으면 거기서 멈추세요.",
              })}
            </div>
            <ol className="my-4 list-decimal space-y-2 pl-5">
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Open health.</strong> If a replica is not <code>ready</code> or shows{" "}
                      <code>unhealthy</code>, fix startup first; <code>lastErrorMessage</code> and{" "}
                      <code>lastRestartReason</code> say why.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>health를 봅니다.</strong> replica가 <code>ready</code>가 아니거나 <code>unhealthy</code>
                      라면 시작 문제부터 해결합니다. 이유는 <code>lastErrorMessage</code>와{" "}
                      <code>lastRestartReason</code>에 있습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Open metrics.</strong> Check <code>activeRequests</code>, <code>activeWebSockets</code>,{" "}
                      <code>rooms</code>, memory and <code>eventLoopLagP99Ms</code>, and which endpoint answers{" "}
                      <code>5xx</code> or slowly in the <code>akan_endpoint_*</code> series.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>metrics를 봅니다.</strong> <code>activeRequests</code>, <code>activeWebSockets</code>,{" "}
                      <code>rooms</code>, 메모리, <code>eventLoopLagP99Ms</code>를 확인하고,{" "}
                      <code>akan_endpoint_*</code> series에서 어느 endpoint가 <code>5xx</code>를 내거나 느린지 봅니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>If an endpoint is slow, open statements.</strong> The top of{" "}
                      <code>/_akan/app/statements</code> names the statement, its model call and the endpoint that sent
                      it; a high <code>waitMs</code> means writes queue behind each other.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>endpoint가 느리면 statements를 봅니다.</strong> <code>/_akan/app/statements</code>의 맨
                      위가 그 SQL 문과 model 호출, 그 문을 보낸 endpoint를 알려 줍니다. <code>waitMs</code>가 높으면
                      쓰기가 서로 줄을 서고 있습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>If memory keeps growing,</strong> turn on memory logs and compare several samples.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>메모리가 계속 늘면</strong> 메모리 로그를 켜고 여러 샘플을 비교합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Find the cause in the logs.</strong> <code>akan logs &lt;app&gt;</code> shows which
                      endpoint, queue or render path made the numbers, and <code>AKAN_TRACE=1</code> adds per-endpoint
                      timings to metrics.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>원인은 로그에서 찾습니다.</strong> 어떤 endpoint, 큐, 렌더링 경로가 그 숫자를 만들었는지{" "}
                      <code>akan logs &lt;app&gt;</code>으로 확인하고, <code>AKAN_TRACE=1</code>을 켜면 metrics에
                      endpoint별 소요 시간이 붙습니다.
                    </span>
                  ),
                })}
              </li>
            </ol>
            <Docs.SubSubTitle>{l.trans({ en: "Read next", ko: "이어서 볼 문서" })}</Docs.SubSubTitle>
            <Docs.LinkGrid items={nextReads} />
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
