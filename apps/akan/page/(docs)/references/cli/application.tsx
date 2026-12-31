import { usePage } from "@apps/akan/client";
import {
  type CommandReferenceItem,
  CommandReferenceSlide,
  Divider,
  Docs,
  DocsToc,
  type ReferenceRow,
} from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";
import { Link } from "akanjs/ui";
import { Fragment } from "react";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "CLI 레퍼런스: Application | Akan.js" : "CLI Reference: Application | Akan.js";
    const description =
      lang === "ko"
        ? "앱 생성부터 출시까지 — 만들고, 띄우고, 검사하고, 빌드하고, 내보냅니다."
        : "Carry an app from creation to release: create, run, check, build and ship it.";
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

    const writeOption: ReferenceRow = {
      name: "--write",
      type: "Boolean",
      defaultValue: "true",
      desc: l.trans({
        en: "Run `akan sync` first so generated files are current.",
        ko: "먼저 `akan sync`를 실행해 생성 파일을 최신으로 맞춥니다.",
      }),
    };
    const targetOption: ReferenceRow = {
      name: "--target",
      type: "String",
      desc: l.trans({
        en: "A key of `native.targets` in `akan.config.ts`, or `all`. Asked for when there are several.",
        ko: "`akan.config.ts`의 `native.targets` 키 또는 `all`입니다. 타깃이 여럿이면 물어봅니다.",
      }),
    };
    const envDesc = l.trans({
      en: "Backend environment the app connects to.",
      ko: "앱이 연결할 백엔드 환경입니다.",
    });
    const debugEnvOption: ReferenceRow = {
      name: "--env",
      type: "String",
      defaultValue: "debug",
      enumOrFlag: "local | debug | develop | main",
      desc: envDesc,
    };
    const localEnvOption: ReferenceRow = {
      name: "--env",
      type: "String",
      defaultValue: "local",
      enumOrFlag: "local | debug | develop | main",
      desc: envDesc,
    };
    const releaseEnvOption: ReferenceRow = {
      name: "--env",
      type: "String",
      defaultValue: "main",
      enumOrFlag: "debug | develop | main | local",
      desc: envDesc,
    };
    const debugBuildOption: ReferenceRow = {
      name: "--debug",
      type: "Boolean",
      defaultValue: "false",
      desc: l.trans({
        en: "Make a debug build instead of a release one.",
        ko: "릴리스 대신 디버그 빌드를 만듭니다.",
      }),
    };
    const deviceOption: ReferenceRow = {
      name: "--device",
      type: "String",
      desc: l.trans({
        en: "The simulator, emulator or device to run on: its id or name, such as `iPhone 17` or `Pixel_10`. A paired iPhone's name makes a signed iPhone build. Left out, a booted iPhone simulator (else the newest one) or a connected Android device (else the first emulator, started) is used.",
        ko: "실행할 시뮬레이터, 에뮬레이터, 기기입니다. `iPhone 17`이나 `Pixel_10`처럼 id나 이름을 줍니다. 페어링한 iPhone 이름을 주면 서명한 iPhone 빌드를 만듭니다. 생략하면 켜져 있는 iPhone 시뮬레이터(없으면 가장 최신 것)나 연결된 Android 기기(없으면 첫 에뮬레이터를 띄워서)를 씁니다.",
      }),
    };
    const teamOption: ReferenceRow = {
      name: "--team",
      type: "String",
      enumOrFlag: "-T",
      desc: l.trans({
        en: "The Apple team id the signing is narrowed to, when the Mac holds profiles of several teams.",
        ko: "Mac에 여러 팀의 프로필이 있을 때 서명을 좁힐 Apple 팀 id입니다.",
      }),
    };
    const allowLocalReleaseOption: ReferenceRow = {
      name: "--allow-local-release",
      type: "Boolean",
      defaultValue: "false",
      enumOrFlag: "-l",
      desc: l.trans({
        en: "Allow a release built with `--env local`.",
        ko: "`--env local`로 만든 릴리스를 허용합니다.",
      }),
    };
    const publicEnvOption: ReferenceRow = {
      name: "--public-env",
      type: "String",
      enumOrFlag: "-u",
      desc: l.trans({
        en: "Inline exactly these `AKAN_PUBLIC_*` values: a JSON map, or a store build's `bundle.json` (`web.publicEnv`).",
        ko: "정확히 이 `AKAN_PUBLIC_*` 값만 넣습니다. JSON 맵이나 스토어 빌드의 `bundle.json`(`web.publicEnv`)입니다.",
      }),
    };
    const auditOption: ReferenceRow = {
      name: "--audit",
      type: "Boolean",
      defaultValue: "true",
      desc: l.trans({
        en: "Ask osv.dev about known vulnerabilities. `--no-audit` leaves it out once, `native.audit: false` always.",
        ko: "알려진 취약점을 osv.dev에 묻습니다. `--no-audit`은 한 번, `native.audit: false`는 항상 묻지 않습니다.",
      }),
    };
    const signOption: ReferenceRow = {
      name: "--sign",
      type: "Boolean",
      defaultValue: "false",
      desc: l.trans({
        en: "Sign a macOS or Windows release build with the identity `AKAN_NATIVE_MACOS_*` or `AKAN_NATIVE_WINDOWS_*` names. The env alone signs nothing, and `--sign` without an identity stops before the build.",
        ko: "`AKAN_NATIVE_MACOS_*`나 `AKAN_NATIVE_WINDOWS_*`가 가리키는 신원으로 macOS·Windows release 빌드에 서명합니다. 환경 변수만으로는 서명하지 않고, 신원 없이 `--sign`을 주면 빌드 전에 멈춥니다.",
      }),
    };
    const notarizeOption: ReferenceRow = {
      name: "--notarize",
      type: "Boolean",
      defaultValue: "false",
      desc: l.trans({
        en: "macOS: upload the signed app to Apple's notary service and staple the ticket. It takes `--sign` and the notary credentials (`AKAN_NATIVE_MACOS_NOTARY_*`).",
        ko: "macOS 전용입니다. 서명한 앱을 Apple 공증 서비스에 올리고 ticket을 staple합니다. `--sign`과 공증 자격 증명(`AKAN_NATIVE_MACOS_NOTARY_*`)이 필요합니다.",
      }),
    };
    const cloudSubspaceOption: ReferenceRow = {
      name: "--subspace",
      type: "String",
      desc: l.trans({
        en: "A subspace of the root `akan.config.ts`: the project its `workspaceId` names gets it. Left out, the project `AKAN_WORKSPACE_ID` names.",
        ko: "루트 `akan.config.ts`의 subspace입니다. 그 `workspaceId`가 가리키는 프로젝트로 보냅니다. 생략하면 `AKAN_WORKSPACE_ID`가 가리키는 프로젝트입니다.",
      }),
    };
    const cloudHostOption: ReferenceRow = {
      name: "--host",
      type: "String",
      desc: l.trans({
        en: "The cloud to send to. Left out, `cloud.host` of the root `akan.config.ts`, else Akan Cloud (`https://cloud.akanjs.com`).",
        ko: "보낼 클라우드입니다. 생략하면 루트 `akan.config.ts`의 `cloud.host`, 없으면 Akan Cloud(`https://cloud.akanjs.com`)입니다.",
      }),
    };
    const releaseModeOption: ReferenceRow = {
      name: "--release",
      type: "Boolean",
      defaultValue: "false",
      desc: l.trans({
        en: "Run a release build that carries its own production web build instead of loading the dev server.",
        ko: "개발 서버를 불러오는 대신 배포용 웹 빌드를 담은 릴리스 빌드를 실행합니다.",
      }),
    };
    const aliasNote = (alias: string): ReferenceRow => ({
      name: l.trans({ en: "alias", ko: "줄임 명령" }),
      desc: l.trans({ en: `\`akan ${alias}\` runs this command.`, ko: `\`akan ${alias}\`로도 실행합니다.` }),
    });
    const devServerNote: ReferenceRow = {
      name: l.trans({ en: "dev server", ko: "개발 서버" }),
      desc: l.trans({
        en: "Without `--release` the app loads its pages from `akan start <app>` through the dev gateway, so every save shows up; keep the dev server running, or the command stops and says so.",
        ko: "`--release` 없이 실행하면 앱이 dev gateway를 거쳐 `akan start <app>`에서 화면을 불러오므로 저장할 때마다 반영됩니다. 개발 서버를 켜 두세요. 꺼져 있으면 명령이 그렇게 알리고 멈춥니다.",
      }),
    };
    const serverSwitchNote: ReferenceRow = {
      name: "desktop.server",
      desc: l.trans({
        en: "Set `native.desktop.server: true`, or `desktop.server` in one target, and the desktop app carries the app's server: it starts beside the window on a loopback port and the pages call nothing else. `build-desktop`, `start-desktop --release` and `publish-update` read it. An installed app refuses an update that adds or drops the server, so switching it for a released app takes a reinstall.",
        ko: "`native.desktop.server: true`를 주거나 한 타깃에 `desktop.server`를 주면 데스크톱 앱이 앱의 서버를 싣습니다. 서버는 창과 함께 loopback 포트로 뜨고, 페이지는 그 서버만 부릅니다. `build-desktop`, `start-desktop --release`, `publish-update`가 이 값을 읽습니다. 설치된 앱은 서버를 더하거나 빼는 업데이트를 받지 않으므로, 이미 배포한 앱에서 켜거나 끄려면 다시 설치해야 합니다.",
      }),
    };
    const carriedServerNote: ReferenceRow = {
      name: l.trans({ en: "carried server", ko: "내장 서버" }),
      desc: (
        <>
          <div>
            {l.trans({
              en: "An API-only server on the app's own Bun, bound to 127.0.0.1. Any program on the computer can call it, so guard its endpoints as a network server's. The app needs `single` in `database.modes`, and the data stays in the app data folder's `server/`.",
              ko: "앱에 든 Bun으로 API만 서빙하는 서버이며 127.0.0.1에 바인딩합니다. 이 컴퓨터의 어떤 프로그램이든 부를 수 있으므로 엔드포인트는 네트워크 서버처럼 가드합니다. 앱의 `database.modes`에 `single`이 있어야 하고, 데이터는 앱 데이터 폴더의 `server/`에 둡니다.",
            })}
          </div>
          <div className="mt-2">
            {l.trans({
              en: "It carries `private/` (each lib's too), the `--env`'s `env.server.<env>.ts` and the libs' server env defaults in plain text, so keep secrets and license files out of them.",
              ko: "`private/`(lib의 것도), `--env`의 `env.server.<env>.ts`, lib의 서버 env 기본값이 평문으로 실리므로 비밀과 라이선스 파일은 두지 마세요.",
            })}
          </div>
          <div className="mt-2">
            {l.trans({
              en: "It has no `public/` and runs in its data folder: read runtime files from `AKAN_APP_DIR`, never `process.cwd()`. It runs none of the image's `docker` steps; a package that builds itself at install goes in `trustedDependencies`.",
              ko: "`public/`이 없고 데이터 폴더에서 돌므로, 실행 중에 읽는 파일은 `process.cwd()`가 아니라 `AKAN_APP_DIR` 기준으로 읽습니다. 이미지의 `docker` 단계는 실행하지 않으며, 설치하면서 스스로 빌드하는 패키지는 `trustedDependencies`에 적습니다.",
            })}
          </div>
        </>
      ),
    };
    const binNote: ReferenceRow = {
      name: "bin",
      desc: l.trans({
        en: "An executable `bin` names in `akan.config.ts` is fetched for this computer and carried in every desktop app, whether or not it carries a server: it is first on the app's PATH, so the carried server's `spawn(\"ffmpeg\")` runs it, and a native plugin finds it in `ctx.binDir`.",
        ko: '`akan.config.ts`의 `bin`에 적은 실행 파일은 이 컴퓨터용으로 받아 서버를 싣는지와 상관없이 모든 데스크톱 앱에 들어갑니다. 앱의 PATH 맨 앞에 있으므로 내장 서버의 `spawn("ffmpeg")`가 그 파일을 실행하고, 네이티브 플러그인은 `ctx.binDir`에서 찾습니다.',
      }),
    };
    const oneTargetNote: ReferenceRow = {
      name: l.trans({ en: "one target", ko: "타깃 하나" }),
      desc: l.trans({
        en: "Runs one native target at a time; with several, pass `--target <name>`.",
        ko: "네이티브 타깃을 한 번에 하나만 실행합니다. 여럿이면 `--target <name>`을 줍니다.",
      }),
    };
    const outputNote = (platform: string): ReferenceRow => ({
      name: l.trans({ en: "output", ko: "결과물" }),
      desc: l.trans({
        en: `Written under \`dist/native/<app>/<target>/build/${platform}\`; the command prints each file's path. A release build adds a \`symbols\` folder to keep for reading its crash reports.`,
        ko: `\`dist/native/<app>/<target>/build/${platform}\` 아래에 만들어지며, 명령이 파일마다 경로를 출력합니다. 릴리스 빌드는 크래시 리포트를 읽을 때 쓸 \`symbols\` 폴더도 만듭니다.`,
      }),
    });
    const devOutputNote = (platform: string): ReferenceRow => ({
      name: l.trans({ en: "output", ko: "결과물" }),
      desc: l.trans({
        en: `A dev build goes under \`dist/native/<app>/<target>/dev/${platform}\`; a \`--release\` run under \`…/build/${platform}\`.`,
        ko: `개발 빌드는 \`dist/native/<app>/<target>/dev/${platform}\`, \`--release\` 실행은 \`…/build/${platform}\` 아래에 만들어집니다.`,
      }),
    });
    const androidSigningNote: ReferenceRow = {
      name: l.trans({ en: "signing", ko: "서명" }),
      desc: l.trans({
        en: "Signed with the upload key the environment names: `MYAPP_RELEASE_STORE_FILE`, `MYAPP_RELEASE_STORE_PASSWORD` and `MYAPP_RELEASE_KEY_ALIAS`, plus `MYAPP_RELEASE_KEY_PASSWORD` when the key has its own. A missing one stops the command before it builds.",
        ko: "환경 변수가 가리키는 업로드 키로 서명합니다. `MYAPP_RELEASE_STORE_FILE`, `MYAPP_RELEASE_STORE_PASSWORD`, `MYAPP_RELEASE_KEY_ALIAS`, 키에 비밀번호가 따로 있으면 `MYAPP_RELEASE_KEY_PASSWORD`도 둡니다. 하나라도 없으면 빌드 전에 멈춥니다.",
      }),
    };

    const catalogue = [
      {
        label: l.trans({ en: "Manage Apps", ko: "앱 관리" }),
        items: [
          {
            name: "create-application",
            href: "#create-application",
            desc: l.trans({
              en: "Create a new app under `apps/` from the template.",
              ko: "템플릿으로 `apps/` 아래에 새 앱을 만듭니다.",
            }),
          },
          {
            name: "remove-application",
            href: "#remove-application",
            desc: l.trans({
              en: "Delete an app's folder from the workspace.",
              ko: "워크스페이스에서 앱 폴더를 지웁니다.",
            }),
          },
          {
            name: "sync",
            href: "#sync",
            desc: l.trans({
              en: "Regenerate the generated files of an app or library.",
              ko: "앱이나 라이브러리의 생성 파일을 다시 만듭니다.",
            }),
          },
          {
            name: "plan-slice",
            href: "#plan-slice",
            desc: l.trans({
              en: "List the files an app needs to move into a workspace of its own.",
              ko: "앱을 별도 워크스페이스로 옮길 때 필요한 파일을 나열합니다.",
            }),
          },
        ],
      },
      {
        label: l.trans({ en: "Local Development", ko: "로컬 개발" }),
        items: [
          {
            name: "start",
            href: "#start",
            desc: l.trans({
              en: "Run the dev server for one or more apps.",
              ko: "앱 하나 또는 여럿을 개발 서버로 띄웁니다.",
            }),
          },
          {
            name: "dbup",
            href: "#dbup",
            desc: l.trans({ en: "Start the local database containers.", ko: "로컬 데이터베이스 컨테이너를 띄웁니다." }),
          },
          {
            name: "dbdown",
            href: "#dbdown",
            desc: l.trans({ en: "Stop the local database containers.", ko: "로컬 데이터베이스 컨테이너를 내립니다." }),
          },
          {
            name: ["db-export", "db-import"],
            href: ["#db-export", "#db-import"],
            desc: l.trans({
              en: "Copy an app's data out of one database mode and into another.",
              ko: "앱의 데이터를 한 데이터베이스 모드에서 꺼내 다른 모드로 옮깁니다.",
            }),
          },
          {
            name: "script",
            href: "#script",
            desc: l.trans({
              en: "Run a file from the app's `script/` folder.",
              ko: "앱의 `script/` 폴더에 있는 파일을 실행합니다.",
            }),
          },
          {
            name: ["migrate", "create-migration"],
            href: ["#migrate", "#create-migration"],
            desc: l.trans({
              en: "Create, plan, apply and roll back the app's data migrations.",
              ko: "앱의 데이터 마이그레이션을 만들고, 계획하고, 적용하고, 되돌립니다.",
            }),
          },
          {
            name: "console",
            href: "#console",
            desc: l.trans({ en: "Open an interactive server console.", ko: "대화형 서버 콘솔을 엽니다." }),
          },
          {
            name: "logs",
            href: "#logs",
            desc: l.trans({
              en: "Follow a running app's logs, filtered.",
              ko: "실행 중인 앱의 로그를 필터로 걸러 봅니다.",
            }),
          },
          {
            name: "preview",
            href: "#preview",
            desc: l.trans({
              en: "Open pages in a headless browser and print what broke.",
              ko: "페이지를 헤드리스 브라우저로 열어 무엇이 깨졌는지 출력합니다.",
            }),
          },
          {
            name: "studio",
            href: "#studio",
            desc: l.trans({
              en: "Print the Akan Studio URL of a running dev server.",
              ko: "실행 중인 개발 서버의 Akan Studio URL을 출력합니다.",
            }),
          },
        ],
      },
      {
        label: l.trans({ en: "Check and Build", ko: "검사와 빌드" }),
        items: [
          {
            name: "typecheck",
            href: "#typecheck",
            desc: l.trans({
              en: "Typecheck an app or a library, its tests included.",
              ko: "앱이나 라이브러리의 타입을 테스트까지 포함해 검사합니다.",
            }),
          },
          {
            name: "test",
            href: "#test",
            desc: l.trans({
              en: "Run the tests of an app, library or package.",
              ko: "앱, 라이브러리, 패키지의 테스트를 실행합니다.",
            }),
          },
          {
            name: "build",
            href: "#build",
            desc: l.trans({
              en: "Build the app for production into `dist/apps/<app>`.",
              ko: "배포용 빌드를 `dist/apps/<app>`에 만듭니다.",
            }),
          },
          {
            name: "secret-env",
            href: "#secret-env",
            desc: l.trans({
              en: "List the secret variables a built server reads, or write them for its deployment.",
              ko: "빌드된 서버가 읽는 비밀 환경변수를 나열하거나, 배포에 넣을 파일로 씁니다.",
            }),
          },
          {
            name: ["locale-status", "export-locale"],
            href: ["#locale-status", "#export-locale"],
            desc: l.trans({
              en: "Count the texts each language has, and write the ones it lacks to be translated.",
              ko: "언어마다 문구가 몇 개 있는지 세고, 없는 문구를 번역하도록 써 줍니다.",
            }),
          },
        ],
      },
      {
        label: l.trans({ en: "Native", ko: "네이티브" }),
        items: [
          {
            name: ["start-ios", "start-android"],
            href: ["#start-ios", "#start-android"],
            desc: l.trans({
              en: "Run the app on a simulator, an emulator or a connected device.",
              ko: "시뮬레이터, 에뮬레이터, 연결된 기기에서 앱을 실행합니다.",
            }),
          },
          {
            name: "start-desktop",
            href: "#start-desktop",
            desc: l.trans({
              en: "Run the app as a desktop app on this computer.",
              ko: "이 컴퓨터에서 앱을 데스크톱 앱으로 실행합니다.",
            }),
          },
          {
            name: ["build-ios", "build-android", "build-desktop"],
            href: ["#build-ios", "#build-android", "#build-desktop"],
            desc: l.trans({
              en: "Build the native app on the native runtime.",
              ko: "네이티브 런타임으로 네이티브 앱을 빌드합니다.",
            }),
          },
          {
            name: ["release-ios", "release-android"],
            href: ["#release-ios", "#release-android"],
            desc: l.trans({
              en: "Build the app for an App Store or Play Store release.",
              ko: "App Store나 Play Store 출시용으로 앱을 빌드합니다.",
            }),
          },
          {
            name: ["update-keygen", "publish-update", "pack-update", "push-update", "register-binary"],
            href: ["#update-keygen", "#publish-update", "#pack-update", "#push-update", "#register-binary"],
            desc: l.trans({
              en: "Sign and publish releases installed apps update themselves to, or pack a phone update for a signer elsewhere.",
              ko: "설치된 앱이 스스로 업데이트할 릴리스를 서명해 게시하거나, 다른 곳에서 서명할 폰 업데이트를 묶습니다.",
            }),
          },
        ],
      },
    ];

    const aliasRows = [
      { alias: "akan b", command: "akan build" },
      { alias: "akan t", command: "akan typecheck" },
      { alias: "akan s", command: "akan start" },
      { alias: "akan bi", command: "akan build-ios" },
      { alias: "akan ba", command: "akan build-android" },
      { alias: "akan bd", command: "akan build-desktop" },
      { alias: "akan si", command: "akan start-ios" },
      { alias: "akan sa", command: "akan start-android" },
      { alias: "akan sd", command: "akan start-desktop" },
    ];

    const commands: CommandReferenceItem[] = [
      {
        name: "create-application",
        signature: "akan create-application <appName> [--start <boolean>]",
        desc: l.trans({
          en: "Create `apps/<appName>` from the app template, then sync it. With `--start` it also boots the dev server.",
          ko: "앱 템플릿으로 `apps/<appName>`을 만들고 sync까지 실행합니다. `--start`를 주면 개발 서버도 바로 띄웁니다.",
        }),
        args: [
          {
            name: "appName",
            type: "String",
            required: "yes",
            desc: l.trans({
              en: "App name in letters, digits and hyphens. It is lowercased, and spaces become hyphens.",
              ko: "영문자, 숫자, 하이픈으로 된 앱 이름입니다. 소문자로 바뀌고 공백은 하이픈이 됩니다.",
            }),
          },
        ],
        options: [
          {
            name: "--start",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({
              en: "Start the dev server and open the browser once the app is created.",
              ko: "앱을 만든 직후 개발 서버를 띄우고 브라우저를 엽니다.",
            }),
          },
        ],
        notes: [
          {
            name: l.trans({ en: "own module", ko: "앱의 모듈" }),
            desc: l.trans({
              en: "The app's own service module drops the hyphens: `my-blog` gets `lib/_myBlog/`.",
              ko: "앱 자신의 서비스 모듈 이름에서는 하이픈이 빠집니다. `my-blog`이면 `lib/_myBlog/`입니다.",
            }),
          },
          {
            name: l.trans({ en: "refused names", ko: "거절하는 이름" }),
            desc: l.trans({
              en: "A reserved word, a folder name such as `page` or `local`, or the name of a library or package here.",
              ko: "예약어, `page`나 `local` 같은 폴더 이름, 이 워크스페이스의 라이브러리나 패키지 이름은 거절합니다.",
            }),
          },
          {
            name: l.trans({ en: "existing app", ko: "이미 있는 앱" }),
            desc: l.trans({
              en: "Refused when `apps/<appName>` holds any file; its env files are in no commit to come back from.",
              ko: "`apps/<appName>`에 파일이 있으면 거절합니다. env 파일은 커밋에 없어 되돌릴 수 없기 때문입니다.",
            }),
          },
        ],
        examples: `akan create-application blog
akan create-application blog --start true`,
      },
      {
        name: "remove-application",
        signature: "akan remove-application <app>",
        desc: l.trans({
          en: "Delete the `apps/<app>` folder, so the app drops out of sync, builds and deployment. Commit first if you may want it back.",
          ko: "`apps/<app>` 폴더를 지워 앱을 sync, 빌드, 배포에서 뺍니다. 되살릴 수도 있다면 먼저 커밋해 둡니다.",
        }),
        examples: "akan remove-application blog",
      },
      {
        name: "sync",
        signature: "akan sync <app|lib>",
        desc: l.trans({
          en: "Rescan an app or library and rewrite its generated files. Run it after adding, renaming or deleting a file, or after changing its imports.",
          ko: "앱이나 라이브러리를 다시 스캔해 생성 파일을 새로 씁니다. 파일을 추가·이름 변경·삭제했거나 import를 바꾼 뒤에 실행합니다.",
        }),
        notes: [
          {
            name: l.trans({ en: "generated files", ko: "생성 파일" }),
            desc: l.trans({
              en: "Barrels like `index.ts`, `cnst.ts` and `st.ts`, `akan.<app|lib>.json`, and the scoped `AGENTS.md`.",
              ko: "`index.ts`, `cnst.ts`, `st.ts` 같은 배럴 파일, `akan.<app|lib>.json`, 범위별 `AGENTS.md`입니다.",
            }),
          },
          {
            name: l.trans({ en: "dependencies", ko: "의존성" }),
            desc: l.trans({
              en: "Each package the code imports is written into its own `package.json`, at the root's version.",
              ko: "코드가 import하는 패키지를 루트와 같은 버전으로 자기 `package.json`에 적습니다.",
            }),
          },
          {
            name: l.trans({ en: "ignored by git", ko: "git이 무시하는 소스" }),
            desc: l.trans({
              en: "Warns about a module, page or component git ignores, with the pattern and the line that brings it back.",
              ko: "git이 무시하는 모듈, 페이지, 컴포넌트를 경고하고, 걸린 패턴과 되돌리는 줄을 알려 줍니다.",
            }),
          },
          {
            name: l.trans({ en: "apps only", ko: "앱에서만" }),
            desc: l.trans({
              en: "Also links lib assets into `public/libs` and, with `syncPageLibs`, lib routes into `page/(libs)`.",
              ko: "lib 에셋을 `public/libs`에 연결하고, `syncPageLibs`를 켰다면 lib 라우트도 `page/(libs)`에 연결합니다.",
            }),
          },
          {
            name: l.trans({ en: "run for you", ko: "자동 실행" }),
            desc: l.trans({
              en: "`start`, `build`, `typecheck` and `test` run it first through `--write`.",
              ko: "`start`, `build`, `typecheck`, `test`는 `--write`로 이 작업을 먼저 실행합니다.",
            }),
          },
        ],
        examples: `akan sync myapp
akan sync util`,
      },
      {
        name: "plan-slice",
        signature: "akan plan-slice <app> [--format <text|json>]",
        desc: l.trans({
          en: "Print the exact files an app needs to live in a workspace of its own. It only prints the plan and writes nothing.",
          ko: "앱이 독립된 워크스페이스로 옮겨 갈 때 필요한 파일을 정확히 출력합니다. 계획만 보여 주고 아무것도 쓰지 않습니다.",
        }),
        options: [
          {
            name: "--format",
            type: "String",
            defaultValue: "text",
            enumOrFlag: "text | json",
            desc: l.trans({ en: "Output format.", ko: "출력 형식입니다." }),
          },
        ],
        notes: [
          {
            name: l.trans({ en: "contents", ko: "담기는 것" }),
            desc: l.trans({
              en: "The app, every lib it reaches, the workspace shell around them, and a root `package.json`.",
              ko: "앱, 앱이 닿는 모든 lib, 이를 감싸는 워크스페이스 뼈대, 루트 `package.json`입니다.",
            }),
          },
          {
            name: l.trans({ en: "file source", ko: "파일 출처" }),
            desc: l.trans({
              en: "Files come from git, so gitignored files such as env values are left out.",
              ko: "파일 목록을 git에서 가져오므로 env 값처럼 gitignore된 파일은 빠집니다.",
            }),
          },
          {
            name: l.trans({ en: "root manifest", ko: "루트 매니페스트" }),
            desc: l.trans({
              en: "Keeps only the packages the slice imports, at the workspace's own version specs.",
              ko: "슬라이스가 import하는 패키지만 워크스페이스의 버전 그대로 남깁니다.",
            }),
          },
          {
            name: l.trans({ en: "warnings", ko: "경고" }),
            desc: l.trans({
              en: "Untracked files under the app or its libs are listed, because git would not carry them.",
              ko: "앱이나 lib 아래의 추적되지 않는 파일은 git이 옮기지 않으므로 경고로 나열합니다.",
            }),
          },
        ],
        examples: `akan plan-slice myapp
akan plan-slice myapp --format json`,
      },
      {
        name: "start",
        signature:
          "akan start [apps...] [--plain <boolean>] [--kill <boolean>] [--concurrency <number>] [--dbup <boolean>] [--open <boolean>] [--share <boolean>] [--write <boolean>]",
        desc: l.trans({
          en: "Run the dev server, SSR frontend and backend together. Name apps space- or comma-separated, pass `all`, or leave them out to tick them in a checklist. Several apps share one session.",
          ko: "SSR 프론트엔드와 백엔드를 함께 띄우는 개발 서버입니다. 앱은 공백이나 쉼표로 나열하거나 `all`을 주고, 생략하면 체크 목록에서 고릅니다. 여러 앱도 한 세션에서 함께 돌아갑니다.",
        }),
        options: [
          {
            name: "--plain",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({
              en: "Print prefixed, interleaved lines instead of the full-screen view.",
              ko: "전체 화면 뷰 대신 앱 이름이 붙은 줄을 섞어 출력합니다.",
            }),
          },
          {
            name: "--kill",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({
              en: "Free the dev ports and the port the app runs on first. A holder that is not an akan process is reported and left alone.",
              ko: "개발 포트와 앱이 떠 있는 포트를 먼저 비웁니다. akan 프로세스가 아닌 점유자는 알리기만 하고 그대로 둡니다.",
            }),
          },
          {
            name: "--concurrency",
            type: "Number",
            desc: l.trans({
              en: "Apps booted at a time. Unset: the lower of half the memory ÷ 1.8GB and cores ÷ 4.",
              ko: "동시에 부팅할 앱 수입니다. 비우면 (메모리 절반 ÷ 1.8GB)와 (코어 수 ÷ 4) 중 작은 값입니다.",
            }),
          },
          {
            name: "--dbup",
            type: "Boolean",
            defaultValue: "true",
            desc: l.trans({
              en: "Start the local services of the mode each app runs in first. On exit it stops only what it started.",
              ko: "앱마다 실행할 모드의 로컬 서비스를 먼저 띄웁니다. 끝날 때는 자기가 띄운 것만 내립니다.",
            }),
          },
          {
            name: "--open",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({ en: "Open the app in the browser.", ko: "브라우저로 앱을 엽니다." }),
          },
          {
            name: "--share",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({
              en: "Also publish each app on a public URL through an akan tunnel. `s` in the view copies it.",
              ko: "akan 터널로 각 앱을 공개 URL에도 올립니다. 뷰에서 `s`를 누르면 복사됩니다.",
            }),
          },
          writeOption,
        ],
        notes: [
          aliasNote("s"),
          {
            name: l.trans({ en: "port in use", ko: "이미 쓰는 포트" }),
            desc: l.trans({
              en: "Starts nothing and names the holder: exit code 4 when this app already runs, on this port or another, 2 for anything else.",
              ko: "아무것도 띄우지 않고 누가 쓰는지 알려 줍니다. 종료 코드는 이 앱이 이 포트든 다른 포트든 이미 떠 있으면 4, 그 밖에는 2입니다.",
            }),
          },
          {
            name: l.trans({ en: "plain output", ko: "자동 전환" }),
            desc: l.trans({
              en: "A pipe, a redirect or a terminal with no size switches to `--plain` on its own.",
              ko: "파이프, 리다이렉트, 크기를 알 수 없는 터미널에서는 저절로 `--plain`이 됩니다.",
            }),
          },
          {
            name: l.trans({ en: "dev port", ko: "개발 포트" }),
            desc: l.trans({
              en: "8282 plus the app's place in the alphabet. `AKAN_DEV_PORT` sets it for one app; several apps count up from it.",
              ko: "8282에 앱 이름순 순서를 더한 값입니다. `AKAN_DEV_PORT`로 정하며, 여러 앱을 띄우면 그 값부터 하나씩 올라갑니다.",
            }),
          },
          {
            name: l.trans({ en: "session log", ko: "세션 로그" }),
            desc: l.trans({
              en: "Each app writes `local/apps/<app>/runtime/dev.log`, except one app under `--plain`.",
              ko: "앱마다 `local/apps/<app>/runtime/dev.log`에 기록합니다. 앱 하나를 `--plain`으로 띄울 때만 빠집니다.",
            }),
          },
          {
            name: l.trans({ en: "cluster tunnel", ko: "클러스터 터널" }),
            desc: l.trans({
              en: "Outside `local`, Redis goes over SSH: set `SSH_TUNNEL_PRIVATE_KEY_PATH` or `SSH_TUNNEL_PASSWORD`, and install `ssh2`.",
              ko: "`local` 환경이 아니면 Redis에 SSH로 접속합니다. `SSH_TUNNEL_PRIVATE_KEY_PATH`나 `SSH_TUNNEL_PASSWORD`, 그리고 `ssh2` 패키지가 필요합니다.",
            }),
          },
          {
            name: l.trans({ en: "memory budget", ko: "메모리 예산" }),
            desc: l.trans({
              en: "`AKAN_MEMORY_LIMIT` lowers the memory `--concurrency` is derived from.",
              ko: "`AKAN_MEMORY_LIMIT`을 주면 `--concurrency` 계산에 쓰는 메모리가 줄어듭니다.",
            }),
          },
          {
            name: l.trans({ en: "Akan Studio", ko: "Akan Studio" }),
            desc: l.trans({
              en: "`/_akan/studio` on the dev URL draws the ERD, request paths, Change Map and framework map, linked to source, and the running server's DI graph and jobs. It answers localhost, IP addresses and the app's own hosts only, and `--share` hides it.",
              ko: "개발 URL의 `/_akan/studio`가 ERD, 요청 경로, Change Map, 프레임워크 지도를 소스 링크와 함께 그리고, 실행 중인 서버의 DI 그래프와 job도 그립니다. localhost, IP 주소, 앱 자신의 호스트에만 응답하며 `--share`로는 열리지 않습니다.",
            }),
          },
        ],
        examples: `akan start myapp
akan start myapp,admin --concurrency 2
akan start all --kill true --plain true
akan start myapp --share true`,
      },
      {
        name: "dbup",
        signature: "akan dbup [--mode <mode>]",
        desc: l.trans({
          en: "Start the local database services with Docker Compose: Redis for `multiple`, Redis and Postgres 18 for `cluster`. `akan start` already runs it unless `--dbup false`.",
          ko: "Docker Compose로 로컬 데이터베이스 서비스를 띄웁니다. `multiple`에는 Redis를, `cluster`에는 Redis와 Postgres 18을 띄웁니다. `akan start`는 `--dbup false`가 아니면 이 작업을 알아서 합니다.",
        }),
        options: [
          {
            name: "--mode",
            type: "String",
            enumOrFlag: "single | multiple | cluster",
            desc: l.trans({
              en: "Start one mode's services; `single` needs none. Left out, every mode the workspace's apps declare.",
              ko: "한 모드의 서비스만 띄웁니다. `single`에는 필요한 서비스가 없습니다. 빼면 워크스페이스의 앱들이 선언한 모든 모드를 띄웁니다.",
            }),
          },
        ],
        notes: [
          {
            name: "Docker",
            desc: l.trans({
              en: "Needs a running Docker daemon. Services already running are left as they are.",
              ko: "Docker 데몬이 실행 중이어야 합니다. 이미 떠 있는 서비스는 그대로 둡니다.",
            }),
          },
          {
            name: l.trans({ en: "compose file", ko: "compose 파일" }),
            desc: l.trans({
              en: "`local/docker-compose.yaml` is written on first use and then left to you.",
              ko: "`local/docker-compose.yaml`은 처음 실행할 때 만들어지고, 그 뒤로는 직접 관리합니다.",
            }),
          },
          {
            name: l.trans({ en: "missing service", ko: "빠진 서비스" }),
            desc: l.trans({
              en: "An older compose file may lack one. Add it, or move the file aside to get the current template.",
              ko: "예전 compose 파일에는 서비스가 빠져 있을 수 있습니다. 직접 더하거나, 파일을 치워 두면 현재 템플릿으로 새로 만듭니다.",
            }),
          },
        ],
        examples: `akan dbup
akan dbup --mode multiple
akan dbup --mode cluster`,
      },
      {
        name: "dbdown",
        signature: "akan dbdown",
        desc: l.trans({
          en: "Stop the local database with `docker compose down` in `local/`. Every service of that compose project stops, whichever app started it.",
          ko: "`local/`에서 `docker compose down`을 실행해 로컬 데이터베이스를 내립니다. 어느 앱이 띄웠든 그 compose 프로젝트의 서비스가 모두 멈춥니다.",
        }),
        examples: "akan dbdown",
      },
      {
        name: "db-export",
        signature: "akan db-export <app> [--dir <dir>]",
        desc: l.trans({
          en: "Write every model table of the app, and its migration record, to one NDJSON file each, from the database of the mode the shell names. Pair it with `db-import` to move data between modes, such as `single` to `cluster`.",
          ko: "셸이 가리키는 모드의 데이터베이스에서 앱의 model 테이블과 마이그레이션 기록을 각각 NDJSON 파일 하나로 씁니다. `db-import`와 짝지어 `single`에서 `cluster`처럼 모드 사이에 데이터를 옮깁니다.",
        }),
        options: [
          {
            name: "--dir",
            type: "String",
            defaultValue: "local/transfer",
            desc: l.trans({
              en: "Folder to write the files into, relative to the workspace root.",
              ko: "파일을 쓸 폴더로, 워크스페이스 루트 기준입니다.",
            }),
          },
        ],
        notes: [
          {
            name: l.trans({ en: "mode", ko: "모드" }),
            desc: l.trans({
              en: "The shell's `AKAN_DATABASE_MODE`, or the app's first declared mode.",
              ko: "셸의 `AKAN_DATABASE_MODE`, 없으면 앱이 처음으로 선언한 모드입니다.",
            }),
          },
          {
            name: l.trans({ en: "deployed data", ko: "배포된 데이터" }),
            desc: l.trans({
              en: "From a deployed `single` app, unpack an `ops snapshot`. A copy of its `.db` file lacks the newest rows.",
              ko: "배포된 `single` 앱에서는 `ops snapshot`을 떠서 풉니다. `.db` 파일만 복사하면 가장 최근의 행이 빠집니다.",
            }),
          },
          {
            name: l.trans({ en: "no traffic", ko: "요청 없음" }),
            desc: l.trans({
              en: "Boots the app without listening and without running cron or init jobs.",
              ko: "요청을 받지 않고 cron과 init 작업도 돌리지 않는 채로 앱을 띄웁니다.",
            }),
          },
        ],
        examples: `akan db-export myapp

# On the server of a deployed app
bun main.js ops snapshot --id move --allow-plaintext

# Here, with sqlite/snapshots/move copied from the server
gunzip move/myapp-main.db.gz
SQLITE_DATABASE_PATH=$PWD/move/myapp-main.db \\
  akan db-export myapp --dir local/transfer/main`,
      },
      {
        name: "db-import",
        signature: "akan db-import <app> [--dir <dir>]",
        desc: l.trans({
          en: "Read the files `db-export` wrote into the database of the mode the shell names. The app must declare that mode.",
          ko: "`db-export`가 쓴 파일을 셸이 가리키는 모드의 데이터베이스로 읽어 들입니다. 앱이 그 모드를 선언해야 합니다.",
        }),
        options: [
          {
            name: "--dir",
            type: "String",
            defaultValue: "local/transfer",
            desc: l.trans({
              en: "Folder to read the files from, relative to the workspace root.",
              ko: "파일을 읽을 폴더로, 워크스페이스 루트 기준입니다.",
            }),
          },
        ],
        notes: [
          {
            name: l.trans({ en: "rows", ko: "행" }),
            desc: l.trans({
              en: "Rows move as stored, removed ones included. An existing id is replaced, so a rerun is safe.",
              ko: "행은 저장된 그대로, 삭제된 행까지 옮겨집니다. 이미 있는 id는 덮어쓰므로 다시 실행해도 됩니다.",
            }),
          },
          {
            name: l.trans({ en: "text search", ko: "텍스트 검색" }),
            desc: l.trans({
              en: "The search index is rebuilt after the import.",
              ko: "가져오기가 끝나면 검색 인덱스를 다시 만듭니다.",
            }),
          },
          {
            name: l.trans({ en: "migrations", ko: "마이그레이션" }),
            desc: l.trans({
              en: "The migration record moves too, so an applied migration stays applied.",
              ko: "마이그레이션 기록도 옮기므로, 적용된 마이그레이션은 적용된 채로 남습니다.",
            }),
          },
          {
            name: l.trans({ en: "not moved", ko: "옮기지 않는 것" }),
            desc: l.trans({
              en: "Sessions and queued jobs stay behind, so users sign in again. Copy uploads in `local/` yourself.",
              ko: "세션과 대기 중인 작업은 옮기지 않으므로 사용자는 다시 로그인합니다. `local/`의 업로드 파일은 직접 복사합니다.",
            }),
          },
          {
            name: l.trans({ en: "no traffic", ko: "요청 없음" }),
            desc: l.trans({
              en: "Boots the app without listening and without running cron or init jobs.",
              ko: "요청을 받지 않고 cron과 init 작업도 돌리지 않는 채로 앱을 띄웁니다.",
            }),
          },
        ],
        examples: `akan db-import myapp
AKAN_DATABASE_MODE=cluster \\
  POSTGRES_URL=postgres://app:secret@db.example.com:5432/app \\
  REDIS_URI=redis://redis.example.com:6379 \\
  akan db-import myapp`,
      },
      {
        name: "script",
        signature: "akan script <app> [filename]",
        desc: l.trans({
          en: "Sync the app, then run `apps/<app>/script/<filename>.ts` with Bun. Leave the filename out to pick one from a list.",
          ko: "앱을 sync한 뒤 `apps/<app>/script/<filename>.ts`를 Bun으로 실행합니다. 파일 이름을 빼면 목록에서 고릅니다.",
        }),
        args: [
          {
            name: "filename",
            type: "String",
            required: "no",
            desc: l.trans({
              en: "A file directly in `script/`; the `.ts` suffix is optional. Subfolder paths are refused.",
              ko: "`script/` 바로 아래 파일입니다. `.ts`는 붙여도 되고 빼도 됩니다. 하위 폴더 경로는 거부됩니다.",
            }),
          },
        ],
        examples: `akan script myapp
akan script myapp seed.ts`,
      },
      {
        name: "migrate",
        signature:
          "akan migrate <app> [action] [target] [--param <name>=<value>]... [--expect <planHash>] [--items <n>] [--actor <name>] [--json <boolean>]",
        desc: l.trans({
          en: "Sync the app, then run one action on the migrations in `apps/<app>/script/migration/`: `list`, `check`, `indexes` and `prune-indexes` open the database alone, and the others boot the server without a port or schedules. Inside a built container, `bun main.js ops migrate` takes the same actions and options. See the Data Migrations cheatsheet.",
          ko: "앱을 sync한 뒤 `apps/<app>/script/migration/`의 마이그레이션에 동작 하나를 실행합니다. `list`, `check`, `indexes`, `prune-indexes`는 데이터베이스만 열고, 나머지는 포트와 스케줄 없이 서버를 띄웁니다. 빌드된 컨테이너 안에서는 `bun main.js ops migrate`가 같은 동작과 옵션을 받습니다. 데이터 마이그레이션 치트시트를 보세요.",
        }),
        args: [
          {
            name: "action",
            type: "String",
            required: "no",
            defaultValue: "list",
            enumOrFlag: "list | plan | apply | verify | rollback | check | indexes | prune-indexes",
            desc: l.trans({
              en: "What to do; `plan`, `apply`, `verify` and `rollback` take a target. `check` counts the rows with no value in a required field. `indexes` lists the indexes an earlier release built that this one no longer declares, which a boot keeps; `prune-indexes` drops them.",
              ko: "할 일입니다. `plan`, `apply`, `verify`, `rollback`은 대상을 받습니다. `check`는 필수 필드에 값이 없는 행을 셉니다. `indexes`는 이전 릴리스가 만들었지만 이번 릴리스가 더는 선언하지 않아 부팅이 남겨 둔 인덱스를 보여 주고, `prune-indexes`는 그 인덱스를 삭제합니다.",
            }),
          },
          {
            name: "target",
            type: "String",
            required: "no",
            desc: l.trans({
              en: "A migration id such as `202610211000_orderToppings`; `rollback` also takes an apply's run id.",
              ko: "`202610211000_orderToppings` 같은 마이그레이션 id입니다. `rollback`은 apply의 run id도 받습니다.",
            }),
          },
        ],
        options: [
          {
            name: "--param",
            type: "String",
            desc: l.trans({
              en: "A param the migration declares, as `name=value`; repeat the option for each.",
              ko: "마이그레이션이 선언한 파라미터를 `name=value`로 넘깁니다. 파라미터마다 옵션을 반복합니다.",
            }),
          },
          {
            name: "--expect",
            type: "String",
            desc: l.trans({
              en: "The `planHash` a reviewed plan printed; `apply` stops if the plan changed since.",
              ko: "검토한 plan이 출력한 `planHash`입니다. 그 뒤로 계획이 바뀌었으면 `apply`가 멈춥니다.",
            }),
          },
          {
            name: "--items",
            type: "Number",
            defaultValue: "100",
            desc: l.trans({ en: "How many planned items `plan` prints.", ko: "`plan`이 출력할 계획 항목 수입니다." }),
          },
          {
            name: "--actor",
            type: "String",
            desc: l.trans({
              en: "Who runs it, kept in the run's record.",
              ko: "실행한 사람이며, 실행 기록에 남습니다.",
            }),
          },
          {
            name: "--json",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({ en: "Print the result as one JSON line.", ko: "결과를 JSON 한 줄로 출력합니다." }),
          },
        ],
        notes: [
          {
            name: l.trans({ en: "status", ko: "상태" }),
            desc: l.trans({
              en: "`pending`, `applied`, or `partial` when an apply outside a transaction stopped partway.",
              ko: "`pending`, `applied`, 그리고 트랜잭션 없이 돌던 apply가 중간에 멈추면 `partial`입니다.",
            }),
          },
          {
            name: l.trans({ en: "exit code", ko: "종료 코드" }),
            desc: l.trans({
              en: "0 on success; 2 for a wrong usage, param or id; 3 when verify finds problems; 1 otherwise.",
              ko: "성공이면 0, 사용법·파라미터·id가 잘못되면 2, verify가 문제를 찾으면 3, 그 밖에는 1입니다.",
            }),
          },
          {
            name: l.trans({ en: "one at a time", ko: "한 번에 하나" }),
            desc: l.trans({
              en: "While one run holds the database's migration lock, a second is refused with `locked`.",
              ko: "실행 하나가 데이터베이스의 마이그레이션 잠금을 쥐고 있으면 두 번째 실행은 `locked`로 거부됩니다.",
            }),
          },
          {
            name: l.trans({ en: "record", ko: "기록" }),
            desc: l.trans({
              en: "Each run and the values it changed stay in the app's own database.",
              ko: "실행마다 그 기록과 바꾼 값이 앱의 데이터베이스에 남습니다.",
            }),
          },
          {
            name: l.trans({ en: "prune-indexes", ko: "prune-indexes" }),
            desc: l.trans({
              en: "Run it once no instance of an earlier release is serving: one still declaring an index builds it again when it restarts. A unique index it lists keeps refusing duplicates until then.",
              ko: "이전 릴리스 인스턴스가 하나도 남지 않았을 때 실행합니다. 그 인덱스를 아직 선언하는 인스턴스는 재시작할 때 인덱스를 다시 만듭니다. 목록의 unique 인덱스는 그때까지 중복을 계속 거부합니다.",
            }),
          },
        ],
        examples: `akan migrate myapp
akan migrate myapp plan 202610211000_orderToppings
akan migrate myapp apply 202610211000_orderToppings --expect <planHash>
akan migrate myapp rollback 202610211000_orderToppings
akan migrate myapp check
akan migrate myapp indexes
akan migrate myapp prune-indexes
kubectl exec -n myapp-main deploy/app-deployment -c app -- \\
  bun main.js ops migrate list --json`,
      },
      {
        name: "create-migration",
        signature: "akan create-migration <migrationName> <app>",
        desc: l.trans({
          en: "Write `apps/<app>/script/migration/<yyyyMMddHHmm>_<migrationName>.ts` with empty plan, apply and verify stages. The timestamp is UTC, so ids sort in the order they were written.",
          ko: "빈 plan, apply, verify 단계를 담은 `apps/<app>/script/migration/<yyyyMMddHHmm>_<migrationName>.ts`를 만듭니다. 타임스탬프가 UTC라서 id가 작성한 순서대로 정렬됩니다.",
        }),
        args: [
          {
            name: "migrationName",
            type: "String",
            required: "yes",
            desc: l.trans({
              en: "What it does, in camelCase, such as `orderToppings`.",
              ko: "하는 일을 camelCase로 적습니다. 예: `orderToppings`.",
            }),
          },
        ],
        examples: "akan create-migration orderToppings myapp",
      },
      {
        name: "console",
        signature: "akan console <app>",
        desc: l.trans({
          en: "Open an interactive console for inspecting the app's services and data at runtime. `akan build` also writes `console.js` beside `main.js`, so the same console runs inside a container.",
          ko: "앱의 서비스와 데이터를 실행 환경에서 직접 들여다보는 대화형 콘솔을 엽니다. `akan build`가 `main.js` 옆에 `console.js`도 만들어 두므로 컨테이너 안에서도 같은 콘솔을 씁니다.",
        }),
        notes: [
          {
            name: l.trans({ en: "process", ko: "프로세스" }),
            desc: l.trans({
              en: "Boots a separate server with no traffic and no internal jobs; it never attaches to `main.js`.",
              ko: "요청을 받지 않고 internal 작업도 돌리지 않는 별도 서버를 띄웁니다. `main.js`에 붙지 않습니다.",
            }),
          },
          {
            name: l.trans({ en: "globals", ko: "전역 변수" }),
            desc: l.trans({
              en: "`srv`, `sig`, `db`, `cnst`, `dict` and `option` are ready at the prompt.",
              ko: "프롬프트에서 `srv`, `sig`, `db`, `cnst`, `dict`, `option`을 바로 씁니다.",
            }),
          },
          {
            name: l.trans({ en: "container", ko: "컨테이너" }),
            desc: l.trans({
              en: "Run `AKAN_CONSOLE=1 bun console.js` inside a built container or pod.",
              ko: "빌드된 컨테이너나 pod 안에서는 `AKAN_CONSOLE=1 bun console.js`를 실행합니다.",
            }),
          },
          {
            name: l.trans({ en: "production", ko: "운영 환경" }),
            desc: l.trans({
              en: "Refused under `main` env, `cloud`/`edge` mode or `NODE_ENV=production` unless `AKAN_CONSOLE=1`.",
              ko: "`main` 환경, `cloud`·`edge` 모드, `NODE_ENV=production`에서는 `AKAN_CONSOLE=1` 없이 열리지 않습니다.",
            }),
          },
        ],
        examples: `akan console myapp
docker exec -it myapp sh -lc 'AKAN_CONSOLE=1 bun console.js'
kubectl exec -it -n prod pod/myapp-xxxxx -c myapp -- sh -lc 'AKAN_CONSOLE=1 bun console.js'`,
      },
      {
        name: "logs",
        signature:
          "akan logs <app> [--level <level>] [--grep <text>] [--endpoint <glob>] [--trace <traceId>] [--child <idx>] [--role <role>] [--origin <origin>] [--since <since>] [--replay <n>] [--json <boolean>] [--follow <boolean>] [--runtime-dir <dir>]",
        desc: l.trans({
          en: "Follow a running app's logs through its `akan-control.sock`. Every record carries the traceId, endpoint and origin of its call, so you filter by call rather than by text alone.",
          ko: "실행 중인 앱의 `akan-control.sock`에 붙어 로그를 따라 봅니다. 모든 기록에 호출의 traceId, endpoint, origin이 붙어 있어 글자뿐 아니라 호출 단위로 거를 수 있습니다.",
        }),
        options: [
          {
            name: "--level",
            type: "String",
            enumOrFlag: "trace | verbose | debug | info | warn | error",
            desc: l.trans({ en: "Lowest level to print.", ko: "출력할 가장 낮은 레벨입니다." }),
          },
          {
            name: "--grep",
            type: "String",
            desc: l.trans({ en: "Text the message must contain.", ko: "메시지에 들어 있어야 할 글자입니다." }),
          },
          {
            name: "--endpoint",
            type: "String",
            desc: l.trans({
              en: "Endpoint globs, comma-separated: `mutation:*`, `query:userList`.",
              ko: "쉼표로 구분한 endpoint 글롭입니다. 예: `mutation:*`, `query:userList`.",
            }),
          },
          {
            name: "--trace",
            type: "String",
            desc: l.trans({
              en: "One request's traceId, or the id its caller sent, as sent; collects every line that request wrote.",
              ko: "요청 하나의 traceId, 또는 호출자가 보낸 id(보낸 모양 그대로)입니다. 그 요청이 남긴 모든 줄을 모읍니다.",
            }),
          },
          {
            name: "--child",
            type: "String",
            desc: l.trans({ en: "Replica indexes, comma-separated.", ko: "쉼표로 구분한 레플리카 번호입니다." }),
          },
          {
            name: "--role",
            type: "String",
            enumOrFlag: "-R",
            desc: l.trans({
              en: "Process roles: `gateway`, `federation`, `batch`, `all`, `rsc-worker`.",
              ko: "프로세스 역할입니다: `gateway`, `federation`, `batch`, `all`, `rsc-worker`.",
            }),
          },
          {
            name: "--origin",
            type: "String",
            desc: l.trans({
              en: "Call origins: `http`, `websocket`, `mcp`, `internal`, `page`.",
              ko: "호출 출처입니다: `http`, `websocket`, `mcp`, `internal`, `page`.",
            }),
          },
          {
            name: "--since",
            type: "String",
            desc: l.trans({
              en: "Only newer records: `30s`, `5m`, `2h`, `1d`, or epoch ms.",
              ko: "이보다 새 기록만 봅니다: `30s`, `5m`, `2h`, `1d` 또는 epoch ms.",
            }),
          },
          {
            name: "--replay",
            type: "Number",
            defaultValue: "0",
            enumOrFlag: "-n",
            desc: l.trans({
              en: "Buffered records to print before following. With `--follow false` it caps the history.",
              ko: "따라 보기 전에 버퍼에서 먼저 출력할 기록 수입니다. `--follow false`일 때는 출력할 기록 수의 상한입니다.",
            }),
          },
          {
            name: "--json",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({
              en: "Print NDJSON records instead of rendered lines.",
              ko: "사람이 읽는 줄 대신 NDJSON 기록을 출력합니다.",
            }),
          },
          {
            name: "--follow",
            type: "Boolean",
            defaultValue: "true",
            desc: l.trans({
              en: "Keep streaming. `--follow false` prints the history and exits.",
              ko: "계속 따라 봅니다. `--follow false`는 지난 기록만 출력하고 끝냅니다.",
            }),
          },
          {
            name: "--runtime-dir",
            type: "String",
            defaultValue: "local/apps/<app>/runtime",
            enumOrFlag: "-d",
            desc: l.trans({
              en: "Folder holding `akan-control.sock`. Without it, `AKAN_RUNTIME_DIR` and then the default apply.",
              ko: "`akan-control.sock`이 있는 폴더입니다. 비우면 `AKAN_RUNTIME_DIR`, 그다음 기본값을 씁니다.",
            }),
          },
        ],
        notes: [
          {
            name: l.trans({ en: "in the console", ko: "콘솔에서" }),
            desc: l.trans({
              en: "`akan console` has the same filters as `.tail` and `.trace <id>`.",
              ko: "`akan console`에서도 `.tail`과 `.trace <id>`로 같은 필터를 씁니다.",
            }),
          },
        ],
        examples: `akan logs myapp --level warn
akan logs myapp --endpoint 'mutation:*' --replay 200
akan logs myapp --trace 0f3c9a1b --follow false
akan logs myapp --json true | jq 'select(.attrs.userId)'`,
      },
      {
        name: "preview",
        signature:
          "akan preview <app> [paths...] [--changed] [--csr] [--engine <engine>] [--screenshot] [--desktop] [--keep] [--timeout <s>] [--wait-for <selector>] [--click <selector>] [--type <selector>=<text>] [--format <format>] [--as <name>] [--anonymous]",
        desc: l.trans({
          en: "Open pages of the app's dev server in a headless browser and print one verdict line per page: status, title, uncaught errors, the server errors logged while it loaded, console errors and layout smells. It reuses a running `akan start`, or starts one and stops it afterwards. It exits 1 when a page failed.",
          ko: "앱 개발 서버의 페이지를 헤드리스 브라우저로 열어 페이지마다 판정 한 줄을 출력합니다. 상태 코드, 제목, 잡히지 않은 오류, 페이지를 여는 동안 서버가 남긴 오류, 콘솔 오류, 레이아웃 이상이 담깁니다. 실행 중인 `akan start`가 있으면 그대로 쓰고, 없으면 띄웠다가 끝나면 내립니다. 실패한 페이지가 있으면 1로 끝납니다.",
        }),
        options: [
          {
            name: "paths",
            type: "String",
            desc: l.trans({
              en: "Page paths, space- or comma-separated; without paths it opens `/`. A missing locale gets the default one, but what the server answers outside a locale opens as written: `/_akan/studio?view=runtime`, a route under the API prefix, a file in `public/`. A full URL (`http://localhost:<port>/oauth/token`) opens its path and query on the app's dev server.",
              ko: "공백이나 쉼표로 구분한 페이지 경로이며, 비우면 `/`를 엽니다. 로케일이 없으면 기본 로케일을 붙이지만, 서버가 로케일 밖에서 답하는 경로는 적은 그대로 엽니다. `/_akan/studio?view=runtime`, API prefix 아래 경로, `public/`의 파일이 그렇습니다. 전체 URL(`http://localhost:<port>/oauth/token`)은 경로와 쿼리를 앱의 개발 서버에서 엽니다.",
            }),
          },
          {
            name: "--changed",
            type: "Boolean",
            defaultValue: "false",
            enumOrFlag: "-C",
            desc: l.trans({
              en: "Also open the pages that uncommitted page and layout changes reach, `/` when no route changed. A route with a `[param]` opens at the first path in `preview.examples` of `akan.config.ts` that fits it, and is listed as not opened without one.",
              ko: "커밋하지 않은 페이지·레이아웃 변경이 닿는 페이지도 엽니다. 바뀐 라우트가 없으면 `/`입니다. `[param]`이 있는 라우트는 `akan.config.ts`의 `preview.examples`에서 맞는 첫 경로로 열고, 없으면 열지 못한 페이지로 알려 줍니다.",
            }),
          },
          {
            name: "--csr",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({
              en: "Load each page through the CSR boot a native app uses.",
              ko: "네이티브 앱처럼 CSR 부트로 각 페이지를 엽니다.",
            }),
          },
          {
            name: "--engine",
            type: "String",
            enumOrFlag: "webkit | chrome",
            desc: l.trans({
              en: "Browser engine: webkit on macOS, chrome elsewhere.",
              ko: "브라우저 엔진입니다. macOS는 webkit, 그 밖은 chrome이 기본입니다.",
            }),
          },
          {
            name: "--screenshot",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({
              en: "Save one PNG per page under `local/apps/<app>/runtime/preview`.",
              ko: "페이지마다 PNG 하나를 `local/apps/<app>/runtime/preview`에 저장합니다.",
            }),
          },
          {
            name: "--desktop",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({
              en: "A 1280×800 viewport instead of the 390×844 phone one.",
              ko: "390×844 휴대폰 화면 대신 1280×800 화면으로 엽니다.",
            }),
          },
          {
            name: "--keep",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({
              en: "Leave a server this command started running, and print how to stop it.",
              ko: "이 명령이 띄운 서버를 끄지 않고 두며, 끄는 방법을 출력합니다.",
            }),
          },
          {
            name: "--timeout",
            type: "Number",
            defaultValue: "60",
            desc: l.trans({
              en: "Seconds one page may take to load and run its steps.",
              ko: "페이지 하나를 열고 단계를 실행하기까지 기다리는 초입니다.",
            }),
          },
          {
            name: "--wait-for",
            type: "String",
            desc: l.trans({
              en: "A CSS selector each page must match after load and any steps, before it is read, within `--timeout`; a page where it never appears fails, naming it.",
              ko: "로드와 단계가 끝난 뒤, 페이지를 읽기 전에 일치해야 하는 CSS 선택자입니다. `--timeout` 안에 나타나지 않으면 그 선택자를 밝히며 실패합니다.",
            }),
          },
          {
            name: "--click",
            type: "String",
            enumOrFlag: "-K",
            desc: l.trans({
              en: "A CSS selector to click before the page is read. Repeatable, and run with `--type` in the order given.",
              ko: "페이지를 읽기 전에 클릭할 CSS 선택자입니다. 여러 번 쓸 수 있고, `--type`과 함께 적은 순서대로 실행합니다.",
            }),
          },
          {
            name: "--type",
            type: "String",
            enumOrFlag: "-T",
            desc: l.trans({
              en: "`<selector>=<text>`: click that field and type the text at its end. Repeatable.",
              ko: "`<selector>=<text>` 형식입니다. 그 입력란을 클릭하고 끝에 글을 입력합니다. 여러 번 쓸 수 있습니다.",
            }),
          },
          {
            name: "--format",
            type: "String",
            defaultValue: "text",
            enumOrFlag: "text | json",
            desc: l.trans({ en: "`json` prints the full report.", ko: "`json`은 보고서 전체를 출력합니다." }),
          },
          {
            name: "--as",
            type: "String",
            desc: l.trans({
              en: "The account to sign in as, handed to `preview.signIn` as `as`.",
              ko: "로그인할 계정 이름입니다. `preview.signIn`에 `as`로 전달됩니다.",
            }),
          },
          {
            name: "--anonymous",
            type: "Boolean",
            defaultValue: "false",
            enumOrFlag: "-A",
            desc: l.trans({
              en: "Open the pages without the session `preview.signIn` opens.",
              ko: "`preview.signIn`이 여는 세션 없이 페이지를 엽니다.",
            }),
          },
        ],
        notes: [
          {
            name: l.trans({ en: "signed-in pages", ko: "로그인이 필요한 페이지" }),
            desc: l.trans({
              en: "`preview.signIn` in `akan.config.ts` is called once per run with `{ origin, as }` and returns the sign-in `Response` or the cookies by name; every page then opens with those cookies. It reads the account from the environment, and the report never prints a cookie. A page that stops at a sign-in form is marked `auth`, not `ok`, with what to do.",
              ko: "`akan.config.ts`의 `preview.signIn`은 실행마다 한 번 `{ origin, as }`를 받아 호출되고, 로그인 `Response`나 이름별 쿠키를 돌려줍니다. 이후 모든 페이지가 그 쿠키로 열립니다. 계정은 환경 변수에서 읽으며 보고서에는 쿠키가 출력되지 않습니다. 로그인 폼에서 멈춘 페이지는 `ok` 대신 `auth`로 표시되고 할 일이 함께 적힙니다.",
            }),
          },
          {
            name: l.trans({ en: "steps", ko: "단계" }),
            desc: l.trans({
              en: "A step whose element is missing, hidden, disabled or covered at `--timeout` fails the page and names itself.",
              ko: "`--timeout`까지 요소가 없거나, 보이지 않거나, 비활성화됐거나, 가려져 있으면 그 단계를 밝히며 페이지가 실패합니다.",
            }),
          },
          {
            name: l.trans({ en: "native shells", ko: "네이티브 셸" }),
            desc: l.trans({
              en: "`--csr` checks the bundle a shell loads, not the shell. A simulator page's errors reach `akan logs`, tagged.",
              ko: "`--csr`은 셸이 불러오는 번들만 확인합니다. 시뮬레이터 페이지의 오류는 표시가 붙어 `akan logs`에 나옵니다.",
            }),
          },
        ],
        examples: `akan preview myapp
akan preview myapp /board,/board/new --screenshot
akan preview myapp --changed --csr
akan preview myapp /admin --desktop --format json
akan preview myapp /admin --as admin
akan preview myapp /board --click '#new' --type 'input[name=title]=Hello' --wait-for '.preview'`,
      },
      {
        name: "studio",
        signature:
          "akan studio <app> [--module <module>] [--view <erd|signals|changes|runtime|framework>] [--since <rev>] [--editor <vscode|cursor>] [--open] [--format <format>]",
        desc: (
          <>
            <div>
              {l.trans({
                en: "Print the URL of Akan Studio on the app's running `akan start`. It draws the ERD of the app's models, one module's path from component to model, the Change Map of what changed since a git revision, the running server's DI graph and jobs, or the framework's own facets and the messages its processes exchange.",
                ko: "실행 중인 `akan start`의 Akan Studio URL을 출력합니다. Studio는 모델 ERD, 한 모듈의 컴포넌트에서 모델까지 이어지는 경로, git 리비전 이후 바뀐 것을 담은 Change Map, 실행 중인 서버의 DI 그래프와 job, 프레임워크 자체의 패싯과 프로세스끼리 주고받는 메시지를 그립니다.",
              })}
            </div>
            <div className="mt-2">
              {l.trans({
                en: "In the views built from source, each name links to its source and a clicked node lists the workflows it can start: in a browser a button copies the `akan workflow plan` command, and in the editor panel it runs the workflow. It exits 1 when no dev server answers.",
                ko: "소스로 만든 뷰에서는 이름마다 소스 링크가 걸리고, 노드를 클릭하면 시작할 수 있는 워크플로가 나옵니다. 브라우저에서는 버튼이 `akan workflow plan` 명령을 복사하고, 에디터 패널에서는 워크플로를 실행합니다. 응답하는 개발 서버가 없으면 1로 끝납니다.",
              })}
            </div>
          </>
        ),
        options: [
          {
            name: "--module",
            type: "String",
            desc: l.trans({
              en: "The module to show. Without it, the ERD, the Change Map and the runtime view show every module.",
              ko: "보여 줄 모듈입니다. 비우면 ERD, Change Map, runtime 뷰는 모든 모듈을 보여 줍니다.",
            }),
          },
          {
            name: "--view",
            type: "String",
            defaultValue: "erd",
            enumOrFlag: "erd | signals | changes | runtime | framework",
            desc: l.trans({
              en: "`signals` lays one module out from component to model; `changes` draws the Change Map; `runtime` draws the services, adaptors and jobs the running server booted, by boot stage; `framework` maps the framework's facets and process messages.",
              ko: "`signals`는 한 모듈을 컴포넌트에서 모델까지 펼치고, `changes`는 Change Map을, `runtime`은 실행 중인 서버가 띄운 서비스, 어댑터, job을 부팅 단계별로, `framework`는 프레임워크의 패싯과 프로세스 메시지 지도를 그립니다.",
            }),
          },
          {
            name: "--since",
            type: "String",
            desc: l.trans({
              en: "With `--view changes`, map what changed since HEAD forked from this git revision. Without it, the default branch.",
              ko: "`--view changes`와 함께 쓰며, HEAD가 이 git 리비전에서 갈라진 뒤 바뀐 것을 그립니다. 비우면 기본 브랜치와 비교합니다.",
            }),
          },
          {
            name: "--editor",
            type: "String",
            defaultValue: "vscode",
            enumOrFlag: "vscode | cursor",
            desc: l.trans({ en: "The editor source links open in.", ko: "소스 링크를 열 에디터입니다." }),
          },
          {
            name: "--open",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({ en: "Also open the URL in the browser.", ko: "URL을 브라우저로도 엽니다." }),
          },
          {
            name: "--format",
            type: "String",
            defaultValue: "text",
            enumOrFlag: "text | json",
            desc: l.trans({ en: "`json` prints `{ url }`.", ko: "`json`은 `{ url }`을 출력합니다." }),
          },
        ],
        examples: `akan studio myapp --open
akan studio myapp --view signals --module memo --editor cursor
akan studio myapp --view changes --since main
akan studio myapp --view runtime`,
      },
      {
        name: "typecheck",
        signature:
          "akan typecheck <app|lib> [--write <boolean>] [--clean <boolean>] [--incremental <boolean>] [--tests <boolean>]",
        desc: l.trans({
          en: "Typecheck an app or a library with TypeScript, its own `*.test.ts` and `*.spec.ts` included. A library is checked from its `server.ts`, `client.ts`, `index.ts` and pages, and a bare `akan typecheck` in a workspace with one app checks that app. It reuses an incremental cache, which `--clean` clears first.",
          ko: "TypeScript로 앱이나 라이브러리의 타입을 검사하며, 그 대상의 `*.test.ts`와 `*.spec.ts`도 함께 검사합니다. 라이브러리는 `server.ts`, `client.ts`, `index.ts`와 페이지에서 시작해 검사하고, 앱이 하나뿐인 워크스페이스에서 대상 없이 `akan typecheck`를 실행하면 그 앱을 검사합니다. 증분 캐시를 재사용하며, `--clean`을 주면 먼저 캐시를 지웁니다.",
        }),
        options: [
          {
            ...writeOption,
            desc: l.trans({
              en: "Sync the app or library first so generated files are current. `--write false` writes nothing, for a library too.",
              ko: "먼저 앱이나 라이브러리를 sync해 생성 파일을 최신으로 맞춥니다. `--write false`면 라이브러리도 아무것도 쓰지 않습니다.",
            }),
          },
          {
            name: "--clean",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({
              en: "Delete this check's incremental cache, under `.akan/typecheck`, before checking.",
              ko: "검사 전에 `.akan/typecheck` 아래에 있는 이 검사의 증분 캐시를 지웁니다.",
            }),
          },
          {
            name: "--incremental",
            type: "Boolean",
            defaultValue: "true",
            desc: l.trans({
              en: "Reuse the TypeScript incremental cache.",
              ko: "TypeScript 증분 캐시를 재사용합니다.",
            }),
          },
          {
            name: "--tests",
            type: "Boolean",
            defaultValue: "true",
            desc: l.trans({
              en: "Check the target's `*.test.ts` and `*.spec.ts` too, which nothing imports and Bun runs unchecked. `--tests false` leaves them out, as a build's typecheck does.",
              ko: "아무도 import하지 않아 Bun이 검사 없이 실행하는 `*.test.ts`와 `*.spec.ts`도 검사합니다. `--tests false`면 빌드의 타입 검사처럼 이 파일들을 뺍니다.",
            }),
          },
        ],
        notes: [
          aliasNote("t"),
          {
            name: "bun check",
            desc: l.trans({
              en: "Runs first; if it fails, `tsc` decides. `akan.typechecker` in the root `package.json`, or `AKAN_TYPECHECKER`, picks one.",
              ko: "먼저 돌고, 실패하면 `tsc`가 판정합니다. 루트 `package.json`의 `akan.typechecker`나 `AKAN_TYPECHECKER`로 하나만 고를 수 있습니다.",
            }),
          },
          {
            name: "AKAN_CHECK_LIMIT_MINUTES",
            desc: l.trans({
              en: "How long the type check, `bun lint` or `bun fmt` may run before the command fails. 15 minutes unless set.",
              ko: "타입 검사, `bun lint`, `bun fmt`가 이 시간을 넘기면 멈추고 명령이 실패합니다. 정하지 않으면 15분입니다.",
            }),
          },
        ],
        examples: `akan typecheck myapp
akan typecheck util
akan typecheck myapp --tests false
akan typecheck myapp --clean true --incremental false`,
      },
      {
        name: "test",
        signature:
          "akan test <app|lib|pkg> [files...] [--write <boolean>] [--coverage <boolean>] [--parallel <number>] [--shard <part/parts>] [--junit <path>] [--timeout <ms>]",
        desc: l.trans({
          en: "Prepare an app, library or package, then run its tests with `bun test --isolate` in that folder.",
          ko: "앱, 라이브러리, 패키지를 준비한 뒤 그 폴더에서 `bun test --isolate`로 테스트를 실행합니다.",
        }),
        args: [
          {
            name: "files",
            type: "String",
            required: "no",
            desc: l.trans({
              en: "Test files or folders inside the target, space- or comma-separated, each written from the target or the workspace root. Leave it out to run every test. A file of another target is refused, with the command that runs it.",
              ko: "대상 안의 테스트 파일이나 폴더를 공백이나 쉼표로 구분해 적습니다. 경로는 대상 기준이나 워크스페이스 루트 기준으로 씁니다. 빼면 모든 테스트를 실행합니다. 다른 대상의 파일은 거부하고, 그 파일을 실행하는 명령을 알려 줍니다.",
            }),
          },
        ],
        options: [
          {
            ...writeOption,
            desc: l.trans({
              en: "Sync an app target first. Libraries and packages are always prepared.",
              ko: "대상이 앱이면 먼저 sync합니다. 라이브러리와 패키지는 항상 준비 과정을 거칩니다.",
            }),
          },
          {
            name: "--coverage",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({
              en: "Measure coverage. The lcov report goes under `local/coverage/<target>`.",
              ko: "coverage를 측정합니다. lcov 리포트는 `local/coverage/<target>` 아래에 생깁니다.",
            }),
          },
          {
            name: "--parallel",
            type: "Number",
            defaultValue: "1",
            desc: l.trans({
              en: "Bun processes to spread the test files over, balanced by the timings of the last parallel run.",
              ko: "테스트 파일을 나눠 돌릴 bun 프로세스 수입니다. 지난 병렬 실행의 소요 시간으로 균형을 맞춥니다.",
            }),
          },
          {
            name: "--shard",
            type: "String",
            desc: l.trans({
              en: "Run one part of the test files: `1/3` is the first of three. Several CI jobs share one suite this way.",
              ko: "테스트 파일의 한 부분만 실행합니다. `1/3`은 셋 중 첫 번째입니다. 여러 CI 작업이 스위트 하나를 나눌 때 씁니다.",
            }),
          },
          {
            name: "--junit",
            type: "String",
            desc: l.trans({
              en: "Also write a JUnit XML report to this path.",
              ko: "이 경로에 JUnit XML 리포트도 씁니다.",
            }),
          },
          {
            name: "--timeout",
            type: "Number",
            defaultValue: "20000",
            desc: l.trans({
              en: "Milliseconds one test may take unless it names its own limit. Raise it on a slow CI machine.",
              ko: "테스트 하나에 허용할 시간(밀리초)입니다. 자체 제한이 있는 테스트는 그대로입니다. 느린 CI에서 늘리세요.",
            }),
          },
        ],
        examples: `akan test myapp
akan test myapp lib/user/user.signal.test.ts
akan test myapp --write false
akan test myapp --parallel 4 --junit local/junit.xml
akan test util --coverage`,
      },
      {
        name: "build",
        signature:
          "akan build <app> [--write <boolean>] [--fast <boolean>] [--quiet <boolean>] [--profile <profile>] [--env <env>] [--check-budget <boolean>] [--update-budget <boolean>] [--raise-budget <boolean>]",
        desc: l.trans({
          en: "Build the app for production into `dist/apps/<app>`. It typechecks, then compiles the backend, the SSR routes and the CSR bundle.",
          ko: "배포용 빌드를 `dist/apps/<app>`에 만듭니다. 타입을 검사한 뒤 백엔드, SSR 라우트, CSR 번들을 차례로 만듭니다.",
        }),
        options: [
          writeOption,
          {
            name: "--fast",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({ en: "Skip the typecheck step.", ko: "타입 검사 단계를 건너뜁니다." }),
          },
          {
            name: "--quiet",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({
              en: "Hide the progress output and the build summary.",
              ko: "진행 상황과 빌드 요약을 출력하지 않습니다.",
            }),
          },
          {
            name: "--profile",
            type: "String",
            desc: l.trans({
              en: "A server env profile: the build bundles `env/env.server.<env>.<profile>.ts` in place of the environment's own file, and each lib's `env.server.testing.<profile>.ts` in place of its defaults. The app's profile file must exist, and a profile file whose secret-named key holds a value stops the build.",
              ko: "서버 env 프로필입니다. 빌드가 환경 자신의 파일 대신 `env/env.server.<env>.<profile>.ts`를, lib의 기본값 대신 그 lib의 `env.server.testing.<profile>.ts`를 번들합니다. 앱의 프로필 파일이 있어야 하고, 비밀 이름의 키에 값이 든 프로필 파일이 있으면 빌드가 멈춥니다.",
            }),
          },
          {
            name: "--env",
            type: "String",
            enumOrFlag: "local | debug | develop | main",
            desc: l.trans({
              en: "The environment the server runs in; without it, `AKAN_PUBLIC_ENV` of the shell or the `.env`. Any but `local` needs `AKAN_PUBLIC_REPO_NAME` and `AKAN_PUBLIC_SERVE_DOMAIN` set.",
              ko: "서버가 실행될 환경입니다. 주지 않으면 셸이나 `.env`의 `AKAN_PUBLIC_ENV`를 따릅니다. `local`이 아니면 `AKAN_PUBLIC_REPO_NAME`과 `AKAN_PUBLIC_SERVE_DOMAIN`이 있어야 합니다.",
            }),
          },
          {
            name: "--check-budget",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({
              en: "Fail the build when a route's JS is over its `akan.budget.json` entry, when a route has no entry, when the file cannot be read, or when the app has none. Without it the build only reports these. CI runs it.",
              ko: "라우트의 JS가 `akan.budget.json` 항목을 넘거나, 항목이 없는 라우트가 있거나, 파일을 읽을 수 없거나, 앱에 파일이 없으면 빌드를 실패시킵니다. 주지 않으면 빌드는 이를 알리기만 합니다. CI가 이 옵션으로 빌드합니다.",
            }),
          },
          {
            name: "--update-budget",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({
              en: "Write the app's `akan.budget.json`: add each route that has no entry at what it measures now, lower an entry its route now fits under, and drop the routes that are gone. It never raises an entry, and fails a route still over one.",
              ko: "앱의 `akan.budget.json`을 씁니다. 항목이 없는 라우트는 지금 잰 크기로 더하고, 줄어든 라우트의 항목은 낮추며, 사라진 라우트는 지웁니다. 항목을 올리지는 않으며, 여전히 항목을 넘는 라우트는 실패시킵니다.",
            }),
          },
          {
            name: "--raise-budget",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({
              en: "Rewrite the app's `akan.budget.json` at what every route measures now, raising the entries of the routes that grew, and name them. Run it in the change that grows a route on purpose, and commit the file with it. Pass one of the three budget flags at most.",
              ko: "앱의 `akan.budget.json`을 모든 라우트의 지금 잰 크기로 다시 쓰고, 커진 라우트의 항목을 올리며 그 라우트들을 알려 줍니다. 라우트를 일부러 키우는 변경에서 실행하고, 그 파일을 함께 커밋합니다. 세 예산 옵션은 하나만 줄 수 있습니다.",
            }),
          },
        ],
        notes: [
          aliasNote("b"),
          {
            name: l.trans({ en: "what to do with it", ko: "빌드한 다음" }),
            desc: (
              <>
                {l.trans({
                  en: "The folder holds a `Dockerfile` for `docker build`, and also runs with `bun main.js`.",
                  ko: "폴더에 `docker build`용 `Dockerfile`이 들어 있고, `bun main.js`로도 실행됩니다.",
                })}{" "}
                <Link href="/cheatsheet/dev/docker#image" className="font-semibold text-primary hover:underline">
                  {l.trans({ en: "From build to image", ko: "빌드에서 이미지까지" })}
                </Link>
              </>
            ),
          },
          {
            name: l.trans({ en: "server env secrets", ko: "서버 env의 비밀 값" }),
            desc: (
              <>
                <div>
                  {l.trans({
                    en: "The build puts no secret value of `env/env.server.<env>.ts` into `dist/apps/<app>`: a string under a secret-named key (password, secret, token, apiKey, privateKey, …) or a URL carrying a password.",
                    ko: "빌드는 `env/env.server.<env>.ts`의 비밀 값을 `dist/apps/<app>`에 넣지 않습니다. 비밀 이름의 키(password, secret, token, apiKey, privateKey 등) 아래의 문자열과 비밀번호가 든 URL이 대상입니다.",
                  })}
                </div>
                <div className="mt-2">
                  {l.trans({
                    en: "The server reads each at start from a variable named after its key path (`security.sso.google.clientSecret` from `SECURITY__SSO__GOOGLE__CLIENT_SECRET`); `secret-env` lists them. Write a secret as a string at its key, or `process.env.<NAME>` there, never computed or imported. A `--profile`, desktop or mobile build bundles its env files as written.",
                    ko: "서버는 시작할 때 각 값을 키 경로에서 이름을 딴 환경변수에서 읽으며(`security.sso.google.clientSecret`은 `SECURITY__SSO__GOOGLE__CLIENT_SECRET`), 그 이름은 `secret-env`가 나열합니다. 비밀 값은 계산하거나 import하지 말고 그 키에 문자열로 직접 적거나 `process.env.<NAME>`으로 적습니다. `--profile` 빌드와 데스크톱·모바일 빌드는 env 파일을 적힌 그대로 번들합니다.",
                  })}
                </div>
              </>
            ),
          },
          {
            name: l.trans({ en: "lib defaults", ko: "lib 기본값" }),
            desc: l.trans({
              en: "With `--profile`, a lib that has no profile file of its own ships its defaults with every secret-named value left out, and the build names what it left out.",
              ko: "`--profile`을 주면, 자기 프로필 파일이 없는 lib은 비밀 이름의 값을 모두 뺀 기본값으로 실리고, 빌드가 무엇을 뺐는지 알립니다.",
            }),
          },
          {
            name: l.trans({ en: "web surfaces", ko: "웹 화면" }),
            desc: l.trans({
              en: "The SSR and CSR steps follow `web` in `akan.config.ts`; a surface turned off is skipped.",
              ko: "SSR과 CSR 단계는 `akan.config.ts`의 `web` 설정을 따르며, 꺼 둔 쪽은 건너뜁니다.",
            }),
          },
          {
            name: l.trans({ en: "page files", ko: "페이지 파일" }),
            desc: l.trans({
              en: "Small files that nearly the same pages load are joined into shared ones, up to 128 KB of minified code each.",
              ko: "거의 같은 페이지들이 불러오는 작은 파일은 최소화한 코드 기준 128KB까지 공유 파일로 합칩니다.",
            }),
          },
          {
            name: l.trans({ en: "route JS budget", ko: "라우트 JS 예산" }),
            desc: (
              <>
                <div>
                  {l.trans({
                    en: "The build measures the JavaScript each server route loads first: the runtime, every client module statically reachable from its page and layouts, and their vendors. The root layout's `System` counts as the SSR shell a server page renders, not the CSR or MCP App shells. It counts the brotli bytes served and prints the largest routes and their file counts.",
                    ko: "빌드는 서버 라우트마다 처음에 불러오는 JavaScript를 잽니다. 런타임, 그 페이지와 레이아웃에서 정적으로 닿는 모든 클라이언트 모듈, 그리고 그 벤더가 대상이며, 루트 레이아웃의 `System`은 서버 페이지가 그리는 SSR 셸만 셉니다(CSR과 MCP App 셸은 빼고). 실제로 내려보내는 brotli 바이트를 세고, 가장 큰 라우트들을 불러오는 파일 수와 함께 보여 줍니다.",
                  })}
                </div>
                <div className="mt-2">
                  {l.trans({
                    en: "A second number stands beside it: what the route opens by itself with `import()` once it has started, such as a lazy part it draws at once or a module an effect loads. The build reads it from the source, so what stands behind an `if` stays out, as does what an event handler or a third-party package opens.",
                    ko: "그 옆에는 라우트가 시작한 뒤 `import()`로 스스로 여는 양이 따로 나옵니다. 바로 그려지는 지연 로딩 부품이나 이펙트가 불러오는 모듈이 여기에 듭니다. 빌드가 소스를 읽어 구하므로 `if` 뒤에 있는 것은 이 수치에 들지 않고, 이벤트 핸들러나 서드파티 패키지가 여는 것도 빠집니다.",
                  })}
                </div>
                <div className="mt-2">
                  {l.trans({
                    en: "`akan.budget.json` holds both: `routeJsBrotliKB` for what a route loads first, and `routeOpenedJsBrotliKB` for what it opens, where a route without an entry opens nothing. A route more than the larger of 1% and 4KB over either is an overage. The slack absorbs the public env values a build inlines, so a budget recorded for one `--env` holds for another.",
                    ko: "`akan.budget.json`은 둘을 모두 담습니다. `routeJsBrotliKB`는 라우트가 처음에 불러오는 양이고, `routeOpenedJsBrotliKB`는 스스로 여는 양이며 항목이 없는 라우트는 아무것도 열지 않는 것으로 봅니다. 둘 중 하나라도 1%와 4KB 중 큰 값보다 더 넘는 라우트는 초과입니다. 이 여유분은 빌드가 박아 넣는 공개 env 값을 흡수하므로, 한 `--env`로 기록한 예산이 다른 환경에서도 맞습니다.",
                  })}
                </div>
                <div className="mt-2">
                  {l.trans({
                    en: "A plain build, `--quiet` included, and `akan verify` warn of an overage, a route with no entry or an unreadable file and never fail on one; `--check-budget` fails on them, naming them all at once, and on an app with no file.",
                    ko: "일반 빌드(`--quiet` 포함)와 `akan verify`는 초과, 항목이 없는 라우트, 읽을 수 없는 파일을 경고만 하고 실패시키지 않으며, `--check-budget`을 주면 이를 한꺼번에 모두 알리며 실패시키고, 앱에 파일이 없어도 실패시킵니다.",
                  })}
                </div>
                <div className="mt-2">
                  {l.trans({
                    en: "Record the file with `--update-budget`, which also adds a new route, and commit it. To raise an entry, run `--raise-budget`, or edit the entry by hand, in the change that grows the route. A mobile or desktop build skips the step.",
                    ko: "파일은 `--update-budget`으로 기록해 커밋하며, 새 라우트의 항목도 이것으로 더합니다. 항목을 올리려면, 라우트를 키우는 변경에서 `--raise-budget`을 실행하거나 항목을 직접 고칩니다. 모바일과 데스크톱 빌드는 이 단계를 건너뜁니다.",
                  })}
                </div>
              </>
            ),
          },
        ],
        examples: `akan build myapp
akan build myapp --env main
akan build myapp --write true --fast false --quiet false
akan build myapp --profile edge
akan build myapp --check-budget
akan build myapp --update-budget
akan build myapp --raise-budget`,
      },
      {
        name: "secret-env",
        signature:
          "akan secret-env <app> [--env <env>] [--out <file>] [--format <k8s|dotenv>] [--name <name>] [--force <boolean>]",
        desc: l.trans({
          en: "List the environment variables a build of the app reads its server env secrets from. With `--out`, write their values from the env file to a file for the deployment.",
          ko: "앱의 빌드가 서버 env의 비밀 값을 읽어 오는 환경변수를 나열합니다. `--out`을 주면 env 파일의 값을 배포에 넣을 파일로 씁니다.",
        }),
        options: [
          {
            name: "--env",
            type: "String",
            enumOrFlag: "local | debug | develop | main",
            desc: l.trans({
              en: "The environment whose server env is read. Without it, `AKAN_PUBLIC_ENV` of the shell, or of the workspace `.env`.",
              ko: "서버 env를 읽을 환경입니다. 주지 않으면 셸의 `AKAN_PUBLIC_ENV`를, 없으면 워크스페이스 `.env`의 값을 따릅니다.",
            }),
          },
          {
            name: "--out",
            type: "String",
            desc: l.trans({
              en: "Write the values to this file, readable by its user alone. A path under `dist/`, a path git would track and an existing file are refused. Without it only names are printed.",
              ko: "값을 이 파일에 쓰며, 파일은 만든 사용자만 읽을 수 있습니다. `dist/` 아래의 경로, git이 추적할 경로, 이미 있는 파일은 거부합니다. 주지 않으면 이름만 출력합니다.",
            }),
          },
          {
            name: "--format",
            type: "String",
            enumOrFlag: "k8s | dotenv",
            defaultValue: "k8s",
            desc: l.trans({
              en: "`k8s` writes a Kubernetes `Secret` with base64 `data`. `dotenv` writes `NAME=value` lines that Bun's loader (`bun --env-file`) reads back unchanged.",
              ko: "`k8s`는 `data`를 base64로 담은 Kubernetes `Secret`을 씁니다. `dotenv`는 Bun의 로더(`bun --env-file`)가 그대로 읽는 `NAME=value` 줄을 씁니다.",
            }),
          },
          {
            name: "--name",
            type: "String",
            defaultValue: "<app>-env",
            desc: l.trans({
              en: "`metadata.name` of the Kubernetes Secret.",
              ko: "Kubernetes Secret의 `metadata.name`입니다.",
            }),
          },
          {
            name: "--force",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({
              en: "Replace the `--out` file when it exists.",
              ko: "`--out` 파일이 이미 있으면 바꿔 씁니다.",
            }),
          },
        ],
        notes: [
          {
            name: l.trans({ en: "listing", ko: "목록" }),
            desc: l.trans({
              en: "One row per variable: its name, its kind (`string`, `json` for an array, `multiline`), whether the shell sets it, and its key in the env file; never a value. A key the env file reads from `process.env` itself is not listed.",
              ko: "변수마다 한 줄씩 이름, 종류(`string`, 배열은 `json`, `multiline`), 셸에 설정돼 있는지, env 파일에서의 키를 보여 주며, 값은 출력하지 않습니다. env 파일이 `process.env`에서 직접 읽는 키는 목록에 없습니다.",
            }),
          },
          {
            name: l.trans({ en: "deploying", ko: "배포" }),
            desc: l.trans({
              en: "Kubernetes: apply the file in the app's namespace and name the Secret in the container's `envFrom`. Docker: pass each variable with `-e`; `docker run --env-file` carries no quoted or multi-line value. A host: `bun --env-file=<file> main.js`. Delete the file once it is applied.",
              ko: "Kubernetes에서는 파일을 앱의 네임스페이스에 apply하고 컨테이너의 `envFrom`에 그 Secret을 적습니다. Docker에서는 변수마다 `-e`로 넘깁니다. `docker run --env-file`은 따옴표가 있거나 여러 줄인 값을 넘기지 못합니다. 호스트에서는 `bun --env-file=<file> main.js`로 실행합니다. 파일은 적용한 뒤 지웁니다.",
            }),
          },
        ],
        examples: `akan secret-env myapp --env main
akan secret-env myapp --env main --out local/myapp-main.yaml --name myapp-env
akan secret-env myapp --env main --format dotenv --out local/myapp-main.env`,
      },
      {
        name: "locale-status",
        signature: "akan locale-status <app>",
        desc: l.trans({
          en: "Print, for each language of `i18n.locales`, how many of the app's texts it has, and how many of the descriptions of its API. The framework's and the libraries' texts count with the app's.",
          ko: "`i18n.locales`의 언어마다 앱의 문구가 몇 개 있는지, API 설명은 몇 개 있는지 출력합니다. 프레임워크와 라이브러리의 문구도 함께 셉니다.",
        }),
        examples: "akan locale-status myapp",
      },
      {
        name: "export-locale",
        signature: "akan export-locale <app> --lang <lang> [--screens <boolean>]",
        desc: l.trans({
          en: "Print the texts a language lacks as JSON, each in the words shown in its place. Translate the values and merge them into `lib/__locale/<lang>.json`.",
          ko: "한 언어에 없는 문구를 JSON으로 출력하며, 값은 그 자리에 지금 보이는 문구입니다. 값을 번역해 `lib/__locale/<lang>.json`에 합칩니다.",
        }),
        options: [
          {
            name: "--lang",
            type: "String",
            desc: l.trans({
              en: "The language, one of `i18n.locales`.",
              ko: "언어입니다. `i18n.locales` 중 하나여야 합니다.",
            }),
          },
          {
            name: "--screens",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({
              en: "Leave out the descriptions of the API, which an MCP client and the API explorer read.",
              ko: "MCP 클라이언트와 API 탐색기가 읽는 API 설명은 뺍니다.",
            }),
          },
        ],
        examples: `akan export-locale myapp --lang ja > ja.json
akan export-locale myapp --lang ja --screens`,
      },
      {
        name: "start-ios",
        signature:
          "akan start-ios <app> [--target <target>] [--env <env>] [--release <boolean>] [--device <device>] [--team <team>] [--write <boolean>]",
        desc: l.trans({
          en: "Run the iOS app on a simulator or a paired iPhone. By default it is a debug build whose pages come from your local dev server; `--release` runs a release build of its own bundle instead.",
          ko: "iOS 시뮬레이터나 페어링한 iPhone에서 앱을 실행합니다. 기본은 로컬 개발 서버에서 화면을 불러오는 디버그 빌드이고, `--release`를 주면 자기 번들을 담은 릴리스 빌드를 실행합니다.",
        }),
        options: [targetOption, localEnvOption, releaseModeOption, deviceOption, teamOption, writeOption],
        notes: [aliasNote("si"), devServerNote, oneTargetNote, devOutputNote("ios")],
        examples: `akan start-ios myapp --target default --env local
akan start-ios myapp --device "iPhone 17"
akan start-ios myapp --device "Jane's iPhone" --team ABCDE12345`,
      },
      {
        name: "start-android",
        signature:
          "akan start-android <app> [--target <target>] [--env <env>] [--release <boolean>] [--device <device>] [--write <boolean>]",
        desc: l.trans({
          en: "Run the Android app on an emulator or a connected device. It works like `start-ios`: the dev server by default, a bundled release build with `--release`.",
          ko: "Android 에뮬레이터나 연결된 기기에서 앱을 실행합니다. `start-ios`와 같이 기본은 개발 서버를, `--release`면 번들을 담은 릴리스 빌드를 씁니다.",
        }),
        options: [targetOption, localEnvOption, releaseModeOption, deviceOption, writeOption],
        notes: [aliasNote("sa"), devServerNote, oneTargetNote, devOutputNote("android")],
        examples: `akan start-android myapp --target default --env local
akan start-android myapp --device Pixel_10`,
      },
      {
        name: "start-desktop",
        signature:
          "akan start-desktop <app> [--target <target>] [--env <env>] [--release <boolean>] [--write <boolean>]",
        desc: l.trans({
          en: "Run a native target as a desktop app on this computer: macOS, Windows or Linux, whichever it is, since a desktop app builds only on its own OS. It works like `start-ios`, with no device or team to pick.",
          ko: "네이티브 타깃을 이 컴퓨터에서 데스크톱 앱으로 실행합니다. 데스크톱 앱은 자기 OS에서만 빌드되므로 macOS, Windows, Linux 중 지금 컴퓨터의 것을 씁니다. `start-ios`와 같이 동작하며, 고를 기기나 팀은 없습니다.",
        }),
        options: [targetOption, localEnvOption, releaseModeOption, writeOption],
        notes: [
          aliasNote("sd"),
          devServerNote,
          {
            name: l.trans({ en: "a server without --release", ko: "--release 없이 서버를 싣는 타깃" }),
            desc: l.trans({
              en: "For a target that carries its server, a dev server already answering on the app's dev port is used as it is. Otherwise `akan start <app>` runs in the same command, the app opens once it serves, and Ctrl+C or closing the app stops both. `--env` does not reach the dev server, which follows the shell, then the workspace `.env`.",
              ko: "서버를 싣는 타깃이면, 앱의 개발 포트에서 이미 응답하는 개발 서버가 있을 때 그대로 씁니다. 없으면 같은 명령에서 `akan start <app>`을 띄우고, 서버가 응답하면 앱을 엽니다. Ctrl+C를 누르거나 앱을 닫으면 둘 다 멈춥니다. `--env`는 개발 서버에 영향을 주지 않고, 개발 서버는 셸 값을, 없으면 워크스페이스 `.env`를 따릅니다.",
            }),
          },
          serverSwitchNote,
          carriedServerNote,
          binNote,
          oneTargetNote,
          devOutputNote("<macos|windows|linux>"),
        ],
        examples: `akan start-desktop myapp --target default
akan start-desktop myapp --target kiosk
akan start-desktop myapp --target kiosk --release true --env debug`,
      },
      {
        name: "build-ios",
        signature:
          "akan build-ios <app> [--target <target>] [--env <env>] [--debug <boolean>] [--write <boolean>] [--public-env <file>]",
        desc: l.trans({
          en: "Build the iOS app on the native runtime. It first makes a production web build against `--env`, then builds a simulator app for each target.",
          ko: "네이티브 런타임으로 iOS 앱을 빌드합니다. 먼저 `--env` 환경으로 배포용 웹 빌드를 만든 뒤 타깃마다 시뮬레이터용 앱을 빌드합니다.",
        }),
        options: [targetOption, debugEnvOption, debugBuildOption, writeOption, publicEnvOption],
        notes: [aliasNote("bi"), outputNote("ios")],
        examples: "akan build-ios myapp --target all --env debug",
      },
      {
        name: "build-android",
        signature:
          "akan build-android <app> [--target <target>] [--env <env>] [--debug <boolean>] [--write <boolean>] [--public-env <file>]",
        desc: l.trans({
          en: "Build an APK of the Android app on the native runtime. Like `build-ios`, it makes a production web build against `--env` first.",
          ko: "네이티브 런타임으로 Android 앱의 APK를 빌드합니다. `build-ios`처럼 먼저 `--env` 환경으로 배포용 웹 빌드를 만듭니다.",
        }),
        options: [targetOption, debugEnvOption, debugBuildOption, writeOption, publicEnvOption],
        notes: [
          aliasNote("ba"),
          {
            name: l.trans({ en: "signing", ko: "서명" }),
            desc: l.trans({
              en: "Signed with `~/.akan/native/debug.keystore`, which is fine for testing; a Play Store file comes from `release-android`.",
              ko: "`~/.akan/native/debug.keystore`로 서명하므로 테스트용입니다. Play Store에 낼 파일은 `release-android`로 만듭니다.",
            }),
          },
          outputNote("android"),
        ],
        examples: "akan build-android myapp --target all --env debug",
      },
      {
        name: "build-desktop",
        signature:
          "akan build-desktop <app> [--target <target>] [--env <env>] [--debug <boolean>] [--installer <boolean>] [--package <deb|pkg|msix>] [--arch <arm64|x64>] [--sign <boolean>] [--notarize <boolean>] [--write <boolean>] [--public-env <file>]",
        desc: (
          <>
            <div>
              {l.trans({
                en: "Build the desktop app on this computer's OS: a `.app` on macOS and an app folder on Windows and Linux. Like `build-ios`, it makes a production web build against `--env` first.",
                ko: "이 컴퓨터의 OS용 데스크톱 앱을 빌드합니다. macOS는 `.app`, Windows와 Linux는 앱 폴더입니다. `build-ios`처럼 먼저 `--env` 환경으로 배포용 웹 빌드를 만듭니다.",
              })}
            </div>
            <div className="mt-2">
              {l.trans({
                en: "A release build is signed only with `--sign`: the environment names which identity, a Developer ID on macOS (`AKAN_NATIVE_MACOS_*`) or an Authenticode certificate on Windows (`AKAN_NATIVE_WINDOWS_*`), and `--notarize` then has Apple notarize the signed macOS app.",
                ko: "release 빌드는 `--sign`을 줄 때만 서명합니다. 어떤 신원으로 서명할지는 환경 변수가 정합니다. macOS는 Developer ID(`AKAN_NATIVE_MACOS_*`), Windows는 Authenticode 인증서(`AKAN_NATIVE_WINDOWS_*`)이고, `--notarize`를 더하면 서명한 macOS 앱을 Apple이 공증합니다.",
              })}
            </div>
            <div className="mt-2">
              {l.trans({
                en: "An unsigned release build warns, since a downloaded copy is blocked or flagged. See the Desktop Release cheatsheet.",
                ko: "서명하지 않은 release 빌드는 경고합니다. 내려받은 사본이 막히거나 경고를 받기 때문입니다. 데스크톱 배포 치트시트를 보세요.",
              })}
            </div>
          </>
        ),
        options: [
          targetOption,
          debugEnvOption,
          debugBuildOption,
          {
            name: "--installer",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({
              en: "Also what a person downloads: on Windows `<file>-<version>-<arch>-setup.exe` with NSIS (`winget install NSIS.NSIS`), on macOS a `.dmg`, on Linux an `.AppImage` (needs `mksquashfs`) and a `.tar.gz` whose `install.sh` installs the folder that updates itself.",
              ko: "내려받을 파일도 만듭니다. Windows는 NSIS로 `<file>-<version>-<arch>-setup.exe`(`winget install NSIS.NSIS`), macOS는 `.dmg`, Linux는 `.AppImage`(`mksquashfs` 필요)와, `install.sh`가 스스로 업데이트하는 폴더를 설치하는 `.tar.gz`입니다.",
            }),
          },
          {
            name: "--package",
            type: "String",
            defaultValue: l.trans({ en: "none", ko: "없음" }),
            desc: l.trans({
              en: "Also a package the next one updates: `deb` on Linux, `pkg` for managed Macs, `msix` for the Microsoft Store.",
              ko: "다음 패키지로 업데이트하는 패키지도 만듭니다. Linux는 `deb`, macOS는 기기 관리용 `pkg`, Windows는 Microsoft Store용 `msix`입니다.",
            }),
          },
          {
            name: "--arch",
            type: "String",
            defaultValue: l.trans({ en: "this computer's", ko: "이 컴퓨터의 CPU" }),
            desc: l.trans({
              en: "The CPU a Windows or Linux app runs on: `arm64` or `x64`. The server's addons and `bin` follow it. A macOS app is Apple silicon (arm64) only.",
              ko: "Windows·Linux 앱이 도는 CPU입니다. `arm64` 또는 `x64`이고, 서버의 애드온과 `bin`도 따릅니다. macOS 앱은 Apple silicon(arm64)만 만듭니다.",
            }),
          },
          signOption,
          notarizeOption,
          writeOption,
          publicEnvOption,
        ],
        notes: [
          aliasNote("bd"),
          serverSwitchNote,
          carriedServerNote,
          binNote,
          {
            name: l.trans({ en: "installer", ko: "설치 프로그램" }),
            desc: l.trans({
              en: "It installs for the current user under `%LOCALAPPDATA%\\Programs`, where updates swap the app without an administrator, and adds the WebView2 Runtime where it is missing. `/S` installs silently and `/RUN` starts the app afterwards.",
              ko: "현재 사용자로 `%LOCALAPPDATA%\\Programs` 아래에 설치하므로 업데이트가 관리자 권한 없이 앱을 바꾸고, WebView2 Runtime이 없는 PC에는 함께 설치합니다. `/S`는 무인 설치, `/RUN`은 설치 뒤 실행입니다.",
            }),
          },
          {
            name: l.trans({ en: "reinstall", ko: "다시 설치" }),
            desc: l.trans({
              en: "`/D=<folder>` picks the install folder. Run again without it, the setup installs where the app already is; one started while another runs refuses to start.",
              ko: "`/D=<folder>`로 설치 폴더를 고릅니다. 이것 없이 다시 실행하면 앱이 이미 있는 폴더에 설치하고, 다른 설치 프로그램이 도는 동안 띄운 것은 시작하지 않습니다.",
            }),
          },
          outputNote("<macos|windows|linux>"),
        ],
        examples: `akan build-desktop myapp --target default
akan build-desktop myapp --target kiosk --env main
akan build-desktop myapp --installer true --env main
akan build-desktop myapp --installer true --env main --sign true --notarize true`,
      },
      {
        name: "release-ios",
        signature:
          "akan release-ios <app> [--target <target>] [--env <env>] [--team <team>] [--ad-hoc <boolean>] [--write <boolean>] [--allow-local-release <boolean>] [--public-env <file>]",
        desc: l.trans({
          en: "Build and sign the iOS app for an App Store release: an iPhone app and its `.ipa`. It defaults to the `main` backend and refuses `--env local` unless `--allow-local-release` is passed.",
          ko: "App Store 출시용으로 iOS 앱을 빌드하고 서명합니다. iPhone 앱과 그 `.ipa`를 만듭니다. 기본 백엔드는 `main`이고, `--allow-local-release` 없이 `--env local`을 주면 거부합니다.",
        }),
        options: [
          targetOption,
          releaseEnvOption,
          teamOption,
          {
            name: "--ad-hoc",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({
              en: "Sign with an ad-hoc profile instead of an App Store one.",
              ko: "App Store 프로필 대신 ad-hoc 프로필로 서명합니다.",
            }),
          },
          writeOption,
          allowLocalReleaseOption,
          publicEnvOption,
        ],
        notes: [
          {
            name: l.trans({ en: "signing", ko: "서명" }),
            desc: l.trans({
              en: "The certificate and profile are found among the ones Xcode keeps on this Mac: the profile must cover the app id and every capability the app asks for. The command prints the one it used.",
              ko: "이 Mac에 Xcode가 둔 인증서와 프로필 중에서 찾습니다. 프로필은 app id와 앱이 요청하는 모든 capability를 덮어야 합니다. 명령이 쓴 서명을 출력합니다.",
            }),
          },
          {
            name: l.trans({ en: "naming the signing", ko: "서명 지정" }),
            desc: l.trans({
              en: "When several fit: `AKAN_NATIVE_IOS_IDENTITY` (a certificate's name or SHA-1), `AKAN_NATIVE_IOS_PROFILES` (a folder of `.mobileprovision` files, relative to the app folder, searched instead of Xcode's), `AKAN_NATIVE_IOS_PROFILE` and `AKAN_NATIVE_IOS_WIDGETS_PROFILE` (one file each), and `AKAN_NATIVE_IOS_TEAM`, which `--team` overrides. `start-ios` on an iPhone reads them too.",
              ko: "여럿이 맞으면 환경 변수로 정합니다. `AKAN_NATIVE_IOS_IDENTITY`(인증서 이름이나 SHA-1), `AKAN_NATIVE_IOS_PROFILES`(앱 폴더 기준 `.mobileprovision` 폴더, Xcode의 폴더 대신 찾음), `AKAN_NATIVE_IOS_PROFILE`과 `AKAN_NATIVE_IOS_WIDGETS_PROFILE`(파일 하나씩), `AKAN_NATIVE_IOS_TEAM`(`--team`이 우선)입니다. iPhone에서 돌리는 `start-ios`도 읽습니다.",
            }),
          },
          outputNote("ios"),
        ],
        examples: `akan release-ios myapp --target all --env main
akan release-ios myapp --target default --ad-hoc true
akan release-ios myapp --env main --public-env store.env.json`,
      },
      {
        name: "release-android",
        signature:
          "akan release-android <app> [--assemble-type <type>] [--target <target>] [--env <env>] [--write <boolean>] [--allow-local-release <boolean>] [--public-env <file>]",
        desc: l.trans({
          en: "Build and sign the Android app for a Play Store release, as an AAB or an APK. Like `release-ios`, it defaults to `main` and refuses `--env local` without `--allow-local-release`.",
          ko: "Play Store 출시용으로 Android 앱을 AAB나 APK로 빌드하고 서명합니다. `release-ios`처럼 기본은 `main`이고, `--allow-local-release` 없이 `--env local`은 거부합니다.",
        }),
        options: [
          {
            name: "--assemble-type",
            type: "String",
            defaultValue: "aab",
            enumOrFlag: "aab | apk",
            desc: l.trans({
              en: "`aab` for a Play Store upload, `apk` for direct installs.",
              ko: "`aab`는 Play Store 업로드용, `apk`는 직접 설치용입니다.",
            }),
          },
          targetOption,
          releaseEnvOption,
          writeOption,
          allowLocalReleaseOption,
          publicEnvOption,
        ],
        notes: [androidSigningNote, outputNote("android")],
        examples: `akan release-android myapp --target all --env main
akan release-android myapp --assemble-type apk --target all --env main`,
      },
      {
        name: "add-native-library",
        signature:
          "akan add-native-library <library> <app-or-lib> [--plugin <id>] [--repository <url>] [--product <name>] [--no-audit]",
        desc: l.trans({
          en: "Give one of your native plugins an outside library: `group:artifact:version` on Maven, `https://<repository>@<version>` for a Swift package, or the `https` address of an XCFramework's `.zip`. It goes into `native/<plugin>/native-plugin.json` in place of another version, and is locked as `lock-native` does. A library that cannot be locked changes nothing.",
          ko: "네이티브 플러그인에 외부 라이브러리를 넣습니다. Maven은 `group:artifact:version`, Swift 패키지는 `https://<저장소>@<버전>`, XCFramework는 `.zip`의 `https` 주소로 적습니다. `native/<plugin>/native-plugin.json`에 적고(다른 버전이 있으면 바꿉니다) `lock-native`처럼 고정합니다. 고정할 수 없는 라이브러리면 아무것도 바뀌지 않습니다.",
        }),
        options: [
          {
            name: "--plugin",
            type: "String",
            defaultValue: l.trans({ en: "the library's name", ko: "라이브러리 이름" }),
            desc: l.trans({
              en: "The plugin that calls the library. A missing one is made, and so is its Kotlin or Swift class, for you to write.",
              ko: "라이브러리를 부르는 플러그인입니다. 없으면 만들고, 직접 채울 Kotlin이나 Swift 클래스도 만듭니다.",
            }),
          },
          {
            name: "--product",
            type: "String",
            desc: l.trans({
              en: "What the plugin links of a Swift package, by the name in the vendor's guide. Needed for a package.",
              ko: "플러그인이 링크할 Swift 패키지의 제품입니다. 회사 안내서에 있는 이름을 적으며, 패키지에는 꼭 필요합니다.",
            }),
          },
          {
            name: "--repository",
            type: "String",
            desc: l.trans({
              en: "The vendor's Maven address, for a library that Google's repository and Maven Central lack.",
              ko: "Google 저장소와 Maven Central에 없는 라이브러리를 받을 회사의 Maven 주소입니다.",
            }),
          },
          auditOption,
        ],
        notes: [
          {
            name: l.trans({ en: "in a lib", ko: "라이브러리에서" }),
            desc: l.trans({
              en: "It first says which apps ship the plugin, and locks those. Others get it once their `native.plugins` names it.",
              ko: "그 플러그인을 싣는 앱을 먼저 알려 주고 고정합니다. 나머지 앱은 `native.plugins`에 적으면 받습니다.",
            }),
          },
          {
            name: l.trans({ en: "when it stops", ko: "멈추면" }),
            desc: l.trans({
              en: "Stopped halfway, or when one app cannot be locked, it leaves every file as it was.",
              ko: "도중에 멈추거나 고정할 수 없는 앱이 있으면 모든 파일을 원래대로 둡니다.",
            }),
          },
        ],
        examples: `akan add-native-library com.example:login:2.1.0 myapp
akan add-native-library com.example:login:2.1.0 myapp --plugin login --repository https://maven.example.com/
akan add-native-library https://github.com/example/login-ios@2.1.0 myapp --plugin login --product Login`,
      },
      {
        name: "lock-native",
        signature: "akan lock-native <app> [--check] [--no-audit] [--accept-signer]",
        desc: l.trans({
          en: "Pin the Android and iOS libraries your native plugins bring. It finds what each library needs in turn, writes every file with its SHA-256 into `apps/<app>/native/native.lock.json`, and prints new permissions, components other apps can reach, required device features, licences, hosts and known vulnerabilities. Commit that file. A build only reads it, and stops when it does not fit the plugins.",
          ko: "네이티브 플러그인이 가져오는 Android와 iOS 라이브러리를 고정합니다. 각 라이브러리에 다시 필요한 것까지 찾아 모든 파일을 SHA-256과 함께 `apps/<app>/native/native.lock.json`에 쓰고, 새 권한, 다른 앱이 부를 수 있는 컴포넌트, 필요한 기기 기능, 라이선스, 받아 오는 호스트, 알려진 취약점을 출력합니다. 이 파일은 커밋합니다. 빌드는 이 파일을 읽기만 하며, 플러그인과 맞지 않으면 멈춥니다.",
        }),
        options: [
          {
            name: "--check",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({
              en: "Change nothing, and exit with 3 when the file is not right. Made for CI; it needs the network.",
              ko: "아무것도 바꾸지 않고, 파일이 맞지 않으면 3으로 끝냅니다. CI용이며 네트워크가 필요합니다.",
            }),
          },
          auditOption,
          {
            name: "--accept-signer",
            type: "Boolean",
            defaultValue: "false",
            desc: l.trans({
              en: "Take an iOS framework that another company signed than the locked one, or nobody.",
              ko: "고정된 것과 다른 회사가 서명했거나 서명이 없는 iOS 프레임워크를 받아들입니다.",
            }),
          },
        ],
        notes: [
          {
            name: l.trans({ en: "when", ko: "실행할 때" }),
            desc: l.trans({
              en: "Run it after you change the libraries in a `native-plugin.json`, and when a build asks for it after an update.",
              ko: "`native-plugin.json`의 라이브러리를 바꾼 뒤, 그리고 업데이트 후 빌드가 요청할 때 실행합니다.",
            }),
          },
          {
            name: l.trans({ en: "hashes", ko: "해시" }),
            desc: l.trans({
              en: "A locked version keeps its hash: if the server now gives another file, the command stops and names it.",
              ko: "고정된 버전의 해시는 바뀌지 않습니다. 서버가 다른 파일을 주면 명령이 그 이름을 알리고 멈춥니다.",
            }),
          },
          {
            name: l.trans({ en: "login", ko: "로그인" }),
            desc: l.trans({
              en: "For a host that asks for one: `AKAN_NATIVE_LOGIN_<HOST>` holds `<user>:<password>`. Only that host sees it.",
              ko: "로그인이 필요한 호스트에는 `AKAN_NATIVE_LOGIN_<HOST>`에 `<사용자>:<비밀번호>`를 둡니다. 그 호스트에만 보냅니다.",
            }),
          },
          {
            name: l.trans({ en: "iOS", ko: "iOS" }),
            desc: l.trans({
              en: "What iOS needs can only be locked on a Mac with Xcode. Elsewhere that part stays as it is, and what it lacks is printed.",
              ko: "iOS에 필요한 것은 Xcode가 있는 Mac에서만 고정할 수 있습니다. 다른 곳에서는 그 부분이 그대로 남고, 빠진 것을 출력합니다.",
            }),
          },
          {
            name: l.trans({ en: "vulnerabilities", ko: "취약점" }),
            desc: l.trans({
              en: "From osv.dev, for what Google's repository, Maven Central and public GitHub repositories hold. It stops nothing.",
              ko: "Google 저장소, Maven Central, 공개 GitHub 저장소에 있는 것을 osv.dev에서 확인합니다. 알림일 뿐 아무것도 멈추지 않습니다.",
            }),
          },
          {
            name: l.trans({ en: "sent to osv.dev", ko: "osv.dev에 보내는 것" }),
            desc: l.trans({
              en: "Names and versions of those, none from a vendor's own server. Nothing with `--check` or `--no-audit`.",
              ko: "그것들의 이름과 버전만 보내고, 회사 서버의 것은 보내지 않습니다. `--check`나 `--no-audit`이면 아무것도 보내지 않습니다.",
            }),
          },
        ],
        examples: `akan lock-native myapp
akan lock-native myapp --check`,
      },
      {
        name: "update-keygen",
        signature: "akan update-keygen <app> [--platform <platform>] [--target <target>]",
        desc: (
          <>
            <div>
              {l.trans({
                en: "Make, once per app id, the Ed25519 key update releases are signed with, and print its public key for `native.updates.publicKeys`. Run again, it reads the key it made. The key lives in `~/.akan/native/keys/<app id>.update.key`, or where `AKAN_NATIVE_UPDATE_KEY` points: keep it in the secret store the release machine reads, since an installed app takes no release it cannot verify.",
                ko: "업데이트 릴리스에 서명할 Ed25519 키를 app id마다 한 번 만들고, `native.updates.publicKeys`에 넣을 공개 키를 출력합니다. 다시 실행하면 만든 키를 읽습니다. 키는 `~/.akan/native/keys/<app id>.update.key`나 `AKAN_NATIVE_UPDATE_KEY`가 가리키는 곳에 있습니다. 설치된 앱은 검증할 수 없는 릴리스를 받지 않으므로, 릴리스 머신이 읽는 비밀 저장소에 보관합니다.",
              })}
            </div>
            <div className="mt-2">
              {l.trans({
                en: "An `appId` that differs per platform has a key per id, so name the `--platform` you publish for. It also prints the key's keyId, the name `publish-update --revoke` and `native.updates.revokedKeys` call it by.",
                ko: "`appId`가 플랫폼마다 다르면 id마다 키가 있으므로, 게시할 `--platform`을 적습니다. 키의 keyId도 출력하며, `publish-update --revoke`와 `native.updates.revokedKeys`는 키를 이 이름으로 부릅니다.",
              })}
            </div>
          </>
        ),
        options: [
          {
            name: "--platform",
            type: "String",
            defaultValue: "desktop",
            enumOrFlag: "desktop | android | ios",
            desc: l.trans({
              en: "The platform whose app id the key signs for.",
              ko: "키가 서명할 app id의 플랫폼입니다.",
            }),
          },
          targetOption,
        ],
        examples: `akan update-keygen myapp
akan update-keygen myapp --platform android`,
      },
      {
        name: "publish-update",
        signature:
          "akan publish-update <app> [--platform <platform>] [--target <target>] [--env <env>] [--channel <channel>] [--upload <s3://bucket/prefix>] [--arch <arm64|x64>] [--sign <boolean>] [--notarize <boolean>] [--revoke <keyId,...>] [--reset-sequence <boolean>] [--write <boolean>] [--allow-local-release <boolean>] [--republish <bundle>] [--pack <dir>]",
        desc: (
          <>
            <div>
              {l.trans({
                en: "Build a release and sign it for installed apps: the whole app for a desktop (this computer's OS and CPU, delta from the release before), the web bundle for Android and iOS. It writes the signed manifest and its files under `dist/native/<app>/<target>/updates`.",
                ko: "릴리스를 빌드해 설치된 앱용으로 서명합니다. 데스크톱은 앱 전체(이 컴퓨터의 OS와 CPU, 이전 릴리스와의 delta 포함), Android와 iOS는 웹 번들입니다. `dist/native/<app>/<target>/updates` 아래에 서명한 매니페스트와 파일을 씁니다.",
              })}
            </div>
            <div className="mt-2">
              {l.trans({
                en: "Upload this release's files to `native.updates.url` and its manifest last, or let `--upload` do it; do not upload the folder whole, since a phone's folder is also where `pack-update` writes by default.",
                ko: "이 릴리스의 파일을 `native.updates.url`에 올리고 매니페스트는 마지막에 올리거나, `--upload`에 맡깁니다. 폴더를 통째로 올리지는 않습니다. 폰의 폴더는 `pack-update`가 기본으로 쓰는 곳이기도 하기 때문입니다.",
              })}
            </div>
            <div className="mt-2">
              {l.trans({
                en: "A phone's manifest is one envelope per binary generation, `<platform>/<channel>/<nativeApi>.json`; a desktop's is `<os>-<arch>/<channel>/app.json`, plus `<channel>.json` and its `.sig` for apps built before it when the first key signs, which a CDN must not cache apart. A desktop release of a target that carries its server carries it too.",
                ko: "폰의 매니페스트는 바이너리 세대마다 봉투 하나(`<platform>/<channel>/<nativeApi>.json`), 데스크톱은 `<os>-<arch>/<channel>/app.json`입니다. 첫 키로 서명하면 그 이전에 빌드한 앱을 위해 `<channel>.json`과 `.sig`도 쓰며, CDN이 이 둘을 따로 캐시하지 않게 합니다. 서버를 싣는 타깃의 데스크톱 릴리스에는 서버도 들어갑니다.",
              })}
            </div>
          </>
        ),
        options: [
          {
            name: "--platform",
            type: "String",
            defaultValue: "desktop",
            enumOrFlag: "desktop | macos | windows | linux | android | ios",
            desc: l.trans({
              en: "`desktop` is this computer's OS and CPU. A named OS may be another computer's, with `--republish` only.",
              ko: "`desktop`은 이 컴퓨터의 OS와 CPU입니다. OS 이름을 직접 쓰면 다른 컴퓨터의 OS도 되며, `--republish`에서만 가능합니다.",
            }),
          },
          targetOption,
          releaseEnvOption,
          {
            name: "--channel",
            type: "String",
            desc: l.trans({
              en: "Default `updates.channel`, else `--env`. It names only the manifest written, not the channel the release follows.",
              ko: "기본값은 `updates.channel`, 없으면 `--env`입니다. 쓸 매니페스트만 정하고, 릴리스가 따르는 채널은 바꾸지 않습니다.",
            }),
          },
          {
            name: "--upload",
            type: "String",
            desc: l.trans({
              en: "`s3://<bucket>/<prefix>` to upload the release just published to: files first, then its signature and manifest or envelope; files the bucket holds are skipped. Nothing else goes (no `pack-update` record, no other channel's or native API's manifest), and nothing when that release is missing or fails a check. Credentials and endpoint come from `S3_*` or `AWS_*`; one target at a time.",
              ko: "방금 게시한 릴리스를 올릴 `s3://<bucket>/<prefix>`입니다. 파일을 먼저, 그다음 서명과 매니페스트(폰은 봉투)를 올리고, 버킷에 이미 있는 파일은 건너뜁니다. 그 밖의 것은 올리지 않으며(`pack-update`의 기록, 다른 채널이나 네이티브 API의 매니페스트), 릴리스가 없거나 검사에 걸리면 아무것도 올리지 않습니다. 자격 증명과 endpoint는 `S3_*`나 `AWS_*`에서 읽고 한 번에 타깃 하나만 받습니다.",
            }),
          },
          {
            name: "--arch",
            type: "String",
            defaultValue: l.trans({ en: "this computer's", ko: "이 컴퓨터의 CPU" }),
            enumOrFlag: "arm64 | x64",
            desc: l.trans({
              en: "Desktop only: the CPU of the apps the release updates, written to that CPU's feed folder. A macOS release is arm64 only.",
              ko: "데스크톱 전용입니다. 릴리스가 업데이트할 앱의 CPU이며, 그 CPU의 피드 폴더에 씁니다. macOS 릴리스는 arm64만 됩니다.",
            }),
          },
          {
            ...signOption,
            desc: l.trans({
              en: "Sign a desktop release with the identity `AKAN_NATIVE_MACOS_*` or `AKAN_NATIVE_WINDOWS_*` names. A signed installed app takes only a release signed the same way, so publish with `--sign` when the downloaded app was signed.",
              ko: "`AKAN_NATIVE_MACOS_*`나 `AKAN_NATIVE_WINDOWS_*`가 가리키는 신원으로 데스크톱 릴리스에 서명합니다. 서명된 설치 앱은 같은 방식으로 서명한 릴리스만 받으므로, 내려받은 앱이 서명돼 있었다면 `--sign`으로 게시합니다.",
            }),
          },
          notarizeOption,
          {
            name: "--revoke",
            type: "String",
            desc: l.trans({
              en: "keyIds of `updates.publicKeys` this release starts revoking, comma-separated.",
              ko: "이 릴리스가 폐기를 시작할 `updates.publicKeys`의 keyId를 쉼표로 나열합니다.",
            }),
          },
          {
            name: "--reset-sequence",
            type: "Boolean",
            defaultValue: "false",
            enumOrFlag: "-R",
            desc: l.trans({
              en: "With `--revoke`, apps compare the release with their binary's own build instead of the running release.",
              ko: "`--revoke`와 함께 쓰면, 앱이 릴리스를 실행 중인 릴리스 대신 바이너리 자체의 빌드와 비교합니다.",
            }),
          },
          writeOption,
          allowLocalReleaseOption,
          {
            name: "--republish",
            type: "String",
            enumOrFlag: "-b",
            desc: l.trans({
              en: "Desktop only: the bundle id of a release this target published, signed again as the channel's newest — a rollback, with no build. Any computer with the key does it, naming the OS and CPU with `--platform` and `--arch`: the release comes from the updates folder, else `updates.url`, and the channel's last sequence and revocations from `updates.url`.",
              ko: "데스크톱 전용입니다. 이 타깃이 게시한 릴리스의 번들 id이며, 빌드 없이 그 채널의 최신 릴리스로 다시 서명합니다(롤백). 키가 있는 컴퓨터면 어디서든 `--platform`과 `--arch`로 OS와 CPU를 지정해 할 수 있습니다. 릴리스는 updates 폴더, 없으면 `updates.url`에서, 채널의 마지막 순번과 폐기 목록은 `updates.url`에서 읽습니다.",
            }),
          },
          {
            name: "--pack",
            type: "String",
            enumOrFlag: "-d",
            desc: l.trans({
              en: "Desktop: a `pack-update --platform desktop` folder from elsewhere, signed here; target, env and arch come from it.",
              ko: "데스크톱 전용입니다. 다른 컴퓨터의 `pack-update --platform desktop` 폴더를 여기서 서명하며, 타깃·env·arch는 팩을 따릅니다.",
            }),
          },
        ],
        notes: [
          serverSwitchNote,
          {
            name: "--env",
            desc: l.trans({
              en: "An app takes releases on `updates.channel`, else on the `--env` it was built with: publish with that `--env`.",
              ko: "앱은 `updates.channel`, 없으면 빌드할 때의 `--env` 채널로 릴리스를 받습니다. 그 `--env`로 게시합니다.",
            }),
          },
          {
            name: "pilot",
            desc: l.trans({
              en: "A release keeps its build's channel: give a pilot group a target whose `updates.channel` is the pilot's.",
              ko: "릴리스는 빌드할 때의 채널을 가집니다. pilot 그룹에는 `updates.channel`이 pilot인 타깃을 씁니다.",
            }),
          },
          {
            name: l.trans({ en: "server change", ko: "서버 유무 변경" }),
            desc: l.trans({
              en: "Refused before it builds when the channel's last release differs in carrying a server, as installed apps would refuse it: publish on another channel (`updates.channel`) or remove its `<channel>` folder and `<channel>.json` from the output folder to start over.",
              ko: "채널의 직전 릴리스와 서버 유무가 다르면, 설치된 앱이 거부할 것이므로 빌드 전에 거부합니다. 다른 채널(`updates.channel`)로 게시하거나 출력 폴더에서 그 `<channel>` 폴더와 `<channel>.json`을 지워 새로 시작합니다.",
            }),
          },
          {
            name: l.trans({ en: "rollback", ko: "롤백" }),
            desc: l.trans({
              en: "A desktop app takes the republished archive whole. A phone goes back when you publish again from the earlier commit.",
              ko: "데스크톱 앱은 다시 게시한 아카이브를 통째로 받습니다. 폰은 이전 커밋에서 다시 게시하면 돌아갑니다.",
            }),
          },
          {
            name: l.trans({ en: "readable", ko: "공개" }),
            desc: l.trans({
              en: "Anyone who reaches `updates.url` can read the release; the updater sends no credentials. A desktop release is the whole app, the carried server's `private/` and env file included.",
              ko: "`updates.url`에 닿는 누구나 릴리스를 읽을 수 있고, 업데이터는 인증 정보를 보내지 않습니다. 데스크톱 릴리스는 앱 전체이므로 내장 서버의 `private/`와 env 파일도 들어 있습니다.",
            }),
          },
          {
            name: l.trans({ en: "revocation", ko: "폐기" }),
            desc: l.trans({
              en: "A release revokes `updates.revokedKeys`, the channel's published revocations and `--revoke` together, and is signed by a key listed after them all.",
              ko: "릴리스는 `updates.revokedKeys`, 그 채널에 게시된 폐기, `--revoke`를 합쳐 폐기하며, 그 모두보다 뒤에 나열된 키로 서명합니다.",
            }),
          },
          {
            name: l.trans({ en: "refused", ko: "거부" }),
            desc: l.trans({
              en: "Before the build: a keyId the ring lacks, over 16 revoked keys, `-R` revoking nothing, a signer not listed after them.",
              ko: "빌드 전에 거부합니다. 키링에 없는 keyId, 16개를 넘는 폐기, 폐기 없는 `-R`, 폐기하는 키보다 뒤에 있지 않은 서명 키입니다.",
            }),
          },
          {
            name: l.trans({ en: "leaked key", ko: "새어 나간 키" }),
            desc: l.trans({
              en: "Sign with a spare (`AKAN_NATIVE_UPDATE_KEY`), `--revoke` the key on every platform and channel, then list it in `updates.revokedKeys`.",
              ko: "예비 키(`AKAN_NATIVE_UPDATE_KEY`)로 서명해 모든 플랫폼과 채널에서 `--revoke`로 폐기한 뒤, `updates.revokedKeys`에 적습니다.",
            }),
          },
          {
            name: l.trans({ en: "native API", ko: "네이티브 API" }),
            desc: l.trans({
              en: "The CLI needs the native build API 0.17.0 or later in the app's akanjs: install matching versions of akanjs and @akanjs/cli.",
              ko: "CLI는 앱의 akanjs에 든 네이티브 빌드 API 0.17.0 이상이 필요합니다. akanjs와 @akanjs/cli를 맞는 버전으로 설치합니다.",
            }),
          },
        ],
        examples: `akan publish-update myapp --env main
akan publish-update myapp --target pilot --env main
akan publish-update myapp --env main --sign true --notarize true --upload s3://releases/myapp
akan publish-update myapp --platform android --env main
akan publish-update myapp --env main --republish 1.4.0-1795000000 --upload s3://releases/myapp
akan publish-update myapp --platform windows --arch x64 --republish 1.4.0-1795000000 --upload s3://releases/myapp
akan publish-update myapp --pack ./windows-x64-pack --upload s3://releases/myapp
AKAN_NATIVE_UPDATE_KEY=./spare.update.key akan publish-update myapp --platform ios --env main --revoke 0123456789abcdef`,
      },
      {
        name: "pack-update",
        signature:
          "akan pack-update <app> --platform <platform> [--target <target>] [--env <env>] [--out <dir>] [--against <bundle.json>] [--write <boolean>] [--allow-local-release <boolean>] [--public-env <file>] [--arch <arm64|x64>] [--sign <boolean>] [--notarize <boolean>] [--previous <archive>]",
        desc: (
          <>
            <div>
              {l.trans({
                en: "Pack an update unsigned, for a signer that keeps the key off this machine. Android and iOS pack the web bundle: `files/<sha256>`, `bundle.json` and `manifest.template.json`, whose signed envelope goes to `<platform>/<channel>/<nativeApi>.json`. `--platform desktop` packs this computer's app: `app/<tar sha256>.tar.gz` and its template, whose envelope goes to `<os>-<arch>/<channel>/app.json`.",
                ko: "키를 이 컴퓨터 밖에 두는 서명자를 위해 업데이트를 서명 없이 묶습니다. Android·iOS는 웹 번들을 묶습니다. `files/<sha256>`, `bundle.json`, `manifest.template.json`을 쓰고, 서명한 봉투는 `<platform>/<channel>/<nativeApi>.json`으로 갑니다. `--platform desktop`은 이 컴퓨터의 앱을 묶습니다. `app/<tar sha256>.tar.gz`와 템플릿을 쓰고, 봉투는 `<os>-<arch>/<channel>/app.json`으로 갑니다.",
              })}
            </div>
            <div className="mt-2">
              {l.trans({
                en: "The signer fills `channel`, `sequence` and `bundle` — `fillManifest`, `manifestBytes` and `updateEnvelope` of `akanjs/native/api` do it — and uploads the files before the envelope. `pack.json` is the record a pipeline reads.",
                ko: "서명자는 `channel`·`sequence`·`bundle`을 채우고(`akanjs/native/api`의 `fillManifest`·`manifestBytes`·`updateEnvelope`), 파일을 봉투보다 먼저 올립니다. `pack.json`은 파이프라인이 읽는 기록입니다.",
              })}
            </div>
            <div className="mt-2">
              {l.trans({
                en: "Exits 2 when `--against` says the bundle needs a new store build; any other failure, its build included, exits 1 and leaves no `pack.json` behind. `publish-update` does the same with a key on this machine.",
                ko: "`--against`가 새 스토어 빌드가 필요하다고 하면 종료 코드 2로 끝나고, 빌드를 포함한 그 밖의 실패는 1로 끝나며 `pack.json`을 남기지 않습니다. 이 컴퓨터의 키로 하는 것이 `publish-update`입니다.",
              })}
            </div>
          </>
        ),
        options: [
          {
            name: "--platform",
            type: "String",
            enumOrFlag: "ios | android | desktop | macos | windows | linux",
            desc: l.trans({
              en: "The app it updates. `desktop` is this computer's OS; a named OS fails on a computer of another.",
              ko: "업데이트할 앱입니다. `desktop`은 이 컴퓨터의 OS이고, OS 이름을 쓰면 다른 OS의 컴퓨터에서는 실패합니다.",
            }),
          },
          targetOption,
          releaseEnvOption,
          {
            name: "--out",
            type: "String",
            desc: l.trans({
              en: "Default `dist/native/<app>/<target>/updates/<platform>`; a desktop's is `<os>-<arch>`.",
              ko: "기본값은 `dist/native/<app>/<target>/updates/<platform>`이며, 데스크톱은 `<os>-<arch>`입니다.",
            }),
          },
          {
            name: "--against",
            type: "String",
            desc: l.trans({
              en: "Phones: the `bundle.json` of the store build it must run in: writes `compat.json`, and fails when the bundle needs a new binary.",
              ko: "폰 전용입니다. 이 번들이 돌아야 할 스토어 빌드의 `bundle.json`입니다. `compat.json`을 쓰고, 새 바이너리가 필요하면 실패합니다.",
            }),
          },
          writeOption,
          allowLocalReleaseOption,
          {
            ...publicEnvOption,
            defaultValue: "--against",
            desc: l.trans({
              en: "Inline exactly these `AKAN_PUBLIC_*` values: a JSON map or a `bundle.json`. Left out, the `--against` build's.",
              ko: "정확히 이 `AKAN_PUBLIC_*` 값만 넣습니다. JSON 맵이나 `bundle.json`이며, 생략하면 `--against` 빌드의 값입니다.",
            }),
          },
          {
            name: "--arch",
            type: "String",
            defaultValue: l.trans({ en: "this computer's", ko: "이 컴퓨터의 CPU" }),
            enumOrFlag: "arm64 | x64 · -c",
            desc: l.trans({
              en: "Desktop only: the CPU of the apps it updates. A macOS app is arm64 only.",
              ko: "데스크톱 전용입니다. 업데이트할 앱의 CPU이며, macOS 앱은 arm64만 됩니다.",
            }),
          },
          {
            ...signOption,
            desc: l.trans({
              en: "Desktop only: sign the packed app as `publish-update --sign` does. `pack.json` records who signed it.",
              ko: "데스크톱 전용입니다. `publish-update --sign`처럼 묶는 앱에 서명합니다. 누가 서명했는지는 `pack.json`에 남습니다.",
            }),
          },
          notarizeOption,
          {
            name: "--previous",
            type: "String",
            enumOrFlag: "-f",
            desc: l.trans({
              en: "Desktop only: the archive of the release the channel has now, a path or a URL of `<tar sha256>.tar.gz`. The pack then carries the delta from it.",
              ko: "데스크톱 전용입니다. 그 채널의 현재 릴리스 아카이브(`<tar sha256>.tar.gz`)의 경로나 URL이며, 주면 그로부터의 delta도 묶습니다.",
            }),
          },
        ],
        examples: `akan pack-update myapp --platform android --env main
akan pack-update myapp --platform ios --env main --against store/bundle.json
akan pack-update myapp --platform desktop --env main --sign true`,
      },
      {
        name: "push-update",
        signature:
          "akan push-update <app> [--platform <platform>] [--arch <arch>] [--target <target>] [--env <env>] [--channel <channel>] [--notes <text>] [--subspace <name>] [--host <url>] [--write <boolean>] [--allow-local-release <boolean>] [--pack <dir>] [--public-env <file>]",
        desc: (
          <>
            <div>
              {l.trans({
                en: "Pack an update as `pack-update` does, or take the folder it wrote with `--pack`, and upload it to the Akan Cloud project, which keeps the key, signs and publishes it. For a desktop app it uploads the release `publish-update` signed for the channel as it is, once its signature checks against `updates.publicKeys[0]`.",
                ko: "`pack-update`처럼 업데이트를 묶거나 `--pack`으로 그 명령이 만든 폴더를 받아 Akan Cloud 프로젝트에 올립니다. 키 보관과 서명, 게시는 그 프로젝트가 합니다. 데스크톱 앱이면 `publish-update`가 그 채널에 서명한 릴리스를 올리며, 서명이 `updates.publicKeys[0]`로 확인되면 그대로 올립니다.",
              })}
            </div>
            <div className="mt-2">
              {l.trans({
                en: "The channel defaults to the target's `updates.channel`. It exits 2 when the pack needs a new store build or the project rejects the release, and prints why; any other failure exits 1.",
                ko: "채널 기본값은 타깃의 `updates.channel`입니다. 팩에 새 스토어 빌드가 필요하거나 프로젝트가 릴리스를 거부하면 이유를 출력하고 2로 끝나며, 그 밖의 실패는 1로 끝납니다.",
              })}
            </div>
          </>
        ),
        options: [
          {
            name: "--platform",
            type: "String",
            enumOrFlag: "ios | android | desktop | macos | windows | linux",
            desc: l.trans({
              en: "The app it updates; `desktop` is this computer's OS. Required to pack; with `--pack` it defaults to the pack's.",
              ko: "업데이트할 앱이며, `desktop`은 이 컴퓨터의 OS입니다. 묶을 때는 꼭 적고, `--pack`이면 기본값이 팩의 것입니다.",
            }),
          },
          {
            name: "--arch",
            type: "String",
            enumOrFlag: "arm64 | x64",
            desc: l.trans({
              en: "The CPU of a desktop release. Defaults to this computer's.",
              ko: "데스크톱 릴리스의 CPU입니다. 기본값은 이 컴퓨터의 것입니다.",
            }),
          },
          {
            name: "--target",
            type: "String",
            desc: l.trans({
              en: "A key of `native.targets`. Left out, the only target, so an app with several needs it to pack; with `--pack`, the pack's.",
              ko: "`native.targets`의 키입니다. 생략하면 하나뿐인 타깃을 쓰므로, 타깃이 여럿인 앱은 묶을 때 꼭 적습니다. `--pack`이면 팩의 것입니다.",
            }),
          },
          {
            ...releaseEnvOption,
            desc: l.trans({
              en: "Backend environment the app connects to; with `--pack`, the pack's.",
              ko: "앱이 연결할 백엔드 환경입니다. `--pack`이면 팩의 것입니다.",
            }),
          },
          {
            name: "--channel",
            type: "String",
            defaultValue: "updates.channel",
            desc: l.trans({
              en: "The channel the project publishes the release on.",
              ko: "프로젝트가 릴리스를 게시할 채널입니다.",
            }),
          },
          {
            name: "--notes",
            type: "String",
            desc: l.trans({
              en: "Release notes the project shows with the release.",
              ko: "프로젝트가 릴리스와 함께 보여 줄 릴리스 노트입니다.",
            }),
          },
          cloudSubspaceOption,
          cloudHostOption,
          writeOption,
          {
            ...allowLocalReleaseOption,
            desc: l.trans({
              en: "Allow packing with `--env local`, or uploading a pack made with it.",
              ko: "`--env local`로 묶거나, 그렇게 묶은 팩을 올리는 것을 허용합니다.",
            }),
          },
          {
            name: "--pack",
            type: "String",
            enumOrFlag: "-d",
            desc: l.trans({
              en: "A folder `pack-update` already wrote, uploaded as it is instead of packing again. It must be this app's, and `--platform`, `--target` and `--env`, when given, must match it. A pack its `--against` check refused exits 2 without uploading.",
              ko: "`pack-update`가 이미 만든 폴더이며, 다시 묶지 않고 그대로 올립니다. 이 앱의 팩이어야 하고, `--platform`, `--target`, `--env`를 적었다면 팩과 같아야 합니다. `--against` 검사에서 거부된 팩이면 올리지 않고 2로 끝납니다.",
            }),
          },
          publicEnvOption,
        ],
        notes: [
          {
            name: "--subspace",
            desc: l.trans({
              en: "The subspace must declare the app in the root `akan.config.ts`, or the command stops before it packs.",
              ko: "subspace가 루트 `akan.config.ts`에 이 앱을 선언해야 하며, 아니면 묶기 전에 멈춥니다.",
            }),
          },
        ],
        examples: `akan push-update myapp --platform android --env main --notes "Fix the login screen"
akan publish-update myapp --env main && akan push-update myapp --platform desktop --env main
akan pack-update myapp --platform ios --env main --against store/bundle.json && akan push-update myapp --pack dist/native/myapp/default/updates/ios`,
      },
      {
        name: "register-binary",
        signature:
          "akan register-binary <app> --platform <platform> --distribution <distribution> [--target <target>] [--env <env>] [--subspace <name>] [--host <url>] [--write <boolean>] [--allow-local-release <boolean>] [--public-env <file>]",
        desc: l.trans({
          en: "After `release-ios` or `release-android`, register that store build with the Akan Cloud project, with a same-commit pack as its embedded bundle. Refused (exit 2) when the store build is not this commit's `--env` build: its web bundle, native API or update channel differs from the pack's, as when a later native build overwrote `build/<platform>/bundle.json`. Any other failure exits 1.",
          ko: "`release-ios`나 `release-android` 뒤에 그 스토어 빌드를 Akan Cloud 프로젝트에 등록하고, 같은 커밋의 팩을 내장 번들로 함께 올립니다. 스토어 빌드가 이 커밋의 `--env` 빌드가 아니면 거부하며(종료 코드 2), 웹 번들, 네이티브 API, 업데이트 채널 중 하나라도 팩과 다른 경우가 그렇습니다. 이후 네이티브 빌드가 `build/<platform>/bundle.json`을 덮어쓴 경우가 예입니다. 그 밖의 실패는 1로 끝납니다.",
        }),
        options: [
          {
            name: "--platform",
            type: "String",
            enumOrFlag: "ios | android",
            desc: l.trans({ en: "The store build to register.", ko: "등록할 스토어 빌드입니다." }),
          },
          {
            name: "--distribution",
            type: "String",
            enumOrFlag: "appStore | testFlight | playStore | playTesting | direct",
            desc: l.trans({ en: "Where the binary ships.", ko: "바이너리를 내보내는 곳입니다." }),
          },
          {
            ...targetOption,
            desc: l.trans({
              en: "One key of `native.targets` in `akan.config.ts`; `all` is not taken. Asked for when there are several.",
              ko: "`akan.config.ts`의 `native.targets` 키 하나이며 `all`은 받지 않습니다. 타깃이 여럿이면 물어봅니다.",
            }),
          },
          releaseEnvOption,
          cloudSubspaceOption,
          cloudHostOption,
          writeOption,
          allowLocalReleaseOption,
          {
            ...publicEnvOption,
            defaultValue: "the store build's",
            desc: l.trans({
              en: "Inline exactly these `AKAN_PUBLIC_*` values: a JSON map or a `bundle.json`. Left out, the store build's.",
              ko: "정확히 이 `AKAN_PUBLIC_*` 값만 넣습니다. JSON 맵이나 `bundle.json`이며, 생략하면 스토어 빌드의 값입니다.",
            }),
          },
        ],
        notes: [
          {
            name: "--subspace",
            desc: l.trans({
              en: "The subspace must declare the app in the root `akan.config.ts`, or the command stops before it packs.",
              ko: "subspace가 루트 `akan.config.ts`에 이 앱을 선언해야 하며, 아니면 묶기 전에 멈춥니다.",
            }),
          },
        ],
        examples: `akan release-android myapp --env main && akan register-binary myapp --platform android --distribution playTesting`,
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="application-cli" title={l.trans({ en: "Application CLI", ko: "애플리케이션 CLI" })}>
          <Docs.Title>{l.trans({ en: "Application CLI", ko: "애플리케이션 CLI" })}</Docs.Title>
          <Docs.Description>
            {l.trans({
              en: "These commands carry an app from creation to release: create it, run it locally, check and build it, then ship it as a native app.",
              ko: "앱을 만드는 순간부터 출시까지 쓰는 명령입니다. 앱을 만들고, 로컬에서 띄우고, 검사·빌드한 뒤 네이티브 앱으로 내보냅니다.",
            })}
            {catalogue.map((group) => (
              <Fragment key={group.label}>
                <Docs.SubSubTitle>{group.label}</Docs.SubSubTitle>
                <Docs.IntroTable type={l.trans({ en: "Command", ko: "명령" })} items={group.items} />
              </Fragment>
            ))}
          </Docs.Description>
        </Scroll.Slide>
        {commands.flatMap((command) => [
          <Divider key={`${command.name}-divider`} />,
          <CommandReferenceSlide key={command.name} command={command} />,
        ])}
        <Divider />
        <Scroll.Slide
          id="application-rules"
          title={l.trans({ en: "Rules Every Command Shares", ko: "모든 명령에 공통인 규칙" })}
        >
          <Docs.Title>{l.trans({ en: "Rules Every Command Shares", ko: "모든 명령에 공통인 규칙" })}</Docs.Title>
          <Docs.Description>
            <ul className="my-4 list-disc space-y-2 pl-5">
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Choosing the app.</strong> <code>&lt;app&gt;</code> is a folder name under{" "}
                      <code>apps/</code>. Leave it out and the CLI asks you to pick, or takes the only app there is.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>앱 지정.</strong> <code>&lt;app&gt;</code>은 <code>apps/</code> 아래 폴더 이름입니다.
                      생략하면 CLI가 고르라고 묻고, 앱이 하나뿐이면 그 앱을 씁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Without a terminal, a missing argument is an error.</strong> When stdin is piped or
                      closed, as in CI, a missing argument, option, app, library, package or module is not asked for:
                      the command fails at once with an error that says which is missing and, where there is a list,
                      what it may be.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>터미널이 없으면 빠진 인자는 오류입니다.</strong> CI처럼 stdin이 파이프로 이어졌거나 닫혀
                      있으면 빠진 인자, 옵션, 앱, 라이브러리, 패키지, 모듈을 묻지 않고, 무엇이 빠졌는지와, 고를 목록이
                      있으면 그 목록을 알리는 오류로 바로 멈춥니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Boolean options.</strong> <code>--fast</code> on its own means true. To turn an option
                      off, give the value: <code>--write false</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>불리언 옵션.</strong> <code>--fast</code>처럼 이름만 쓰면 true입니다. 끄려면 값을
                      붙입니다: <code>--write false</code>.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Short flags.</strong> Each option also answers to its first letter (<code>-w</code> for{" "}
                      <code>--write</code>) unless its row shows another. <code>--verbose</code> (<code>-v</code>) works
                      on every command.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>짧은 플래그.</strong> 옵션은 첫 글자로도 씁니다(<code>--write</code>는 <code>-w</code>).
                      다른 글자를 쓰는 옵션은 표에 따로 적혀 있고, <code>--verbose</code>(<code>-v</code>)는 모든
                      명령에서 씁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>--write</code> runs sync first.
                      </strong>{" "}
                      It is on by default, so generated files are fresh before the command runs.{" "}
                      <code>--write false</code> skips it.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>--write</code>는 sync를 먼저 실행합니다.
                      </strong>{" "}
                      기본으로 켜져 있어 명령 전에 생성 파일이 최신이 됩니다. 건너뛰려면 <code>--write false</code>를
                      줍니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The database mode.</strong> <code>start</code>, <code>build</code>, <code>script</code>,{" "}
                      <code>console</code>, <code>db-export</code> and <code>db-import</code> use the shell's{" "}
                      <code>AKAN_DATABASE_MODE</code>, which must be one the app declares, or else its first declared
                      mode.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>데이터베이스 모드.</strong> <code>start</code>, <code>build</code>, <code>script</code>,{" "}
                      <code>console</code>, <code>db-export</code>, <code>db-import</code>는 셸의{" "}
                      <code>AKAN_DATABASE_MODE</code>를 쓰고, 없으면 앱이 처음으로 선언한 모드를 씁니다. 셸에서 고른
                      모드는 앱이 선언한 것이어야 합니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />
        <Scroll.Slide id="application-short-names" title={l.trans({ en: "Short Names", ko: "줄임 명령" })}>
          <Docs.Title>{l.trans({ en: "Short Names", ko: "줄임 명령" })}</Docs.Title>
          <Docs.Description>
            <Docs.Table
              columns={[
                { key: "alias", label: l.trans({ en: "Short name", ko: "줄임 명령" }), code: true },
                { key: "command", label: l.trans({ en: "Runs", ko: "실행되는 명령" }), code: true },
              ]}
              rows={aliasRows}
            />
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
