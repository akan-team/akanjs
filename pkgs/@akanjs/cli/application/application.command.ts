import { RouteJsBudget } from "@akanjs/devkit/app/routeJsBudget";
import {
  App,
  Apps,
  CliError,
  command,
  type CommandBuilderContext,
  Exec,
  formatOption,
  Sys,
  SysOrOnlyApp,
  Workspace,
} from "@akanjs/devkit/command";
import { MOBILE_ENVS } from "@akanjs/devkit/mobile";
import { MigrationCommand } from "akanjs/server/migration/migrationCommand";
import { MigrationError } from "akanjs/server/migration/migrationError";
import { ApplicationScript } from "./application.script";
import { writeOption } from "./commandOptions";

const checkBudgetDesc = "fail on a route over its akan.budget.json entry or with none, or a missing or unreadable file";

const migrationFailureOf = (error: unknown, usage: boolean) => {
  const message = MigrationError.messageOf(error);
  if (usage || CliError.is(error, "usage")) return new MigrationError("usage", message);
  return CliError.is(error, "unknownTarget") ? new MigrationError("notFound", message) : error;
};

type ApplicationBuilderContext = CommandBuilderContext<[typeof ApplicationScript]>;

const workspaceTargets = ({ public: target }: ApplicationBuilderContext) => ({
  createApplication: target({ desc: "Create a new application in the workspace" })
    .arg("appName", String, { desc: "name of application" })
    .option("start", Boolean, { desc: "start application", default: false })
    .with(Workspace)
    .exec(async function (appName, start, workspace) {
      await this.applicationScript.createApplication(appName.toLowerCase().replace(/ /g, "-"), workspace, { start });
    }),
  removeApplication: target({ desc: "Remove an application from the workspace", destructive: true })
    .with(App)
    .exec(async function (app) {
      await this.applicationScript.removeApplication(app);
    }),
  planSlice: target({ desc: "List the exact files an app needs to live in a workspace of its own", readOnly: true })
    .with(App)
    .option("format", String, formatOption("text"))
    .exec(async function (app, format) {
      await this.applicationScript.planSlice(app, format as "text" | "json");
    }),
  sync: target({ desc: "Sync dependencies and configuration for an app or library" })
    .with(Sys)
    .exec(async function (sys) {
      await this.applicationScript.sync(sys);
    }),
  script: target({ desc: "Run a custom script in the application", needsInstall: true })
    .with(App)
    .arg("filename", String, { desc: "name of script", nullable: true })
    .exec(async function (app, filename) {
      await this.applicationScript.script(app, filename);
    }),
});

const migrationTargets = ({ public: target }: ApplicationBuilderContext) => ({
  migrate: target({
    needsInstall: true,
    desc: "List, plan, apply, verify or roll back the app's data migrations in script/migration, count rows without a required field, or list and prune the indexes it no longer declares",
    stdio: true,
    usageExitCode: 2,
    readOnly: ({ action }) => ["list", "plan", "verify", "check", "indexes"].includes(String(action)),
    //? A `--json` caller parses the last line, so a failure before the app ran answers in the app's shape too.
    onFailure: async (error, { usage, given }) => {
      if (given.json !== true) return;
      await MigrationCommand.print(MigrationCommand.failure(null, migrationFailureOf(error, usage)), true);
    },
  })
    .with(App)
    .arg("action", String, {
      desc: "list, plan, apply, verify, rollback, check, indexes or prune-indexes",
      default: "list",
    })
    .arg("target", String, { desc: "migration id; for rollback, an apply's run id too", nullable: true })
    .option("param", String, { desc: "a param the migration declares, as name=value", multiple: true })
    .option("expect", String, { desc: "the plan hash an apply must still match", nullable: true })
    .option("items", Number, { desc: "how many planned decisions to print", nullable: true })
    .option("actor", String, { desc: "who runs it, as the ledger records", nullable: true })
    .option("json", Boolean, { desc: "print the result as one JSON line", default: false })
    .exec(async function (app, action, target, param, expect, items, actor, json) {
      await this.applicationScript.migrate(app, [
        action,
        ...(target ? [target] : []),
        ...param.map((each) => `--param=${each}`),
        ...(expect ? [`--expect=${expect}`] : []),
        ...(items === null ? [] : [`--items=${items}`]),
        ...(actor ? [`--actor=${actor}`] : []),
        ...(json ? ["--json"] : []),
      ]);
    }),
  createMigration: target({ desc: "Create a data migration in the app's script/migration" })
    .arg("migrationName", String, { desc: "what it does, in camelCase", example: "bizLicenseOwnership" })
    .with(App)
    .exec(async function (migrationName, app) {
      await this.applicationScript.createMigration(app, migrationName);
    }),
});

