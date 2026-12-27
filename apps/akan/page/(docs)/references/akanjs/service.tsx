import { usePage } from "@apps/akan/client";
import { Code, Divider, Docs, DocsToc, type MatrixGroup } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = "akanjs/service | Akan.js";
    const description =
      lang === "ko"
        ? "serve와 adapt, 주입 빌더, adaptor 역할과 계약, 서버 헬퍼, 에러."
        : "serve and adapt, the injection builder, adaptor roles and contracts, server helpers and errors.";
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

    const methodLabel = l.trans({ en: "Method", ko: "메서드" });
    const exportLabel = l.trans({ en: "Export", ko: "export" });

    const exportRows = [
      {
        name: "serve",
        href: "#serve",
        desc: l.trans({
          en: "Declares a service: a module's business logic, with what it needs injected.",
          ko: "서비스를 선언합니다. 모듈의 비즈니스 로직을 담고, 필요한 것을 주입받습니다.",
        }),
      },
      {
        name: "adapt",
        href: "#adapt",
        desc: l.trans({
          en: "Declares an adaptor: one shared object around an outside API, a driver or a file store.",
          ko: "adaptor를 선언합니다. 외부 API, 드라이버, 파일 저장소를 감싼 공유 객체 하나입니다.",
        }),
      },
      {
        name: "…AdaptorRole",
        href: "#roles",
        desc: l.trans({
          en: "The nine infrastructure roles an app may refill, such as `StorageAdaptorRole`.",
          ko: "`StorageAdaptorRole`처럼 앱이 바꿔 끼울 수 있는 인프라 역할 아홉 개입니다.",
        }),
      },
      {
        name: ["StorageAdaptor", "CacheAdaptor", "LlmAdaptor"],
        href: ["#contracts", "#contracts", "#contracts"],
        desc: l.trans({
          en: "The contracts an implementation of a role has to meet.",
          ko: "역할을 구현하는 class가 지켜야 하는 계약입니다.",
        }),
      },
      {
        name: ["RateLimit", "EndpointCacheControl", "InsightQuery", "ServerHold", "ServerWake"],
        href: ["#helpers", "#helpers", "#helpers", "#helpers", "#helpers"],
        desc: l.trans({ en: "Helpers for server code.", ko: "서버 코드에서 쓰는 헬퍼입니다." }),
      },
      {
        name: ["AgentService", "OpenaiLlm", "AnthropicLlm"],
        href: ["#agent", "#agent", "#agent"],
        desc: l.trans({
          en: "Model calls from the server, and the adaptors behind them.",
          ko: "서버에서 하는 모델 호출과, 그 뒤의 adaptor입니다.",
        }),
      },
      {
        name: ["DuplicateKeyError", "DatabaseUnavailableError", "DocumentStoreError"],
        href: ["#errors", "#errors", "#errors"],
        desc: l.trans({ en: "The errors this entry throws.", ko: "이 엔트리가 던지는 에러입니다." }),
      },
    ];

    const relatedLinks = [
      {
        href: "/conventions/module/service",
        title: l.trans({ en: "The Service File", ko: "service 파일" }),
        desc: l.trans({
          en: "Service shapes, generated methods, hooks and the flow of a business method.",
          ko: "서비스의 형태, 자동 생성 메서드, 훅, 비즈니스 메서드의 흐름입니다.",
        }),
      },
      {
        href: "/cheatsheet/observability/di",
        title: l.trans({ en: "Dependency Injection", ko: "의존성 주입" }),
        desc: l.trans({
          en: "Injecting services, writing an adaptor and swapping a built-in one.",
          ko: "서비스를 주입하고, adaptor를 만들고, 기본 adaptor를 바꾸는 방법입니다.",
        }),
      },
      {
        href: "/references/akanjs/server#AkanOption",
        title: "AkanOption",
        desc: l.trans({
          en: "`lib/option.ts`: where `use()` values and adaptor overrides are registered.",
          ko: "`lib/option.ts`입니다. `use()` 값과 adaptor 교체를 여기에 등록합니다.",
        }),
      },
      {
        href: "/cheatsheet/interface/agent-loop",
        title: l.trans({ en: "Server Agent Loop", ko: "서버 agent loop" }),
        desc: l.trans({
          en: "`agentService.loop`, tools, approval, and writing an LLM adaptor.",
          ko: "`agentService.loop`, 도구, 승인, LLM adaptor 작성입니다.",
        }),
      },
    ];

    const serveArgItems = [
      {
        key: 'db.<model> | "<name>" as const',
        desc: l.trans({
          en: "A database module's model, or the name of a service that has none.",
          ko: "데이터베이스 모듈의 모델, 또는 모델이 없는 서비스의 이름입니다.",
        }),
      },
      {
        key: "{ enabled?, serverMode?, operationMode? }",
        desc: l.trans({
          en: "Optional. Which processes load the module, endpoints included.",
          ko: "선택입니다. 엔드포인트까지 포함해 모듈을 불러올 프로세스를 정합니다.",
        }),
      },
      {
        key: "(builder) => ({ … })",
        desc: l.trans({
          en: "What to inject. Each key becomes a property on `this`.",
          ko: "주입할 것입니다. key가 `this`의 속성이 됩니다.",
        }),
      },
      {
        key: "...libServices",
        desc: l.trans({
          en: "Service classes of a library this one extends, as in `...user.services`.",
          ko: "`...user.services`처럼 확장할 라이브러리의 서비스 class입니다.",
        }),
      },
    ];

    const serveOptionItems = [
      {
        key: "enabled",
        type: "boolean | (() => boolean)",
        default: "true",
        desc: l.trans({
          en: "`false` leaves the module out. Wins over `serverMode`.",
          ko: "`false`면 모듈을 뺍니다. `serverMode`보다 우선합니다.",
        }),
      },
      {
        key: "serverMode",
        type: '"batch" | "federation"',
        desc: l.trans({
          en: "Loads only in processes of that mode, and in one that runs as `all`.",
          ko: "그 모드의 프로세스와 `all`로 도는 프로세스에서만 불러옵니다.",
        }),
      },
      {
        key: "operationMode",
        type: '("local" | "edge" | "cloud" | …)[]',
        desc: l.trans({
          en: "Loads only in those operation modes.",
          ko: "적어 둔 실행 환경(operation mode)에서만 불러옵니다.",
        }),
      },
    ];

    const serviceMemberRows = [
      {
        name: "logger",
        desc: l.trans({ en: "A `Logger` named after the class.", ko: "class 이름을 단 `Logger`입니다." }),
      },
      {
        name: ["onInit()", "onServe()", "onDestroy()"],
        desc: l.trans({
          en: "At every boot, scripts included; before a serving process opens its port; at shutdown.",
          ko: "스크립트를 포함한 모든 부팅 때, 서비스하는 프로세스가 포트를 열기 전에, 종료할 때 실행됩니다.",
        }),
      },
      {
        name: "transaction(fn)",
        desc: l.trans({
          en: "Runs every write of `fn` as one transaction, and rolls all back when it throws.",
          ko: "`fn`의 모든 쓰기를 트랜잭션 하나로 묶고, 에러가 나면 모두 되돌립니다.",
        }),
      },
      {
        name: "afterCommit(fn)",
        desc: l.trans({
          en: "Runs `fn` once the open transaction commits, or at once when there is none.",
          ko: "열린 트랜잭션이 커밋되면 `fn`을 실행합니다. 트랜잭션이 없으면 바로 실행합니다.",
        }),
      },
      {
        name: ["listenPre(event, fn)", "listenPost(event, fn)"],
        desc: l.trans({
          en: "Database services only: hears the model's writes. The answer stops listening.",
          ko: "데이터베이스 서비스 전용입니다. 모델의 쓰기를 듣고, 돌려받은 함수로 그만둡니다.",
        }),
      },
    ];

    const injectColumns = [
      { key: "serve", label: "serve" },
      { key: "adapt", label: "adapt" },
    ];
    const injectGroups: MatrixGroup[] = [
      {
        label: l.trans({ en: "From other modules", ko: "다른 모듈에서" }),
        rows: [
          {
            name: "service<srv.X>()",
            desc: l.trans({
              en: "Another service. The key ends in `Service`.",
              ko: "다른 서비스입니다. key는 `Service`로 끝납니다.",
            }),
            marks: { serve: true },
          },
          {
            name: "signal<sig.X>()",
            desc: l.trans({
              en: "A server signal, to publish or enqueue. The key ends in `Signal`.",
              ko: "발행하거나 큐에 넣는 server signal입니다. key는 `Signal`로 끝납니다.",
            }),
            marks: { serve: true },
          },
          {
            name: "database()",
            desc: l.trans({
              en: "This module's own model. A database service already has it.",
              ko: "이 모듈의 모델입니다. 데이터베이스 서비스에는 이미 있습니다.",
            }),
            marks: { serve: true },
          },
        ],
      },
      {
        label: l.trans({ en: "From the server", ko: "서버에서" }),
        rows: [
          {
            name: "plug(Adaptor, pick?)",
            desc: l.trans({
              en: "An adaptor, or whatever fills that role. `pick` takes one part of it.",
              ko: "adaptor, 또는 그 역할을 맡은 것입니다. `pick`으로 일부만 가져옵니다.",
            }),
            marks: { serve: true, adapt: true },
          },
          {
            name: "use<T>()",
            desc: l.trans({
              en: "A value registered with `option.use()` under the same key.",
              ko: "`option.use()`로 같은 key에 등록한 값입니다.",
            }),
            marks: { serve: true, adapt: true },
          },
          {
            name: "env((env) => value)",
            desc: l.trans({
              en: "A value computed once from the server env.",
              ko: "서버 env로 한 번 계산한 값입니다.",
            }),
            marks: { serve: true, adapt: true },
          },
          {
            name: "memory(Type, option?)",
            desc: l.trans({ en: "State that outlives one call.", ko: "호출이 끝나도 남는 상태입니다." }),
            marks: { serve: true, adapt: true },
          },
        ],
      },
    ];

    const memoryRows = [
      {
        name: ["get()", "set(value, { expireAt? })", "delete()"],
        desc: l.trans({ en: "Read, write and clear it.", ko: "읽고, 쓰고, 비웁니다." }),
      },
      {
        name: ["getDel()", "setIfAbsent(value, option?)", "incr(by?, option?)"],
        desc: l.trans({
          en: "Atomic steps: take it once, first writer wins, count.",
          ko: "원자적 연산입니다. 한 번만 꺼내기, 먼저 쓴 쪽이 이기기, 세기입니다.",
        }),
      },
      {
        name: ["getOrInsert(key, value)", "getOrInsertComputed(key, fn)"],
        desc: l.trans({
          en: "Maps only: reads an entry, filling it when absent.",
          ko: "맵 전용입니다. 항목을 읽고, 없으면 채웁니다.",
        }),
      },
      {
        name: ["keys()", "entries()", "forEach(fn)", "clear()"],
        desc: l.trans({ en: "Maps only: the whole map.", ko: "맵 전용입니다. 맵 전체를 다룹니다." }),
      },
    ];

    const roleColumns = [
      { key: "role", label: l.trans({ en: "Role", ko: "역할" }) },
      { key: "single", label: "single" },
      { key: "multiple", label: "multiple · cluster" },
      { key: "contract", label: l.trans({ en: "Contract", ko: "계약" }) },
    ];
    const roleRows = [
      {
        role: "`DatabaseAdaptorRole`",
        single: "`SqliteDatabase`",
        multiple: "`SqliteDatabase` · `PostgresDatabase`",
        contract: "`DatabaseAdaptor`",
      },
      { role: "`CacheAdaptorRole`", single: "`SolidCache`", multiple: "`RedisCache`", contract: "`CacheAdaptor`" },
      { role: "`QueueAdaptorRole`", single: "`SolidQueue`", multiple: "`BullQueue`", contract: "`QueueAdaptor`" },
      {
        role: "`WebsocketAdaptorRole`",
        single: "`SolidPubSub`",
        multiple: "`WebSocketRedisAdaptor`",
        contract: "`WebsocketAdaptor`",
      },
      {
        role: "`StorageAdaptorRole`",
        single: "`BlobStorage`",
        multiple: "`BlobStorage`",
        contract: "`StorageAdaptor`",
      },
      {
        role: "`ScheduleAdaptorRole`",
        single: "`Scheduler`",
        multiple: "`Scheduler`",
        contract: "`ScheduleAdaptor`",
      },
      {
        role: "`LoggingAdaptorRole`",
        single: "`ConsoleLogger`",
        multiple: "`ConsoleLogger`",
        contract: "`LoggingAdaptor`",
      },
      {
        role: "`CompressAdaptorRole`",
        single: "`JsonCompressor`",
        multiple: "`JsonCompressor`",
        contract: "`CompressAdaptor`",
      },
      { role: "`LlmAdaptorRole`", single: "`OpenaiLlm`", multiple: "`OpenaiLlm`", contract: "`LlmAdaptor`" },
    ];

    const storageRows = [
      {
        name: ["uploadDataFromLocal(request)", "uploadDataFromStream(request)"],
        desc: l.trans({
          en: "Stores a file from disk and answers its address, or a stream that reports through callbacks.",
          ko: "디스크의 파일을 저장하고 주소를 돌려주거나, 스트림을 저장하며 callback으로 알립니다.",
        }),
      },
      {
        name: ["readData(path)", "readDataAsJson(path)", "saveData(request)"],
        desc: l.trans({
          en: "A stream, parsed JSON, or a copy on the local disk.",
          ko: "스트림, 파싱한 JSON, 로컬 디스크 사본으로 읽습니다.",
        }),
      },
      {
        name: ["getDataList(prefix?)", "copyData(request)"],
        desc: l.trans({
          en: "The addresses directly under a prefix, and a copy inside the store.",
          ko: "prefix 바로 아래의 주소 목록과, 저장소 안에서의 복사입니다.",
        }),
      },
      {
        name: ["deleteData(url)", "deleteDataByPath(path)"],
        desc: l.trans({ en: "`false` when nothing was deleted.", ko: "지운 것이 없으면 `false`입니다." }),
      },
      {
        name: "resolveLocalPath?(path, access?)",
        desc: l.trans({
          en: "Only where files are on this disk. `null` refuses the key: reject the request.",
          ko: "이 서버의 디스크에 파일을 두는 구현에만 있습니다. `null`은 거절이므로 요청도 거절하세요.",
        }),
      },
    ];

    const cacheRows = [
      {
        name: ["get", "set", "delete", "getDel", "setIfAbsent", "incr"],
        desc: l.trans({
          en: "One value under `(topic, key)`. `set`, `setIfAbsent` and `incr` take `{ expireAt }`.",
          ko: "`(topic, key)`의 값 하나를 다룹니다. `set`, `setIfAbsent`, `incr`은 `{ expireAt }`을 받습니다.",
        }),
      },
      {
        name: ["hget", "hset", "hdelete", "hgetDel", "hsetIfAbsent", "hincr", "hkeys", "hentries", "hclear"],
        desc: l.trans({ en: "The same on a map of entries.", ko: "항목이 여럿인 맵에 같은 일을 합니다." }),
      },
      {
        name: ["acquireLease", "renewLease", "releaseLease"],
        desc: l.trans({
          en: "A lock with an owner and a lifetime, for work only one instance may do.",
          ko: "소유자와 수명이 있는 잠금입니다. 인스턴스 하나만 해야 하는 일에 씁니다.",
        }),
      },
    ];

    const llmRows = [
      {
        name: "chat(request, onDelta?, signal?)",
        desc: l.trans({
          en: "One model turn. `null` only when no key or model is configured.",
          ko: "모델 호출 한 번입니다. key나 모델이 설정되지 않았을 때만 `null`입니다.",
        }),
      },
      {
        name: "accepts?",
        desc: l.trans({
          en: "`{ image?, document? }`: what the model reads besides text. Omitted means text only.",
          ko: "`{ image?, document? }`입니다. 텍스트 말고 모델이 읽는 것이며, 없으면 텍스트만입니다.",
        }),
      },
      {
        name: "limits?",
        desc: l.trans({
          en: "What is known of the context window and the answer ceiling.",
          ko: "컨텍스트 창과 답변 상한에 대해 알려진 값입니다.",
        }),
      },
    ];

    const helperRows = [
      {
        name: "RateLimit",
        desc: l.trans({
          en: "Counts a key of your own across instances. Answers `{ ok: true }` or `{ ok: false, retryAfterMs }`.",
          ko: "내가 정한 key를 모든 인스턴스에서 셉니다. `{ ok: true }`나 `{ ok: false, retryAfterMs }`로 답합니다.",
        }),
        example: "await this.rateLimit.consume(phone, { calls: 5, windowMs: 3_600_000 });",
      },
      {
        name: "EndpointCacheControl",
        desc: l.trans({
          en: "Drops an endpoint's `{ cache }` answers before their TTL.",
          ko: "엔드포인트의 `{ cache }` 응답을 TTL 전에 버립니다.",
        }),
        example: 'await this.endpointCache.invalidate("bannerListInPublic");',
      },
      {
        name: "InsightQuery",
        desc: l.trans({
          en: "Runs one read-only SQL statement: 1,000 rows at most, 10 seconds by default.",
          ko: "읽기 전용 SQL 한 문장을 실행합니다. 최대 1,000행이고 기본 10초입니다.",
        }),
        example: "await new InsightQuery(this.database).run(sql, { limit: 200 });",
      },
      {
        name: "ServerHold",
        desc: l.trans({
          en: "Keeps the server up, and a shutdown waiting, for work no request shows.",
          ko: "요청으로 드러나지 않는 작업이 끝날 때까지 서버를 유지하고 종료를 기다리게 합니다.",
        }),
        example: 'await ServerHold.during("export", () => this.writeExport(exportId));',
      },
      {
        name: "ServerWake",
        desc: l.trans({
          en: "Tells a host that stopped this server idle when to start it again.",
          ko: "유휴 상태로 멈춘 이 서버를 언제 다시 켤지 호스트에 알립니다.",
        }),
        example: "ServerWake.watch(async () => this.nextRunAt);",
      },
    ];

    const agentRows = [
      {
        name: "AgentService",
        desc: l.trans({
          en: "`loop(request)` runs a whole agent turn with tools; `runTurn(request)` is one model call.",
          ko: "`loop(request)`는 도구까지 쓰는 agent 실행 전체, `runTurn(request)`는 모델 호출 한 번입니다.",
        }),
        example: "agentService: service<AgentService>(),",
      },
      {
        name: ["OpenaiLlm", "AnthropicLlm"],
        desc: l.trans({
          en: "The two adaptors that ship. `OpenaiLlm` also serves hosts that speak the same wire.",
          ko: "기본 제공 adaptor 두 개입니다. `OpenaiLlm`은 같은 형식을 쓰는 다른 호스트에도 씁니다.",
        }),
      },
      {
        name: ["LlmContext", "LlmOverflow", "OpenaiDialect"],
        desc: l.trans({
          en: "Parts for writing an adaptor of your own.",
          ko: "adaptor를 직접 만들 때 쓰는 부품입니다.",
        }),
      },
      {
        name: ["AgentMeter", "AgentRelayPolicy"],
        desc: l.trans({
          en: "Behind the quota, usage and request-policy settings of `AkanOption`.",
          ko: "`AkanOption`의 할당량, 사용량, 요청 정책 설정이 쓰는 class입니다.",
        }),
      },
      {
        name: "AgentToolsRole",
        desc: l.trans({
          en: "The app's MCP tools as an account sees them: `listAs(account)` and `callAs(account, call)`.",
          ko: "계정이 보는 그대로의 앱 MCP 도구입니다. `listAs(account)`와 `callAs(account, call)`가 있습니다.",
        }),
      },
    ];

    const errorColumns = [
      { key: "error", label: l.trans({ en: "Error", ko: "에러" }) },
      { key: "status", label: l.trans({ en: "Status", ko: "상태" }) },
      { key: "when", label: l.trans({ en: "Thrown when", ko: "발생 조건" }) },
    ];
    const errorRows = [
      {
        error: "`DuplicateKeyError`",
        status: "409",
        when: l.trans({
          en: "A write would repeat a unique value. `model` and `fields` name it; the value is never carried.",
          ko: "쓰기가 unique 값을 중복시킬 때입니다. `model`과 `fields`로 알려 주며, 값 자체는 담지 않습니다.",
        }),
      },
      {
        error: "`DatabaseUnavailableError`",
        status: "503",
        when: l.trans({
          en: "The database is locked, unreachable or cannot write just now, or another write crossed this one. Try again later.",
          ko: "데이터베이스가 잠겼거나, 닿지 않거나, 지금 쓸 수 없거나, 다른 쓰기와 엇갈렸을 때입니다. 나중에 다시 시도합니다.",
        }),
      },
      {
        error: "`DocumentStoreError`",
        status: "500 · 400",
        when: l.trans({
          en: "A query, schema or stored row is wrong. 400 for a value that cannot be stored.",
          ko: "쿼리, 스키마, 저장된 행이 잘못됐을 때입니다. 저장할 수 없는 값이면 400입니다.",
        }),
      },
      {
        error: "`InjectError`",
        status: l.trans({ en: "at boot", ko: "부팅 시" }),
        when: l.trans({
          en: "An injection names something not registered, not ready, or under a wrong key.",
          ko: "주입 대상이 등록되지 않았거나, 준비되지 않았거나, key 이름이 틀렸을 때입니다.",
        }),
      },
      {
        error: "`InsightQueryError`",
        status: "400 · 504 · 500",
        when: l.trans({
          en: "`InsightQuery` refused the statement, ran out of time, or has no read-only connection.",
          ko: "`InsightQuery`가 문장을 거절했거나, 시간이 다 됐거나, 읽기 전용 연결이 없을 때입니다.",
        }),
      },
      {
        error: "`LiveRoomLimitError`",
        status: "429",
        when: l.trans({
          en: "A socket, a caller or a model holds as many live lists as it may.",
          ko: "소켓, 호출자, 모델이 열 수 있는 live 목록 수를 넘었을 때입니다.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="akanjs-service" title="akanjs/service">
          <Docs.Title>akanjs/service</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`akanjs/service` is the server's business layer. `serve` declares the service of a module and `adapt` declares an adaptor it plugs in. The rest is the built-in infrastructure behind both: roles, their implementations and helpers. All of it is server code.",
                ko: "`akanjs/service`는 서버의 비즈니스 계층입니다. `serve`는 모듈의 서비스를, `adapt`는 거기에 꽂는 adaptor를 선언합니다. 나머지는 그 뒤에 있는 기본 인프라로, 역할과 구현, 헬퍼입니다. 모두 서버 코드입니다.",
              })}
            </div>
            <Docs.SubSubTitle>{l.trans({ en: "What It Exports", ko: "내보내는 것" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={exportLabel} items={exportRows} />
            <Docs.LinkGrid items={relatedLinks} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="serve" title="serve">
          <Docs.Title>serve</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`serve` returns the class a service extends. Its arguments, in order:",
                ko: "`serve`는 서비스가 상속할 class를 돌려줍니다. 인자는 순서대로 다음과 같습니다:",
              })}
            </div>
            <Docs.OptionTable items={serveArgItems} />
            <Docs.SubSubTitle>{l.trans({ en: "Options", ko: "옵션" })}</Docs.SubSubTitle>
            <Docs.OptionTable items={serveOptionItems} />
            <Docs.SubSubTitle>{l.trans({ en: "On Every Service", ko: "모든 서비스에 있는 것" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "A database service adds `<model>Model`, the CRUD methods and the methods of each filter query to these:",
                ko: "데이터베이스 서비스에는 여기에 `<model>Model`, CRUD 메서드, 필터 쿼리마다 생기는 메서드가 더해집니다:",
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Member", ko: "멤버" })} items={serviceMemberRows} />
            <Docs.SubSubTitle>{l.trans({ en: "The Injection Builder", ko: "주입 빌더" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "`serve` offers all seven helpers and `adapt` the four that need no module:",
                ko: "`serve`는 헬퍼 일곱 개를 모두 주고, `adapt`는 모듈이 필요 없는 네 개를 줍니다:",
              })}
            </div>
            <Docs.Matrix
              type={l.trans({ en: "Helper", ko: "헬퍼" })}
              columns={injectColumns}
              groups={injectGroups}
              markLabel={l.trans({ en: "available", ko: "사용 가능" })}
              emptyLabel={l.trans({ en: "not available", ko: "사용 불가" })}
            />
            <Docs.SubSubTitle>memory()</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "Its options are `default`, `of` (the value type of a `Map`), `ttl` in milliseconds, a `get` and `set` pair that converts the stored value, and `local`. With `{ local: true }` the property is a plain value on this instance. Otherwise it lives in the cache adaptor and answers these methods; a `Map` memory takes the entry's key first:",
                ko: "옵션은 `default`, `of`(`Map`의 값 타입), 밀리초 단위의 `ttl`, 저장 값을 변환하는 `get`과 `set`, `local`입니다. `{ local: true }`면 이 인스턴스에 있는 일반 값입니다. 아니면 캐시 adaptor에 저장되고 다음 메서드로 다룹니다. `Map` 메모리는 항목의 key를 먼저 받습니다:",
              })}
            </div>
            <Docs.IntroTable type={methodLabel} items={memoryRows} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="adapt" title="adapt">
          <Docs.Title>adapt</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`adapt(name, builder?)` returns the class an adaptor extends, with `logger`, `onInit()` and `onDestroy()`. One instance serves the whole process. Write the name `as const`, and use one no other adaptor has.",
                ko: "`adapt(name, builder?)`는 adaptor가 상속할 class를 돌려줍니다. `logger`, `onInit()`, `onDestroy()`가 들어 있습니다. 인스턴스 하나를 프로세스 전체가 함께 씁니다. 이름은 `as const`로 적고, 다른 adaptor와 겹치지 않게 하세요.",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/srvkit/weatherApi.ts"
            language="typescript"
            code={`import { adapt } from "akanjs/service";

import type { ModulesOptions } from "../lib/option";

export class WeatherApi extends adapt("weatherApi" as const, ({ env, memory }) => ({
  apiKey: env((options: ModulesOptions) => options.weatherKey),
  forecasts: memory(Map, { of: String, ttl: 600_000 }),
})) {
  async forecast(city: string) {
    return await this.forecasts.getOrInsertComputed(city, async () => {
      const response = await fetch(\`https://weather.example.com/\${city}?key=\${this.apiKey}\`);
      return await response.text();
    });
  }
}`}
          />
          <Docs.Description>
            <div>
              {l.trans({
                en: "A service takes it with `weatherApi: plug(WeatherApi)`.",
                ko: "서비스는 `weatherApi: plug(WeatherApi)`로 가져다 씁니다.",
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="roles" title={l.trans({ en: "Adaptor Roles", ko: "adaptor 역할" })}>
          <Docs.Title>{l.trans({ en: "Adaptor Roles", ko: "adaptor 역할" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Plug a role, not an implementation, and the app's database mode picks what fills it:",
                ko: "구현이 아니라 역할을 꽂으세요. 앱의 데이터베이스 모드가 그 자리를 채울 구현을 고릅니다:",
              })}
            </div>
            <Docs.Table columns={roleColumns} rows={roleRows} stacked />
            <div>
              {l.trans({
                en: "To fill one yourself, write a class that implements the contract and name it in `lib/option.ts`: `option.applyAdaptor(StorageAdaptorRole, R2Storage)`. The last override of a role wins.",
                ko: "직접 채우려면 계약을 구현한 class를 만들어 `lib/option.ts`에 `option.applyAdaptor(StorageAdaptorRole, R2Storage)`로 적습니다. 같은 역할이면 마지막에 적은 것이 이깁니다.",
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="contracts" title={l.trans({ en: "Adaptor Contracts", ko: "adaptor 계약" })}>
          <Docs.Title>{l.trans({ en: "Adaptor Contracts", ko: "adaptor 계약" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "These are the three an app most often implements or calls. The other contracts in the table above are interfaces of the same entry.",
                ko: "앱이 가장 자주 구현하거나 부르는 세 가지입니다. 위 표의 나머지 계약도 같은 엔트리의 interface입니다.",
              })}
            </div>
            <Docs.SubSubTitle>StorageAdaptor</Docs.SubSubTitle>
            <Docs.IntroTable type={methodLabel} items={storageRows} />
            <Docs.SubSubTitle>CacheAdaptor</Docs.SubSubTitle>
            <Docs.IntroTable type={methodLabel} items={cacheRows} />
            <Docs.SubSubTitle>LlmAdaptor</Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Member", ko: "멤버" })} items={llmRows} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="helpers" title={l.trans({ en: "Server Helpers", ko: "서버 헬퍼" })}>
          <Docs.Title>{l.trans({ en: "Server Helpers", ko: "서버 헬퍼" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`RateLimit` and `EndpointCacheControl` are adaptors: take them with `plug()`. The others are called as they are.",
                ko: "`RateLimit`과 `EndpointCacheControl`은 adaptor이므로 `plug()`로 가져옵니다. 나머지는 그대로 부릅니다.",
              })}
            </div>
            <Docs.IntroTable type={exportLabel} items={helperRows} />
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>
                      <code>InsightQuery</code> passes every guard.
                    </strong>{" "}
                    It reads the rows of any model, removed ones too, though never the stored document itself (
                    <code>_doc</code>). Put it behind an endpoint only the app's top administrators may call.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>
                      <code>InsightQuery</code>는 모든 가드를 지나칩니다.
                    </strong>{" "}
                    저장된 도큐먼트 자체(<code>_doc</code>)는 못 읽지만, 제거된 행까지 모든 모델의 행을 읽습니다. 최고
                    관리자만 부를 수 있는 엔드포인트 뒤에 두세요.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="agent" title={l.trans({ en: "Agent And Models", ko: "agent와 모델" })}>
          <Docs.Title>{l.trans({ en: "Agent And Models", ko: "agent와 모델" })}</Docs.Title>
          <Docs.Description>
            <Docs.IntroTable type={exportLabel} items={agentRows} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="errors" title={l.trans({ en: "Errors", ko: "에러" })}>
          <Docs.Title>{l.trans({ en: "Errors", ko: "에러" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: 'Each is an `AkanError`. Tell them apart by code, as in `AkanError.is(error, "duplicateKey")`; a rule of your own throws the module\'s `Err` instead.',
                ko: '모두 `AkanError`입니다. `AkanError.is(error, "duplicateKey")`처럼 code로 구분하세요. 앱의 규칙을 어긴 경우에는 모듈의 `Err`를 던집니다.',
              })}
            </div>
            <Docs.Table columns={errorColumns} rows={errorRows} stacked />
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
