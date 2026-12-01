import type { DatabaseMode } from "@akanjs/devkit/akanConfig";
import { RouteJsBudget } from "@akanjs/devkit/app/routeJsBudget";
import {
  App,
  Apps,
  CliError,
  type CommandBuilderContext,
  command,
  Exec,
  Sys,
  SysOrOnlyApp,
  Workspace,
} from "@akanjs/devkit/commandDecorators";
import { SecretEnvFile } from "@akanjs/devkit/transforms/secretEnvFile";
import { MigrationCommand } from "akanjs/server/migration/migrationCommand";
import { MigrationError } from "akanjs/server/migration/migrationError";
import { ApplicationScript } from "./application.script";
import { allowLocalOption, nativeTargetOption, publicEnvOption, releaseEnvOption, writeOption } from "./commandOptions";

const packUpdateDesc =
  "Pack an unsigned update for whoever holds the update key: a phone's web bundle, or with --platform desktop this OS's app as an archive; records it in <out>/pack.json. Exits 2 when --against needs a new store build, 1 on any other failure";

const migrationFailureOf = (error: unknown, usage: boolean) => {
  const message = MigrationError.messageOf(error);
  if (usage || CliError.is(error, "usage")) return new MigrationError("usage", message);
  return CliError.is(error, "unknownTarget") ? new MigrationError("notFound", message) : error;
};

const deviceOption = {
  desc: "simulator, emulator or device to run on: its id or name (e.g. 'iPhone 17' or 'Pixel_10')",
  default: "",
};
const teamOption = { flag: "T", desc: "Apple team id the signing is narrowed to", default: "" };
const signDesc =
  "sign with the identity AKAN_NATIVE_MACOS_* / AKAN_NATIVE_WINDOWS_* names (without it the env signs nothing)";
const notarizeDesc = "macOS: upload the signed app to Apple's notary service (takes --sign)";
const checkBudgetDesc = "fail on a route over its akan.budget.json entry or with none, or a missing or unreadable file";
const devEnvs = ["local", "debug", "develop", "main"] as const;
const buildEnvOption = { enum: devEnvs, desc: "backend environment", default: "debug" } as const;
const startEnvOption = {
  enum: devEnvs,
  desc: "backend environment of a --release build; a dev build follows `akan start`, which keeps its own",
  default: "local",
} as const;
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
    .option("format", String, { desc: "output format", default: "text", enum: ["text", "json"] })
    .exec(async function (app, format) {
      await this.applicationScript.planSlice(app, format as "text" | "json");
    }),
  sync: target({ desc: "Sync dependencies and configuration for an app or library" })
    .with(Sys)
    .exec(async function (sys) {
      await this.applicationScript.sync(sys);
    }),
  script: target({ desc: "Run a custom script in the application" })
    .with(App)
    .arg("filename", String, { desc: "name of script", nullable: true })
    .exec(async function (app, filename) {
      await this.applicationScript.script(app, filename);
    }),
});