const previewTargets = ({ public: target }: ApplicationBuilderContext) => ({
  preview: target({
    needsInstall: true,
    desc: "Open pages of the app's dev server in a headless browser and print what broke, starting a server if none runs",
    stdio: true,
  })
    .with(App)
    .arg("paths", String, {
      desc: "page paths, space- or comma-separated; the default locale is added when missing, except to a path the server answers outside a locale (/_akan, the API prefix, /__csr, /__rsc, /.well-known, /openapi.json, /mcp, the server's own files, public/ files), which opens as written; a full URL opens its path on the dev server (default: /)",
      example: "/board /board/new",
      multiple: true,
    })
    .option("changed", Boolean, {
      flag: "C",
      desc: "also open the pages the uncommitted page and layout changes reach (/ when no route changed)",
      default: false,
    })
    .option("csr", Boolean, { desc: "load each page as a native app does, in its CSR boot", default: false })
    .option("engine", String, {
      desc: "browser engine (default: webkit on macOS, chrome elsewhere)",
      enum: ["webkit", "chrome"],
      nullable: true,
    })
    .option("screenshot", Boolean, {
      desc: "save a screenshot per page under local/apps/<app>/runtime/preview",
      default: false,
    })
    .option("desktop", Boolean, { desc: "a 1280x800 viewport instead of the 390x844 phone one", default: false })
    .option("keep", Boolean, { desc: "leave a server this command started running", default: false })
    .option("timeout", Number, { desc: "seconds a page may take to load and run its steps", default: 60 })
    .option("waitFor", String, {
      desc: "CSS selector each page must match, after load and any --click or --type, before it is read; a page where it never appears within --timeout fails",
      nullable: true,
    })
    .option("click", String, {
      flag: "K",
      desc: "CSS selector to click on each page before it is read; run with --type in the order given; a step that cannot run within --timeout fails the page",
      multiple: true,
      ordered: true,
    })
    .option("type", String, {
      flag: "T",
      desc: "<selector>=<text>: click that field and type the text at its end",
      example: "input[name=title]=Hello",
      multiple: true,
      ordered: true,
    })
    .option("format", String, formatOption("text"))
    .option("as", String, {
      desc: "the account to sign in as, handed to preview.signIn of the app's akan.config.ts",
      nullable: true,
    })
    .option("anonymous", Boolean, {
      flag: "A",
      desc: "open the pages without the session preview.signIn opens",
      default: false,
    })
    .exec(
      async function (
        app,
        paths,
        changed,
        csr,
        engine,
        screenshot,
        desktop,
        keep,
        timeout,
        waitFor,
        click,
        type,
        format,
        as,
        anonymous,
      ) {
        await this.applicationScript.preview(app, {
          as,
          anonymous,
          paths,
          changed,
          csr,
          engine: engine === "webkit" || engine === "chrome" ? engine : null,
          screenshot,
          desktop,
          keep,
          timeoutMs: timeout * 1000,
          waitFor: waitFor || null,
          click,
          type,
          format: format === "json" ? "json" : "text",
        });
      },
    ),
});

