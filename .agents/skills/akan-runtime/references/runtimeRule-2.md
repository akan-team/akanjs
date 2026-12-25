<!-- akan:generated -->

## The Generated Image — `docker` In `akan.config.ts`

**`docker` is `string | { image, preRuns, installRuns, postRuns, command, crossBuild, baseSetup, env, variants }`** — a whole
Dockerfile, or the parts Akan assembles one from. There is no `content` field; the string *is* the content.

```ts
const config: AppConfig = {
  docker: { preRuns: ["apt-get update && apt-get install -y --no-install-recommends ffmpeg"] },
};
const config: AppConfig = { docker: "FROM oven/bun:1.5.0-slim\n…" }; // verbatim, nothing merged in
```

- `image` and each run entry take `string | { amd64?, arm64? }`; the object form compiles to a
  `RUN if [ "$TARGETARCH" = "<arch>" ]` guard, so a multi-arch build runs it on one leg only. `preRuns` land
  before `bun install --production` (where a native dependency's build tools have to be), `postRuns` after it
  and before the app files are copied. An `image` object picks each leg's base by `TARGETARCH`.
- **`installRuns` are chained onto `bun install` in one `RUN`**, each in its own subshell, so what a step deletes
  from `node_modules` is in no layer: prune a package that ships every platform's binary there. An `rm` in
  `postRuns` is a later layer.
- **`crossBuild: true` installs on the build machine for the target** (`buildx --platform linux/arm64` on amd64,
  where Bun under QEMU crashes): a `FROM --platform=$BUILDPLATFORM` stage runs `bun install --os linux --cpu
  <target>` and `installRuns`, and the target's stage copies its `/workspace` and runs `apt-get`, `preRuns` and
  `postRuns` under emulation, so a `bun` command in those crashes the same way. A dependency's lifecycle script
  then runs on the build machine's CPU, where `preRuns` never ran, so one that downloads or compiles a native
  binary gets the build machine's. It needs BuildKit (an `image` object does too), and a string `image` published
  for the build machine.
- **`baseSetup: false` leaves the base step (`apt-get`, the time zone) to `image`**, for a builder with no layer
  cache: build that image from `DOCKER_BASE_RUNS` (`@akanjs/devkit/akanConfig`) and tag it by them. `image` is then
  required, for every architecture.
- **`env` sets the image's defaults; `variants` writes a second image.** `env: { EDGE_MODE: "camera" }` is laid
  over the build's `ENV` lines (`AKAN_PUBLIC_OPERATION_MODE` too): tracked and readable, so never a secret, and not
  given to `bun main.js` on a host. `variants: { edge: { … } }` writes `Dockerfile.edge` (`docker build -f`): the
  app's `docker` with each field it names replaced whole (`preRuns: []` drops the app's steps) and its `env` laid
  over the app's by key; lib steps reach every variant. Split an image by purpose (a device, a control plane) this way, not by `{ amd64 }`.
  A variant's `profile: "edge"` has the one build carry `env/env.server.<env>.edge.ts` too and sets that image's
  `AKAN_ENV_PROFILE=edge`, which starts the server on it.
- **`akan build` writes a `.dockerignore`**: `sqlite`, `local`, `runtime`, `data`, `.akan/artifact/image-cache` and
  `node_modules`, so the database a build run by hand wrote beside `main.js` stays out of `COPY . .`.
- **The server runs as `USER 1000:1000`, oven/bun's `bun` user, and owns only the directories it writes.** The
  build steps (`apt-get`, `preRuns`, `bun install`, `postRuns`) run as root and the app files stay root's, so
  `main.js`, `server.js`, `public/` and `node_modules` are read-only to the server. After the copy, uid 1000 gets
  `/workspace/sqlite`, `/workspace/local`, `/workspace/runtime` (the control socket), `/workspace/data` and
  `/workspace/.akan/artifact/image-cache`; `/tmp` and `/home/bun` are writable too. A directory a `postRuns` step
  makes for the server to write needs `chown 1000:1000`. An empty named volume takes the owner of the directory it
  mounts over; one a root image already wrote is owned by root, so the server stops at boot with
  `directoryNotWritable`, naming the directory and the `chown -R 1000:1000` that fixes it.
