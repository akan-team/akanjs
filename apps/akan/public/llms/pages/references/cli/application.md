# Application

- Source: /references/cli/application
- Mirror: /llms/pages/references/cli/application.md
- Section: references
- Category: CLI Reference
- Priority: P0

## Headings

- Application CLI (#application-cli)
- Rules Every Command Shares (#application-rules)
- Short Names (#application-short-names)

## Content

### Application CLI

These commands carry an app from creation to release: create it, run it locally, check and build it, then ship it as a native app.

- Manage Apps

  - create-application: Create a new app under `apps/` from the template.

  - remove-application: Delete an app's folder from the workspace.

  - sync: Regenerate the generated files of an app or library.

  - plan-slice: List the files an app needs to move into a workspace of its own.

- Local Development

  - start: Run the dev server for one or more apps.

  - dbup: Start the local database containers.

  - dbdown: Stop the local database containers.

  - db-export, db-import: Copy an app's data out of one database mode and into another.

  - script: Run a file from the app's `script/` folder.

  - migrate, create-migration: Create, plan, apply and roll back the app's data migrations.

  - console: Open an interactive server console.

  - logs: Follow a running app's logs, filtered.

  - preview: Open pages in a headless browser and print what broke.

  - studio: Print the Akan Studio URL of a running dev server.

- Check and Build

  - typecheck: Typecheck an app or a library, its tests included.

  - test: Run the tests of an app, library or package.

  - build: Build the app for production into `dist/apps/<app>`.

  - secret-env: List the secret variables a built server reads, or write them for its deployment.

  - locale-status, export-locale: Count the texts each language has, and write the ones it lacks to be translated.

- Native

  - start-ios, start-android: Run the app on a simulator, an emulator or a connected device.

  - start-desktop: Run the app as a desktop app on this computer.

  - build-ios, build-android, build-desktop: Build the native app on the native runtime.

  - release-ios, release-android: Build the app for an App Store or Play Store release.

  - update-keygen, publish-update, pack-update, push-update, register-binary: Sign and publish releases installed apps update themselves to, or pack a phone update for a signer elsewhere.

Command

`akan create-application <appName> [--start <boolean>]`

Create `apps/<appName>` from the app template, then sync it. With `--start` it also boots the dev server.

- appName (String, required): App name in letters, digits and hyphens. It is lowercased, and spaces become hyphens.

- --start (Boolean, default false): Start the dev server and open the browser once the app is created.

- own module: The app's own service module drops the hyphens: `my-blog` gets `lib/_myBlog/`.

- refused names: A reserved word, a folder name such as `page` or `local`, or the name of a library or package here.

- existing app: Refused when `apps/<appName>` holds any file; its env files are in no commit to come back from.

**create-application**

```bash
akan create-application blog
akan create-application blog --start true
```

`akan remove-application <app>`

Delete the `apps/<app>` folder, so the app drops out of sync, builds and deployment. Commit first if you may want it back.

**remove-application**

```bash
akan remove-application blog
```

`akan sync <app|lib>`

Rescan an app or library and rewrite its generated files. Run it after adding, renaming or deleting a file, or after changing its imports.

- generated files: Barrels like `index.ts`, `cnst.ts` and `st.ts`, `akan.<app|lib>.json`, and the scoped `AGENTS.md`.

- dependencies: Each package the code imports is written into its own `package.json`, at the root's version.

- ignored by git: Warns about a module, page or component git ignores, with the pattern and the line that brings it back.

- apps only: Also links lib assets into `public/libs` and, with `syncPageLibs`, lib routes into `page/(libs)`.

- run for you: `start`, `build`, `typecheck` and `test` run it first through `--write`.

**sync**

```bash
akan sync myapp
akan sync util
```

`akan plan-slice <app> [--format <text|json>]`

Print the exact files an app needs to live in a workspace of its own. It only prints the plan and writes nothing.

- --format (String, default text, text | json): Output format.

- contents: The app, every lib it reaches, the workspace shell around them, and a root `package.json`.

- file source: Files come from git, so gitignored files such as env values are left out.

- root manifest: Keeps only the packages the slice imports, at the workspace's own version specs.

- warnings: Untracked files under the app or its libs are listed, because git would not carry them.

**plan-slice**

```bash
akan plan-slice myapp
akan plan-slice myapp --format json
```

`akan start [apps...] [--plain <boolean>] [--kill <boolean>] [--concurrency <number>] [--dbup <boolean>] [--open <boolean>] [--share <boolean>] [--write <boolean>]`

Run the dev server, SSR frontend and backend together. Name apps space- or comma-separated, pass `all`, or leave them out to tick them in a checklist. Several apps share one session.

- --plain (Boolean, default false): Print prefixed, interleaved lines instead of the full-screen view.

- --kill (Boolean, default false): Free the dev ports first. A holder that is not an akan process is reported and left alone.

- --concurrency (Number): Apps booted at a time. Unset: the lower of half the memory ÷ 1.8GB and cores ÷ 4.

- --dbup (Boolean, default true): Start the local services of the mode each app runs in first. On exit it stops only what it started.

- --open (Boolean, default false): Open the app in the browser.

- --share (Boolean, default false): Also publish each app on a public URL through an akan tunnel. `s` in the view copies it.

- --write (Boolean, default true): Run `akan sync` first so generated files are current.

- alias: `akan s` runs this command.

- port in use: Starts nothing and names the holder: exit code 4 when this app already runs there, 2 for anything else.

- plain output: A pipe, a redirect or a terminal with no size switches to `--plain` on its own.

- dev port: 8282 plus the app's place in the alphabet. `AKAN_DEV_PORT` sets it for one app; several apps count up from it.

- session log: Each app writes `local/apps/<app>/runtime/dev.log`, except one app under `--plain`.

- cluster tunnel: Outside `local`, Redis goes over SSH: set `SSH_TUNNEL_PRIVATE_KEY_PATH` or `SSH_TUNNEL_PASSWORD`, and install `ssh2`.

- memory budget: `AKAN_MEMORY_LIMIT` lowers the memory `--concurrency` is derived from.

- Akan Studio: `/_akan/studio` on the dev URL draws the ERD, request paths, Change Map and framework map, linked to source, and the running server's DI graph and jobs. It answers localhost, IP addresses and the app's own hosts only, and `--share` hides it.

**start**

```bash
akan start myapp
akan start myapp,admin --concurrency 2
akan start all --kill true --plain true
akan start myapp --share true
```

`akan dbup [--mode <mode>]`

Start the local database services with Docker Compose: Redis for `multiple`, Redis and Postgres 18 for `cluster`. `akan start` already runs it unless `--dbup false`.

- --mode (String, single | multiple | cluster): Start one mode's services; `single` needs none. Left out, every mode the workspace's apps declare.

- Docker: Needs a running Docker daemon. Services already running are left as they are.

- compose file: `local/docker-compose.yaml` is written on first use and then left to you.

- missing service: An older compose file may lack one. Add it, or move the file aside to get the current template.

**dbup**

```bash
akan dbup
akan dbup --mode multiple
akan dbup --mode cluster
```

`akan dbdown`

Stop the local database with `docker compose down` in `local/`. Every service of that compose project stops, whichever app started it.

**dbdown**

```bash
akan dbdown
```

`akan db-export <app> [--dir <dir>]`

Write every model table of the app, and its migration record, to one NDJSON file each, from the database of the mode the shell names. Pair it with `db-import` to move data between modes, such as `single` to `cluster`.

- --dir (String, default local/transfer): Folder to write the files into, relative to the workspace root.

- mode: The shell's `AKAN_DATABASE_MODE`, or the app's first declared mode.

- deployed data: From a deployed `single` app, unpack an `ops snapshot`. A copy of its `.db` file lacks the newest rows.

- no traffic: Boots the app without listening and without running cron or init jobs.

**db-export**

```bash
akan db-export myapp

# On the server of a deployed app
bun main.js ops snapshot --id move --allow-plaintext

# Here, with sqlite/snapshots/move copied from the server
gunzip move/myapp-main.db.gz
SQLITE_DATABASE_PATH=$PWD/move/myapp-main.db \
  akan db-export myapp --dir local/transfer/main
```

`akan db-import <app> [--dir <dir>]`

Read the files `db-export` wrote into the database of the mode the shell names. The app must declare that mode.

- --dir (String, default local/transfer): Folder to read the files from, relative to the workspace root.

- rows: Rows move as stored, removed ones included. An existing id is replaced, so a rerun is safe.

- text search: The search index is rebuilt after the import.

- migrations: The migration record moves too, so an applied migration stays applied.

- not moved: Sessions and queued jobs stay behind, so users sign in again. Copy uploads in `local/` yourself.

- no traffic: Boots the app without listening and without running cron or init jobs.

**db-import**

```bash
akan db-import myapp
AKAN_DATABASE_MODE=cluster \
  POSTGRES_URL=postgres://app:secret@db.example.com:5432/app \
  REDIS_URI=redis://redis.example.com:6379 \
  akan db-import myapp
```

`akan script <app> [filename]`

Sync the app, then run `apps/<app>/script/<filename>.ts` with Bun. Leave the filename out to pick one from a list.

- filename (String): A file directly in `script/`; the `.ts` suffix is optional. Subfolder paths are refused.

**script**

```bash
akan script myapp
akan script myapp seed.ts
```

`akan migrate <app> [action] [target] [--param <name>=<value>]... [--expect <planHash>] [--items <n>] [--actor <name>] [--json <boolean>]`

Sync the app, then run one action on the migrations in `apps/<app>/script/migration/`: `list`, `check`, `indexes` and `prune-indexes` open the database alone, and the others boot the server without a port or schedules. Inside a built container, `bun main.js ops migrate` takes the same actions and options. See the Data Migrations cheatsheet.

- action (String, default list, list | plan | apply | verify | rollback | check | indexes | prune-indexes): What to do; `plan`, `apply`, `verify` and `rollback` take a target. `check` counts the rows with no value in a required field. `indexes` lists the indexes an earlier release built that this one no longer declares, which a boot keeps; `prune-indexes` drops them.

- target (String): A migration id such as `202610211000_orderToppings`; `rollback` also takes an apply's run id.

- --param (String): A param the migration declares, as `name=value`; repeat the option for each.

- --expect (String): The `planHash` a reviewed plan printed; `apply` stops if the plan changed since.

- --items (Number, default 100): How many planned items `plan` prints.

- --actor (String): Who runs it, kept in the run's record.

- --json (Boolean, default false): Print the result as one JSON line.

- status: `pending`, `applied`, or `partial` when an apply outside a transaction stopped partway.

- exit code: 0 on success; 2 for a wrong usage, param or id; 3 when verify finds problems; 1 otherwise.

- one at a time: While one run holds the database's migration lock, a second is refused with `locked`.

- record: Each run and the values it changed stay in the app's own database.

- prune-indexes: Run it once no instance of an earlier release is serving: one still declaring an index builds it again when it restarts. A unique index it lists keeps refusing duplicates until then.

**migrate**

```bash
akan migrate myapp
akan migrate myapp plan 202610211000_orderToppings
akan migrate myapp apply 202610211000_orderToppings --expect <planHash>
akan migrate myapp rollback 202610211000_orderToppings
akan migrate myapp check
akan migrate myapp indexes
akan migrate myapp prune-indexes
kubectl exec -n myapp-main deploy/app-deployment -c app -- \
  bun main.js ops migrate list --json
```

`akan create-migration <migrationName> <app>`

Write `apps/<app>/script/migration/<yyyyMMddHHmm>_<migrationName>.ts` with empty plan, apply and verify stages. The timestamp is UTC, so ids sort in the order they were written.

- migrationName (String, required): What it does, in camelCase, such as `orderToppings`.

**create-migration**

```bash
akan create-migration orderToppings myapp
```

`akan console <app>`

Open an interactive console for inspecting the app's services and data at runtime. `akan build` also writes `console.js` beside `main.js`, so the same console runs inside a container.

- process: Boots a separate server with no traffic and no internal jobs; it never attaches to `main.js`.

- globals: `srv`, `sig`, `db`, `cnst`, `dict` and `option` are ready at the prompt.

- container: Run `AKAN_CONSOLE=1 bun console.js` inside a built container or pod.

- production: Refused under `main` env, `cloud`/`edge` mode or `NODE_ENV=production` unless `AKAN_CONSOLE=1`.

**console**

```bash
akan console myapp
docker exec -it myapp sh -lc 'AKAN_CONSOLE=1 bun console.js'
kubectl exec -it -n prod pod/myapp-xxxxx -c myapp -- sh -lc 'AKAN_CONSOLE=1 bun console.js'
```

`akan logs <app> [--level <level>] [--grep <text>] [--endpoint <glob>] [--trace <traceId>] [--child <idx>] [--role <role>] [--origin <origin>] [--since <since>] [--replay <n>] [--json <boolean>] [--follow <boolean>] [--runtime-dir <dir>]`

Follow a running app's logs through its `akan-control.sock`. Every record carries the traceId, endpoint and origin of its call, so you filter by call rather than by text alone.

- --level (String, trace | verbose | debug | info | warn | error): Lowest level to print.

- --grep (String): Text the message must contain.

- --endpoint (String): Endpoint globs, comma-separated: `mutation:*`, `query:userList`.

- --trace (String): One request's traceId, or the id its caller sent, as sent; collects every line that request wrote.

- --child (String): Replica indexes, comma-separated.

- --role (String, -R): Process roles: `gateway`, `federation`, `batch`, `all`, `rsc-worker`.

- --origin (String): Call origins: `http`, `websocket`, `mcp`, `internal`, `page`.

- --since (String): Only newer records: `30s`, `5m`, `2h`, `1d`, or epoch ms.

- --replay (Number, default 0, -n): Buffered records to print before following. With `--follow false` it caps the history.

- --json (Boolean, default false): Print NDJSON records instead of rendered lines.

- --follow (Boolean, default true): Keep streaming. `--follow false` prints the history and exits.

- --runtime-dir (String, default local/apps/<app>/runtime, -d): Folder holding `akan-control.sock`. Without it, `AKAN_RUNTIME_DIR` and then the default apply.

- in the console: `akan console` has the same filters as `.tail` and `.trace <id>`.

**logs**

```bash
akan logs myapp --level warn
akan logs myapp --endpoint 'mutation:*' --replay 200
akan logs myapp --trace 0f3c9a1b --follow false
akan logs myapp --json true | jq 'select(.attrs.userId)'
```

`akan preview <app> [paths...] [--changed] [--csr] [--engine <engine>] [--screenshot] [--desktop] [--keep] [--timeout <s>] [--wait-for <selector>] [--click <selector>] [--type <selector>=<text>] [--format <format>] [--as <name>] [--anonymous]`

Open pages of the app's dev server in a headless browser and print one verdict line per page: status, title, uncaught errors, the server errors logged while it loaded, console errors and layout smells. It reuses a running `akan start`, or starts one and stops it afterwards. It exits 1 when a page failed.

- paths (String): Page paths, space- or comma-separated; without paths it opens `/`. A missing locale gets the default one, but what the server answers outside a locale opens as written: `/_akan/studio?view=runtime`, a route under the API prefix, a file in `public/`. A full URL (`http://localhost:<port>/oauth/token`) opens its path and query on the app's dev server.

- --changed (Boolean, default false, -C): Also open the pages that uncommitted page and layout changes reach, `/` when no route changed. A route with a `[param]` opens at the first path in `preview.examples` of `akan.config.ts` that fits it, and is listed as not opened without one.

- --csr (Boolean, default false): Load each page through the CSR boot a native app uses.

- --engine (String, webkit | chrome): Browser engine: webkit on macOS, chrome elsewhere.

- --screenshot (Boolean, default false): Save one PNG per page under `local/apps/<app>/runtime/preview`.

- --desktop (Boolean, default false): A 1280×800 viewport instead of the 390×844 phone one.

- --keep (Boolean, default false): Leave a server this command started running, and print how to stop it.

- --timeout (Number, default 60): Seconds one page may take to load and run its steps.

- --wait-for (String): A CSS selector each page must match after load and any steps, before it is read, within `--timeout`; a page where it never appears fails, naming it.

- --click (String, -K): A CSS selector to click before the page is read. Repeatable, and run with `--type` in the order given.

- --type (String, -T): `<selector>=<text>`: click that field and type the text at its end. Repeatable.

- --format (String, default text, text | json): `json` prints the full report.

- --as (String): The account to sign in as, handed to `preview.signIn` as `as`.

- --anonymous (Boolean, default false, -A): Open the pages without the session `preview.signIn` opens.

- signed-in pages: `preview.signIn` in `akan.config.ts` is called once per run with `{ origin, as }` and returns the sign-in `Response` or the cookies by name; every page then opens with those cookies. It reads the account from the environment, and the report never prints a cookie. A page that stops at a sign-in form is marked `auth`, not `ok`, with what to do.

- steps: A step whose element is missing, hidden, disabled or covered at `--timeout` fails the page and names itself.

- native shells: `--csr` checks the bundle a shell loads, not the shell. A simulator page's errors reach `akan logs`, tagged.

**preview**

```bash
akan preview myapp
akan preview myapp /board,/board/new --screenshot
akan preview myapp --changed --csr
akan preview myapp /admin --desktop --format json
akan preview myapp /admin --as admin
akan preview myapp /board --click '#new' --type 'input[name=title]=Hello' --wait-for '.preview'
```

`akan studio <app> [--module <module>] [--view <erd|signals|changes|runtime|framework>] [--since <rev>] [--editor <vscode|cursor>] [--open] [--format <format>]`

Print the URL of Akan Studio on the app's running `akan start`. It draws the ERD of the app's models, one module's path from component to model, the Change Map of what changed since a git revision, the running server's DI graph and jobs, or the framework's own facets and the messages its processes exchange.In the views built from source, each name links to its source and a clicked node lists the workflows it can start: in a browser a button copies the `akan workflow plan` command, and in the editor panel it runs the workflow. It exits 1 when no dev server answers.

- --module (String): The module to show. Without it, the ERD, the Change Map and the runtime view show every module.

- --view (String, default erd, erd | signals | changes | runtime | framework): `signals` lays one module out from component to model; `changes` draws the Change Map; `runtime` draws the services, adaptors and jobs the running server booted, by boot stage; `framework` maps the framework's facets and process messages.

- --since (String): With `--view changes`, map what changed since HEAD forked from this git revision. Without it, the default branch.

- --editor (String, default vscode, vscode | cursor): The editor source links open in.

- --open (Boolean, default false): Also open the URL in the browser.

- --format (String, default text, text | json): `json` prints `{ url }`.

**studio**

```bash
akan studio myapp --open
akan studio myapp --view signals --module memo --editor cursor
akan studio myapp --view changes --since main
akan studio myapp --view runtime
```

`akan typecheck <app|lib> [--write <boolean>] [--clean <boolean>] [--incremental <boolean>] [--tests <boolean>]`

Typecheck an app or a library with TypeScript, its own `*.test.ts` and `*.spec.ts` included. A library is checked from its `server.ts`, `client.ts`, `index.ts` and pages, and a bare `akan typecheck` in a workspace with one app checks that app. It reuses an incremental cache, which `--clean` clears first.

- --write (Boolean, default true): Sync the app or library first so generated files are current. `--write false` writes nothing, for a library too.

- --clean (Boolean, default false): Delete this check's incremental cache, under `.akan/typecheck`, before checking.

- --incremental (Boolean, default true): Reuse the TypeScript incremental cache.

- --tests (Boolean, default true): Check the target's `*.test.ts` and `*.spec.ts` too, which nothing imports and Bun runs unchecked. `--tests false` leaves them out, as a build's typecheck does.

- alias: `akan t` runs this command.

- bun check: `akan.typechecker: "bun"` in the root `package.json` checks with it, as new workspaces do; `AKAN_TYPECHECKER` overrides.

- AKAN_CHECK_LIMIT_MINUTES: How long the type check, `bun lint` or `bun fmt` may run before the command fails. 15 minutes unless set.

**typecheck**

```bash
akan typecheck myapp
akan typecheck util
akan typecheck myapp --tests false
akan typecheck myapp --clean true --incremental false
```

`akan test <app|lib|pkg> [files...] [--write <boolean>] [--coverage <boolean>] [--parallel <number>] [--shard <part/parts>] [--junit <path>] [--timeout <ms>]`

Prepare an app, library or package, then run its tests with `bun test --isolate` in that folder.

- files (String): Test files or folders inside the target, space- or comma-separated, each written from the target or the workspace root. Leave it out to run every test. A file of another target is refused, with the command that runs it.

- --write (Boolean, default true): Sync an app target first. Libraries and packages are always prepared.

- --coverage (Boolean, default false): Measure coverage. The lcov report goes under `local/coverage/<target>`.

- --parallel (Number, default 1): Bun processes to spread the test files over, balanced by the timings of the last parallel run.

- --shard (String): Run one part of the test files: `1/3` is the first of three. Several CI jobs share one suite this way.

- --junit (String): Also write a JUnit XML report to this path.

- --timeout (Number, default 20000): Milliseconds one test may take unless it names its own limit. Raise it on a slow CI machine.

**test**

```bash
akan test myapp
akan test myapp lib/user/user.signal.test.ts
akan test myapp --write false
akan test myapp --parallel 4 --junit local/junit.xml
akan test util --coverage
```

`akan build <app> [--write <boolean>] [--fast <boolean>] [--quiet <boolean>] [--profile <profile>] [--env <env>] [--check-budget <boolean>] [--update-budget <boolean>] [--raise-budget <boolean>]`

Build the app for production into `dist/apps/<app>`. It typechecks, then compiles the backend, the SSR routes and the CSR bundle.

- --write (Boolean, default true): Run `akan sync` first so generated files are current.

- --fast (Boolean, default false): Skip the typecheck step.

- --quiet (Boolean, default false): Hide the progress output and the build summary.

- --profile (String): A server env profile: the build bundles `env/env.server.<env>.<profile>.ts` in place of the environment's own file, and each lib's `env.server.testing.<profile>.ts` in place of its defaults. The app's profile file must exist, and a profile file whose secret-named key holds a value stops the build.

- --env (String, local | debug | develop | main): The environment the server runs in; without it, `AKAN_PUBLIC_ENV` of the shell or the `.env`. Any but `local` needs `AKAN_PUBLIC_REPO_NAME` and `AKAN_PUBLIC_SERVE_DOMAIN` set.

- --check-budget (Boolean, default false): Fail the build when a route's JS is over its `akan.budget.json` entry, when a route has no entry, when the file cannot be read, or when the app has none. Without it the build only reports these. CI runs it.

- --update-budget (Boolean, default false): Write the app's `akan.budget.json`: add each route that has no entry at what it measures now, lower an entry its route now fits under, and drop the routes that are gone. It never raises an entry, and fails a route still over one.

- --raise-budget (Boolean, default false): Rewrite the app's `akan.budget.json` at what every route measures now, raising the entries of the routes that grew, and name them. Run it in the change that grows a route on purpose, and commit the file with it. Pass one of the three budget flags at most.

- alias: `akan b` runs this command.

- what to do with it: The folder holds a `Dockerfile` for `docker build`, and also runs with `bun main.js`. From build to image

- server env secrets: The build puts no secret value of `env/env.server.<env>.ts` into `dist/apps/<app>`: a string under a secret-named key (password, secret, token, apiKey, privateKey, …) or a URL carrying a password.The server reads each at start from a variable named after its key path (`security.sso.google.clientSecret` from `SECURITY__SSO__GOOGLE__CLIENT_SECRET`); `secret-env` lists them. Write a secret as a string at its key, or `process.env.<NAME>` there, never computed or imported. A `--profile`, desktop or mobile build bundles its env files as written.

- lib defaults: With `--profile`, a lib that has no profile file of its own ships its defaults with every secret-named value left out, and the build names what it left out.

- web surfaces: The SSR and CSR steps follow `web` in `akan.config.ts`; a surface turned off is skipped.

- page files: Small files that nearly the same pages load are joined into shared ones, up to 128 KB of minified code each.

- route JS budget: The build measures the JavaScript each server route loads: the runtime, every client module statically reachable from its page and layouts, and their vendors. The root layout's `System` counts as the SSR shell a server page renders, not the CSR or MCP App shells. It counts the brotli bytes served and prints the largest routes and their file counts.A route more than the larger of 1% and 4KB over its `routeJsBrotliKB` entry in `akan.budget.json` is an overage. The slack absorbs the public env values a build inlines, so a budget recorded for one `--env` holds for another.A plain build, `--quiet` included, and `akan verify` warn of an overage, a route with no entry or an unreadable file and never fail on one; `--check-budget` fails on them, naming them all at once, and on an app with no file.Record the file with `--update-budget`, which also adds a new route, and commit it. To raise an entry, run `--raise-budget`, or edit the entry by hand, in the change that grows the route. A mobile or desktop build skips the step.

**build**

```bash
akan build myapp
akan build myapp --env main
akan build myapp --write true --fast false --quiet false
akan build myapp --profile edge
akan build myapp --check-budget
akan build myapp --update-budget
akan build myapp --raise-budget
```

`akan secret-env <app> [--env <env>] [--out <file>] [--format <k8s|dotenv>] [--name <name>] [--force <boolean>]`

List the environment variables a build of the app reads its server env secrets from. With `--out`, write their values from the env file to a file for the deployment.

- --env (String, local | debug | develop | main): The environment whose server env is read. Without it, `AKAN_PUBLIC_ENV` of the shell, or of the workspace `.env`.

- --out (String): Write the values to this file, readable by its user alone. A path under `dist/`, a path git would track and an existing file are refused. Without it only names are printed.

- --format (String, default k8s, k8s | dotenv): `k8s` writes a Kubernetes `Secret` with base64 `data`. `dotenv` writes `NAME=value` lines that Bun's loader (`bun --env-file`) reads back unchanged.

- --name (String, default <app>-env): `metadata.name` of the Kubernetes Secret.

- --force (Boolean, default false): Replace the `--out` file when it exists.

- listing: One row per variable: its name, its kind (`string`, `json` for an array, `multiline`), whether the shell sets it, and its key in the env file; never a value. A key the env file reads from `process.env` itself is not listed.

- deploying: Kubernetes: apply the file in the app's namespace and name the Secret in the container's `envFrom`. Docker: pass each variable with `-e`; `docker run --env-file` carries no quoted or multi-line value. A host: `bun --env-file=<file> main.js`. Delete the file once it is applied.

**secret-env**

```bash
akan secret-env myapp --env main
akan secret-env myapp --env main --out local/myapp-main.yaml --name myapp-env
akan secret-env myapp --env main --format dotenv --out local/myapp-main.env
```

`akan locale-status <app>`

Print, for each language of `i18n.locales`, how many of the app's texts it has, and how many of the descriptions of its API. The framework's and the libraries' texts count with the app's.

**locale-status**

```bash
akan locale-status myapp
```

`akan export-locale <app> --lang <lang> [--screens <boolean>]`

Print the texts a language lacks as JSON, each in the words shown in its place. Translate the values and merge them into `lib/__locale/<lang>.json`.

- --lang (String): The language, one of `i18n.locales`.

- --screens (Boolean, default false): Leave out the descriptions of the API, which an MCP client and the API explorer read.

**export-locale**

```bash
akan export-locale myapp --lang ja > ja.json
akan export-locale myapp --lang ja --screens
```

`akan start-ios <app> [--target <target>] [--env <env>] [--release <boolean>] [--device <device>] [--team <team>] [--write <boolean>]`

Run the iOS app on a simulator or a paired iPhone. By default it is a debug build whose pages come from your local dev server; `--release` runs a release build of its own bundle instead.

- --target (String): A key of `native.targets` in `akan.config.ts`, or `all`. Asked for when there are several.

- --env (String, default local, local | debug | develop | main): Backend environment the app connects to.

- --release (Boolean, default false): Run a release build that carries its own production web build instead of loading the dev server.

- --device (String): The simulator, emulator or device to run on: its id or name, such as `iPhone 17` or `Pixel_10`. A paired iPhone's name makes a signed iPhone build. Left out, a booted iPhone simulator (else the newest one) or a connected Android device (else the first emulator, started) is used.

- --team (String, -T): The Apple team id the signing is narrowed to, when the Mac holds profiles of several teams.

- --write (Boolean, default true): Run `akan sync` first so generated files are current.

- alias: `akan si` runs this command.

- dev server: Without `--release` the app loads its pages from `akan start <app>` through the dev gateway, so every save shows up; keep the dev server running, or the command stops and says so.

- one target: Runs one native target at a time; with several, pass `--target <name>`.

- output: A dev build goes under `dist/native/<app>/<target>/dev/ios`; a `--release` run under `…/build/ios`.

**start-ios**

```bash
akan start-ios myapp --target default --env local
akan start-ios myapp --device "iPhone 17"
akan start-ios myapp --device "Jane's iPhone" --team ABCDE12345
```

`akan start-android <app> [--target <target>] [--env <env>] [--release <boolean>] [--device <device>] [--write <boolean>]`

Run the Android app on an emulator or a connected device. It works like `start-ios`: the dev server by default, a bundled release build with `--release`.

- --target (String): A key of `native.targets` in `akan.config.ts`, or `all`. Asked for when there are several.

- --env (String, default local, local | debug | develop | main): Backend environment the app connects to.

- --release (Boolean, default false): Run a release build that carries its own production web build instead of loading the dev server.

- --device (String): The simulator, emulator or device to run on: its id or name, such as `iPhone 17` or `Pixel_10`. A paired iPhone's name makes a signed iPhone build. Left out, a booted iPhone simulator (else the newest one) or a connected Android device (else the first emulator, started) is used.

- --write (Boolean, default true): Run `akan sync` first so generated files are current.

- alias: `akan sa` runs this command.

- dev server: Without `--release` the app loads its pages from `akan start <app>` through the dev gateway, so every save shows up; keep the dev server running, or the command stops and says so.

- one target: Runs one native target at a time; with several, pass `--target <name>`.

- output: A dev build goes under `dist/native/<app>/<target>/dev/android`; a `--release` run under `…/build/android`.

**start-android**

```bash
akan start-android myapp --target default --env local
akan start-android myapp --device Pixel_10
```

`akan start-desktop <app> [--target <target>] [--env <env>] [--release <boolean>] [--write <boolean>]`

Run a native target as a desktop app on this computer: macOS, Windows or Linux, whichever it is, since a desktop app builds only on its own OS. It works like `start-ios`, with no device or team to pick.

- --target (String): A key of `native.targets` in `akan.config.ts`, or `all`. Asked for when there are several.

- --env (String, default local, local | debug | develop | main): Backend environment the app connects to.

- --release (Boolean, default false): Run a release build that carries its own production web build instead of loading the dev server.

- --write (Boolean, default true): Run `akan sync` first so generated files are current.

- alias: `akan sd` runs this command.

- dev server: Without `--release` the app loads its pages from `akan start <app>` through the dev gateway, so every save shows up; keep the dev server running, or the command stops and says so.

- a server without --release: For a target that carries its server, a dev server already answering on the app's dev port is used as it is. Otherwise `akan start <app>` runs in the same command, the app opens once it serves, and Ctrl+C or closing the app stops both. `--env` does not reach the dev server, which follows the shell, then the workspace `.env`.

- desktop.server: Set `native.desktop.server: true`, or `desktop.server` in one target, and the desktop app carries the app's server: it starts beside the window on a loopback port and the pages call nothing else. `build-desktop`, `start-desktop --release` and `publish-update` read it. An installed app refuses an update that adds or drops the server, so switching it for a released app takes a reinstall.

- carried server: An API-only server on the app's own Bun, bound to 127.0.0.1. Any program on the computer can call it, so guard its endpoints as a network server's. The app needs `single` in `database.modes`, and the data stays in the app data folder's `server/`.It carries `private/` (each lib's too), the `--env`'s `env.server.<env>.ts` and the libs' server env defaults in plain text, so keep secrets and license files out of them.It has no `public/` and runs in its data folder: read runtime files from `AKAN_APP_DIR`, never `process.cwd()`. It runs none of the image's `docker` steps; a package that builds itself at install goes in `trustedDependencies`.

- bin: An executable `bin` names in `akan.config.ts` is fetched for this computer and carried in every desktop app, whether or not it carries a server: it is first on the app's PATH, so the carried server's `spawn("ffmpeg")` runs it, and a native plugin finds it in `ctx.binDir`.

- one target: Runs one native target at a time; with several, pass `--target <name>`.

- output: A dev build goes under `dist/native/<app>/<target>/dev/<macos|windows|linux>`; a `--release` run under `…/build/<macos|windows|linux>`.

**start-desktop**

```bash
akan start-desktop myapp --target default
akan start-desktop myapp --target kiosk
akan start-desktop myapp --target kiosk --release true --env debug
```

`akan build-ios <app> [--target <target>] [--env <env>] [--debug <boolean>] [--write <boolean>] [--public-env <file>]`

Build the iOS app on the native runtime. It first makes a production web build against `--env`, then builds a simulator app for each target.

- --target (String): A key of `native.targets` in `akan.config.ts`, or `all`. Asked for when there are several.

- --env (String, default debug, local | debug | develop | main): Backend environment the app connects to.

- --debug (Boolean, default false): Make a debug build instead of a release one.

- --write (Boolean, default true): Run `akan sync` first so generated files are current.

- --public-env (String, -u): Inline exactly these `AKAN_PUBLIC_*` values: a JSON map, or a store build's `bundle.json` (`web.publicEnv`).

- alias: `akan bi` runs this command.

- output: Written under `dist/native/<app>/<target>/build/ios`; the command prints each file's path. A release build adds a `symbols` folder to keep for reading its crash reports.

**build-ios**

```bash
akan build-ios myapp --target all --env debug
```

`akan build-android <app> [--target <target>] [--env <env>] [--debug <boolean>] [--write <boolean>] [--public-env <file>]`

Build an APK of the Android app on the native runtime. Like `build-ios`, it makes a production web build against `--env` first.

- --target (String): A key of `native.targets` in `akan.config.ts`, or `all`. Asked for when there are several.

- --env (String, default debug, local | debug | develop | main): Backend environment the app connects to.

- --debug (Boolean, default false): Make a debug build instead of a release one.

- --write (Boolean, default true): Run `akan sync` first so generated files are current.

- --public-env (String, -u): Inline exactly these `AKAN_PUBLIC_*` values: a JSON map, or a store build's `bundle.json` (`web.publicEnv`).

- alias: `akan ba` runs this command.

- signing: Signed with `~/.akan/native/debug.keystore`, which is fine for testing; a Play Store file comes from `release-android`.

- output: Written under `dist/native/<app>/<target>/build/android`; the command prints each file's path. A release build adds a `symbols` folder to keep for reading its crash reports.

**build-android**

```bash
akan build-android myapp --target all --env debug
```

`akan build-desktop <app> [--target <target>] [--env <env>] [--debug <boolean>] [--installer <boolean>] [--package <deb>] [--arch <arm64|x64>] [--sign <boolean>] [--notarize <boolean>] [--write <boolean>] [--public-env <file>]`

Build the desktop app on this computer's OS: a `.app` on macOS and an app folder on Windows and Linux. Like `build-ios`, it makes a production web build against `--env` first.A release build is signed only with `--sign`: the environment names which identity, a Developer ID on macOS (`AKAN_NATIVE_MACOS_*`) or an Authenticode certificate on Windows (`AKAN_NATIVE_WINDOWS_*`), and `--notarize` then has Apple notarize the signed macOS app.An unsigned release build warns, since a downloaded copy is blocked or flagged. See the Desktop Release cheatsheet.

- --target (String): A key of `native.targets` in `akan.config.ts`, or `all`. Asked for when there are several.

- --env (String, default debug, local | debug | develop | main): Backend environment the app connects to.

- --debug (Boolean, default false): Make a debug build instead of a release one.

- --installer (Boolean, default false): Also what a person downloads: on Windows `<file>-<version>-<arch>-setup.exe` with NSIS (`winget install NSIS.NSIS`), on macOS a `.dmg`, on Linux an `.AppImage` (needs `mksquashfs`) and a `.tar.gz` whose `install.sh` installs the folder that updates itself.

- --package (String, default none): On Linux, `deb`: also a package for Debian and Ubuntu, which their package manager updates.

- --arch (String, default this computer's): The CPU a Windows or Linux app runs on: `arm64` or `x64`. The server's addons and `bin` follow it. A macOS app is Apple silicon (arm64) only.

- --sign (Boolean, default false): Sign a macOS or Windows release build with the identity `AKAN_NATIVE_MACOS_*` or `AKAN_NATIVE_WINDOWS_*` names. The env alone signs nothing, and `--sign` without an identity stops before the build.

- --notarize (Boolean, default false): macOS: upload the signed app to Apple's notary service and staple the ticket. It takes `--sign` and the notary credentials (`AKAN_NATIVE_MACOS_NOTARY_*`).

- --write (Boolean, default true): Run `akan sync` first so generated files are current.

- --public-env (String, -u): Inline exactly these `AKAN_PUBLIC_*` values: a JSON map, or a store build's `bundle.json` (`web.publicEnv`).

- alias: `akan bd` runs this command.

- desktop.server: Set `native.desktop.server: true`, or `desktop.server` in one target, and the desktop app carries the app's server: it starts beside the window on a loopback port and the pages call nothing else. `build-desktop`, `start-desktop --release` and `publish-update` read it. An installed app refuses an update that adds or drops the server, so switching it for a released app takes a reinstall.

- carried server: An API-only server on the app's own Bun, bound to 127.0.0.1. Any program on the computer can call it, so guard its endpoints as a network server's. The app needs `single` in `database.modes`, and the data stays in the app data folder's `server/`.It carries `private/` (each lib's too), the `--env`'s `env.server.<env>.ts` and the libs' server env defaults in plain text, so keep secrets and license files out of them.It has no `public/` and runs in its data folder: read runtime files from `AKAN_APP_DIR`, never `process.cwd()`. It runs none of the image's `docker` steps; a package that builds itself at install goes in `trustedDependencies`.

- bin: An executable `bin` names in `akan.config.ts` is fetched for this computer and carried in every desktop app, whether or not it carries a server: it is first on the app's PATH, so the carried server's `spawn("ffmpeg")` runs it, and a native plugin finds it in `ctx.binDir`.

- installer: It installs for the current user under `%LOCALAPPDATA%\Programs`, where updates swap the app without an administrator, and adds the WebView2 Runtime where it is missing. `/S` installs silently and `/RUN` starts the app afterwards.

- reinstall: `/D=<folder>` picks the install folder. Run again without it, the setup installs where the app already is; one started while another runs refuses to start.

- output: Written under `dist/native/<app>/<target>/build/<macos|windows|linux>`; the command prints each file's path. A release build adds a `symbols` folder to keep for reading its crash reports.

**build-desktop**

```bash
akan build-desktop myapp --target default
akan build-desktop myapp --target kiosk --env main
akan build-desktop myapp --installer true --env main
akan build-desktop myapp --installer true --env main --sign true --notarize true
```

`akan release-ios <app> [--target <target>] [--env <env>] [--team <team>] [--ad-hoc <boolean>] [--write <boolean>] [--allow-local-release <boolean>] [--public-env <file>]`

Build and sign the iOS app for an App Store release: an iPhone app and its `.ipa`. It defaults to the `main` backend and refuses `--env local` unless `--allow-local-release` is passed.

- --target (String): A key of `native.targets` in `akan.config.ts`, or `all`. Asked for when there are several.

- --env (String, default main, debug | develop | main | local): Backend environment the app connects to.

- --team (String, -T): The Apple team id the signing is narrowed to, when the Mac holds profiles of several teams.

- --ad-hoc (Boolean, default false): Sign with an ad-hoc profile instead of an App Store one.

- --write (Boolean, default true): Run `akan sync` first so generated files are current.

- --allow-local-release (Boolean, default false, -l): Allow a release built with `--env local`.

- --public-env (String, -u): Inline exactly these `AKAN_PUBLIC_*` values: a JSON map, or a store build's `bundle.json` (`web.publicEnv`).

- signing: The certificate and profile are found among the ones Xcode keeps on this Mac: the profile must cover the app id and every capability the app asks for. The command prints the one it used.

- naming the signing: When several fit: `AKAN_NATIVE_IOS_IDENTITY` (a certificate's name or SHA-1), `AKAN_NATIVE_IOS_PROFILES` (a folder of `.mobileprovision` files, relative to the app folder, searched instead of Xcode's), `AKAN_NATIVE_IOS_PROFILE` and `AKAN_NATIVE_IOS_WIDGETS_PROFILE` (one file each), and `AKAN_NATIVE_IOS_TEAM`, which `--team` overrides. `start-ios` on an iPhone reads them too.

- output: Written under `dist/native/<app>/<target>/build/ios`; the command prints each file's path. A release build adds a `symbols` folder to keep for reading its crash reports.

**release-ios**

```bash
akan release-ios myapp --target all --env main
akan release-ios myapp --target default --ad-hoc true
akan release-ios myapp --env main --public-env store.env.json
```

`akan release-android <app> [--assemble-type <type>] [--target <target>] [--env <env>] [--write <boolean>] [--allow-local-release <boolean>] [--public-env <file>]`

Build and sign the Android app for a Play Store release, as an AAB or an APK. Like `release-ios`, it defaults to `main` and refuses `--env local` without `--allow-local-release`.

- --assemble-type (String, default aab, aab | apk): `aab` for a Play Store upload, `apk` for direct installs.

- --target (String): A key of `native.targets` in `akan.config.ts`, or `all`. Asked for when there are several.

- --env (String, default main, debug | develop | main | local): Backend environment the app connects to.

- --write (Boolean, default true): Run `akan sync` first so generated files are current.

- --allow-local-release (Boolean, default false, -l): Allow a release built with `--env local`.

- --public-env (String, -u): Inline exactly these `AKAN_PUBLIC_*` values: a JSON map, or a store build's `bundle.json` (`web.publicEnv`).

- signing: Signed with the upload key the environment names: `MYAPP_RELEASE_STORE_FILE`, `MYAPP_RELEASE_STORE_PASSWORD` and `MYAPP_RELEASE_KEY_ALIAS`, plus `MYAPP_RELEASE_KEY_PASSWORD` when the key has its own. A missing one stops the command before it builds.

- output: Written under `dist/native/<app>/<target>/build/android`; the command prints each file's path. A release build adds a `symbols` folder to keep for reading its crash reports.

**release-android**

```bash
akan release-android myapp --target all --env main
akan release-android myapp --assemble-type apk --target all --env main
```

`akan add-native-library <library> <app-or-lib> [--plugin <id>] [--repository <url>]`

Give one of your native plugins an outside Android library. It writes `group:artifact:version` into `native/<plugin>/native-plugin.json`, in place of another version of it, and then locks it as `lock-native` does. A library that cannot be locked changes nothing.

- --plugin (String, default the artifact's name): The plugin that calls the library. A missing one is made, with one Android method to write.

- --repository (String): The vendor's Maven address, for a library that Google's repository and Maven Central lack.

In a lib it locks the apps whose `native.plugins` names the plugin, and says which apps do not ship it yet.

**add-native-library**

```bash
akan add-native-library com.example:login:2.1.0 myapp
akan add-native-library com.example:login:2.1.0 myapp --plugin login --repository https://maven.example.com/
```

`akan lock-native <app> [--check]`

Pin the Android libraries your native plugins bring. It finds what each library needs in turn, writes every file with its SHA-256 into `apps/<app>/native/native.lock.json`, and prints new permissions, components other apps can reach, required device features, licences, hosts and known vulnerabilities. Commit that file. A build only reads it, and stops when it does not fit the plugins.

- --check (Boolean, default false): Change nothing, and exit with 3 when the file is not right. Made for CI; it needs the network.

- when: Run it after you change `maven` in a `native-plugin.json`, and when a build asks for it after an update.

- hashes: A locked version keeps its hash: if the server now gives another file, the command stops and names it.

- vulnerabilities: Read from osv.dev, for libraries from Google's repository and Maven Central. A notice: it stops nothing.

- sent to osv.dev: The names and versions of those libraries, never the ones from a vendor's own repository.

**lock-native**

```bash
akan lock-native myapp
akan lock-native myapp --check
```

`akan update-keygen <app> [--platform <platform>] [--target <target>]`

Make, once per app id, the Ed25519 key update releases are signed with, and print its public key for `native.updates.publicKeys`. Run again, it reads the key it made. The key lives in `~/.akan/native/keys/<app id>.update.key`, or where `AKAN_NATIVE_UPDATE_KEY` points: keep it in the secret store the release machine reads, since an installed app takes no release it cannot verify.An `appId` that differs per platform has a key per id, so name the `--platform` you publish for. It also prints the key's keyId, the name `publish-update --revoke` and `native.updates.revokedKeys` call it by.

- --platform (String, default desktop, desktop | android | ios): The platform whose app id the key signs for.

- --target (String): A key of `native.targets` in `akan.config.ts`, or `all`. Asked for when there are several.

**update-keygen**

```bash
akan update-keygen myapp
akan update-keygen myapp --platform android
```

`akan publish-update <app> [--platform <platform>] [--target <target>] [--env <env>] [--channel <channel>] [--upload <s3://bucket/prefix>] [--arch <arm64|x64>] [--sign <boolean>] [--notarize <boolean>] [--revoke <keyId,...>] [--reset-sequence <boolean>] [--write <boolean>] [--allow-local-release <boolean>] [--republish <bundle>] [--pack <dir>]`

Build a release and sign it for installed apps: the whole app for a desktop (this computer's OS and CPU, delta from the release before), the web bundle for Android and iOS. It writes the signed manifest and its files under `dist/native/<app>/<target>/updates`.Upload this release's files to `native.updates.url` and its manifest last, or let `--upload` do it; do not upload the folder whole, since a phone's folder is also where `pack-update` writes by default.A phone's manifest is one envelope per binary generation, `<platform>/<channel>/<nativeApi>.json`; a desktop's is `<os>-<arch>/<channel>/app.json`, plus `<channel>.json` and its `.sig` for apps built before it when the first key signs, which a CDN must not cache apart. A desktop release of a target that carries its server carries it too.

- --platform (String, default desktop, desktop | macos | windows | linux | android | ios): `desktop` is this computer's OS and CPU. A named OS may be another computer's, with `--republish` only.

- --target (String): A key of `native.targets` in `akan.config.ts`, or `all`. Asked for when there are several.

- --env (String, default main, debug | develop | main | local): Backend environment the app connects to.

- --channel (String): Default `updates.channel`, else `--env`. It names only the manifest written, not the channel the release follows.

- --upload (String): `s3://<bucket>/<prefix>` to upload the release just published to: files first, then its signature and manifest or envelope; files the bucket holds are skipped. Nothing else goes (no `pack-update` record, no other channel's or native API's manifest), and nothing when that release is missing or fails a check. Credentials and endpoint come from `S3_*` or `AWS_*`; one target at a time.

- --arch (String, default this computer's, arm64 | x64): Desktop only: the CPU of the apps the release updates, written to that CPU's feed folder. A macOS release is arm64 only.

- --sign (Boolean, default false): Sign a desktop release with the identity `AKAN_NATIVE_MACOS_*` or `AKAN_NATIVE_WINDOWS_*` names. A signed installed app takes only a release signed the same way, so publish with `--sign` when the downloaded app was signed.

- --notarize (Boolean, default false): macOS: upload the signed app to Apple's notary service and staple the ticket. It takes `--sign` and the notary credentials (`AKAN_NATIVE_MACOS_NOTARY_*`).

- --revoke (String): keyIds of `updates.publicKeys` this release starts revoking, comma-separated.

- --reset-sequence (Boolean, default false, -R): With `--revoke`, apps compare the release with their binary's own build instead of the running release.

- --write (Boolean, default true): Run `akan sync` first so generated files are current.

- --allow-local-release (Boolean, default false, -l): Allow a release built with `--env local`.

- --republish (String, -b): Desktop only: the bundle id of a release this target published, signed again as the channel's newest — a rollback, with no build. Any computer with the key does it, naming the OS and CPU with `--platform` and `--arch`: the release comes from the updates folder, else `updates.url`, and the channel's last sequence and revocations from `updates.url`.

- --pack (String, -d): Desktop: a `pack-update --platform desktop` folder from elsewhere, signed here; target, env and arch come from it.

- desktop.server: Set `native.desktop.server: true`, or `desktop.server` in one target, and the desktop app carries the app's server: it starts beside the window on a loopback port and the pages call nothing else. `build-desktop`, `start-desktop --release` and `publish-update` read it. An installed app refuses an update that adds or drops the server, so switching it for a released app takes a reinstall.

- --env: An app takes releases on `updates.channel`, else on the `--env` it was built with: publish with that `--env`.

- pilot: A release keeps its build's channel: give a pilot group a target whose `updates.channel` is the pilot's.

- server change: Refused before it builds when the channel's last release differs in carrying a server, as installed apps would refuse it: publish on another channel (`updates.channel`) or remove its `<channel>` folder and `<channel>.json` from the output folder to start over.

- rollback: A desktop app takes the republished archive whole. A phone goes back when you publish again from the earlier commit.

- readable: Anyone who reaches `updates.url` can read the release; the updater sends no credentials. A desktop release is the whole app, the carried server's `private/` and env file included.

- revocation: A release revokes `updates.revokedKeys`, the channel's published revocations and `--revoke` together, and is signed by a key listed after them all.

- refused: Before the build: a keyId the ring lacks, over 16 revoked keys, `-R` revoking nothing, a signer not listed after them.

- leaked key: Sign with a spare (`AKAN_NATIVE_UPDATE_KEY`), `--revoke` the key on every platform and channel, then list it in `updates.revokedKeys`.

- native API: The CLI needs the native build API 0.17.0 or later in the app's akanjs: install matching versions of akanjs and @akanjs/cli.

**publish-update**

```bash
akan publish-update myapp --env main
akan publish-update myapp --target pilot --env main
akan publish-update myapp --env main --sign true --notarize true --upload s3://releases/myapp
akan publish-update myapp --platform android --env main
akan publish-update myapp --env main --republish 1.4.0-1795000000 --upload s3://releases/myapp
akan publish-update myapp --platform windows --arch x64 --republish 1.4.0-1795000000 --upload s3://releases/myapp
akan publish-update myapp --pack ./windows-x64-pack --upload s3://releases/myapp
AKAN_NATIVE_UPDATE_KEY=./spare.update.key akan publish-update myapp --platform ios --env main --revoke 0123456789abcdef
```

`akan pack-update <app> --platform <platform> [--target <target>] [--env <env>] [--out <dir>] [--against <bundle.json>] [--write <boolean>] [--allow-local-release <boolean>] [--public-env <file>] [--arch <arm64|x64>] [--sign <boolean>] [--notarize <boolean>] [--previous <archive>]`

Pack an update unsigned, for a signer that keeps the key off this machine. Android and iOS pack the web bundle: `files/<sha256>`, `bundle.json` and `manifest.template.json`, whose signed envelope goes to `<platform>/<channel>/<nativeApi>.json`. `--platform desktop` packs this computer's app: `app/<tar sha256>.tar.gz` and its template, whose envelope goes to `<os>-<arch>/<channel>/app.json`.The signer fills `channel`, `sequence` and `bundle` — `fillManifest`, `manifestBytes` and `updateEnvelope` of `akanjs/native/api` do it — and uploads the files before the envelope. `pack.json` is the record a pipeline reads.Exits 2 when `--against` says the bundle needs a new store build; any other failure, its build included, exits 1 and leaves no `pack.json` behind. `publish-update` does the same with a key on this machine.

- --platform (String, ios | android | desktop | macos | windows | linux): The app it updates. `desktop` is this computer's OS; a named OS fails on a computer of another.

- --target (String): A key of `native.targets` in `akan.config.ts`, or `all`. Asked for when there are several.

- --env (String, default main, debug | develop | main | local): Backend environment the app connects to.

- --out (String): Default `dist/native/<app>/<target>/updates/<platform>`; a desktop's is `<os>-<arch>`.

- --against (String): Phones: the `bundle.json` of the store build it must run in: writes `compat.json`, and fails when the bundle needs a new binary.

- --write (Boolean, default true): Run `akan sync` first so generated files are current.

- --allow-local-release (Boolean, default false, -l): Allow a release built with `--env local`.

- --public-env (String, default --against, -u): Inline exactly these `AKAN_PUBLIC_*` values: a JSON map or a `bundle.json`. Left out, the `--against` build's.

- --arch (String, default this computer's, arm64 | x64 · -c): Desktop only: the CPU of the apps it updates. A macOS app is arm64 only.

- --sign (Boolean, default false): Desktop only: sign the packed app as `publish-update --sign` does. `pack.json` records who signed it.

- --notarize (Boolean, default false): macOS: upload the signed app to Apple's notary service and staple the ticket. It takes `--sign` and the notary credentials (`AKAN_NATIVE_MACOS_NOTARY_*`).

- --previous (String, -f): Desktop only: the archive of the release the channel has now, a path or a URL of `<tar sha256>.tar.gz`. The pack then carries the delta from it.

**pack-update**

```bash
akan pack-update myapp --platform android --env main
akan pack-update myapp --platform ios --env main --against store/bundle.json
akan pack-update myapp --platform desktop --env main --sign true
```

`akan push-update <app> [--platform <platform>] [--arch <arch>] [--target <target>] [--env <env>] [--channel <channel>] [--notes <text>] [--subspace <name>] [--host <url>] [--write <boolean>] [--allow-local-release <boolean>] [--pack <dir>] [--public-env <file>]`

Pack an update as `pack-update` does, or take the folder it wrote with `--pack`, and upload it to the Akan Cloud project, which keeps the key, signs and publishes it. For a desktop app it uploads the release `publish-update` signed for the channel as it is, once its signature checks against `updates.publicKeys[0]`.The channel defaults to the target's `updates.channel`. It exits 2 when the pack needs a new store build or the project rejects the release, and prints why; any other failure exits 1.

- --platform (String, ios | android | desktop | macos | windows | linux): The app it updates; `desktop` is this computer's OS. Required to pack; with `--pack` it defaults to the pack's.

- --arch (String, arm64 | x64): The CPU of a desktop release. Defaults to this computer's.

- --target (String): A key of `native.targets`. Left out, the only target, so an app with several needs it to pack; with `--pack`, the pack's.

- --env (String, default main, debug | develop | main | local): Backend environment the app connects to; with `--pack`, the pack's.

- --channel (String, default updates.channel): The channel the project publishes the release on.

- --notes (String): Release notes the project shows with the release.

- --subspace (String): A subspace of the root `akan.config.ts`: the project its `workspaceId` names gets it. Left out, the project `AKAN_WORKSPACE_ID` names.

- --host (String): The cloud to send to. Left out, `cloud.host` of the root `akan.config.ts`, else Akan Cloud (`https://cloud.akanjs.com`).

- --write (Boolean, default true): Run `akan sync` first so generated files are current.

- --allow-local-release (Boolean, default false, -l): Allow packing with `--env local`, or uploading a pack made with it.

- --pack (String, -d): A folder `pack-update` already wrote, uploaded as it is instead of packing again. It must be this app's, and `--platform`, `--target` and `--env`, when given, must match it. A pack its `--against` check refused exits 2 without uploading.

- --public-env (String, -u): Inline exactly these `AKAN_PUBLIC_*` values: a JSON map, or a store build's `bundle.json` (`web.publicEnv`).

- --subspace: The subspace must declare the app in the root `akan.config.ts`, or the command stops before it packs.

**push-update**

```bash
akan push-update myapp --platform android --env main --notes "Fix the login screen"
akan publish-update myapp --env main && akan push-update myapp --platform desktop --env main
akan pack-update myapp --platform ios --env main --against store/bundle.json && akan push-update myapp --pack dist/native/myapp/default/updates/ios
```

`akan register-binary <app> --platform <platform> --distribution <distribution> [--target <target>] [--env <env>] [--subspace <name>] [--host <url>] [--write <boolean>] [--allow-local-release <boolean>] [--public-env <file>]`

After `release-ios` or `release-android`, register that store build with the Akan Cloud project, with a same-commit pack as its embedded bundle. Refused (exit 2) when the store build is not this commit's `--env` build: its web bundle, native API or update channel differs from the pack's, as when a later native build overwrote `build/<platform>/bundle.json`. Any other failure exits 1.

- --platform (String, ios | android): The store build to register.

- --distribution (String, appStore | testFlight | playStore | playTesting | direct): Where the binary ships.

- --target (String): One key of `native.targets` in `akan.config.ts`; `all` is not taken. Asked for when there are several.

- --env (String, default main, debug | develop | main | local): Backend environment the app connects to.

- --subspace (String): A subspace of the root `akan.config.ts`: the project its `workspaceId` names gets it. Left out, the project `AKAN_WORKSPACE_ID` names.

- --host (String): The cloud to send to. Left out, `cloud.host` of the root `akan.config.ts`, else Akan Cloud (`https://cloud.akanjs.com`).

- --write (Boolean, default true): Run `akan sync` first so generated files are current.

- --allow-local-release (Boolean, default false, -l): Allow a release built with `--env local`.

- --public-env (String, default the store build's, -u): Inline exactly these `AKAN_PUBLIC_*` values: a JSON map or a `bundle.json`. Left out, the store build's.

- --subspace: The subspace must declare the app in the root `akan.config.ts`, or the command stops before it packs.

**register-binary**

```bash
akan release-android myapp --env main && akan register-binary myapp --platform android --distribution playTesting
```

### Rules Every Command Shares

**Choosing the app.** `<app>` is a folder name under `apps/`. Leave it out and the CLI asks you to pick, or takes the only app there is.

**Without a terminal, a missing argument is an error.** When stdin is piped or closed, as in CI, a missing argument, option, app, library, package or module is not asked for: the command fails at once with an error that says which is missing and, where there is a list, what it may be.

**Boolean options.** `--fast` on its own means true. To turn an option off, give the value: `--write false`.

**Short flags.** Each option also answers to its first letter (`-w` for `--write`) unless its row shows another. `--verbose` (`-v`) works on every command.

**`--write` runs sync first.** It is on by default, so generated files are fresh before the command runs. `--write false` skips it.

**The database mode.** `start`, `build`, `script`, `console`, `db-export` and `db-import` use the shell's `AKAN_DATABASE_MODE`, which must be one the app declares, or else its first declared mode.

### Short Names

Short name

Runs

- akan b — akan build

- akan t — akan typecheck

- akan s — akan start

- akan bi — akan build-ios

- akan ba — akan build-android

- akan bd — akan build-desktop

- akan si — akan start-ios

- akan sa — akan start-android

- akan sd — akan start-desktop

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Use commands from the workspace root unless a page explicitly says otherwise.