const inspectTargets = ({ public: target }: ApplicationBuilderContext) => ({
  studio: target({
    desc: "Print the Akan Studio URL of the app's running dev server: its ERD, each module's signals, the Change Map, the live DI graph and jobs, and the framework map",
    readOnly: true,
  })
    .with(App)
    .option("module", String, { desc: "the module to show", nullable: true })
    .option("view", String, {
      flag: "w",
      desc: "the view to open",
      default: "erd",
      enum: ["erd", "signals", "changes", "runtime", "framework"],
    })
    .option("since", String, {
      desc: "the git revision the Change Map compares with (default: where HEAD forked from the default branch)",
      nullable: true,
    })
    .option("editor", String, {
      desc: "the editor source links open in",
      default: "vscode",
      enum: ["vscode", "cursor"],
    })
    .option("open", Boolean, { desc: "also open it in the browser", default: false })
    .option("format", String, formatOption("text"))
    .exec(async function (app, module, view, since, editor, open, format) {
      await this.applicationScript.studio(app, {
        module,
        view: view === "signals" || view === "changes" || view === "runtime" || view === "framework" ? view : "erd",
        since,
        editor: editor === "cursor" ? "cursor" : "vscode",
        open,
        format: format === "json" ? "json" : "text",
      });
    }),
  console: target({ desc: "Open an interactive server console for the application", needsInstall: true })
    .with(App)
    .exec(async function (app) {
      await this.applicationScript.console(app);
    }),
  logs: target({
    desc: "Tail the running application's logs, filtered (attaches to akan-control.sock)",
    readOnly: true,
  })
    .with(App)
    .option("level", String, { desc: "minimum level: trace, verbose, debug, info, warn, error", nullable: true })
    .option("grep", String, { desc: "substring the message must contain", nullable: true })
    .option("endpoint", String, {
      desc: "endpoint glob(s), comma-separated: mutation:*, query:userList",
      nullable: true,
    })
    .option("trace", String, { desc: "one request's traceId, or the id its caller sent", nullable: true })
    .option("child", String, { desc: "replica index(es), comma-separated", nullable: true })
    .option("role", String, {
      flag: "R",
      desc: "process role(s): gateway, federation, batch, all, rsc-worker",
      nullable: true,
    })
    .option("origin", String, { desc: "call origin(s): http, websocket, mcp, internal, page", nullable: true })
    .option("since", String, {
      desc: "only records newer than this: a duration ago in ms, s, m, h or d (30s, 5m, 2h), or an epoch-ms timestamp",
      nullable: true,
    })
    .option("replay", Number, { flag: "n", desc: "records to replay from the buffer before following", default: 0 })
    .option("json", Boolean, { desc: "print NDJSON records instead of rendered lines", default: false })
    .option("follow", Boolean, { desc: "keep streaming; pass --follow false for history only", default: true })
    .option("runtimeDir", String, {
      flag: "d",
      desc: "runtime dir holding akan-control.sock (default: local/apps/<app>/runtime)",
      nullable: true,
    })
    .exec(
      async function (app, level, grep, endpoint, trace, child, role, origin, since, replay, json, follow, runtimeDir) {
        await this.applicationScript.logs(app, {
          level,
          grep,
          endpoint,
          trace,
          child,
          role,
          origin,
          since,
          replay,
          json,
          follow,
          runtimeDir,
        });
      },
    ),
});