- **The server starts under an init**: the entrypoint is `tini -s --` and `command` is what it runs, so `bun` is
  not PID 1. A process whose parent dies first (the `ffmpeg` of a killed `sh -c '… | ffmpeg'`) is handed to PID 1,
  and Bun never waits for a child it did not start: each one stayed `<defunct>` for the container's life. tini reaps
  them, passes every signal on to the server and exits with its code, and `-s` keeps that true under
  `docker run --init` or a shared process namespace. `docker run <image> bun main.js ops …` runs under it as well.
  A Dockerfile written whole brings its own init.
- **It lifts Bun's cap of 256 fetches at a time** (`BUN_CONFIG_MAX_HTTP_REQUESTS`, read at start only; `bun main.js`
  restarts itself with it, on Windows set it). A gateway takes half as many requests as the memory has MiB, 4096 at
  most (`AKAN_MAX_OPEN_REQUESTS`, `…_PER_IP`), then answers 503 or 429 (`akan_gateway_failures_total{reason}`). It
  sends an eighth as many over 256 KB at a time; others wait.
- **A device node needs its group beside `--device`.** The server is uid 1000 with no other group, and a node such
  as `/dev/video0` is `root:video 660` on the host: `docker run --device /dev/video0 --group-add "$(stat -c %g
  /dev/video0)"`, the host's numeric gid, since the number behind `video` or `render` differs between systems. In a
  pod it is `securityContext.supplementalGroups`.
- **The base image is pinned by digest**, `oven/bun:<bun>-slim@sha256:…`, the multi-arch index's, so amd64 and
  arm64 build from the same release; a test holds the tag to the Bun version the workspace's `package.json` pins.
- **The image installs the versions the workspace locked.** `akan build` writes a `bun.lock` beside the image's
  `package.json`, cut down from the workspace's to what the server needs, and the image installs it
  `--frozen-lockfile`. A workspace without a root `bun.lock` gets a warning and an unlocked install; a Dockerfile
  written whole copies `bun.lock` itself.
- **A lib declares the steps its own runtime needs**, and every app that mounts it inherits them:
  `libs/<lib>/akan.config.ts` takes `docker: { preRuns, installRuns, postRuns }` and nothing else — the base image,
  the command, `crossBuild`, `baseSetup`, `env` and `variants` belong to the app. Lib steps are emitted before the app's own, and an identical step declared twice
  becomes one layer.
- **The string form takes no contributions.** A Dockerfile handed over whole is used exactly as written, so a
  lib's `preRuns` are dropped rather than spliced into a file Akan does not own. An app that needs both writes
  the parts instead.
- Like `externalLibs`, lib steps are collected from **every lib in the workspace**, not just this app's
  dependency closure — narrowing that set needs the dependency scan, and this config is re-read on every file
  change in dev. Keep a lib's steps to what its runtime genuinely requires.
- `AkanAppConfig.docker` is the resolved declaration; `AkanAppConfig.dockerfile` is the text `akan build` writes
  to `dist/apps/<app>/Dockerfile`.
- **A tool editing that file goes by its markers**, not its instructions: `# akan:dockerfile <n>` on top (`<n>`
  rises when the sections change), then `# akan:<section>` before each of `install-stage`, `base`, `pre-runs`,
  `install`, `post-runs`, `app` that holds a step. `dockerfileLayoutOf` in `@akanjs/devkit/akanConfig` reads them.

## An Image On A Device — A LAN Host With No Domain

A board reached by IP on a private network runs the image a cloud deployment does: built for a real environment,
told it is an edge, with its data on volumes.

```sh
AKAN_PUBLIC_REPO_NAME=<repo> AKAN_PUBLIC_SERVE_DOMAIN=<site>.internal akan build <app> --env main
docker build -t <app> dist/apps/<app>   # on the device, or with --platform linux/arm64 where it is built
docker run -d --restart unless-stopped -p 80:8282 --env-file /etc/<app>.env \
  -e AKAN_PUBLIC_OPERATION_MODE=edge -v <app>-sqlite:/workspace/sqlite -v <app>-local:/workspace/local <app>
```