const migrationTargets = ({ public: target }: ApplicationBuilderContext) => ({
  migrate: target({
    desc: "List, plan, apply, verify or roll back the app's data migrations in script/migration, or list and prune the indexes it no longer declares",
    stdio: true,
    usageExitCode: 2,
    readOnly: ({ action }) => ["list", "plan", "verify", "indexes"].includes(String(action)),
    //? A `--json` caller parses the last line, so a failure before the app ran answers in the app's shape too.
    onFailure: async (error, { usage, given }) => {
      if (given.json !== true) return;
      await MigrationCommand.print(MigrationCommand.failure(null, migrationFailureOf(error, usage)), true);
    },
  })
    .with(App)
    .arg("action", String, {
      desc: "list, plan, apply, verify, rollback, indexes or prune-indexes",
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
    .option("timeout", Number, { desc: "seconds a page may take to load", default: 60 })
    .option("waitFor", String, {
      desc: "CSS selector each page must match, after load, before it is read; a page where it never appears within --timeout fails",
      nullable: true,
    })
    .option("format", String, { desc: "output format", default: "text", enum: ["text", "json"] })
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
    .option("format", String, { desc: "output format", default: "text", enum: ["text", "json"] })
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
  console: target({ desc: "Open an interactive server console for the application" })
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
  build: target({ short: true, desc: "Build the application for production (frontend + backend)" })
    .with(App)
    .option("write", Boolean, writeOption)
    .option("fast", Boolean, { desc: "fast build", default: false })
    .option("quiet", Boolean, { desc: "hide build progress output", default: false })
    .option("profile", String, {
      desc: "server env profile: bundle env/env.server.<env>.<profile>.ts in place of the environment's own file",
      nullable: true,
    })
    .option("env", String, {
      enum: devEnvs,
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
  secretEnv: target({
    desc: "List the environment variables a build of the app reads its server env secrets from, or write them to a file for its deployment",
    readOnly: ({ out }) => !out,
  })
    .with(App)
    .option("env", String, {
      enum: devEnvs,
      desc: "environment whose server env is read (default: AKAN_PUBLIC_ENV of the shell, else of the workspace .env)",
      nullable: true,
    })
    .option("out", String, {
      desc: "write the values from the env file to this path, for this user alone to read; without it only names print",
      nullable: true,
    })
    .option("format", String, {
      enum: SecretEnvFile.formats,
      desc: "--out as a Kubernetes Secret manifest (k8s) or as NAME=value lines (dotenv)",
      default: "k8s",
    })
    .option("name", String, { desc: "metadata.name of the k8s Secret (default: <app>-env)", nullable: true })
    .option("force", Boolean, { flag: "F", desc: "replace the --out file when it exists", default: false })
    .exec(async function (app, env, out, format, name, force) {
      await this.applicationScript.secretEnv(app, {
        env: env ?? undefined,
        out: out ?? undefined,
        format: format as (typeof SecretEnvFile.formats)[number],
        name: name ?? undefined,
        force,
      });
    }),
  typecheck: target({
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
  test: target({ desc: "Prepare and test an app, library, or package", readOnly: ({ write }) => write === false })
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
    .option("junit", String, { desc: "also write a JUnit XML report to this path", nullable: true })
    .exec(async function (exec, files, write, coverage, parallel, junit) {
      await this.applicationScript.test(exec, { write, files, coverage, parallel, junit });
    }),
});

const nativeBuildTargets = ({ public: target }: ApplicationBuilderContext) => ({
  buildIos: target({ short: true, desc: "Build the iOS app on the native runtime" })
    .with(App)
    .option("target", String, nativeTargetOption)
    .option("env", String, buildEnvOption)
    .option("debug", Boolean, { desc: "debug build instead of release", default: false })
    .option("write", Boolean, writeOption)
    .option("publicEnv", String, publicEnvOption("the build"))
    .exec(async function (app, target, env, debug, write, publicEnv) {
      await this.applicationScript.buildIos(app, {
        target,
        env,
        profile: debug ? "debug" : "release",
        write,
        ...(publicEnv ? { publicEnv } : {}),
      });
    }),
  buildAndroid: target({ short: true, desc: "Build the Android app (apk) on the native runtime" })
    .with(App)
    .option("target", String, nativeTargetOption)
    .option("env", String, buildEnvOption)
    .option("debug", Boolean, { desc: "debug build instead of release", default: false })
    .option("write", Boolean, writeOption)
    .option("publicEnv", String, publicEnvOption("the build"))
    .exec(async function (app, target, env, debug, write, publicEnv) {
      await this.applicationScript.buildAndroid(app, {
        target,
        env,
        profile: debug ? "debug" : "release",
        write,
        ...(publicEnv ? { publicEnv } : {}),
      });
    }),
  buildDesktop: target({ short: true, desc: "Build the desktop app for this computer (macOS, Windows or Linux)" })
    .with(App)
    .option("target", String, nativeTargetOption)
    .option("env", String, buildEnvOption)
    .option("debug", Boolean, { desc: "debug build instead of release", default: false })
    .option("installer", Boolean, {
      desc: "also what a person downloads: a Windows setup program (NSIS, /S for silent), a macOS dmg, a Linux AppImage and a tar.gz whose install.sh installs for the user",
      default: false,
    })
    .option("arch", String, {
      desc: "the CPU the app runs on, arm64 or x64 of this OS (default this computer's); a macOS app is arm64 only",
      enum: ["arm64", "x64"] as const,
      nullable: true,
    })
    .option("sign", Boolean, { desc: signDesc, default: false })
    .option("notarize", Boolean, { desc: notarizeDesc, default: false })
    .option("write", Boolean, writeOption)
    .option("publicEnv", String, publicEnvOption("the build"))
    .exec(async function (app, target, env, debug, installer, arch, sign, notarize, write, publicEnv) {
      await this.applicationScript.buildDesktop(app, {
        target,
        env,
        profile: debug ? "debug" : "release",
        installer,
        write,
        ...(sign ? { sign } : {}),
        ...(notarize ? { notarize } : {}),
        ...(arch ? { arch } : {}),
        ...(publicEnv ? { publicEnv } : {}),
      });
    }),
});

const startTargets = ({ public: target }: ApplicationBuilderContext) => ({
  start: target({ short: true, desc: "Start development server(s) (frontend SSR + backend)" })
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
  startIos: target({ short: true, desc: "Run the iOS app in a simulator or on an iPhone, following `akan start`" })
    .with(App)
    .option("target", String, nativeTargetOption)
    .option("env", String, startEnvOption)
    .option("release", Boolean, { desc: "run a release build of its own bundle instead", default: false })
    .option("device", String, deviceOption)
    .option("team", String, teamOption)
    .option("write", Boolean, writeOption)
    .exec(async function (app, target, env, release, device, team, write) {
      await this.applicationScript.startIos(app, {
        target,
        env,
        operation: release ? "release" : "local",
        device: device || undefined,
        teamId: team || undefined,
        write,
      });
    }),
  startAndroid: target({
    short: true,
    desc: "Run the Android app in an emulator or on a device, following `akan start`",
  })
    .with(App)
    .option("target", String, nativeTargetOption)
    .option("env", String, startEnvOption)
    .option("release", Boolean, { desc: "run a release build of its own bundle instead", default: false })
    .option("device", String, deviceOption)
    .option("write", Boolean, writeOption)
    .exec(async function (app, target, env, release, device, write) {
      await this.applicationScript.startAndroid(app, {
        target,
        env,
        operation: release ? "release" : "local",
        device: device || undefined,
        write,
      });
    }),
  startDesktop: target({
    short: true,
    desc: "Run the desktop app on this computer (macOS, Windows or Linux), following `akan start`",
  })
    .with(App)
    .option("target", String, nativeTargetOption)
    .option("env", String, startEnvOption)
    .option("release", Boolean, { desc: "run a release build of its own bundle instead", default: false })
    .option("write", Boolean, writeOption)
    .exec(async function (app, target, env, release, write) {
      await this.applicationScript.startDesktop(app, {
        target,
        env,
        operation: release ? "release" : "local",
        write,
      });
    }),
});

const releaseTargets = ({ public: target }: ApplicationBuilderContext) => ({
  releaseIos: target({ desc: "Build and sign the iOS app for the App Store (.ipa)" })
    .with(App)
    .option("target", String, nativeTargetOption)
    .option("env", String, releaseEnvOption)
    .option("team", String, teamOption)
    .option("adHoc", Boolean, { desc: "sign with an ad-hoc profile instead of app-store", default: false })
    .option("write", Boolean, writeOption)
    .option("allowLocalRelease", Boolean, allowLocalOption("release"))
    .option("publicEnv", String, publicEnvOption("the release"))
    .exec(async function (app, target, env, team, adHoc, write, allowLocalRelease, publicEnv) {
      await this.applicationScript.releaseIos(app, {
        target,
        env,
        teamId: team || undefined,
        adHoc,
        write,
        allowLocalRelease,
        publicEnv: publicEnv ?? undefined,
      });
    }),
  releaseAndroid: target({ desc: "Build and sign the Android app for the Play Store (aab, or apk)" })
    .with(App)
    .option("assembleType", String, { enum: ["aab", "apk"], default: "aab" })
    .option("target", String, nativeTargetOption)
    .option("env", String, releaseEnvOption)
    .option("write", Boolean, writeOption)
    .option("allowLocalRelease", Boolean, allowLocalOption("release"))
    .option("publicEnv", String, publicEnvOption("the release"))
    .exec(async function (app, assembleType, target, env, write, allowLocalRelease, publicEnv) {
      await this.applicationScript.releaseAndroid(app, assembleType as "aab" | "apk", {
        target,
        env,
        write,
        allowLocalRelease,
        publicEnv: publicEnv ?? undefined,
      });
    }),
});

const packTargets = ({ public: target }: ApplicationBuilderContext) => ({
  packUpdate: target({ desc: packUpdateDesc, usageExitCode: 1 })
    .with(App)
    .option("platform", String, {
      enum: ["ios", "android", "desktop"],
      desc: "the app it updates; desktop is this computer's OS",
    })
    .option("target", String, nativeTargetOption)
    .option("env", String, releaseEnvOption)
    .option("out", String, {
      desc: "output folder (default: dist/native/<app>/<target>/updates/<platform>, a desktop's <os>-<arch>)",
      nullable: true,
    })
    .option("against", String, {
      desc: "phones: bundle.json of the store build it must run in; fails when it needs a new one",
      nullable: true,
    })
    .option("write", Boolean, writeOption)
    .option("allowLocalRelease", Boolean, allowLocalOption("packing"))
    .option("publicEnv", String, publicEnvOption("the update (default: what --against recorded)"))
    .option("arch", String, {
      flag: "c",
      desc: "desktop: the CPU of the apps it updates, arm64 or x64 of this OS (default this computer's)",
      enum: ["arm64", "x64"] as const,
      nullable: true,
    })
    .option("sign", Boolean, {
      desc: `desktop: ${signDesc}; a signed app takes only a release signed the same way`,
      default: false,
    })
    .option("notarize", Boolean, { desc: notarizeDesc, default: false })
    .option("previous", String, {
      flag: "f",
      desc: "desktop: the archive of the release the channel has now (<tar sha256>.tar.gz, a path or a URL of the feed); the pack then carries the delta from it",
      nullable: true,
    })
    .exec(
      async function (
        app,
        platform,
        target,
        env,
        out,
        against,
        write,
        allowLocalRelease,
        publicEnv,
        arch,
        sign,
        notarize,
        previous,
      ) {
        if (platform === "desktop") {
          if (against || publicEnv)
            throw new Error(
              "--against and --public-env compare a phone's web bundle with its store build; a desktop app is packed whole.",
            );
          await this.applicationScript.packAppUpdate(app, {
            target,
            env,
            ...(out ? { out } : {}),
            ...(arch ? { arch } : {}),
            ...(sign ? { sign } : {}),
            ...(notarize ? { notarize } : {}),
            ...(previous ? { previous } : {}),
            write,
            allowLocalRelease,
          });
          return;
        }
        if (arch || sign || notarize || previous)
          throw new Error(
            `--arch, --sign, --notarize and --previous pack a desktop app; ${platform} packs its web bundle.`,
          );
        await this.applicationScript.packUpdate(app, platform as "ios" | "android", {
          target,
          env,
          out: out ?? undefined,
          against: against ?? undefined,
          write,
          allowLocalRelease,
          publicEnv: publicEnv ?? undefined,
        });
      },
    ),
});

const updateTargets = ({ public: target }: ApplicationBuilderContext) => ({
  updateKeygen: target({ desc: "Make (once) the key an app's update releases are signed with; print its public key" })
    .with(App)
    .option("platform", String, {
      enum: ["desktop", "android", "ios"],
      default: "desktop",
      desc: "the platform whose app id the key signs for (an appId may differ per platform)",
    })
    .option("target", String, nativeTargetOption)
    .exec(async function (app, platform, target) {
      await this.applicationScript.updateKeygen(app, platform as "desktop" | "android" | "ios", { target });
    }),
  publishUpdate: target({
    desc: "Build and sign an update release installed apps take (desktop, android or ios), or with --republish sign an earlier desktop release again",
  })
    .with(App)
    .option("platform", String, {
      enum: ["desktop", "android", "ios"],
      default: "desktop",
      desc: "desktop is this computer's OS and CPU; android and ios publish the web bundle",
    })
    .option("target", String, nativeTargetOption)
    .option("env", String, releaseEnvOption)
    .option("channel", String, {
      desc: "the manifest to publish to (default: the target's updates.channel, else --env)",
      nullable: true,
    })
    .option("upload", String, {
      desc: "s3://<bucket>/<prefix> the release goes to, its manifests last (credentials: S3_* or AWS_* env)",
      nullable: true,
    })
    .option("arch", String, {
      desc: "desktop: the CPU of the apps it updates, arm64 or x64 of this OS (default this computer's)",
      enum: ["arm64", "x64"] as const,
      nullable: true,
    })
    .option("sign", Boolean, {
      desc: `${signDesc}; a signed app takes only a release signed the same way`,
      default: false,
    })
    .option("notarize", Boolean, { desc: notarizeDesc, default: false })
    .option("revoke", String, {
      desc: "keyIds of updates.publicKeys this release starts revoking, comma-separated (update-keygen prints a key's); it is signed with a key listed after them",
      nullable: true,
    })
    .option("resetSequence", Boolean, {
      flag: "R",
      desc: "with --revoke, apps compare the release with their own build instead of the running release",
      default: false,
    })
    .option("write", Boolean, writeOption)
    .option("allowLocalRelease", Boolean, allowLocalOption("release"))
    .option("republish", String, {
      flag: "b",
      desc: "desktop: the bundle id of a release already published from this workspace, signed again as the channel's newest with no build and no patch (a rollback)",
      nullable: true,
    })
    .exec(
      async function (
        app,
        platform,
        target,
        env,
        channel,
        upload,
        arch,
        sign,
        notarize,
        revoke,
        resetSequence,
        write,
        allowLocalRelease,
        republish,
      ) {
        const revoked = revoke
          ?.split(",")
          .map((keyId) => keyId.trim())
          .filter(Boolean);
        await this.applicationScript.publishUpdate(app, platform as "desktop" | "android" | "ios", {
          target,
          env,
          ...(sign ? { sign } : {}),
          ...(notarize ? { notarize } : {}),
          ...(channel ? { channel } : {}),
          ...(upload ? { upload } : {}),
          ...(arch ? { arch } : {}),
          ...(revoked?.length ? { revoke: revoked } : {}),
          ...(resetSequence ? { resetSequence } : {}),
          ...(republish ? { republish } : {}),
          write,
          allowLocalRelease,
        });
      },
    ),
});

const databaseTargets = ({ public: target }: ApplicationBuilderContext) => ({
  dbup: target({ desc: "Start local database services for a database mode", readOnly: true })
    .with(Workspace)
    .option("mode", String, {
      desc: "database mode; left out, every mode the workspace's apps declare",
      enum: ["single", "multiple", "cluster"],
      nullable: true,
    })
    .exec(async function (workspace, mode) {
      await this.applicationScript.dbupDeclared(workspace, mode as DatabaseMode | null);
    }),
  dbExport: target({ desc: "Write every model table of an app to one NDJSON file each" })
    .with(App)
    .option("dir", String, { desc: "directory under the workspace to write", default: "local/transfer" })
    .exec(async function (app, dir) {
      await this.applicationScript.transferDatabase(app, "export", dir);
    }),
  dbImport: target({ desc: "Read files db-export wrote into an app's database, in the mode the shell names" })
    .with(App)
    .option("dir", String, { desc: "directory under the workspace to read", default: "local/transfer" })
    .exec(async function (app, dir) {
      await this.applicationScript.transferDatabase(app, "import", dir);
    }),
  dbdown: target({ desc: "Stop local database services", readOnly: true })
    .with(Workspace)
    .exec(async function (workspace) {
      await this.applicationScript.dbdown(workspace);
    }),
});

export class ApplicationCommand extends command("application", [ApplicationScript], (context) => ({
  ...workspaceTargets(context),
  ...migrationTargets(context),
  ...previewTargets(context),
  ...inspectTargets(context),
  ...buildAndTestTargets(context),
  ...nativeBuildTargets(context),
  ...startTargets(context),
  ...releaseTargets(context),
  ...packTargets(context),
  ...updateTargets(context),
  ...databaseTargets(context),
})) {}