const buildAndTestTargets = ({ public: target }: ApplicationBuilderContext) => ({
  build: target({ short: true, desc: "Build the application for production (frontend + backend)", needsInstall: true })
    .with(App)
    .option("write", Boolean, writeOption)
    .option("fast", Boolean, { desc: "fast build", default: false })
    .option("quiet", Boolean, { desc: "hide build progress output", default: false })
    .option("profile", String, {
      desc: "server env profile: bundle env/env.server.<env>.<profile>.ts in place of the environment's own file",
      nullable: true,
    })
    .option("env", String, {
      enum: MOBILE_ENVS,
      desc: "environment the server runs in (default: AKAN_PUBLIC_ENV of the shell, else of the workspace .env)",
      nullable: true,
    })
    .option("checkBudget", Boolean, { desc: checkBudgetDesc, default: false })
    .option("updateBudget", Boolean, { desc: "write akan.budget.json, never raising an entry", default: false })
    .option("raiseBudget", Boolean, { desc: "rewrite akan.budget.json at each route's measured JS", default: false })
    .exec(async function (app, write, fast, quiet, profile, env, checkBudget, updateBudget, raiseBudget) {
      await this.applicationScript.build(app, {
        write,
        fast,
        quiet,
        profile: profile ?? undefined,
        env: env ?? undefined,
        budget: RouteJsBudget.modeOf({ checkBudget, updateBudget, raiseBudget }),
      });
    }),
  typecheck: target({
    needsInstall: true,
    short: true,
    desc: "Typecheck an app or a library, its tests and specs included",
    readOnly: ({ write }) => write === false,
  })
    .with(SysOrOnlyApp)
    .option("write", Boolean, writeOption)
    .option("clean", Boolean, { desc: "clear typecheck cache before running", default: false })
    .option("incremental", Boolean, { desc: "reuse TypeScript incremental cache", default: true })
    .option("tests", Boolean, { desc: "check its *.test.ts / *.spec.ts too, which nothing imports", default: true })
    .exec(async function (sys, write, clean, incremental, tests) {
      await this.applicationScript.typecheck(sys, { write, clean, incremental, tests });
    }),
  test: target({
    desc: "Prepare and test an app, library, or package",
    needsInstall: true,
    readOnly: ({ write }) => write === false,
  })
    .with(Exec)
    .arg("files", String, {
      desc: "the target's test files or folders to run, each written from the target or from the workspace root, space- or comma-separated (default: all)",
      example: "lib/user/user.signal.test.ts",
      multiple: true,
    })
    .option("write", Boolean, writeOption)
    .option("coverage", Boolean, { desc: "measure coverage; lcov goes under local/coverage/<target>", default: false })
    .option("parallel", Number, {
      desc: "bun processes to spread the test files over, balanced by the timings under local/test-timings/<target>",
      default: 1,
    })
    .option("shard", String, {
      desc: "run one part of the test files, `1/3` the first of three, so that machines share a suite",
      nullable: true,
    })
    .option("junit", String, { desc: "also write a JUnit XML report to this path", nullable: true })
    .option("timeout", Number, {
      desc: "milliseconds one test may take unless it names its own limit (default: 20000)",
      nullable: true,
    })
    .option("live", Boolean, {
      desc: "boot signal tests on the real testing env and let them reach outside hosts, with no sandbox",
      default: false,
    })
    .exec(async function (exec, files, write, coverage, parallel, shard, junit, timeout, live) {
      await this.applicationScript.test(exec, { write, files, coverage, parallel, shard, junit, timeout, live });
    }),
});

const startTargets = ({ public: target }: ApplicationBuilderContext) => ({
  start: target({ short: true, desc: "Start development server(s) (frontend SSR + backend)", needsInstall: true })
    .with(Apps)
    .option("plain", Boolean, { desc: "print prefixed lines instead of the full-screen view", default: false })
    .option("kill", Boolean, { flag: "k", desc: "free the dev ports first, whoever is holding them", default: false })
    .option("concurrency", Number, {
      desc: "apps to boot at a time (default: what this machine's memory and cores allow)",
      nullable: true,
    })
    .option("dbup", Boolean, { desc: "start the local database first", default: true })
    .option("open", Boolean, { desc: "open web browser?", default: false })
    .option("share", Boolean, { desc: "also share each app on a public URL through an akan tunnel", default: false })
    .option("write", Boolean, writeOption)
    .exec(async function (apps, plain, kill, concurrency, dbup, open, share, write) {
      await this.applicationScript.start(apps, { plain, kill, concurrency, dbup, open, share, write });
    }),
});

export class ApplicationCommand extends command("application", [ApplicationScript], (context) => ({
  ...workspaceTargets(context),
  ...migrationTargets(context),
  ...previewTargets(context),
  ...inspectTargets(context),
  ...buildAndTestTargets(context),
  ...startTargets(context),
})) {}