- **Build for the environment, not `local`.** A `local` build's Dockerfile stops without
  `--build-arg AKAN_ALLOW_LOCAL_IMAGE=1`, because that server runs without endpoint rate limits and on local
  defaults; `AKAN_RATE_LIMIT=on` restores the budgets in an image built that way anyway. `--env main` bundles
  `env/env.server.main.ts`.
- **The serve domain is a name, not a host the device must answer.** A build for any environment but `local` stops
  until `AKAN_PUBLIC_REPO_NAME` and `AKAN_PUBLIC_SERVE_DOMAIN` are set, in the workspace `.env` or the shell. The
  domain only forms `<app>-<env>.<serveDomain>`: the host a CSR bundle (a native app, a `?csr=true` page) calls
  over HTTPS. A server-rendered page calls the origin it was loaded from, so a browser on `http://192.168.0.20`
  never resolves it, and a deployed server answers every `Host`. With no domain, give it one nothing resolves
  (`<site>.internal`); a native app that must reach the device names it in its target's `serverUrl`.
- **`AKAN_PUBLIC_OPERATION_MODE=edge`** replaces the image's `cloud`: `/mcp` stays off unless `AKAN_MCP=true`, and a
  module that lists `operationMode: ["edge"]` mounts. `akan build --profile edge` also bundles
  `env/env.server.main.edge.ts`, which may hold no secret, in place of `env/env.server.main.ts`.
- **Database mode `single` needs no Redis and no setting** when it is the only mode declared; with several,
  `-e AKAN_DATABASE_MODE=single`.
- **Secrets come from the env file**, kept outside the image: whatever `akan secret-env <app> --env main` lists,
  and `JWT_SECRET` for an app on `libs/util`, whose boot stops with `jwtSecretRequired` outside operation mode
  `local`. A `docker.variants` image shares the build's bundle, so it asks for the same names, unless it names a
  `profile`: started on `AKAN_ENV_PROFILE`, the server reads none of them.
- **Two directories hold the data**: `/workspace/sqlite` (the database, the cache and queue files, snapshots) and
  `/workspace/local` (uploads). `/workspace/data` is writable for the app's own files. A named volume takes uid
  1000 from the image; a host directory bound in needs `chown 1000:1000`.
- **Plain HTTP keeps no browser session.** Outside operation mode `local` the session cookie is `Secure` and named
  `__Host-…`, which a browser accepts over HTTPS only: an app people sign in to from a browser needs TLS in front
  of the device.
- A camera or an accelerator is a device node: `--device` with its group, as the image section says.

## Server Env Secrets — Read From The Process Env

`akan build <app>` puts no secret value of the server env into the server it builds. The env file stays the one
place a developer writes them; the build turns each into a read of an environment variable the deployment sets.

- **What is a secret.** A string under a secret-named key at any depth below it, unless blank, or a URL carrying a
  password or a secret-named query parameter. The names are the ones the logger masks: `password`, `pass`, `pwd`,
  `token`, `jwt`, `secret`, `cookie`, `authorization`, `apiKey`, `aesKey`, `privateKey`, `accessKey`, `authKey`,
  `hashKey`, a signing, encryption, master or session key, `webhook`, `credential`, a `dsn`, a connection string,
  `iapVerify`, `serviceAccount`, `cred(s)`. Numbers, booleans and `null` never are. The rule over-matches
  (`cookieDomain`, `tokenTtl` as a string), which only means the deployment sets that value too; it misses a key such
  as `stripeKey` or `salt`, which stays in the build unless the env file reads `process.env.<NAME>` itself.
- **Its variable** is its key path, each key in upper snake case and joined with `__`:
  `security.sso.google.clientSecret` is `SECURITY__SSO__GOOGLE__CLIENT_SECRET`, `iapVerify.google.private_key` is
  `IAP_VERIFY__GOOGLE__PRIVATE_KEY`. Four keep the names the framework already reads ahead of the env file:
  `security.jwtSecret` is `JWT_SECRET`, `database.postgres.url` is `POSTGRES_URL` (`POSTGRES_URI` satisfies it),
  `database.postgres.password` is `POSTGRES_PASSWORD`, `database.postgres.insightUrl` is `POSTGRES_INSIGHT_URL`.
  An array holding a secret moves whole into one variable holding JSON (`discord.tokens` is `DISCORD__TOKENS`,
  `["a","b"]`). An object is never one variable: each secret string in it is its own. A multi-line value (a PEM key)
  is carried with its real line breaks.
