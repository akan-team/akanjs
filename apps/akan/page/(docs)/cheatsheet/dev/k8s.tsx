import { usePage } from "@apps/akan/client";
import { Code, Divider, Docs, DocsToc } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";
import { Link } from "akanjs/ui";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "Development: 쿠버네티스 | Akan.js" : "Development: Kubernetes | Akan.js";
    const description =
      lang === "ko"
        ? "프레임워크의 Helm 차트를 복사해 이미지를 배포하고, 값을 정하고, 확장합니다."
        : "Copy the framework's Helm chart, deploy the image with it, set its values and scale it.";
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

    const originRows = [
      {
        path: "infra/app",
        use: l.trans({
          en: "The chart. Copy it, and write a values file of your own in `values/`.",
          ko: "chart입니다. 복사한 뒤 `values/`에 자기 앱의 values 파일을 만듭니다.",
        }),
      },
      {
        path: "infra/app/values/akan-values.yaml",
        use: l.trans({
          en: "This site's own values. Read it as an example, then delete it.",
          ko: "이 사이트의 values입니다. 예시로 읽고 지웁니다.",
        }),
      },
      {
        path: "infra/monitoring",
        use: l.trans({
          en: "Prometheus rules and a Grafana dashboard. Copy them if you run those.",
          ko: "Prometheus 규칙과 Grafana 대시보드입니다. 둘을 쓴다면 복사합니다.",
        }),
      },
      {
        path: "Jenkinsfile · infra/master",
        use: l.trans({
          en: "The maintainers' build server, `bun run downloadSecret` included. Use your own pipeline instead.",
          ko: "`bun run downloadSecret`을 포함한 관리자들의 빌드 서버입니다. 대신 자기 파이프라인을 씁니다.",
        }),
      },
    ];

    const resourceRows = [
      {
        kind: "Deployment",
        name: "app-deployment",
        desc: l.trans({
          en: "Runs the app image: one pod in single mode, `app.pods` of them in cluster mode.",
          ko: "앱 이미지를 실행합니다. single 모드는 pod 하나, cluster 모드는 `app.pods`개입니다.",
        }),
      },
      {
        kind: "Service",
        name: "app-svc",
        desc: l.trans({
          en: "Exposes the app on port 8282 inside the cluster.",
          ko: "클러스터 안에서 8282 포트로 앱을 노출합니다.",
        }),
      },
      {
        kind: "Ingress",
        name: "app-ingress",
        desc: l.trans({
          en: "Connects your domains to the Service and gets their TLS certificate.",
          ko: "도메인을 Service에 연결하고 TLS 인증서를 발급받습니다.",
        }),
      },
      {
        kind: "HTTPRoute",
        name: "app-route",
        desc: l.trans({
          en: "Only with `httpRoute.parentRefs`: connects the same domains to a Gateway.",
          ko: "`httpRoute.parentRefs`를 적었을 때만 만들며, 같은 도메인을 Gateway에 연결합니다.",
        }),
      },
      {
        kind: "PersistentVolumeClaim",
        name: "sqlite-data",
        desc: l.trans({
          en: "Single mode: keeps the database and the uploads across pod restarts and deploys.",
          ko: "single 모드에서 pod 재시작과 배포를 거쳐도 데이터베이스와 업로드 파일을 유지합니다.",
        }),
      },
    ];

    const valueFileRows = [
      {
        order: "1",
        file: "_common-values.yaml",
        desc: l.trans({
          en: "Defaults for the `debug`, `develop` and `main` branches: replica, resources, storage.",
          ko: "`debug`, `develop`, `main` 브랜치별 replica, 리소스, 스토리지 기본값입니다.",
        }),
      },
      {
        order: "2",
        file: "_common-secret.yaml",
        desc: l.trans({
          en: "Values every app shares: `repoName`, `serveDomain`, `image.registry`.",
          ko: "모든 앱이 함께 쓰는 `repoName`, `serveDomain`, `image.registry` 값입니다.",
        }),
      },
      {
        order: "3",
        file: "<appName>-values.yaml",
        desc: l.trans({
          en: "The app's own values: `appName`, `subRoutes`, domains, and any override.",
          ko: "앱 자신의 `appName`, `subRoutes`, 도메인, 덮어쓸 값입니다.",
        }),
      },
      {
        order: "4",
        file: "<appName>-secret.yaml",
        desc: l.trans({
          en: "The app's own secret values, and it may be empty.",
          ko: "앱 전용 비밀값이며 비어 있어도 됩니다.",
        }),
      },
    ];

    const valueKeys = [
      {
        key: "appName",
        type: "string",
        desc: l.trans({
          en: "Names the namespace `<appName>-<branch>`, the image path and the default host.",
          ko: "네임스페이스 `<appName>-<branch>`, 이미지 경로, 기본 호스트 이름에 쓰입니다.",
        }),
      },
      {
        key: "repoName",
        type: "string",
        tags: ["_common-secret.yaml"],
        desc: l.trans({
          en: "The workspace part of the image path `<registry>/<repoName>/<appName>`.",
          ko: "이미지 경로 `<registry>/<repoName>/<appName>`의 workspace 부분입니다.",
        }),
      },
      {
        key: "serveDomain",
        type: "string",
        tags: ["_common-secret.yaml"],
        desc: l.trans({
          en: "The base domain, so the default host is `<appName>-<branch>.<serveDomain>`.",
          ko: "기준 도메인이며, 기본 호스트는 `<appName>-<branch>.<serveDomain>`입니다.",
        }),
      },
      {
        key: "subRoutes",
        type: "string[]",
        default: "[]",
        desc: l.trans({
          en: "Adds one `<subRoute>-<branch>.<serveDomain>` host and TLS name per basePath.",
          ko: "basePath마다 `<subRoute>-<branch>.<serveDomain>` 호스트와 TLS 이름을 하나씩 더합니다.",
        }),
      },
      {
        key: "image.registry",
        type: "string",
        tags: ["_common-secret.yaml"],
        desc: l.trans({
          en: "The registry host.",
          ko: "이미지 레지스트리 호스트입니다.",
        }),
      },
      {
        key: "image.tag",
        type: "string",
        default: "<branch>-live",
        desc: l.trans({
          en: "The build to run. The Jenkins deploy stage names its own, `<branch>-<build>`, over any value here.",
          ko: "실행할 빌드입니다. Jenkins 배포 단계는 여기 적은 값 대신 자기 빌드인 `<branch>-<build>`를 넘깁니다.",
        }),
      },
      {
        key: "readinessPath",
        type: "string",
        default: "/_akan/app/health",
        desc: l.trans({
          en: "The readiness probe's path. Set `/_akan/app/ready` once the image's akanjs serves it; an older image answers it 404.",
          ko: "readiness probe가 부르는 경로입니다. 이미지의 akanjs가 `/_akan/app/ready`를 제공하면 그 경로로 바꿉니다. 그보다 오래된 이미지는 404로 답합니다.",
        }),
      },
      {
        key: "podSecurityContext",
        type: "object",
        default: "uid 1000, fsGroup 1000",
        desc: l.trans({
          en: "The pod's `securityContext`: uid and gid 1000 (`runAsNonRoot`), volumes handed to group 1000 (`fsGroup`, `OnRootMismatch`) and seccomp `RuntimeDefault`. A values file replaces single keys, and `null` on a key drops it.",
          ko: "pod의 `securityContext`입니다. uid와 gid 1000으로 실행하고(`runAsNonRoot`), 볼륨을 그룹 1000에 넘기며(`fsGroup`, `OnRootMismatch`), seccomp는 `RuntimeDefault`입니다. values 파일은 키 단위로 바꾸고, 키에 `null`을 적으면 그 키가 빠집니다.",
        }),
      },
      {
        key: "securityContext",
        type: "object",
        default: "no escalation, no capabilities",
        desc: l.trans({
          en: "The container's `securityContext`: `allowPrivilegeEscalation: false` and every capability dropped. The root filesystem stays writable, because the server writes `/workspace/runtime`, `/workspace/.akan` and `/tmp` inside the image. `capabilities: null` gives the container the runtime's default capabilities; the block left out or `null` keeps these defaults.",
          ko: "컨테이너의 `securityContext`입니다. `allowPrivilegeEscalation: false`이고 모든 capability를 뺍니다. 서버가 이미지 안의 `/workspace/runtime`, `/workspace/.akan`, `/tmp`에 쓰므로 루트 파일시스템은 쓰기 가능한 채로 둡니다. `capabilities: null`이면 런타임 기본 capability로 돌아가고, 블록을 빼거나 `null`로 두면 이 기본값을 씁니다.",
        }),
      },
      {
        key: "volumePermissions.enabled",
        type: "boolean",
        default: "true",
        desc: l.trans({
          en: "Single mode: a root init container hands the `sqlite-data` claim's files to `podSecurityContext`'s `runAsUser:runAsGroup` before the app starts, since `fsGroup` misses hostPath, NFS and some CSI drivers. An image without `sh` and `find` needs `false`.",
          ko: "single 모드에서 앱이 뜨기 전에 root init container가 `sqlite-data` claim의 파일을 `podSecurityContext`의 `runAsUser:runAsGroup`에게 넘깁니다. `fsGroup`이 hostPath, NFS, 일부 CSI 드라이버에는 닿지 않기 때문입니다. `sh`와 `find`가 없는 이미지는 `false`로 둡니다.",
        }),
      },
      {
        key: "automountServiceAccountToken",
        type: "boolean",
        default: "false",
        desc: l.trans({
          en: "`true` mounts a Kubernetes API token into the pod, for an app that calls that API.",
          ko: "`true`면 pod에 Kubernetes API 토큰을 마운트합니다. 그 API를 직접 부르는 앱에만 필요합니다.",
        }),
      },
      {
        key: "ingress.enabled",
        type: "boolean",
        default: "true",
        desc: l.trans({
          en: "`false` renders no Ingress, once an HTTPRoute or a route of your own carries the traffic.",
          ko: "`false`면 Ingress를 만들지 않습니다. HTTPRoute나 직접 만든 경로로 요청을 받을 때 씁니다.",
        }),
      },
      {
        key: "ingress.className",
        type: "string",
        default: "nginx",
        desc: l.trans({
          en: "The Ingress class. `nginx` is ingress-nginx; any other gets the plain path `/` with `Prefix`.",
          ko: "Ingress 클래스입니다. `nginx`는 ingress-nginx이고, 다른 클래스에는 `Prefix` 경로 `/`를 씁니다.",
        }),
      },
      {
        key: "ingress.annotations",
        type: "Record<string, string>",
        default: "{}",
        desc: l.trans({
          en: "Added to the chart's own annotations, each replacing the one of its name. An empty string drops it.",
          ko: "chart의 annotation에 더하며, 이름이 같으면 바꿉니다. 빈 문자열이면 그 annotation을 뺍니다.",
        }),
      },
      {
        key: "ingress.proxyBodySize",
        type: "string",
        default: "128m",
        desc: l.trans({
          en: 'The largest request body ingress-nginx passes on, the server\'s own upload limit. Raise it together with `AKAN_MAX_UPLOAD_BODY`; `"0"` passes any size.',
          ko: 'ingress-nginx가 넘겨주는 가장 큰 요청 본문으로, 서버의 업로드 한도와 같습니다. `AKAN_MAX_UPLOAD_BODY`와 함께 올리며, `"0"`이면 크기를 따지지 않습니다.',
        }),
      },
      {
        key: "ingress.cors.enabled",
        type: "boolean",
        default: "false",
        desc: l.trans({
          en: "Off, the app answers CORS itself: its native shells and the origins in `option.setCrossSite({ allowedOrigins })`, and `Access-Control-Allow-Origin: *` on fonts only. `true` has ingress-nginx answer every preflight and add that header to every response.",
          ko: "끄면 앱이 직접 CORS에 답합니다. 네이티브 셸과 `option.setCrossSite({ allowedOrigins })`에 적은 origin이 대상이고, `Access-Control-Allow-Origin: *`는 폰트에만 붙습니다. `true`면 ingress-nginx가 모든 preflight에 답하고 모든 응답에 그 헤더를 붙입니다.",
        }),
      },
      {
        key: "httpRoute.parentRefs",
        type: "{ name: string; namespace?: string; sectionName?: string }[]",
        default: "[]",
        desc: l.trans({
          en: "The Gateways' HTTPS listeners, by `sectionName`, for an HTTPRoute with every host of the app. Empty renders none.",
          ko: "앱의 모든 호스트를 담은 HTTPRoute를 연결할 Gateway의 HTTPS listener입니다(`sectionName`). 비어 있으면 만들지 않습니다.",
        }),
      },
      {
        key: "httpRoute.redirectRefs",
        type: "{ name: string; namespace?: string; sectionName?: string }[]",
        default: "[]",
        desc: l.trans({
          en: "The Gateways' plain HTTP listeners, which send every request on to HTTPS.",
          ko: "Gateway의 일반 HTTP listener입니다. 모든 요청을 HTTPS로 돌려보냅니다.",
        }),
      },
      {
        key: "<branch>.domains",
        type: "string[]",
        default: "[]",
        desc: l.trans({
          en: "Extra hosts and TLS names for that branch, such as a production domain.",
          ko: "운영 도메인처럼 그 브랜치에 더할 호스트와 TLS 이름입니다.",
        }),
      },
      {
        key: "<branch>.database.mode",
        type: '"single" | "cluster"',
        default: "single",
        desc: l.trans({
          en: "`cluster` runs several pods on your own Postgres and Redis. Copy the data before you change it.",
          ko: "`cluster`는 직접 운영하는 Postgres와 Redis 위에서 pod 여러 개를 실행합니다. 데이터를 먼저 옮기고 바꿉니다.",
        }),
      },
      {
        key: "<branch>.database.secretName",
        type: "string",
        default: l.trans({ en: "unset", ko: "없음" }),
        desc: l.trans({
          en: "The Secret with `POSTGRES_URL`, `REDIS_URI` and, optionally, `POSTGRES_INSIGHT_URL`. Cluster mode needs it.",
          ko: "`POSTGRES_URL`, `REDIS_URI`, 선택으로 `POSTGRES_INSIGHT_URL`이 든 Secret입니다. cluster 모드에 필요합니다.",
        }),
      },
      {
        key: "<branch>.storage.sharedClaim",
        type: "string",
        default: l.trans({ en: "unset", ko: "없음" }),
        desc: l.trans({
          en: "Cluster mode: a `ReadWriteMany` claim for the uploads, mounted at `/workspace/local`.",
          ko: "cluster 모드에서 업로드 파일을 두는 `ReadWriteMany` claim이며 `/workspace/local`에 마운트합니다.",
        }),
      },
      {
        key: "<branch>.storage.imageCache",
        type: "boolean",
        default: "false",
        desc: l.trans({
          en: "Keeps optimized images on the volume at `/workspace/local`. Cluster mode needs `storage.sharedClaim`.",
          ko: "최적화한 이미지를 `/workspace/local` 볼륨에 둡니다. cluster 모드에는 `storage.sharedClaim`이 필요합니다.",
        }),
      },
      {
        key: "<branch>.metrics.scrape",
        type: "boolean",
        default: "false",
        desc: l.trans({
          en: "Puts the `prometheus.io/*` annotations on the pod. Needs `metrics.tokenSecret`.",
          ko: "pod에 `prometheus.io/*` annotation을 붙입니다. `metrics.tokenSecret`이 필요합니다.",
        }),
      },
      {
        key: "<branch>.metrics.tokenSecret",
        type: "string",
        default: l.trans({ en: "unset", ko: "없음" }),
        desc: l.trans({
          en: "The Secret whose `AKAN_STATUS_TOKEN` a scrape must send as its bearer.",
          ko: "scrape가 bearer로 보내야 하는 `AKAN_STATUS_TOKEN`이 든 Secret입니다.",
        }),
      },
      {
        key: "<branch>.app.secretName",
        type: "string",
        default: l.trans({ en: "unset", ko: "없음" }),
        desc: l.trans({
          en: "The Secret with the server env's secret values, read through `envFrom`.",
          ko: "서버 env의 비밀 값이 든 Secret이며 `envFrom`으로 읽습니다.",
        }),
      },
      {
        key: "<branch>.app.pods",
        type: "number",
        default: "2",
        desc: l.trans({
          en: "Cluster mode: how many pods run. Single mode always runs one.",
          ko: "cluster 모드에서 실행할 pod 수입니다. single 모드는 언제나 하나입니다.",
        }),
      },
      {
        key: "<branch>.app.strategy",
        type: "object",
        default: l.trans({ en: "Recreate (cluster: rolling)", ko: "Recreate (cluster는 rolling)" }),
        desc: l.trans({
          en: "The Deployment's `strategy`, written as Kubernetes does.",
          ko: "Deployment의 `strategy`이며 Kubernetes 형식 그대로 적습니다.",
        }),
      },
      {
        key: "<branch>.app.disruptionBudget",
        type: "object",
        default: l.trans({ en: "unset", ko: "없음" }),
        desc: l.trans({
          en: "Cluster mode: a disruption budget, such as `{ maxUnavailable: 1 }`. With one node, a drain then never ends.",
          ko: "cluster 모드의 disruption budget입니다. 예: `{ maxUnavailable: 1 }`. 노드가 하나면 drain이 끝나지 않습니다.",
        }),
      },
      {
        key: "<branch>.app.replica",
        type: "string",
        default: '"0,0,1"',
        desc: l.trans({
          en: "Becomes `AKAN_REPLICA` in the pod: process counts for federation, batch and all.",
          ko: "pod 안에서 `AKAN_REPLICA`, 즉 federation, batch, all 순서의 프로세스 수가 됩니다.",
        }),
      },
      {
        key: "<branch>.app.solo",
        type: "string",
        default: l.trans({ en: "unset", ko: "없음" }),
        desc: l.trans({
          en: "Becomes `AKAN_SOLO`; write `false` to keep a gateway in front of a single replica.",
          ko: "`AKAN_SOLO`가 되며, replica가 하나여도 gateway를 두려면 `false`를 적습니다.",
        }),
      },
      {
        key: "<branch>.app.resources.requests",
        type: "{ memory, cpu }",
        default: "250M / 0.05 (main: 1G / 1)",
        desc: l.trans({
          en: "The memory and CPU the pod requests.",
          ko: "pod가 요청하는 메모리와 CPU입니다.",
        }),
      },
      {
        key: "<branch>.app.resources.limits",
        type: "{ memory, cpu }",
        default: "1G / 0.5 (main: 4G / 4)",
        desc: l.trans({
          en: "The pod's limit; the CPU limit also sets how many images the optimizer encodes at once.",
          ko: "pod의 limit이며, CPU limit은 이미지 최적화가 한 번에 인코딩하는 수도 정합니다.",
        }),
      },
      {
        key: "<branch>.app.resources.storage",
        type: "string",
        default: "2Gi (main: 5Gi)",
        desc: l.trans({
          en: "Single mode: the size of the `sqlite-data` PVC, which holds the database and the uploads.",
          ko: "single 모드에서 데이터베이스와 업로드 파일을 담는 `sqlite-data` PVC의 크기입니다.",
        }),
      },
    ];

    const roleRows = [
      {
        name: "federation",
        desc: l.trans({
          en: 'Serves requests and skips services and internals pinned to `serverMode: "batch"`.',
          ko: '요청을 처리하고, `serverMode: "batch"`로 고정한 서비스와 internal은 건너뜁니다.',
        }),
      },
      {
        name: "batch",
        desc: l.trans({
          en: "Never listens, and runs scheduled and queued internals, including those pinned to `batch`.",
          ko: "요청은 받지 않고, `batch`로 고정한 것을 포함해 예약·큐 internal을 돌립니다.",
        }),
      },
      {
        name: "all",
        desc: l.trans({
          en: "Serves requests and runs every internal.",
          ko: "요청을 처리하고 모든 internal도 돌립니다.",
        }),
      },
    ];

    const replicaColumns = [
      { key: "request", label: l.trans({ en: "Requests", ko: "요청 처리" }) },
      { key: "batch", label: l.trans({ en: "batch internals", ko: "batch internal" }), caption: 'serverMode: "batch"' },
      { key: "gateway", label: "Gateway" },
    ];

    const replicaGroups = [
      {
        label: l.trans({ en: "One process, no gateway", ko: "프로세스 하나, gateway 없음" }),
        rows: [
          {
            name: "0,0,1",
            desc: l.trans({
              en: "The chart default: one all-purpose process.",
              ko: "chart 기본값으로, 무엇이든 하는 프로세스 하나입니다.",
            }),
            marks: { request: true, batch: true, gateway: false },
          },
          {
            name: "1,0,0",
            desc: l.trans({
              en: "One request process, so nothing pinned to batch runs.",
              ko: "요청 프로세스 하나라서 batch로 고정한 internal은 돌지 않습니다.",
            }),
            marks: { request: true, batch: false, gateway: false },
          },
        ],
      },
      {
        label: l.trans({ en: "Several processes behind a gateway", ko: "gateway 뒤의 여러 프로세스" }),
        rows: [
          {
            name: "2,1,0",
            desc: l.trans({
              en: "Two request processes and one batch worker.",
              ko: "요청 프로세스 두 개와 batch worker 하나입니다.",
            }),
            marks: { request: true, batch: true, gateway: true },
          },
        ],
      },
    ];

    const probeRows = [
      {
        probe: "startupProbe",
        period: "5s",
        timeout: "1s",
        failures: "24",
        desc: l.trans({
          en: "Waits up to 2 minutes for boot, since SSR loads its route artifacts before it listens.",
          ko: "SSR은 라우트 산출물을 불러온 뒤에야 요청을 받으므로 부팅을 최대 2분까지 기다립니다.",
        }),
      },
      {
        probe: "livenessProbe",
        period: "15s",
        timeout: "3s",
        failures: "3",
        desc: l.trans({
          en: "Restarts a stuck server after three misses in a row.",
          ko: "세 번 연속 실패하면 멈춘 서버를 재시작합니다.",
        }),
      },
      {
        probe: "readinessProbe",
        period: "10s",
        timeout: "3s",
        failures: "2",
        desc: l.trans({
          en: "Takes the pod out of the Service after two misses in a row.",
          ko: "두 번 연속 실패하면 pod를 Service에서 뺍니다.",
        }),
      },
    ];

    const relatedLinks = [
      {
        href: "/cheatsheet/dev/docker#replica",
        title: l.trans({ en: "AKAN_REPLICA In Depth", ko: "AKAN_REPLICA 자세히" }),
        desc: l.trans({
          en: "Every slot and value, and when a gateway appears.",
          ko: "자리별 의미와 값, gateway가 생기는 조건을 정리했습니다.",
        }),
      },
      {
        href: "/cheatsheet/dev/console#container",
        title: l.trans({ en: "Container Console", ko: "컨테이너 console" }),
        desc: l.trans({
          en: "What the console offers, its lifecycle, and its safety rules.",
          ko: "console에서 쓸 수 있는 것, 수명 주기, 안전 규칙을 다룹니다.",
        }),
      },
      {
        href: "/cheatsheet/observability/metrics#overview",
        title: l.trans({ en: "Health And Metrics", ko: "상태와 메트릭" }),
        desc: l.trans({
          en: "Read the numbers before you raise requests and limits.",
          ko: "request와 limit을 올리기 전에 수치를 확인합니다.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="overview" title={l.trans({ en: "Kubernetes", ko: "Kubernetes" })}>
          <Docs.Title>{l.trans({ en: "Kubernetes", ko: "Kubernetes" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    The chart on this page is the one that deploys this site: <code>infra/app</code> in the framework's
                    own repository. A workspace of yours has no <code>infra/</code>, so copy the chart in once, from the
                    release your app runs on. From then on it is your file to change:
                  </span>
                ),
                ko: (
                  <span>
                    이 페이지의 chart는 이 사이트를 배포하는 것으로, 프레임워크 저장소의 <code>infra/app</code>입니다.
                    여러분의 workspace에는 <code>infra/</code>가 없으니, 앱이 쓰는 릴리스에서 chart를 한 번 복사해
                    옵니다. 그 뒤로는 직접 고쳐 쓰는 파일입니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              showLineNumbers={false}
              code={`version=$(bun -p 'require("akanjs/package.json").version')
git clone --depth 1 --branch "v$version" https://github.com/akan-team/akanjs.git /tmp/akanjs
mkdir -p infra && cp -R /tmp/akanjs/infra/app infra/app`}
            />
            <Docs.Table
              columns={[
                { key: "path", label: l.trans({ en: "In the repository", ko: "저장소의 파일" }), code: true },
                { key: "use", label: l.trans({ en: "For your app", ko: "내 앱에서는" }) },
              ]}
              rows={originRows}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    The chart creates four resources in the namespace <code>{"<appName>-<branch>"}</code>:
                  </span>
                ),
                ko: (
                  <span>
                    chart는 <code>{"<appName>-<branch>"}</code> 네임스페이스에 리소스 네 개를 만듭니다:
                  </span>
                ),
              })}
            </div>
            <Docs.Table
              columns={[
                { key: "kind", label: l.trans({ en: "Resource", ko: "리소스" }), code: true },
                { key: "name", label: l.trans({ en: "Name", ko: "이름" }), code: true },
                { key: "desc", label: l.trans({ en: "What it does", ko: "하는 일" }) },
              ]}
              rows={resourceRows}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    As it comes, the chart expects a default StorageClass, ingress-nginx (or{" "}
                    <Link href="#values" className="text-primary">
                      another controller
                    </Link>{" "}
                    you name), and cert-manager with a ClusterIssuer called <code>letsencrypt-prod</code>. Point{" "}
                    <code>{"<appName>-<branch>.<serveDomain>"}</code> at the Ingress in your DNS.
                  </span>
                ),
                ko: (
                  <span>
                    chart는 클러스터에 기본 StorageClass와 ingress-nginx(또는 직접 적은{" "}
                    <Link href="#values" className="text-primary">
                      다른 컨트롤러
                    </Link>
                    ), 그리고 <code>letsencrypt-prod</code>라는 ClusterIssuer를 둔 cert-manager가 있다고 봅니다. DNS에서{" "}
                    <code>{"<appName>-<branch>.<serveDomain>"}</code>이 Ingress를 가리키게 합니다.
                  </span>
                ),
              })}
            </div>

            <Docs.SubSubTitle>
              {l.trans({ en: "The namespace picks the branch", ko: "브랜치는 네임스페이스가 정합니다" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "You never write the branch as a value. The chart reads it from the release namespace:",
                ko: "branch는 값으로 적지 않습니다. chart가 release 네임스페이스에서 읽어 옵니다.",
              })}
            </div>
            <ol className="my-4 list-decimal space-y-2 pl-5">
              <li>
                {l.trans({
                  en: (
                    <span>
                      You deploy into <code>{"<appName>-<branch>"}</code>, for example <code>myapp-main</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <code>{"<appName>-<branch>"}</code> 네임스페이스에 배포합니다. 예를 들면 <code>myapp-main</code>
                      입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      The chart takes what follows <code>{"<appName>-"}</code>, here <code>main</code>, as the branch.
                    </span>
                  ),
                  ko: (
                    <span>
                      chart가 <code>{"<appName>-"}</code> 뒤의 이름, 여기서는 <code>main</code>을 branch로 씁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      It reads the <code>main:</code> block of the values and passes <code>AKAN_PUBLIC_ENV=main</code>{" "}
                      to the pod.
                    </span>
                  ),
                  ko: (
                    <span>
                      values의 <code>main:</code> 블록을 읽고, pod에 <code>AKAN_PUBLIC_ENV=main</code>을 넘깁니다.
                    </span>
                  ),
                })}
              </li>
            </ol>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>The namespace alone decides the settings.</strong> Deploy to <code>myapp-develop</code> and
                    the pod runs with the <code>develop</code> settings. A branch with no block in the values is
                    refused.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>설정은 네임스페이스만으로 정해집니다.</strong> <code>myapp-develop</code>에 배포하면 pod는{" "}
                    <code>develop</code> 설정으로 뜹니다. values에 블록이 없는 branch는 배포가 거부됩니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="architecture" title={l.trans({ en: "Architecture", ko: "구조" })}>
          <Docs.Title>{l.trans({ en: "Architecture", ko: "구조" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A request enters through the Ingress, and the Service passes it to the pod, which keeps its data on the PVC. Alongside, the kubelet checks the pod's health.",
                ko: "요청은 Ingress로 들어와 Service를 거쳐 pod에 닿고, pod는 데이터를 PVC에 저장합니다. 그 옆에서 kubelet이 pod의 상태를 확인합니다.",
              })}
            </div>
            <Docs.Flow
              title={l.trans({ en: "Request path", ko: "요청 경로" })}
              direction="TB"
              nodes={{
                domain: {
                  label: l.trans({ en: "Domain", ko: "도메인" }),
                  lines: ["<appName>-<branch>.<serveDomain>"],
                },
                ingress: {
                  label: "Ingress",
                  lines: [
                    l.trans({
                      en: "TLS, one host per subRoute and domain",
                      ko: "TLS, subRoute·도메인마다 호스트 하나",
                    }),
                  ],
                },
                service: { label: "Service :8282" },
                pod: { label: "Pod", lines: ["database.mode: single"] },
                pvc: { label: "PVC", lines: ["/workspace/sqlite"], tone: "muted" },
                kubelet: { label: "kubelet", tone: "muted" },
              }}
              edges={[
                ["domain", "ingress"],
                ["ingress", "service"],
                ["service", "pod"],
                ["pod", "pvc"],
                ["kubelet", "pod", { label: "/_akan/app/health", dashed: true }],
              ]}
              emphasis={["pod"]}
            />
            <ul className="my-4 list-disc space-y-2 pl-5">
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>One pod in single mode.</strong> One container owns the database file on the PVC. To
                      scale, raise <code>AKAN_REPLICA</code> inside the pod, or move the branch to{" "}
                      <Link href="/docs/arch/infra#database-mode" className="text-primary">
                        cluster mode
                      </Link>
                      , which runs <code>app.pods</code> pods.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>single 모드의 pod는 하나입니다.</strong> PVC 위의 데이터베이스 파일을 컨테이너 하나가
                      맡습니다. 확장하려면 pod 안의 <code>AKAN_REPLICA</code>를 올리거나, branch를 pod{" "}
                      <code>app.pods</code>개를 실행하는{" "}
                      <Link href="/docs/arch/infra#database-mode" className="text-primary">
                        cluster 모드
                      </Link>
                      로 옮깁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A deploy in single mode has a short outage.</strong> The old pod stops first, in at most
                      40 seconds; then the new one pulls its image and has 2 minutes to boot. A build that does not boot
                      leaves the app away until you roll back.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>single 모드의 배포에는 짧은 중단이 있습니다.</strong> 기존 pod가 먼저 늦어도 40초 안에
                      멈추고, 새 pod는 이미지를 받은 뒤 2분 안에 부팅해야 합니다. 새 빌드가 부팅하지 못하면 되돌릴
                      때까지 앱이 멈춰 있습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>One node can overlap the two pods instead.</strong> Write{" "}
                      <code>{"strategy: { type: RollingUpdate }"}</code> under the branch's <code>app</code>. Two
                      servers then share one SQLite file for that moment, and on several nodes the new pod can wait for
                      the volume without end.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>노드가 하나면 두 pod를 겹쳐 띄울 수도 있습니다.</strong> branch의 <code>app</code> 아래에{" "}
                      <code>{"strategy: { type: RollingUpdate }"}</code>를 적습니다. 그동안 서버 둘이 SQLite 파일 하나를
                      함께 쓰며, 노드가 여럿이면 새 pod가 볼륨을 끝없이 기다릴 수 있습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The PVC outlives the release.</strong> Moving to cluster mode and{" "}
                      <code>helm uninstall</code> leave <code>sqlite-data</code> in place, and a new release takes it
                      back. Delete it yourself once you need it no more.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>PVC는 release보다 오래 남습니다.</strong> cluster 모드로 옮기거나{" "}
                      <code>helm uninstall</code>을 해도 <code>sqlite-data</code>는 그대로 있고, 다시 설치하면 이어서
                      씁니다. 필요 없어지면 직접 지웁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>One certificate for every host.</strong> The default host, each subRoute host and each
                      production domain share the TLS secret <code>{"cert-<appName>-<branch>"}</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>인증서는 하나입니다.</strong> 기본 호스트, subRoute 호스트, 운영 도메인이 모두 TLS secret{" "}
                      <code>{"cert-<appName>-<branch>"}</code> 하나를 함께 씁니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="values" title={l.trans({ en: "Values", ko: "Values" })}>
          <Docs.Title>{l.trans({ en: "Values", ko: "Values" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    Helm starts from the chart's own <code>infra/app/values.yaml</code>, then reads four files in order,
                    and a later file overrides an earlier one. An app's own file usually holds just its name and
                    production domains.
                  </span>
                ),
                ko: (
                  <span>
                    Helm은 chart 자체의 <code>infra/app/values.yaml</code>에서 시작해 파일 네 개를 순서대로 읽고, 뒤의
                    파일이 앞의 값을 덮어씁니다. 그래서 앱 자신의 파일에는 보통 이름과 운영 도메인만 적습니다.
                  </span>
                ),
              })}
            </div>
            <Docs.Table
              columns={[
                { key: "order", label: "#", code: true },
                { key: "file", label: l.trans({ en: "File", ko: "파일" }), code: true },
                { key: "desc", label: l.trans({ en: "What it holds", ko: "담는 값" }) },
              ]}
              rows={valueFileRows}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    The copied chart holds only the first. Write the other three, and leave the last one empty if you
                    have nothing for it: helm stops at a file that is missing. A workspace's <code>.gitignore</code>{" "}
                    already keeps both <code>*-secret.yaml</code> files out of git.
                  </span>
                ),
                ko: (
                  <span>
                    복사한 chart에는 첫 번째 파일만 있습니다. 나머지 셋은 직접 만들고, 마지막 파일은 적을 것이 없으면
                    비워 둡니다. 파일이 없으면 helm이 멈춥니다. 두 <code>*-secret.yaml</code> 파일은 workspace의{" "}
                    <code>.gitignore</code>가 이미 git에서 빼 둡니다.
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="infra/app/values/_common-secret.yaml"
              language="yaml"
              code={`repoName: myorg
serveDomain: example.com
image:
  registry: registry.mydomain.com`}
            />
            <Code.Snippet
              className="w-full"
              title="infra/app/values/myapp-values.yaml"
              language="yaml"
              code={`appName: myapp

main:
  app:
    secretName: app-env`}
            />

            <Docs.SubSubTitle>{l.trans({ en: "Before the first deploy", ko: "첫 배포 전에 한 번" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    The namespace has to exist before anything goes into it. The chart pulls the image with a Secret
                    called <code>regcred</code>, your sign-in to the registry; a public one needs none. The password
                    comes from a file you write, so your shell's history does not keep it.
                  </span>
                ),
                ko: (
                  <span>
                    네임스페이스가 있어야 그 안에 무엇이든 넣을 수 있습니다. chart는 레지스트리 로그인 정보를 담은{" "}
                    <code>regcred</code> Secret으로 이미지를 받아 옵니다. 공개 레지스트리라면 없어도 됩니다. 비밀번호는
                    직접 만든 파일에서 읽어 셸 기록에 남지 않게 합니다.
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              showLineNumbers={false}
              code={`kubectl create namespace myapp-main

kubectl create secret docker-registry regcred -n myapp-main \\
  --docker-server=registry.mydomain.com \\
  --docker-username=myname --docker-password="$(cat ~/registry-password)"`}
            />

            <Docs.SubSubTitle>{l.trans({ en: "Server env secrets", ko: "서버 env의 비밀 값" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    The image holds the names of the server env's secrets, not their values. The chart reads those from
                    the Secret that <code>app.secretName</code> names. Write it from the branch's env file, where{" "}
                    <code>security.jwtSecret</code> becomes <code>JWT_SECRET</code>, and again before the deploy that
                    changes a value:
                  </span>
                ),
                ko: (
                  <span>
                    이미지에는 서버 env의 비밀 값이 아니라 그 이름만 들어 있습니다. chart는 <code>app.secretName</code>
                    에 적은 Secret에서 값을 읽습니다. branch의 env 파일에서 이 Secret을 만들고, 값을 바꾸는 배포 전에도
                    다시 만듭니다. <code>security.jwtSecret</code>은 <code>JWT_SECRET</code>이 됩니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              showLineNumbers={false}
              code={`akan secret-env myapp --env main --format k8s --name app-env --out local/myapp-secret-env.yaml
kubectl apply -f local/myapp-secret-env.yaml -n myapp-main && rm local/myapp-secret-env.yaml`}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    <code>secret/app-env created</code>, or <code>configured</code> the next time, says the cluster has
                    the values. Without that line the file is still there: it holds them in plain sight, so apply it
                    again or delete it.
                  </span>
                ),
                ko: (
                  <span>
                    <code>secret/app-env created</code>, 다음부터는 <code>configured</code>가 나오면 클러스터에 값이
                    들어간 것입니다. 이 줄이 없으면 파일이 그대로 남아 있습니다. 비밀 값이 그대로 보이는 파일이니 다시
                    apply하거나 지우세요.
                  </span>
                ),
              })}
            </div>

            <Docs.SubSubTitle>{l.trans({ en: "Deploy command", ko: "배포 명령" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    Give the image you built on the Docker page a tag of its own for every build, and push it to{" "}
                    <code>{"<registry>/<repoName>/<appName>"}</code>, where the chart looks. Then deploy that tag from{" "}
                    <code>infra/</code>, the first time and every time after:
                  </span>
                ),
                ko: (
                  <span>
                    Docker 페이지에서 만든 이미지에 빌드마다 다른 태그를 붙여, chart가 찾는{" "}
                    <code>{"<registry>/<repoName>/<appName>"}</code>에 올립니다. 그다음 <code>infra/</code>에서 그
                    태그를 배포하며, 처음에도 그 뒤에도 명령은 같습니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              showLineNumbers={false}
              code={`docker tag registry.mydomain.com/myorg/myapp:latest registry.mydomain.com/myorg/myapp:main-42
docker push registry.mydomain.com/myorg/myapp:main-42

cd infra
helm upgrade app ./app/ -i --create-namespace -n myapp-main \\
  -f app/values/_common-values.yaml \\
  -f app/values/_common-secret.yaml \\
  -f app/values/myapp-values.yaml \\
  -f app/values/myapp-secret.yaml \\
  --set image.tag=main-42
kubectl rollout status deployment/app-deployment -n myapp-main --timeout=5m`}
            />
            <ul className="my-4 list-disc space-y-2 pl-5">
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        The <code>-f</code> order is the priority.
                      </strong>{" "}
                      A later file overrides every key it repeats.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>-f</code> 순서가 곧 우선순위입니다.
                      </strong>{" "}
                      뒤에 오는 파일이 같은 키를 덮어씁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>-n</code> picks the branch.
                      </strong>{" "}
                      <code>myapp-main</code> selects the <code>main:</code> block.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>-n</code>이 branch를 정합니다.
                      </strong>{" "}
                      <code>myapp-main</code>이면 <code>main:</code> 블록을 씁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>image.tag</code> brings in the new build.
                      </strong>{" "}
                      The pipeline pushes each build as <code>{"<branch>-<build>"}</code> and keeps a branch's newest
                      five, so <code>helm rollback app -n myapp-main</code> starts the one before. Data a migration
                      changed stays changed. A release without such a tag runs <code>{"<branch>-live"}</code>, which
                      moves to a build once its pods are ready.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>image.tag</code>가 새 빌드를 반영합니다.
                      </strong>{" "}
                      파이프라인은 빌드마다 <code>{"<branch>-<build>"}</code>로 올리고 branch마다 최근 다섯 개를
                      남기므로, <code>helm rollback app -n myapp-main</code>으로 이전 빌드를 다시 띄울 수 있습니다.
                      마이그레이션이 바꾼 데이터는 그대로입니다. 이런 태그가 없는 릴리스는{" "}
                      <code>{"<branch>-live"}</code>를 쓰고, 이 태그는 pod가 준비된 뒤에 그 빌드로 옮겨 갑니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>rollout status</code> ends with <code>successfully rolled out</code>.
                      </strong>{" "}
                      While it waits, <code>kubectl get pods -n myapp-main</code> says why:{" "}
                      <code>ImagePullBackOff</code> is the tag or <code>regcred</code>,{" "}
                      <code>CreateContainerConfigError</code> a missing <code>app-env</code>, <code>Pending</code> no
                      room or no storage.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>rollout status</code>는 <code>successfully rolled out</code>으로 끝납니다.
                      </strong>{" "}
                      계속 기다린다면 <code>kubectl get pods -n myapp-main</code>이 이유를 알려 줍니다.{" "}
                      <code>ImagePullBackOff</code>는 태그나 <code>regcred</code>,{" "}
                      <code>CreateContainerConfigError</code>는 빠진 <code>app-env</code>, <code>Pending</code>은
                      자원이나 스토리지 부족입니다.
                    </span>
                  ),
                })}
              </li>
            </ul>

            <Docs.SubSubTitle>{l.trans({ en: "An app's values file", ko: "앱 values 파일" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "A production app that needs more capacity than the defaults grows its file to something like this:",
                ko: "기본값보다 용량이 더 필요한 운영 앱이라면 파일이 이 정도로 늘어납니다.",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="infra/app/values/myapp-values.yaml"
              language="yaml"
              code={`appName: myapp
subRoutes: [admin]

main:
  domains:
    - myapp.example.com
  app:
    secretName: app-env
    replica: "2,1,0"
    resources:
      requests:
        memory: 1G
        cpu: "1"
      limits:
        memory: 4G
        cpu: "4"
      storage: 5Gi`}
            />
            <ul className="my-4 list-disc space-y-2 pl-5">
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Top-level keys apply to every branch.</strong> <code>appName</code> and{" "}
                      <code>subRoutes</code> sit at the root.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>최상위 키는 모든 브랜치에 적용됩니다.</strong> <code>appName</code>과{" "}
                      <code>subRoutes</code>는 맨 위에 적습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        A <code>main:</code> block only touches <code>main</code>.
                      </strong>{" "}
                      Keys you leave out keep the <code>_common-values.yaml</code> default, while a list such as{" "}
                      <code>domains</code> is replaced whole.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>main:</code> 블록은 <code>main</code>에만 적용됩니다.
                      </strong>{" "}
                      적지 않은 키는 <code>_common-values.yaml</code>의 기본값을 따르고, <code>domains</code> 같은
                      목록은 통째로 바뀝니다.
                    </span>
                  ),
                })}
              </li>
            </ul>

            <Docs.SubSubTitle>{l.trans({ en: "Every key", ko: "모든 키" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    A key that starts with <code>{"<branch>"}</code> goes under a branch block such as{" "}
                    <code>main:</code>, and its default comes from <code>_common-values.yaml</code> or the chart. A key
                    tagged <code>_common-secret.yaml</code> is set there once for every app.
                  </span>
                ),
                ko: (
                  <span>
                    <code>{"<branch>"}</code>로 시작하는 키는 <code>main:</code> 같은 브랜치 블록 아래에 적으며,
                    기본값은 <code>_common-values.yaml</code>이나 chart에서 옵니다. <code>_common-secret.yaml</code>{" "}
                    표시가 붙은 키는 그 파일에 한 번만 적고 모든 앱이 함께 씁니다.
                  </span>
                ),
              })}
            </div>
            <Docs.OptionTable items={valueKeys} />
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>Some images still need root.</strong> The pod runs as uid 1000. Add the lines below to the
                    app's values file for an image built with akanjs 3.2 or earlier, a <code>docker</code> Dockerfile
                    string that runs the server as root, or a <code>docker.image</code> whose files uid 1000 cannot
                    read.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>root가 필요한 이미지도 있습니다.</strong> pod는 uid 1000으로 실행됩니다. akanjs 3.2 이하로
                    빌드한 이미지, 서버를 root로 실행하는 <code>docker</code> Dockerfile 문자열, uid 1000이 파일을 읽을
                    수 없는 <code>docker.image</code>는 앱의 values 파일에 아래 줄을 추가합니다.
                  </span>
                ),
              })}
            </Docs.Alert>
            <Code.Snippet
              className="w-full"
              title="app/values/myapp-values.yaml"
              language="yaml"
              showLineNumbers={false}
              code={`podSecurityContext: { runAsUser: 0, runAsGroup: 0, runAsNonRoot: false }
securityContext: { capabilities: null }
volumePermissions: { enabled: false }`}
            />

            <Docs.Alert type="info">
              {l.trans({
                en: (
                  <span>
                    <strong>Some settings are not values.</strong> Port 8282, the 40-second termination grace period and
                    the probes, apart from <code>readinessPath</code>, are fixed in <code>templates/app.yaml</code>.
                    Changing them means editing the chart.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>values로 바꿀 수 없는 설정도 있습니다.</strong> 8282 포트, 40초 종료 유예,{" "}
                    <code>readinessPath</code>를 뺀 probe 설정은 <code>templates/app.yaml</code>에 고정돼 있습니다.
                    바꾸려면 chart를 직접 고쳐야 합니다.
                  </span>
                ),
              })}
            </Docs.Alert>

            <Docs.SubSubTitle>
              {l.trans({ en: "Another ingress controller", ko: "다른 ingress 컨트롤러" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    ingress-nginx was archived in March 2026 and gets no more security fixes. Give a new cluster a
                    maintained controller, such as Traefik, and name its class. The body limit and the sticky cookie are
                    ingress-nginx's own annotations: write that controller's in <code>ingress.annotations</code>. A
                    deploy needs the cookie: pods of two versions run for a while, each with its own scripts.
                  </span>
                ),
                ko: (
                  <span>
                    ingress-nginx는 2026년 3월에 보관 처리되어 보안 수정이 더 나오지 않습니다. 새 클러스터에는
                    Traefik처럼 관리되는 컨트롤러를 두고 그 클래스를 적습니다. 본문 크기 제한과 sticky 쿠키는
                    ingress-nginx의 annotation이므로 그 컨트롤러의 것을 <code>ingress.annotations</code>에 적습니다.
                    배포에는 쿠키가 필요합니다. 잠시 두 버전의 pod가 함께 돌고, 저마다 자기 스크립트만 있기 때문입니다.
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="infra/app/values/_common-values.yaml"
              language="yaml"
              code={`ingress:
  className: traefik`}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    With the Gateway API, name the Gateway's listeners instead. The HTTPS one holds the TLS certificate
                    and serves the app; the plain HTTP one sends visitors there. Both have to admit routes from the
                    app's namespace.
                  </span>
                ),
                ko: (
                  <span>
                    Gateway API를 쓴다면 대신 Gateway의 listener를 적습니다. HTTPS listener가 TLS 인증서를 갖고 앱을
                    서비스하며, 일반 HTTP listener는 방문자를 그쪽으로 보냅니다. 둘 다 앱의 네임스페이스에서 오는
                    route를 허용해야 합니다.
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="infra/app/values/_common-values.yaml"
              language="yaml"
              code={`httpRoute:
  parentRefs:
    - name: public
      namespace: gateway
      sectionName: https
  redirectRefs:
    - name: public
      namespace: gateway
      sectionName: http`}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    The HTTPRoute comes beside the Ingress, so a running app can move without an outage: deploy, point
                    your DNS at the Gateway, then set <code>ingress.enabled: false</code>.
                  </span>
                ),
                ko: (
                  <span>
                    HTTPRoute는 Ingress 옆에 함께 생기므로 운영 중인 앱도 중단 없이 옮길 수 있습니다. 배포한 뒤 DNS를
                    Gateway로 돌리고, 그다음 <code>ingress.enabled: false</code>로 둡니다.
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="scale" title={l.trans({ en: "Scale", ko: "확장" })}>
          <Docs.Title>{l.trans({ en: "Scale", ko: "확장" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    <code>{"<branch>.app.replica"}</code> becomes <code>AKAN_REPLICA</code> in the pod: three process
                    counts, one per role. Raise it together with the CPU and memory limits.
                  </span>
                ),
                ko: (
                  <span>
                    <code>{"<branch>.app.replica"}</code>는 pod 안에서 <code>AKAN_REPLICA</code>가 됩니다. 역할별
                    프로세스 수 세 개이며, CPU·메모리 limit과 함께 올립니다.
                  </span>
                ),
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Role", ko: "역할" })} items={roleRows} />

            <Docs.SubSubTitle>{l.trans({ en: "Common values", ko: "자주 쓰는 값" })}</Docs.SubSubTitle>
            <Docs.Matrix
              type="AKAN_REPLICA"
              columns={replicaColumns}
              groups={replicaGroups}
              markLabel={l.trans({ en: "Yes", ko: "함" })}
              emptyLabel={l.trans({ en: "No", ko: "안 함" })}
            />

            <Docs.SubSubTitle>{l.trans({ en: "Health probes", ko: "상태 확인 probe" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    A single process has no gateway to restart it, so the kubelet does. The startup and liveness probes
                    call <code>/_akan/app/health</code>, 200 while the process is up. The readiness probe calls{" "}
                    <code>readinessPath</code>; <code>/_akan/app/ready</code> is 503 while no replica, or a solo
                    server's page renderer, is ready. It stays 200 while the database is away, or every pod would drop
                    out.
                  </span>
                ),
                ko: (
                  <span>
                    프로세스가 하나면 재시작해 줄 gateway가 없어서 kubelet이 그 일을 맡습니다. startup probe와 liveness
                    probe는 <code>/_akan/app/health</code>를 부르며, 이 경로는 프로세스가 떠 있는 동안 200으로 답합니다.
                    readiness probe는 <code>readinessPath</code>를 부릅니다. <code>/_akan/app/ready</code>는 준비된
                    replica가 없거나 solo 서버의 페이지 렌더러가 준비되지 않은 동안 503으로 답합니다. 데이터베이스가
                    끊겼을 때는 200을 유지합니다. 그렇지 않으면 모든 pod가 한꺼번에 빠지기 때문입니다.
                  </span>
                ),
              })}
            </div>
            <Docs.Table
              columns={[
                { key: "probe", label: "Probe", code: true },
                { key: "period", label: l.trans({ en: "Period", ko: "주기" }), code: true },
                { key: "timeout", label: l.trans({ en: "Timeout", ko: "타임아웃" }), code: true },
                { key: "failures", label: l.trans({ en: "Failures", ko: "실패 한도" }), code: true },
                { key: "desc", label: l.trans({ en: "What it does", ko: "하는 일" }) },
              ]}
              rows={probeRows}
              stacked
            />
            <ul className="my-4 list-disc space-y-2 pl-5">
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Notice before the port closes.</strong> After <code>SIGTERM</code> the server goes on
                      answering for up to 3 seconds (<code>AKAN_STOP_NOTICE_MS</code>), less once nobody has asked for a
                      second. <code>/_akan/app/ready</code> says 503 and every answer closes its connection, so a proxy
                      that checks it sends the next request elsewhere. Have it check at least once a second.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>포트를 닫기 전에 먼저 알립니다.</strong> <code>SIGTERM</code>을 받은 서버는 최대 3초(
                      <code>AKAN_STOP_NOTICE_MS</code>) 동안 계속 답하고, 1초 동안 요청이 없으면 더 일찍 닫습니다.
                      그동안 <code>/_akan/app/ready</code>는 503을 돌려주고 모든 응답이 연결을 닫으므로, 이 경로를
                      확인하는 프록시는 다음 요청을 다른 서버로 보냅니다. 적어도 1초에 한 번 확인하게 합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Under systemd, set KillMode=mixed.</strong> Its default signals every process at once, the
                      page renderer too, which cuts the pages under way. <code>mixed</code> signals the main process and
                      leaves the others to it.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>systemd에서는 KillMode=mixed로 둡니다.</strong> 기본값은 페이지 렌더러를 포함한 모든
                      프로세스에 한꺼번에 신호를 보내 진행 중인 페이지가 끊깁니다. <code>mixed</code>는 메인
                      프로세스에만 신호를 보내고 나머지는 메인 프로세스에 맡깁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A 40-second grace period.</strong> On shutdown the server finishes the requests and jobs
                      it has already taken for up to 15 seconds, then cleans up, 30 seconds in all (
                      <code>AKAN_SHUTDOWN_TIMEOUT_MS</code>). The extra 10 seconds keep SIGKILL from landing the moment
                      that drain ends. For longer jobs raise both, and with several processes the gateway's own wait (
                      <code>AKAN_CHILD_SHUTDOWN_WAIT_MS</code>, 30 seconds) too.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>종료 유예는 40초입니다.</strong> 서버는 종료할 때 이미 받은 요청과 job을 최대 15초 동안
                      마무리하고 나서 정리합니다. 모두 합쳐 최대 30초입니다(<code>AKAN_SHUTDOWN_TIMEOUT_MS</code>).
                      10초의 여유 덕분에 마무리가 끝나는 순간 SIGKILL이 떨어지지 않습니다. job에 시간을 더 주려면 두
                      값을 함께 늘리고, 프로세스가 여럿이면 gateway가 기다리는 시간(
                      <code>AKAN_CHILD_SHUTDOWN_WAIT_MS</code>, 30초)도 늘리세요.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A gateway restarts its own children.</strong> With several processes, such as{" "}
                      <code>2,1,0</code>, the gateway restarts a crashed one, and the probes still watch the pod.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>gateway가 있으면 자식 프로세스는 gateway가 재시작합니다.</strong> <code>2,1,0</code>처럼
                      프로세스가 여럿이면 죽은 프로세스를 gateway가 다시 띄우고, probe는 그대로 pod를 지켜봅니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="console" title={l.trans({ en: "Open Console", ko: "콘솔 열기" })}>
          <Docs.Title>{l.trans({ en: "Open Console", ko: "콘솔 열기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    The built image already contains <code>console.js</code>. Open it inside the running pod with{" "}
                    <code>kubectl exec</code>:
                  </span>
                ),
                ko: (
                  <span>
                    빌드한 이미지에는 <code>console.js</code>가 이미 들어 있습니다. 실행 중인 pod 안에서{" "}
                    <code>kubectl exec</code>로 엽니다.
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              showLineNumbers={false}
              code={`kubectl exec -it -n myapp-main deploy/app-deployment -c app -- \\
  sh -lc 'AKAN_CONSOLE=1 bun console.js'`}
            />
            <ul className="my-4 list-disc space-y-2 pl-5">
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Namespace and container.</strong> <code>-n</code> is <code>{"<appName>-<branch>"}</code>,
                      and the container is always named <code>app</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>네임스페이스와 컨테이너.</strong> <code>-n</code>에는 <code>{"<appName>-<branch>"}</code>
                      를 적고, 컨테이너 이름은 언제나 <code>app</code>입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>AKAN_CONSOLE=1</code> goes on this command only.
                      </strong>{" "}
                      The image runs in production mode on every branch, so the console refuses to open without it.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>AKAN_CONSOLE=1</code>은 이 명령에만 붙입니다.
                      </strong>{" "}
                      이미지는 브랜치와 상관없이 운영 모드로 돌기 때문에, 이 값이 없으면 console이 열리지 않습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>It is a separate process.</strong> The console starts its own server process in the pod
                      that does not listen and runs no internal jobs or queue workers. It does not attach to the memory
                      of the running <code>main.js</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>별도 프로세스입니다.</strong> console은 pod 안에서 요청을 받지 않고 internal 작업과 큐
                      worker도 돌리지 않는 서버 프로세스를 따로 띄웁니다. 실행 중인 <code>main.js</code>의 메모리에 붙는
                      것이 아닙니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The running server's logs still reach it.</strong> <code>.tail</code> and{" "}
                      <code>.trace</code> read them through the control socket in the runtime directory.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>실행 중인 서버의 로그는 볼 수 있습니다.</strong> <code>.tail</code>과 <code>.trace</code>
                      가 runtime 디렉터리의 제어 소켓을 통해 가져옵니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="tips" title={l.trans({ en: "Tips", ko: "꿀팁" })}>
          <Docs.Title>{l.trans({ en: "Tips", ko: "꿀팁" })}</Docs.Title>
          <Docs.Description>
            <ul className="my-4 list-disc space-y-2 pl-5">
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Start with small requests.</strong> Watch the metrics first, then raise the limits.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>request는 작게 시작합니다.</strong> 메트릭을 확인한 뒤에 limit을 올립니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Grow storage early.</strong> Resize the sqlite PVC before it becomes urgent.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>스토리지는 미리 늘립니다.</strong> sqlite PVC는 급해지기 전에 여유 있게 키웁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Write every host out.</strong> Explicit <code>subRoutes</code> and <code>domains</code>{" "}
                      keep the Ingress rules predictable; keep them in step with <code>routes</code> in{" "}
                      <code>akan.config.ts</code>. The chart only opens a host, and the app decides which basePath
                      answers it.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>호스트는 빠짐없이 적습니다.</strong> <code>subRoutes</code>와 <code>domains</code>를
                      명시하고 <code>akan.config.ts</code>의 <code>routes</code>와 맞춰 두면 Ingress 규칙을 예측할 수
                      있습니다. chart는 호스트를 열어 줄 뿐이고, 어느 basePath가 응답할지는 앱이 정합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        Name the tag in a manual <code>helm upgrade</code> too.
                      </strong>{" "}
                      Without it the release goes to <code>{"<branch>-live"}</code>, the last build that came up. That
                      tag keeps its name for every build, so a later upgrade changes nothing until{" "}
                      <code>kubectl rollout restart</code>, which a changed Secret needs as well.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>helm upgrade</code>를 직접 돌릴 때도 태그를 적습니다.
                      </strong>{" "}
                      적지 않으면 마지막으로 뜬 빌드인 <code>{"<branch>-live"}</code>로 바뀝니다. 이 태그는 빌드가
                      바뀌어도 이름이 같아서 다음 upgrade부터는 <code>kubectl rollout restart</code> 전까지 바뀌는 것이
                      없습니다. Secret만 바꿨을 때도 이 재시작이 필요합니다.
                    </span>
                  ),
                })}
              </li>
            </ul>

            <Docs.SubSubTitle>{l.trans({ en: "Related pages", ko: "함께 보기" })}</Docs.SubSubTitle>
            <Docs.LinkGrid items={relatedLinks} />
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
