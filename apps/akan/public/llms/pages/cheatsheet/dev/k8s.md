# Kubernetes

- Source: /cheatsheet/dev/k8s
- Mirror: /llms/pages/cheatsheet/dev/k8s.md
- Section: cheatsheet
- Category: Development
- Priority: P2

## Headings

- Kubernetes (#overview)
- Architecture (#architecture)
- Values (#values)
- Scale (#scale)
- Open Console (#console)
- Tips (#tips)

## Content

### Kubernetes

The chart on this page is the one that deploys this site: `infra/app` in the framework's own repository. A workspace of yours has no `infra/`, so copy the chart in once, from the release your app runs on. From then on it is your file to change:

**Terminal**

```bash
version=$(bun -p 'require("akanjs/package.json").version')
git clone --depth 1 --branch "v$version" https://github.com/akan-team/akanjs.git /tmp/akanjs
mkdir -p infra && cp -R /tmp/akanjs/infra/app infra/app
```

In the repository

For your app

- infra/app — The chart. Copy it, and write a values file of your own in `values/`.

- infra/app/values/akan-values.yaml — This site's own values. Read it as an example, then delete it.

- infra/monitoring — Prometheus rules and a Grafana dashboard. Copy them if you run those.

- Jenkinsfile · infra/master — The maintainers' build server, `bun run downloadSecret` included. Use your own pipeline instead.

The chart creates four resources in the namespace `<appName>-<branch>`:

Resource

Name

What it does

- app-deployment: Runs the app image: one pod in single mode, `app.pods` of them in cluster mode. — Deployment

- app-svc: Exposes the app on port 8282 inside the cluster. — Service

- app-ingress: Connects your domains to the Service and gets their TLS certificate. — Ingress

- app-route: Only with `httpRoute.parentRefs`: connects the same domains to a Gateway. — HTTPRoute

- sqlite-data: Single mode: keeps the database and the uploads across pod restarts and deploys. — PersistentVolumeClaim

As it comes, the chart expects a default StorageClass, ingress-nginx (or another controller you name), and cert-manager with a ClusterIssuer called `letsencrypt-prod`. Point `<appName>-<branch>.<serveDomain>` at the Ingress in your DNS.

The namespace picks the branch

You never write the branch as a value. The chart reads it from the release namespace:

You deploy into `<appName>-<branch>`, for example `myapp-main`.

The chart takes what follows `<appName>-`, here `main`, as the branch.

It reads the `main:` block of the values and passes `AKAN_PUBLIC_ENV=main` to the pod.

**The namespace alone decides the settings.** Deploy to `myapp-develop` and the pod runs with the `develop` settings. A branch with no block in the values is refused.

### Architecture

A request enters through the Ingress, and the Service passes it to the pod, which keeps its data on the PVC. Alongside, the kubelet checks the pod's health.

Request path

Domain

TLS, one host per subRoute and domain

**One pod in single mode.** One container owns the database file on the PVC. To scale, raise `AKAN_REPLICA` inside the pod, or move the branch to cluster mode, which runs `app.pods` pods.

**A deploy in single mode has a short outage.** The old pod stops first, in at most 40 seconds; then the new one pulls its image and has 2 minutes to boot. A build that does not boot leaves the app away until you roll back.

**One node can overlap the two pods instead.** Write `strategy: { type: RollingUpdate }` under the branch's `app`. Two servers then share one SQLite file for that moment, and on several nodes the new pod can wait for the volume without end.

**The PVC outlives the release.** Moving to cluster mode and `helm uninstall` leave `sqlite-data` in place, and a new release takes it back. Delete it yourself once you need it no more.

**One certificate for every host.** The default host, each subRoute host and each production domain share the TLS secret `cert-<appName>-<branch>`.

### Values

Helm starts from the chart's own `infra/app/values.yaml`, then reads four files in order, and a later file overrides an earlier one. An app's own file usually holds just its name and production domains.

File

What it holds

- 1 — _common-values.yaml — Defaults for the `debug`, `develop` and `main` branches: replica, resources, storage.

- 2 — _common-secret.yaml — Values every app shares: `repoName`, `serveDomain`, `image.registry`.

- 3 — <appName>-values.yaml — The app's own values: `appName`, `subRoutes`, domains, and any override.

- 4 — <appName>-secret.yaml — The app's own secret values, and it may be empty.

The copied chart holds only the first. Write the other three, and leave the last one empty if you have nothing for it: helm stops at a file that is missing. A workspace's `.gitignore` already keeps both `*-secret.yaml` files out of git.

**infra/app/values/_common-secret.yaml**

```yaml
repoName: myorg
serveDomain: example.com
image:
  registry: registry.mydomain.com
```

**infra/app/values/myapp-values.yaml**

```yaml
appName: myapp

main:
  app:
    secretName: app-env
```

Before the first deploy

The namespace has to exist before anything goes into it. The chart pulls the image with a Secret called `regcred`, your sign-in to the registry; a public one needs none. The password comes from a file you write, so your shell's history does not keep it.

**Terminal**

```bash
kubectl create namespace myapp-main

kubectl create secret docker-registry regcred -n myapp-main \
  --docker-server=registry.mydomain.com \
  --docker-username=myname --docker-password="$(cat ~/registry-password)"
```

Server env secrets

The image holds the names of the server env's secrets, not their values. The chart reads those from the Secret that `app.secretName` names. Write it from the branch's env file, where `security.jwtSecret` becomes `JWT_SECRET`, and again before the deploy that changes a value:

**Terminal**

```bash
akan secret-env myapp --env main --format k8s --name app-env --out local/myapp-secret-env.yaml
kubectl apply -f local/myapp-secret-env.yaml -n myapp-main && rm local/myapp-secret-env.yaml
```

`secret/app-env created`, or `configured` the next time, says the cluster has the values. Without that line the file is still there: it holds them in plain sight, so apply it again or delete it.

Deploy command

Give the image you built on the Docker page a tag of its own for every build, and push it to `<registry>/<repoName>/<appName>`, where the chart looks. Then deploy that tag from `infra/`, the first time and every time after:

**Terminal**

```bash
docker tag registry.mydomain.com/myorg/myapp:latest registry.mydomain.com/myorg/myapp:main-42
docker push registry.mydomain.com/myorg/myapp:main-42

cd infra
helm upgrade app ./app/ -i --create-namespace -n myapp-main \
  -f app/values/_common-values.yaml \
  -f app/values/_common-secret.yaml \
  -f app/values/myapp-values.yaml \
  -f app/values/myapp-secret.yaml \
  --set image.tag=main-42
kubectl rollout status deployment/app-deployment -n myapp-main --timeout=5m
```

**The `-f` order is the priority.** A later file overrides every key it repeats.

**`-n` picks the branch.** `myapp-main` selects the `main:` block.

**`image.tag` brings in the new build.** The pipeline pushes each build as `<branch>-<build>` and keeps a branch's newest five, so `helm rollback app -n myapp-main` starts the one before. A release without such a tag runs `<branch>-live`, which moves to a build once its pods are ready.

**`rollout status` ends with `successfully rolled out`.** While it waits, `kubectl get pods -n myapp-main` says why: `ImagePullBackOff` is the tag or `regcred`, `CreateContainerConfigError` a missing `app-env`, `Pending` no room or no storage.

An app's values file

A production app that needs more capacity than the defaults grows its file to something like this:

**infra/app/values/myapp-values.yaml**

```yaml
appName: myapp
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
      storage: 5Gi
```

**Top-level keys apply to every branch.** `appName` and `subRoutes` sit at the root.

**A `main:` block only touches `main`.** Keys you leave out keep the `_common-values.yaml` default, while a list such as `domains` is replaced whole.

Every key

A key that starts with `<branch>` goes under a branch block such as `main:`, and its default comes from `_common-values.yaml` or the chart. A key tagged `_common-secret.yaml` is set there once for every app.

- appName (string): Names the namespace `<appName>-<branch>`, the image path and the default host.

- repoName (string, _common-secret.yaml): The workspace part of the image path `<registry>/<repoName>/<appName>`.

- serveDomain (string, _common-secret.yaml): The base domain, so the default host is `<appName>-<branch>.<serveDomain>`.

- subRoutes (string[], default []): Adds one `<subRoute>-<branch>.<serveDomain>` host and TLS name per basePath.

- image.registry (string, _common-secret.yaml): The registry host.

- image.tag (string, default <branch>-live): The build to run. The Jenkins deploy stage names its own, `<branch>-<build>`, over any value here.

- readinessPath (string, default /_akan/app/health): The readiness probe's path. Set `/_akan/app/ready` once the image's akanjs serves it; an older image answers it 404.

- podSecurityContext (object, default uid 1000, fsGroup 1000): The pod's `securityContext`: uid and gid 1000 (`runAsNonRoot`), volumes handed to group 1000 (`fsGroup`, `OnRootMismatch`) and seccomp `RuntimeDefault`. A values file replaces single keys, and `null` on a key drops it.

- securityContext (object, default no escalation, no capabilities): The container's `securityContext`: `allowPrivilegeEscalation: false` and every capability dropped. The root filesystem stays writable, because the server writes `/workspace/runtime`, `/workspace/.akan` and `/tmp` inside the image. `capabilities: null` gives the container the runtime's default capabilities; the block left out or `null` keeps these defaults.

- volumePermissions.enabled (boolean, default true): Single mode: a root init container hands the `sqlite-data` claim's files to `podSecurityContext`'s `runAsUser:runAsGroup` before the app starts, since `fsGroup` misses hostPath, NFS and some CSI drivers. An image without `sh` and `find` needs `false`.

- automountServiceAccountToken (boolean, default false): `true` mounts a Kubernetes API token into the pod, for an app that calls that API.

- ingress.enabled (boolean, default true): `false` renders no Ingress, once an HTTPRoute or a route of your own carries the traffic.

- ingress.className (string, default nginx): The Ingress class. `nginx` is ingress-nginx; any other gets the plain path `/` with `Prefix`.

- ingress.annotations (Record<string, string>, default {}): Added to the chart's own annotations, each replacing the one of its name. An empty string drops it.

- ingress.proxyBodySize (string, default 128m): The largest request body ingress-nginx passes on, the server's own upload limit. Raise it together with `AKAN_MAX_UPLOAD_BODY`; `"0"` passes any size.

- ingress.cors.enabled (boolean, default false): Off, the app answers CORS itself: its native shells and the origins in `option.setCrossSite({ allowedOrigins })`, and `Access-Control-Allow-Origin: *` on fonts only. `true` has ingress-nginx answer every preflight and add that header to every response.

- httpRoute.parentRefs ({ name: string; namespace?: string; sectionName?: string }[], default []): The Gateways' HTTPS listeners, by `sectionName`, for an HTTPRoute with every host of the app. Empty renders none.

- httpRoute.redirectRefs ({ name: string; namespace?: string; sectionName?: string }[], default []): The Gateways' plain HTTP listeners, which send every request on to HTTPS.

- <branch>.domains (string[], default []): Extra hosts and TLS names for that branch, such as a production domain.

- <branch>.database.mode ("single" | "cluster", default single): `cluster` runs several pods on your own Postgres and Redis. Copy the data before you change it.

- <branch>.database.secretName (string, default unset): The Secret with `POSTGRES_URL`, `REDIS_URI` and, optionally, `POSTGRES_INSIGHT_URL`. Cluster mode needs it.

- <branch>.storage.sharedClaim (string, default unset): Cluster mode: a `ReadWriteMany` claim for the uploads, mounted at `/workspace/local`.

- <branch>.storage.imageCache (boolean, default false): Keeps optimized images on the volume at `/workspace/local`. Cluster mode needs `storage.sharedClaim`.

- <branch>.metrics.scrape (boolean, default false): Puts the `prometheus.io/*` annotations on the pod. Needs `metrics.tokenSecret`.

- <branch>.metrics.tokenSecret (string, default unset): The Secret whose `AKAN_STATUS_TOKEN` a scrape must send as its bearer.

- <branch>.app.secretName (string, default unset): The Secret with the server env's secret values, read through `envFrom`.

- <branch>.app.pods (number, default 2): Cluster mode: how many pods run. Single mode always runs one.

- <branch>.app.strategy (object, default Recreate (cluster: rolling)): The Deployment's `strategy`, written as Kubernetes does.

- <branch>.app.disruptionBudget (object, default unset): Cluster mode: a disruption budget, such as `{ maxUnavailable: 1 }`. With one node, a drain then never ends.

- <branch>.app.replica (string, default "0,0,1"): Becomes `AKAN_REPLICA` in the pod: process counts for federation, batch and all.

- <branch>.app.solo (string, default unset): Becomes `AKAN_SOLO`; write `false` to keep a gateway in front of a single replica.

- <branch>.app.resources.requests ({ memory, cpu }, default 250M / 0.05 (main: 1G / 1)): The memory and CPU the pod requests.

- <branch>.app.resources.limits ({ memory, cpu }, default 1G / 0.5 (main: 4G / 4)): The pod's limit; the CPU limit also sets how many images the optimizer encodes at once.

- <branch>.app.resources.storage (string, default 2Gi (main: 5Gi)): Single mode: the size of the `sqlite-data` PVC, which holds the database and the uploads.

**Some images still need root.** The pod runs as uid 1000. Add the lines below to the app's values file for an image built with akanjs 3.2 or earlier, a `docker` Dockerfile string that runs the server as root, or a `docker.image` whose files uid 1000 cannot read.

**app/values/myapp-values.yaml**

```yaml
podSecurityContext: { runAsUser: 0, runAsGroup: 0, runAsNonRoot: false }
securityContext: { capabilities: null }
volumePermissions: { enabled: false }
```

**Some settings are not values.** Port 8282, the 40-second termination grace period and the probes, apart from `readinessPath`, are fixed in `templates/app.yaml`. Changing them means editing the chart.

Another ingress controller

ingress-nginx was archived in March 2026 and gets no more security fixes. Give a new cluster a maintained controller, such as Traefik, and name its class. The body limit and the sticky cookie are ingress-nginx's own annotations: write that controller's in `ingress.annotations` if you need them.

**infra/app/values/_common-values.yaml**

```yaml
ingress:
  className: traefik
```

With the Gateway API, name the Gateway's listeners instead. The HTTPS one holds the TLS certificate and serves the app; the plain HTTP one sends visitors there. Both have to admit routes from the app's namespace.

**infra/app/values/_common-values.yaml**

```yaml
httpRoute:
  parentRefs:
    - name: public
      namespace: gateway
      sectionName: https
  redirectRefs:
    - name: public
      namespace: gateway
      sectionName: http
```

The HTTPRoute comes beside the Ingress, so a running app can move without an outage: deploy, point your DNS at the Gateway, then set `ingress.enabled: false`.

### Scale

`<branch>.app.replica` becomes `AKAN_REPLICA` in the pod: three process counts, one per role. Raise it together with the CPU and memory limits.

Role

- federation: Serves requests and skips services and internals pinned to `serverMode: "batch"`.

- batch: Never listens, and runs scheduled and queued internals, including those pinned to `batch`.

- all: Serves requests and runs every internal.

Common values

Requests

batch internals — serverMode: "batch"

Gateway

- One process, no gateway

  - 0,0,1: The chart default: one all-purpose process.

  - 1,0,0: One request process, so nothing pinned to batch runs.

- Several processes behind a gateway

  - 2,1,0: Two request processes and one batch worker.

Yes

No

Health probes

With a single process there is no gateway to restart it, so the kubelet does. The startup and liveness probes call `/_akan/app/health`, which answers 200 while the process is up. The readiness probe calls `readinessPath`; `/_akan/app/ready` answers 503 while the pod cannot serve: no replica is ready, or a solo server's page renderer is not.

Period

Timeout

Failures

What it does

- startupProbe — 5s — 1s — 24 — Waits up to 2 minutes for boot, since SSR loads its route artifacts before it listens.

- livenessProbe — 15s — 3s — 3 — Restarts a stuck server after three misses in a row.

- readinessProbe — 10s — 3s — 2 — Takes the pod out of the Service after two misses in a row.

**Notice before the port closes.** After `SIGTERM` the server goes on answering for up to 3 seconds (`AKAN_STOP_NOTICE_MS`), less once nobody has asked for a second. `/_akan/app/ready` says 503 and every answer closes its connection, so a proxy that checks it sends the next request elsewhere. Have it check at least once a second.

**Under systemd, set KillMode=mixed.** Its default signals every process at once, the page renderer too, which cuts the pages under way. `mixed` signals the main process and leaves the others to it.

**A 40-second grace period.** On shutdown the server finishes the requests and jobs it has already taken for up to 15 seconds, then cleans up, 30 seconds in all (`AKAN_SHUTDOWN_TIMEOUT_MS`). The extra 10 seconds keep SIGKILL from landing the moment that drain ends. For longer jobs raise both, and with several processes the gateway's own wait (`AKAN_CHILD_SHUTDOWN_WAIT_MS`, 30 seconds) too.

**A gateway restarts its own children.** With several processes, such as `2,1,0`, the gateway restarts a crashed one, and the probes still watch the pod.

### Open Console

The built image already contains `console.js`. Open it inside the running pod with `kubectl exec`:

**Terminal**

```bash
kubectl exec -it -n myapp-main deploy/app-deployment -c app -- \
  sh -lc 'AKAN_CONSOLE=1 bun console.js'
```

**Namespace and container.** `-n` is `<appName>-<branch>`, and the container is always named `app`.

**`AKAN_CONSOLE=1` goes on this command only.** The image runs in production mode on every branch, so the console refuses to open without it.

**It is a separate process.** The console starts its own server process in the pod that does not listen and runs no internal jobs or queue workers. It does not attach to the memory of the running `main.js`.

**The running server's logs still reach it.** `.tail` and `.trace` read them through the control socket in the runtime directory.

### Tips

**Start with small requests.** Watch the metrics first, then raise the limits.

**Grow storage early.** Resize the sqlite PVC before it becomes urgent.

**Write every host out.** Explicit `subRoutes` and `domains` keep the Ingress rules predictable; keep them in step with `routes` in `akan.config.ts`. The chart only opens a host, and the app decides which basePath answers it.

**Name the tag in a manual `helm upgrade` too.** Without it the release goes to `<branch>-live`, the last build that came up. That tag keeps its name for every build, so a later upgrade changes nothing until `kubectl rollout restart`, which a changed Secret needs as well.

Related pages

- AKAN_REPLICA In Depth — Every slot and value, and when a gateway appears.

- Container Console — What the console offers, its lifecycle, and its safety rules.

- Health And Metrics — Read the numbers before you raise requests and limits.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Use this page as a task recipe, then verify with the relevant lint, test, or build command.