- **What the build rewrites** is source text: a string literal that is the value of a key in the object
  `export const env` holds, in the app's `env.server.<env>.ts`, in `env.server.ts` itself where a pipeline copies an
  env file over it, and in each lib's `env.server.<name>.ts`. In `process.env.MY_URL ?? "literal"` only the literal
  becomes the read, so the developer's own variable comes first, and set, it stands in for the read one at boot. Two
  keys that map to one name (`apiKey` and `api_key`), and a name the platform or akan owns (`PATH`, `HOME`,
  `HOSTNAME`, `PORT`, `USER`, `PWD`, `TZ`, `NODE_ENV`, `AKAN_*`, `BUN_*`), stop the build before it starts.
- **What stops a build.** Before any phase the build loads the env file with each literal marked, to list the
  variables and to see what it cannot move. A secret-named key whose value is computed, imported or spread from
  another file stops it there, whatever the value's length or shape, naming the app, the env file and the keys:
  write the string at the key, or `process.env.<NAME>`. A key the env file reads from `process.env` itself is the
  developer's own: it is not moved, never stops the build, and the bundle holds the read and no value, set in the
  build's shell or not. After the bundles are written the build looks in `dist/apps/<app>` for each secret string it
  left out, eight characters or longer: a long mixed one found there stops the build, naming its key, its variable
  and a plain key of the env that holds it too; a short or plain one (a password equal to a database's name) is a
  warning by the same names, as is a shorter string a plain key holds as well. No message prints a value.
- **How the env file is loaded.** In a process with `PATH`, `HOME` and `AKAN_PUBLIC_ENV` alone, so the list is the
  same from any shell and `process.env.X ?? fallback` reads as the fallback the bundle carries. A file that cannot
  load so (`process.env.HOSTS!.split(",")`) is loaded again with the build shell's variables, where a value a
  variable gave counts as the developer's read. One that loads neither way stops the build with the error's class
  and its file and line, never its message, which could quote a value; loading has a 60 second limit, and a file
  that leaves a timer or a server open still ends when its answer is in.
- **What the image carries** is the list: `AKAN_ENV_NAMES` in `akan.env.json` and the Dockerfile, names with
  `:json` or `:multiline` after an array or a multi-line value and `|MY_URL` after one the developer's own variable
  comes ahead of, never a value. The build prints the names.
- **At boot**, in `AkanApp.start` before the server is loaded, a replica is spawned or a port is opened, the list is
  compared with the process env. A variable not set, or set empty, stops the server: it exits non-zero with
  `secretEnvMissing`, naming every such variable and `akan secret-env <app> --env <env>`. A `:json` variable that
  does not parse as an array is refused (`secretEnvInvalid`). A `:multiline` variable holding a backslash and an n
  in place of its line breaks is warned about by name. No message carries a value. `bun console.js` and
  `bun main.js ops …` do not check.
- **`akan secret-env <app> [--env <env>]`** lists each variable with its kind, whether the shell sets it, and its key
  in the env file. `--out <file>` writes the values the env file evaluates to: `--format k8s` (the default) a
  `kind: Secret` with base64 `data`, named by `--name` (default `<app>-env`); `--format dotenv` `NAME=value` lines
  quoted so that Bun's loader reads each back unchanged. The file is created readable by its user alone. A path
  under `dist/`, a path git would track and an existing file (without `--force`) are refused. The file holds the
  secrets: apply or import it, then delete it.
- **Giving the server its variables.** Kubernetes: apply the Secret and name it in the container's `envFrom`; a
  Secret that is missing stops the container before boot. Docker: `-e NAME=value`; `docker run --env-file` takes
  each line as written, so of the dotenv file it reads the unquoted values and no quoted or multi-line one.
  A host: `bun --env-file=<file> main.js`, with the file outside `dist/apps/<app>`, which an image copies whole.
  Every replica and the RSC worker inherit the gateway's env, so a changed Secret reaches a pod only when it
  restarts.
- **Read as written, as before:** `akan start` and `akan test` (the env file is imported from source), a
  `--profile` build (its profile file may hold no secret at all), and the server a desktop or mobile build carries.
- **Not covered:** a key file an env value names by path (`security.sso.apple.keyFilePath` under `private/`) ships
  with `private/`; mount it instead. Images built before 3.3.0 still hold the values: rotate the secrets once the
  new images are live.

## Worker Processes — `workers` In `akan.config.ts`

Code the server must not load into its own process — a native addon that can crash or block it, a model runtime, a
long CPU job — is a worker: an entry file an `akan.config.ts` names, built apart from the server and run as a
process of its own.

```ts
const config: AppConfig = { workers: { vision: "srvkit/vision.worker.ts" } }; // apps/<app>/akan.config.ts
```

```ts
import { AppWorker } from "akanjs/server"; // an adapter under srvkit/

const worker = AppWorker.spawn<VisionReply>("vision", {
  env: { MODEL_DIR: modelDir },
  onMessage: (reply) => this.#settle(reply),
});
worker.send({ id, frame });
await worker.stop();
```

- **The declaration is the whole contract.** A name is letters, digits, `-` and `_`; an entry is a `.ts`, `.mts`,
  `.js` or `.mjs` path relative to the `akan.config.ts` that declares it. A bad name, an absolute path or another
  extension stops the config load, and an entry file missing at build stops the build, each naming the key.
- **A lib declares the workers its own code spawns**, in `libs/<lib>/akan.config.ts`, and every app that depends on
  the lib builds and runs them with nothing repeated in the app. An app's own entry of the same name wins; two libs
  an app depends on that name different files for one worker stop the start, test or build until the app's config
  picks one. `akan test <lib>` runs the lib's workers and those of the libs it depends on.
- **`akan build` writes `workers/<name>.js`**, each worker an entry of its own bundled like the server (the same
  externals, the same server env plugin), never a chunk of `server.js`. The image and a desktop app's server carry
  the folder. In a source run (`akan start`, `akan test`) there is no built file, so the worker runs from its
  declared source; a worker added to the config needs the dev server restarted.
- **Keep the entry out of the layer barrel.** A dotted file name (`vision.worker.ts`) or an underscore folder
  (`srvkit/_vision/`) is left out of the generated `index.ts`, so the server never loads what the worker imports.
  The entry imports what it needs by path, never the `srvkit` barrel or `server.ts`.
- **`AppWorker.spawn(name, options)`** starts it with the Bun that runs the server and returns at once.
  `AppWorker.pathOf(name)` is the file it runs, for code that spawns by hand; an undeclared name throws
  `AppWorkerError` (`workerNotDeclared`).
- **The server's env does not reach the worker.** It gets what a process needs to start (`PATH`, `HOME`, the temp
  folder, `TZ`) plus `options.env`, and Bun loads no `.env` file for it, so a secret of the server is handed over by
  name or not at all. `inheritEnv: true` hands over everything.
- **Output is relayed to the server's logger**, line by line: stdout as `info`, stderr as `warn`, under
  `Worker:<name>` or `options.logger`.
- **`onMessage` opens an IPC channel**: the worker's `process.send(message)` arrives there, and `worker.send(message)`
  reaches its `process.on("message")`. Without `onMessage`, `send` throws `workerNotConnected`, as it does while the
  worker is down.
- **A worker that exits with an error or on a signal is started again**, after 1s, doubling up to 30s, and back to 1s
  after a message or a run longer than the cap; `restart: { minMs, maxMs }` sets the delays and `restart: false`
  leaves it down. An exit with code 0 is the worker finishing: it stays down. `onExit(exitCode)` hears each exit
  `stop` did not cause, `null` for a signal.
- **`stop()`** sends SIGTERM, then SIGKILL after 2s, and resolves once the process is gone. When the server process
  exits, every running worker gets SIGTERM; a server killed with SIGKILL leaves its workers running, so a worker that
  must not outlive it is given `onMessage` and exits on its own `process.on("disconnect")`.
