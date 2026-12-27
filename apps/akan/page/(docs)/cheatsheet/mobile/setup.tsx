import { usePage } from "@apps/akan/client";
import { cardGridRecipe, Code, Divider, Docs, DocsToc, ExternalLink, panelRecipe } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";
import { Link } from "akanjs/ui";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "Native: 설정 | Akan.js" : "Native: Setup | Akan.js";
    const description =
      lang === "ko"
        ? "네이티브 설정과 플러그인 목록, Android·iOS·데스크톱 설정 단계."
        : "The native config, the plugin list, and the Android, iOS and desktop setup steps.";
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
    const stepList = "my-4 list-decimal space-y-2 pl-5";
    const inlineLink = "text-primary underline underline-offset-4 hover:no-underline";

    const termRows = [
      {
        name: l.trans({ en: "native runtime", ko: "네이티브 런타임" }),
        desc: l.trans({
          en: "@akanjs/native, shipped inside akanjs. It runs your web app in a WebView and reaches device APIs through plugins.",
          ko: "akanjs 안에 들어 있는 @akanjs/native입니다. 웹 앱을 WebView 안에서 실행하고, 플러그인으로 기기 기능을 쓰게 해 줍니다.",
        }),
      },
      {
        name: l.trans({ en: "CSR bundle", ko: "CSR 번들" }),
        desc: l.trans({
          en: "The single-page build of your app. The native app ships it, so keep `web.csr` on.",
          ko: "앱을 한 페이지짜리 웹 앱으로 빌드한 결과물입니다. 네이티브 앱에 이 번들이 들어가므로 `web.csr`을 끄면 안 됩니다.",
        }),
      },
      {
        name: "target",
        desc: l.trans({
          en: "One native app built from your Akan app. Its key in `native.targets` is the `--target` value.",
          ko: "Akan 앱 하나에서 만드는 네이티브 앱 하나입니다. `native.targets`의 키가 곧 `--target`에 넘기는 값입니다.",
        }),
      },
      {
        name: "appId",
        desc: l.trans({
          en: "The app's permanent ID: the package name on Android and the bundle ID on iOS.",
          ko: "앱의 고정 ID입니다. Android에서는 package name, iOS에서는 bundle ID가 됩니다.",
        }),
      },
      {
        name: "dist/native/<app>/<target>",
        desc: l.trans({
          en: "Each run's web root and builds for the target; generated and git-ignored, with no Xcode project to edit.",
          ko: "실행할 때마다 target의 웹 루트와 빌드를 쓰는 곳입니다. 생성되고 git에서 제외되며, 고칠 Xcode 프로젝트는 없습니다.",
        }),
      },
      {
        name: l.trans({ en: "plugin", ko: "플러그인" }),
        desc: l.trans({
          en: "A native runtime module such as camera or push. The app ships it when a permission or `native.plugins` names it.",
          ko: "카메라, 푸시 같은 네이티브 런타임 모듈입니다. 권한이나 `native.plugins`가 이름을 대면 앱에 들어갑니다.",
        }),
      },
    ];

    const flowCards = [
      {
        title: l.trans({ en: "1. Native config", ko: "1. native 설정" }),
        desc: l.trans({
          en: (
            <span>
              Name the app, fix its <code>appId</code>, and choose targets and permissions in{" "}
              <code>akan.config.ts</code>.
            </span>
          ),
          ko: (
            <span>
              <code>akan.config.ts</code>에서 앱 이름과 <code>appId</code>를 정하고, target과 권한을 고릅니다.
            </span>
          ),
        }),
      },
      {
        title: l.trans({ en: "2. Native plugins", ko: "2. 네이티브 플러그인" }),
        desc: l.trans({
          en: (
            <span>
              Permissions bring their plugin; name any other one in <code>native.plugins</code>.
            </span>
          ),
          ko: (
            <span>
              권한이 제 플러그인을 가져오고, 그 밖의 플러그인은 <code>native.plugins</code>에 적습니다.
            </span>
          ),
        }),
      },
      {
        title: "3. Android · iOS · Desktop",
        desc: l.trans({
          en: "Install the toolchains, run the app on a device, then set up signing and store builds.",
          ko: "개발 도구를 설치하고 기기에서 앱을 띄운 뒤, 서명과 스토어 빌드를 준비합니다.",
        }),
      },
      {
        title: l.trans({ en: "4. Verify", ko: "4. 확인" }),
        desc: l.trans({
          en: "Check each feature on a real device instead of stopping at a green build.",
          ko: "빌드 성공에서 멈추지 말고, 실제 기기에서 기능을 하나씩 확인합니다.",
        }),
      },
    ];

    const nativeFields = [
      {
        key: "appName",
        type: "string",
        default: l.trans({ en: "app name", ko: "앱 이름" }),
        desc: l.trans({
          en: "Name under the home-screen icon. A store listing may show a different name.",
          ko: "홈 화면 아이콘 아래에 보이는 이름입니다. 스토어 목록에는 다른 이름이 보일 수 있습니다.",
        }),
      },
      {
        key: "appId",
        type: "string",
        default: "com.<repo>.<app>",
        desc: l.trans({
          en: "Android package name and iOS bundle ID. Console and Firebase registrations must match it.",
          ko: "Android package name이자 iOS bundle ID입니다. 스토어 콘솔과 Firebase에 등록할 때도 똑같이 씁니다.",
        }),
      },
      {
        key: "version",
        type: "string",
        default: "0.0.1",
        desc: l.trans({
          en: "The version users see: Android `versionName` and iOS `CFBundleShortVersionString`.",
          ko: "사용자에게 보이는 버전입니다. Android `versionName`과 iOS `CFBundleShortVersionString`에 들어갑니다.",
        }),
      },
      {
        key: "buildNum",
        type: "number",
        default: "1",
        desc: l.trans({
          en: "Store build number: Android `versionCode`, iOS `CFBundleVersion`. Raise it for every store upload.",
          ko: "스토어 빌드 번호입니다. Android `versionCode`와 iOS `CFBundleVersion`에 들어가며, 스토어에 올릴 때마다 올립니다.",
        }),
      },
      {
        key: "permissions",
        type: "NativePermission[]",
        desc: l.trans({
          en: "Features to prepare: `barcode`, `bluetooth`, `camera`, `contacts`, `location`, `microphone`, `nfc`, `push`, `speech`.",
          ko: "준비할 기기 기능입니다. `barcode`, `bluetooth`, `camera`, `contacts`, `location`, `microphone`, `nfc`, `push`, `speech` 아홉 가지입니다.",
        }),
      },
      {
        key: "background",
        type: "NativeBackground[]",
        desc: l.trans({
          en: "What goes on while the app is not on the screen, such as `audio` or `transfers`. The background page lists them.",
          ko: "앱이 화면에 없을 때도 이어질 일입니다. `audio`, `transfers` 같은 이름을 적으며, 백그라운드 문서에 모두 있습니다.",
        }),
      },
      {
        key: "plugins",
        type: "string[]",
        desc: l.trans({
          en: "More runtime plugins, by builtin id such as `iap` or by absolute folder.",
          ko: "더 싣는 런타임 플러그인이며, `iap` 같은 내장 id나 절대 경로 폴더로 적습니다.",
        }),
      },
      {
        key: "localNetwork",
        type: "{ access?: boolean; services?: string[] }",
        desc: l.trans({
          en: "`access: true` to connect to devices or a server on the same network. `services` lists the types it looks for.",
          ko: "같은 네트워크의 기기나 서버에 연결하는 앱은 `access: true`로 둡니다. `services`에는 찾을 서비스 종류를 적습니다.",
        }),
      },
      {
        key: "health",
        type: "{ read?: string[]; write?: string[]; page: string }",
        desc: l.trans({
          en: "The kinds of health data the app reads and writes, and its page that says what it does with them.",
          ko: "앱이 읽고 쓰는 건강 데이터의 종류와, 그 데이터를 어디에 쓰는지 설명하는 페이지입니다.",
        }),
      },
      {
        key: "indexPath",
        type: "string",
        default: "/",
        desc: l.trans({
          en: "Home route. A deep link opens on top of it, and Android back returns to it before exiting.",
          ko: "앱의 홈 route입니다. 딥링크는 그 위에 열리고, Android 뒤로 가기는 앱을 닫기 전에 여기로 돌아옵니다.",
        }),
      },
      {
        key: "basePath",
        type: "string",
        desc: l.trans({
          en: "The client to open in a multi-client app, a `basePath` in `routes`. Leave it out without one.",
          ko: "다중 클라이언트 앱에서 열 클라이언트이며, `routes`에 선언한 `basePath`입니다. basePath가 없으면 적지 않습니다.",
        }),
      },
      {
        key: "serverUrl",
        type: "{ debug?, develop?, main? }",
        desc: l.trans({
          en: "The server each env's build calls. Default: the `routes` domain of its `basePath`; the build prints the one it chose.",
          ko: "env별 빌드가 호출하는 서버입니다. 기본값은 `basePath`의 `routes` 도메인이며, 빌드가 고른 주소를 출력합니다.",
        }),
      },
      {
        key: "allowedServerOrigins",
        type: "{ debug?, develop?, main? }",
        desc: l.trans({
          en: "Servers `setServerOrigin` may switch to at run time: `https://` origins, `https://*.<domain>` for any one label. Push on a desktop connects to these too. An update can change them.",
          ko: "`setServerOrigin`으로 실행 중에 옮겨 갈 수 있는 서버입니다. `https://` origin으로 적고, `https://*.<domain>`은 한 단계 아래 아무 이름입니다. 데스크톱 푸시도 이 서버에 연결합니다. 업데이트로 바꿀 수 있습니다.",
        }),
      },
      {
        key: "ios",
        type: "{ teamId?, infoPlist?, entitlements?, privacy?, files? }",
        desc: l.trans({
          en: "iOS only: the universal-link team, Info.plist and entitlement keys, privacy manifest, bundle files.",
          ko: "iOS 전용입니다. universal link용 팀, Info.plist·entitlements 키, 개인정보 매니페스트, 번들 파일을 적습니다.",
        }),
      },
      {
        key: "android",
        type: "{ googleServices?, push?, autoplay?, files?, manifest?, … }",
        desc: l.trans({
          en: "Android only: `googleServices` for FCM, how pushes show, app-link fingerprints, files, manifest XML.",
          ko: "Android 전용입니다. FCM용 `googleServices`, 푸시 표시, 앱 링크 fingerprint, 파일, manifest XML을 적습니다.",
        }),
      },
      {
        key: "desktop",
        type: "{ server?, recovery?, window?, screenCapture?, … }",
        desc: l.trans({
          en: "Desktop only: `server` carries the app's server, the rest keeps an app running unattended or without a window.",
          ko: "데스크톱 전용입니다. `server`는 앱의 서버를 싣고, 나머지는 지키는 사람이나 창이 없어도 앱을 계속 돌게 합니다.",
        }),
      },
      {
        key: "targets",
        type: "Record<string, AkanNativeSettings>",
        default: "{ default: {} }",
        desc: l.trans({
          en: "One entry per native app, keyed by the name `--target` takes. Each takes the fields above.",
          ko: "네이티브 앱마다 항목 하나이며, 키가 곧 `--target`에 넘기는 이름입니다. 각각 위 필드를 받습니다.",
        }),
      },
    ];

    const permissionRows = [
      {
        permission: "barcode",
        plugin: "`barcode`",
        ios: l.trans({ en: "Camera usage text, on macOS too", ko: "카메라 사용 안내 문구 (macOS도)" }),
        android: "`CAMERA`",
      },
      {
        permission: "bluetooth",
        plugin: "`bluetooth`",
        ios: l.trans({ en: "Bluetooth usage text, on macOS too", ko: "블루투스 사용 안내 문구 (macOS도)" }),
        android: l.trans({
          en: "`BLUETOOTH_SCAN`, `BLUETOOTH_CONNECT`. On Android 10 and 11 `ACCESS_FINE_LOCATION`",
          ko: "`BLUETOOTH_SCAN`, `BLUETOOTH_CONNECT`. Android 10과 11에서는 `ACCESS_FINE_LOCATION`",
        }),
      },
      {
        permission: "camera",
        plugin: l.trans({
          en: "`camera`: takes, picks and saves photos. On a desktop `saveToGallery` writes into the Pictures folder",
          ko: "`camera`. 사진을 찍고, 고르고, 저장합니다. 데스크톱에서 `saveToGallery`는 사진 폴더에 씁니다",
        }),
        ios: l.trans({ en: "Camera and photo library usage texts", ko: "카메라·사진 보관함 사용 안내 문구" }),
        android: l.trans({
          en: "None: the system camera and photo picker need none. Beside `barcode`, taking a photo asks for `CAMERA`",
          ko: "없음. 시스템 카메라와 사진 선택기는 권한이 필요 없습니다. `barcode`와 함께 쓰면 촬영할 때 `CAMERA`를 묻습니다",
        }),
      },
      {
        permission: "contacts",
        plugin: l.trans({
          en: "`contacts`: the whole address book, read-only",
          ko: "`contacts`. 주소록 전체 읽기 전용",
        }),
        ios: l.trans({ en: "Contacts usage text, on macOS too", ko: "연락처 사용 안내 문구 (macOS도)" }),
        android: "`READ_CONTACTS`",
      },
      {
        permission: "location",
        plugin: "`geolocation`",
        ios: l.trans({
          en: "Location usage texts, for always and while in use, on macOS too",
          ko: "위치 사용 안내 문구 (항상 / 사용 중, macOS도)",
        }),
        android: "`ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`",
      },
      {
        permission: "microphone",
        plugin: l.trans({
          en: "None: the page's `getUserMedia` uses it",
          ko: "없음. 페이지의 `getUserMedia`가 씁니다",
        }),
        ios: l.trans({ en: "Microphone usage text, on macOS too", ko: "마이크 사용 안내 문구 (macOS도)" }),
        android: "`RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`",
      },
      {
        permission: "nfc",
        plugin: "`nfc`",
        ios: l.trans({
          en: "NFC usage text and the tag-reading entitlement, for which the App ID needs NFC Tag Reading",
          ko: "NFC 사용 안내 문구와 태그 읽기 entitlement. App ID에 NFC Tag Reading이 켜져 있어야 합니다",
        }),
        android: "`NFC`",
      },
      {
        permission: "push",
        plugin: "`push`",
        ios: l.trans({
          en: "Remote-notification background mode and the `aps-environment` entitlement",
          ko: "원격 알림 백그라운드 모드와 `aps-environment` entitlement",
        }),
        android: l.trans({
          en: "`POST_NOTIFICATIONS` and the FCM module (needs `native.android.googleServices`)",
          ko: "`POST_NOTIFICATIONS`와 FCM 모듈 (`native.android.googleServices`가 필요합니다)",
        }),
      },
      {
        permission: "speech",
        plugin: l.trans({
          en: "None: the page's `webkitSpeechRecognition` uses it",
          ko: "없음. 페이지의 `webkitSpeechRecognition`이 씁니다",
        }),
        ios: l.trans({
          en: "Speech recognition and microphone usage texts, on macOS too",
          ko: "음성 인식·마이크 사용 안내 문구 (macOS도)",
        }),
        android: l.trans({ en: "What `microphone` adds", ko: "`microphone`과 같음" }),
      },
    ];

    const pageMediaRows = [
      {
        feature: l.trans({ en: "Camera, microphone", ko: "카메라, 마이크" }),
        macos: l.trans({ en: "The system asks once", ko: "시스템이 한 번 묻습니다" }),
        windows: l.trans({ en: "WebView2 asks once", ko: "WebView2가 한 번 묻습니다" }),
        linux: l.trans({
          en: "Open to the app's own pages. Set a time limit on `play()`: with WebKitGTK 2.52 on Ubuntu 26.04 some cameras never show a picture. Call `stop()` on the tracks before you clear the video's `srcObject`: the other way round can freeze the page",
          ko: "앱의 페이지에 바로 열립니다. Ubuntu 26.04의 WebKitGTK 2.52에서는 화면이 나오지 않는 카메라가 있으니 `play()`에 시간 제한을 두세요. 트랙을 먼저 `stop()`하고 `srcObject`를 비우세요. 순서가 바뀌면 페이지가 멈출 수 있습니다",
        }),
      },
      {
        feature: l.trans({ en: "Screen: `getDisplayMedia`", ko: "화면: `getDisplayMedia`" }),
        macos: l.trans({ en: "The system asks", ko: "시스템이 묻습니다" }),
        windows: l.trans({ en: "WebView2's picker", ko: "WebView2의 선택 창" }),
        linux: l.trans({
          en: "The desktop's sharing dialog, through its ScreenCast portal",
          ko: "데스크톱의 공유 대화상자 (ScreenCast 포털)",
        }),
      },
      {
        feature: l.trans({ en: "Location", ko: "위치" }),
        macos: l.trans({
          en: "For an app that lists `location`, through `useGeoLocation` only. The system asks once",
          ko: "`location`을 적은 앱에서 `useGeoLocation`으로만 됩니다. 시스템이 한 번 묻습니다",
        }),
        windows: l.trans({ en: "WebView2 asks once", ko: "WebView2가 한 번 묻습니다" }),
        linux: l.trans({
          en: "For an app that lists `location`, from GeoClue. Without a source there: `NOT_FOUND`",
          ko: "`location`을 적은 앱에 GeoClue가 줍니다. 출처가 없는 PC에서는 `NOT_FOUND`입니다",
        }),
      },
      {
        feature: l.trans({ en: "Calls: `RTCPeerConnection`", ko: "통화: `RTCPeerConnection`" }),
        macos: l.trans({ en: "Works", ko: "됩니다" }),
        windows: l.trans({ en: "Works", ko: "됩니다" }),
        linux: l.trans({
          en: "Missing in the engine of Ubuntu, Debian and Fedora",
          ko: "Ubuntu, Debian, Fedora의 엔진에는 없습니다",
        }),
      },
    ];

    const configPitfalls = [
      l.trans({
        en: (
          <>
            <strong>Pick a real appId.</strong> IDs with a segment like <code>example</code>, <code>myapp</code> or{" "}
            <code>test</code> are usually taken on Apple's portal, so phone signing fails.{" "}
            <code>akan doctor --ios</code> flags them.
          </>
        ),
        ko: (
          <>
            <strong>실제 appId를 쓰세요.</strong> <code>example</code>, <code>myapp</code>, <code>test</code> 같은
            단어가 들어간 ID는 Apple 포털에서 대개 이미 쓰이고 있어 실기기 서명이 실패합니다.{" "}
            <code>akan doctor --ios</code>가 이런 ID를 짚어 줍니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Keep the CSR bundle on.</strong> The native app ships it, so <code>{"web: { csr: false }"}</code>{" "}
            cannot sit next to a <code>native</code> block.
          </>
        ),
        ko: (
          <>
            <strong>CSR 번들을 켜 두세요.</strong> 네이티브 앱에 이 번들이 들어가므로{" "}
            <code>{"web: { csr: false }"}</code>와 <code>native</code> 블록은 함께 쓸 수 없습니다.
          </>
        ),
      }),
    ];

    const pluginColumns = [
      { key: "base", label: l.trans({ en: "Always", ko: "항상" }) },
      { key: "permission", label: l.trans({ en: "By a permission", ko: "권한으로" }), caption: "permissions" },
      { key: "config", label: l.trans({ en: "By name", ko: "이름으로" }), caption: "native.plugins" },
    ];
    const base = { base: true, permission: false, config: false };
    const byPermission = { base: false, permission: true, config: false };
    const byName = { base: false, permission: false, config: true };

    const pluginGroups = [
      {
        label: l.trans({ en: "What every Akan page may call", ko: "모든 Akan 페이지가 쓰는 것" }),
        rows: [
          {
            name: "app",
            desc: l.trans({
              en: "App info, the Android back button, deep-link events and app exit.",
              ko: "앱 정보, Android 뒤로 가기, 딥링크 이벤트, 앱 종료를 다룹니다.",
            }),
            marks: base,
          },
          {
            name: "app-state",
            desc: l.trans({ en: "Foreground and background changes.", ko: "앱이 앞·뒤로 오가는 변화를 알립니다." }),
            marks: base,
          },
          {
            name: "device",
            desc: l.trans({
              en: "The platform, model and device language.",
              ko: "플랫폼, 기종, 기기 언어를 읽습니다.",
            }),
            marks: base,
          },
          {
            name: "keyboard",
            desc: l.trans({
              en: "Reports the keyboard height so the screen can move with it.",
              ko: "키보드 높이를 알려 주어 화면이 따라 움직이게 합니다.",
            }),
            marks: base,
          },
          {
            name: "preferences",
            desc: l.trans({
              en: "On-device storage for settings, not for secrets.",
              ko: "설정값을 두는 기기 저장소입니다. 비밀 값은 두지 않습니다.",
            }),
            marks: base,
          },
          {
            name: "secure-storage",
            desc: l.trans({
              en: "The keychain or keystore, for secrets. The sign-in token is kept here.",
              ko: "비밀 값을 두는 키체인·키스토어입니다. 로그인 토큰을 여기에 둡니다.",
            }),
            marks: base,
          },
          {
            name: "browser · opener",
            desc: l.trans({
              en: "Opens a page in an in-app browser, or a link in the system.",
              ko: "앱 안 브라우저로 페이지를 열거나, 링크를 시스템에 넘깁니다.",
            }),
            marks: base,
          },
          {
            name: "auth-session",
            desc: l.trans({
              en: "The system sign-in sheet an OAuth flow opens.",
              ko: "OAuth 로그인이 여는 시스템 로그인 창입니다.",
            }),
            marks: base,
          },
          {
            name: "dialog · haptics",
            desc: l.trans({
              en: "System alerts and action sheets, and haptic feedback: on phones, and on a Mac's trackpad without `vibrate`.",
              ko: "시스템 알림창·액션 시트와 진동 피드백입니다. 진동은 휴대폰에서 되고, Mac의 트랙패드에서는 `vibrate`만 빼고 됩니다.",
            }),
            marks: base,
          },
        ],
      },
      {
        label: l.trans({ en: "Per feature", ko: "기능별" }),
        rows: [
          {
            name: "camera",
            desc: l.trans({
              en: "Camera and photo picker. Brought by `camera`.",
              ko: "카메라와 사진 선택입니다. `camera`가 가져옵니다.",
            }),
            marks: byPermission,
          },
          {
            name: "geolocation",
            desc: l.trans({
              en: "Current and watched location. Brought by `location`.",
              ko: "현재 위치와 위치 추적입니다. `location`이 가져옵니다.",
            }),
            marks: byPermission,
          },
          {
            name: "bluetooth",
            desc: l.trans({
              en: "Finds Bluetooth LE devices and talks to them, on phones and desktops. A preview, brought by `bluetooth`.",
              ko: "폰과 데스크톱에서 Bluetooth LE 장치를 찾아 통신합니다. 미리 보기이며, `bluetooth`가 가져옵니다.",
            }),
            marks: byPermission,
          },
          {
            name: "nfc",
            desc: l.trans({
              en: "Reads and writes NFC tags on phones. A preview, brought by `nfc`.",
              ko: "폰에서 NFC 태그를 읽고 씁니다. 미리 보기이며, `nfc`가 가져옵니다.",
            }),
            marks: byPermission,
          },
          {
            name: "push",
            desc: l.trans({
              en: "APNs on iOS, FCM on Android, your own server on desktops. Brought by `push`.",
              ko: "iOS는 APNs, Android는 FCM, 데스크톱은 직접 운영하는 서버입니다. `push`가 가져옵니다.",
            }),
            marks: byPermission,
          },
          {
            name: "contact-picker",
            desc: l.trans({
              en: "Lets the user pick or add a contact, with no permission.",
              ko: "권한 없이 사용자가 연락처를 고르거나 추가하게 합니다.",
            }),
            marks: byName,
          },
          {
            name: "calendar",
            desc: l.trans({
              en: "Opens the user's calendar with a filled-in event, with no permission.",
              ko: "권한 없이 내용을 채운 일정을 사용자의 캘린더에 엽니다.",
            }),
            marks: byName,
          },
          {
            name: "local-network",
            desc: l.trans({
              en: "Asks for the local network and finds printers and servers on it. Brought by `localNetwork`.",
              ko: "로컬 네트워크 권한을 묻고 그 안의 프린터와 서버를 찾습니다. `localNetwork`가 가져옵니다.",
            }),
            marks: byName,
          },
          {
            name: "health",
            desc: l.trans({
              en: "Reads and writes health data on phones. A preview, brought by `health`.",
              ko: "폰에서 건강 데이터를 읽고 씁니다. 미리 보기이며, `health`가 가져옵니다.",
            }),
            marks: byName,
          },
          {
            name: "iap",
            desc: l.trans({
              en: "In-app purchase: StoreKit 2 and Play Billing.",
              ko: "인앱 결제입니다. StoreKit 2와 Play Billing을 씁니다.",
            }),
            marks: byName,
          },
          {
            name: "barcode",
            desc: l.trans({
              en: "Apple's own code reader on iOS and macOS, for `Scanner` and `useBarcode`. Alone it asks for no camera.",
              ko: "iOS와 macOS에서 `Scanner`와 `useBarcode`가 쓰는 Apple의 코드 인식기입니다. 이것만으로는 카메라를 묻지 않습니다.",
            }),
            marks: byName,
          },
          {
            name: "store-review",
            desc: l.trans({
              en: "The store's review sheet, on iOS and in an app from the Microsoft Store. Called with `useStoreReview`.",
              ko: "iOS와 Microsoft Store에서 받은 앱에 스토어의 리뷰 창을 띄웁니다. `useStoreReview`로 부릅니다.",
            }),
            marks: byName,
          },
          {
            name: "appearance",
            desc: l.trans({
              en: "Light or dark for the whole app, and status bar icons that follow the page's theme color.",
              ko: "앱 전체의 라이트·다크 설정과, 페이지 테마 색을 따르는 상태 표시줄 아이콘입니다.",
            }),
            marks: byName,
          },
          {
            name: "biometric",
            desc: l.trans({
              en: "Asks for a face or a finger: phones, Touch ID on a Mac, Windows Hello with its PIN. Not on Linux.",
              ko: "얼굴이나 지문을 묻습니다. 휴대폰, Mac의 Touch ID, PIN도 받는 Windows Hello에서 되고 Linux에서는 되지 않습니다.",
            }),
            marks: byName,
          },
          {
            name: "sqlite",
            desc: l.trans({
              en: "A database on the device, in the SQL of the OS's SQLite: 3.22 on Android 10, 3.32 on 12 and 13, 3.44 on 15.",
              ko: "기기 안의 데이터베이스입니다. SQL은 OS의 SQLite를 따릅니다. Android 10은 3.22, 12·13은 3.32, 15는 3.44입니다.",
            }),
            marks: byName,
          },
          {
            name: "documents",
            desc: l.trans({
              en: "Saves into the person's own files and opens them again. Brought by `incoming.documents`.",
              ko: "사용자의 원본 파일에 저장하고 다시 엽니다. `incoming.documents`가 가져옵니다.",
            }),
            marks: byName,
          },
          {
            name: "share · contacts · …",
            desc: l.trans({
              en: "The runtime's other plugins, by id, or a plugin folder by its absolute path.",
              ko: "런타임의 다른 플러그인은 id로, 직접 만든 플러그인 폴더는 절대 경로로 적습니다.",
            }),
            marks: byName,
          },
        ],
      },
    ];

    const libraryCalls = [
      l.trans({
        en: '`launched` runs when the app\'s process starts: before the page, and without one when a notification starts it. In Swift it is `static func launched()`; in Kotlin `fun launched(app: Application)` in the companion object, with `"launched": true` under `android` in the manifest.',
        ko: '`launched`는 앱의 프로세스가 시작될 때, 페이지보다 먼저 실행됩니다. 알림이 앱을 깨우면 페이지 없이도 실행됩니다. Swift에서는 `static func launched()`, Kotlin에서는 companion object의 `fun launched(app: Application)`이며 manifest의 `android`에 `"launched": true`를 적습니다.',
      }),
      l.trans({
        en: "`claimsLink` gets every link the app is opened with. Return `true` for the answer of the library's own sign-in, and no page receives it as a deep link.",
        ko: "`claimsLink`는 앱을 연 링크를 모두 받습니다. 라이브러리의 로그인 응답이면 `true`를 돌려주며, 그 링크는 페이지에 딥링크로 가지 않습니다.",
      }),
      l.trans({
        en: "`onActivityResult`, on Android, gets the result of a screen the library opened by itself.",
        ko: "`onActivityResult`는 Android에서 라이브러리가 직접 연 화면의 결과를 받습니다.",
      }),
    ];

    const pluginNotes = [
      l.trans({
        en: (
          <>
            <strong>Nothing goes in package.json.</strong> The plugins ship inside akanjs, so the app installs no native
            package and pins no version of its own.
          </>
        ),
        ko: (
          <>
            <strong>package.json에는 아무것도 적지 않습니다.</strong> 플러그인은 akanjs 안에 들어 있으므로, 앱이
            네이티브 패키지를 설치하거나 버전을 따로 고정하지 않습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>A lib can claim a permission.</strong> A <code>{"<name>.plugin.ts"}</code> with a{" "}
            <code>native</code> block names the permission, its plugins, usage texts and Android permissions; every app
            that mounts the lib gets them, and it replaces the builtin entry for that permission.
          </>
        ),
        ko: (
          <>
            <strong>lib가 권한을 맡을 수 있습니다.</strong> <code>native</code> 블록을 가진{" "}
            <code>{"<name>.plugin.ts"}</code>가 권한, 그 플러그인, 사용 안내 문구, Android 권한을 적으면 그 lib를 쓰는
            모든 앱이 이를 받고, 그 권한의 기본 항목을 대신합니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>SQLite is the phone&apos;s own.</strong> SQL its version lacks is refused with{" "}
            <code>INVALID_ARGS</code>, and so is a query of more than 64 MB of rows on Android 10 to 14. An app from an
            older store build has no SQLite there at all, which <code>sqlite.isSupported()</code> tells.
          </>
        ),
        ko: (
          <>
            <strong>SQLite는 폰에 있는 것을 씁니다.</strong> 그 버전에 없는 SQL은 <code>INVALID_ARGS</code>로 거절하고,
            Android 10~14에서는 64MB가 넘는 결과도 거절합니다. 이전 스토어 빌드의 앱은 그 버전들에서 SQLite를 쓸 수
            없으며, <code>sqlite.isSupported()</code>로 알 수 있습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Rerun after a change.</strong> After changing permissions or <code>native</code>, run{" "}
            <code>start-ios</code>, <code>start-android</code> or a build command again; the app is generated anew each
            time.
          </>
        ),
        ko: (
          <>
            <strong>바꾼 뒤에는 다시 실행하세요.</strong> 권한이나 <code>native</code>를 바꾼 뒤에는{" "}
            <code>start-ios</code>, <code>start-android</code>, 빌드 명령 중 하나를 다시 실행합니다. 앱은 매번 새로
            만들어집니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Windows Hello always takes its PIN too.</strong> <code>biometric.isAvailable()</code> says{" "}
            <code>available: false</code> there. Look at <code>deviceCredential</code>, and ask with{" "}
            <code>allowDeviceCredential: true</code>, which on a Mac also takes the password.
          </>
        ),
        ko: (
          <>
            <strong>Windows Hello는 늘 PIN도 받습니다.</strong> 그래서 Windows에서 <code>biometric.isAvailable()</code>
            은 <code>available: false</code>입니다. <code>deviceCredential</code>을 보고{" "}
            <code>allowDeviceCredential: true</code>로 물으세요. Mac에서는 이 옵션이 암호도 받습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>
              <code>biometric</code> guards no value.
            </strong>{" "}
            It only answers whether the person is there. With it, <code>secureStorage.setLocked</code> and{" "}
            <code>getLocked</code> keep a secret that the phone hands out only after a face, a finger or the passcode.
            On a Mac they need a provisioning profile instead: see{" "}
            <Link href="/cheatsheet/mobile/desktop-release#signing" className={inlineLink}>
              Desktop Release
            </Link>
            .
          </>
        ),
        ko: (
          <>
            <strong>
              <code>biometric</code>은 값을 지켜 주지 않습니다.
            </strong>{" "}
            본인이 있는지만 답합니다. 이 플러그인이 있으면 <code>secureStorage.setLocked</code>와 <code>getLocked</code>
            로, 휴대폰이 얼굴, 지문, 암호를 확인한 뒤에만 내주는 비밀 값을 둘 수 있습니다. Mac에서는 대신 프로비저닝
            프로파일이 필요합니다.{" "}
            <Link href="/cheatsheet/mobile/desktop-release#signing" className={inlineLink}>
              데스크톱 배포
            </Link>
            를 보세요.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>A guarded secret stays on its phone.</strong> No backup carries it, and removing the passcode or
            screen lock deletes it: <code>getLocked</code> then gives <code>null</code> without asking. Look at{" "}
            <code>{`secureStorage.isSupported("setLocked")`}</code> first. It is false on Android 10 and in an app from
            an older store build.
          </>
        ),
        ko: (
          <>
            <strong>잠근 비밀 값은 그 휴대폰에만 있습니다.</strong> 백업에 들어가지 않고, 암호나 화면 잠금을 없애면
            지워져 <code>getLocked</code>가 묻지 않고 <code>null</code>을 줍니다. 먼저{" "}
            <code>{`secureStorage.isSupported("setLocked")`}</code>를 보세요. Android 10과 이전 스토어 빌드의 앱에서는
            false입니다.
          </>
        ),
      }),
    ];

    const printNotes = [
      l.trans({
        en: "Only the element reaches the paper, in the page's own style. `@media print` rules still apply, and a background is printed only with `print-color-adjust: exact`.",
        ko: "종이에는 그 요소만 페이지의 스타일 그대로 나옵니다. `@media print` 규칙도 적용되고, 배경은 `print-color-adjust: exact`일 때만 인쇄됩니다.",
      }),
      l.trans({
        en: "`send` ends when the system has the job, not when the paper is out: a printer that is off keeps it in its queue. A name the system does not know is `NOT_FOUND`.",
        ko: "`send`는 종이가 나왔을 때가 아니라 시스템이 작업을 받았을 때 끝납니다. 꺼진 프린터의 작업은 대기열에 남습니다. 시스템에 없는 이름은 `NOT_FOUND`입니다.",
      }),
      l.trans({
        en: "`paper` is in millimetres, with no margin unless you add one. Without `paper`, the printer's own is used, and an iPhone's PDF is A4 or Letter by its region.",
        ko: "`paper`의 단위는 밀리미터이고, 여백은 적지 않으면 0입니다. `paper`가 없으면 프린터의 용지를 쓰고, iPhone의 PDF는 지역에 따라 A4나 Letter입니다.",
      }),
      l.trans({
        en: "An app waits up to 5 seconds for the pictures and fonts of what it prints, also for pictures no one scrolled to. What takes longer is missing on paper.",
        ko: "앱은 인쇄할 부분의 그림과 글꼴을 5초까지 기다립니다. 스크롤해서 본 적 없는 그림도 마찬가지입니다. 더 오래 걸리는 것은 종이에 나오지 않습니다.",
      }),
      l.trans({
        en: "Android prints every background, and text in its own colour. In an app with a dark theme, set dark text on white with `@media print`.",
        ko: "Android는 배경을 모두 인쇄하고 글자도 제 색 그대로 인쇄합니다. 어두운 테마를 쓰는 앱은 `@media print`로 흰 바탕에 어두운 글자를 지정하세요.",
      }),
      l.trans({
        en: "The PDF of `toPdf` stays on the disk until the app starts again. `releaseFile(file)` from `akanjs/client/native` deletes it at once.",
        ko: "`toPdf`의 PDF는 앱을 다시 켤 때까지 디스크에 남습니다. `akanjs/client/native`의 `releaseFile(file)`이 바로 지웁니다.",
      }),
      l.trans({
        en: 'An app with `desktop.recovery: "reload"` refuses `open`, since nobody is there to close its dialog. `send` and `sendRaw` work in it.',
        ko: '`desktop.recovery: "reload"`인 앱은 대화상자를 닫을 사람이 없으므로 `open`을 거부합니다. `send`와 `sendRaw`는 됩니다.',
      }),
    ];

    const printColumns = [
      { key: "desktop", label: l.trans({ en: "Desktop", ko: "데스크톱" }) },
      { key: "iphone", label: "iPhone" },
      { key: "android", label: "Android" },
      { key: "browser", label: l.trans({ en: "Browser", ko: "브라우저" }) },
    ];

    const printGroups = [
      {
        label: l.trans({ en: "The page or one element", ko: "페이지 전체나 한 요소" }),
        rows: [
          {
            name: "open",
            desc: l.trans({ en: "The system's dialog", ko: "시스템의 대화상자" }),
            marks: { desktop: true, iphone: true, android: true, browser: true },
          },
          {
            name: "toPdf",
            desc: l.trans({ en: "A PDF file", ko: "PDF 파일" }),
            marks: { desktop: true, iphone: true, android: false, browser: false },
          },
          {
            name: "printers · send",
            desc: l.trans({ en: "Without asking", ko: "묻지 않고 인쇄" }),
            marks: { desktop: true, iphone: false, android: false, browser: false },
          },
        ],
      },
      {
        label: l.trans({ en: "A PDF or bytes of your own", ko: "가지고 있는 PDF나 바이트" }),
        rows: [
          {
            name: "open({ file })",
            desc: l.trans({ en: "The system's dialog", ko: "시스템의 대화상자" }),
            marks: { desktop: true, iphone: true, android: true, browser: false },
          },
          {
            name: "send({ file })",
            desc: l.trans({ en: "Without asking", ko: "묻지 않고 인쇄" }),
            marks: { desktop: true, iphone: false, android: false, browser: false },
          },
          {
            name: "sendRaw",
            desc: l.trans({ en: "In the printer's own language", ko: "프린터의 언어로" }),
            marks: { desktop: true, iphone: false, android: false, browser: false },
          },
        ],
      },
    ];

    const printFileNotes = [
      l.trans({
        en: "`sendFile` is for `send({ file })`, `sendRaw` for `sendRaw`. Without its setting a call answers `NOT_ALLOWED`. `open`, and `send` for the page, need neither.",
        ko: "`sendFile`은 `send({ file })`, `sendRaw`는 `sendRaw`의 설정입니다. 설정이 없으면 호출이 `NOT_ALLOWED`로 답합니다. `open`과 페이지를 인쇄하는 `send`에는 필요 없습니다.",
      }),
      l.trans({
        en: "`file` takes the bytes of a PDF, a `Blob`, or a file the app holds, such as one of `toPdf` or `filePicker`. A PDF that asks for a password is refused with `INVALID_ARGS`. Linux does not look: the queue takes it, and nothing is printed.",
        ko: "`file`에는 PDF의 바이트, `Blob`, 또는 `toPdf`나 `filePicker`가 준 파일처럼 앱이 가진 파일을 넣습니다. 암호가 걸린 PDF는 `INVALID_ARGS`로 거절됩니다. Linux는 확인하지 않습니다. 대기열이 받지만 아무것도 인쇄되지 않습니다.",
      }),
      l.trans({
        en: "A PDF keeps its own size, and is made smaller where it is larger than the paper. For a label, give `paper` the size of the label, without `margin`.",
        ko: "PDF는 제 크기대로 인쇄되고, 용지보다 크면 줄어듭니다. 라벨이라면 `paper`에 라벨의 크기를 `margin` 없이 적으세요.",
      }),
      l.trans({
        en: "`sendRaw` sends the bytes as they are: ESC/POS cuts the paper and opens the cash drawer, ZPL draws a label. An office printer prints such commands as stray characters.",
        ko: "`sendRaw`는 바이트를 그대로 보냅니다. ESC/POS로는 용지를 자르고 돈통을 열고, ZPL로는 라벨을 그립니다. 사무용 프린터는 이런 명령을 엉뚱한 글자로 찍습니다.",
      }),
      l.trans({
        en: "On Linux `send({ file })` and `sendRaw` need the `lp` command, from the package `cups-client`. Without it they answer `UNSUPPORTED`.",
        ko: "Linux에서 `send({ file })`과 `sendRaw`에는 `cups-client` 패키지의 `lp` 명령이 필요합니다. 없으면 `UNSUPPORTED`로 답합니다.",
      }),
    ];

    const androidCommandRows = [
      {
        command: "start-android",
        env: "local",
        result: l.trans({
          en: "Runs on an emulator or phone. `--release` ships the web build instead of the dev server.",
          ko: "에뮬레이터나 폰에서 실행합니다. `--release`를 주면 개발 서버 대신 웹 빌드를 넣습니다.",
        }),
      },
      {
        command: "build-android",
        env: "debug",
        result: l.trans({
          en: "An APK signed with a local debug key, to check that the app builds.",
          ko: "앱이 빌드되는지 확인하는, 로컬 debug 키로 서명한 APK를 만듭니다.",
        }),
      },
      {
        command: "release-android",
        env: "main",
        result: l.trans({
          en: "An AAB for the Play Store, or an APK with `--assemble-type apk`, signed with your upload key.",
          ko: "업로드 키로 서명한 Play Store용 AAB를 만듭니다. `--assemble-type apk`면 APK입니다.",
        }),
      },
    ];

    const iosCommandRows = [
      {
        command: "start-ios",
        env: "local",
        result: l.trans({
          en: "Runs on a simulator or phone. `--release` ships the web build instead of the dev server.",
          ko: "시뮬레이터나 폰에서 실행합니다. `--release`를 주면 개발 서버 대신 웹 빌드를 넣습니다.",
        }),
      },
      {
        command: "build-ios",
        env: "debug",
        result: l.trans({
          en: "A simulator app, to check that the app builds.",
          ko: "앱이 빌드되는지 확인하는 시뮬레이터용 앱을 만듭니다.",
        }),
      },
      {
        command: "release-ios",
        env: "main",
        result: l.trans({
          en: "An iPhone app and its `.ipa`, signed for the App Store.",
          ko: "App Store용으로 서명한 iPhone 앱과 그 `.ipa`를 만듭니다.",
        }),
      },
    ];

    const symbolRows = [
      {
        platform: "iOS",
        file: "<name>.app.dSYM, Widgets.appex.dSYM",
        use: l.trans({
          en: "Xcode's Organizer finds a dSYM on the Mac by itself. For a frame `Shop + 0x460`, run `atos -o <dSYM> -offset 0x460`.",
          ko: "Mac에 있는 dSYM은 Xcode Organizer가 스스로 찾습니다. `Shop + 0x460` 같은 프레임은 `atos -o <dSYM> -offset 0x460`으로 읽습니다.",
        }),
      },
      {
        platform: "Android",
        file: "mapping.txt",
        use: l.trans({
          en: "An AAB brings it to Play Console. For an APK run `retrace mapping.txt`, or a lambda of yours may show as an Akan class.",
          ko: "AAB에 들어 있어 Play Console이 이름을 스스로 보여 줍니다. APK는 SDK의 `retrace mapping.txt`로 읽습니다. 그 전에는 앱의 람다가 Akan의 클래스 이름으로 보일 수 있습니다.",
        }),
      },
      {
        platform: l.trans({ en: "macOS, Windows, Linux", ko: "macOS, Windows, Linux" }),
        file: ".dylib.dSYM, .pdb, .so.debug",
        use: l.trans({
          en: "`atos -o <dSYM> -offset 0x460` on macOS, WinDbg on Windows, `addr2line` or `gdb` on Linux.",
          ko: "macOS는 `atos -o <dSYM> -offset 0x460`, Windows는 WinDbg, Linux는 `addr2line`이나 `gdb`로 읽습니다.",
        }),
      },
    ];

    const commandColumns = [
      { key: "command", label: l.trans({ en: "Command", ko: "명령" }), code: true },
      { key: "env", label: l.trans({ en: "Default --env", ko: "기본 --env" }), code: true },
      { key: "result", label: l.trans({ en: "What you get", ko: "결과" }) },
    ];

    const commandFlags = [
      {
        key: "--target",
        type: "string",
        desc: l.trans({
          en: "A key of `native.targets`, or `all`. With a single target it is picked for you; `start-*` runs one at a time.",
          ko: "`native.targets`의 키나 `all`입니다. target이 하나뿐이면 자동으로 고르며, `start-*`는 한 번에 하나만 실행합니다.",
        }),
      },
      {
        key: "--env",
        type: "local | debug | develop | main",
        desc: l.trans({
          en: "The backend the app talks to. The default differs per command, as in the table above.",
          ko: "앱이 연결할 백엔드 환경입니다. 기본값은 위 표처럼 명령마다 다릅니다.",
        }),
      },
      {
        key: "--release",
        type: "boolean",
        default: "false",
        tags: ["start-*"],
        desc: l.trans({
          en: "Run a release build with the web build inside, so no dev server is needed.",
          ko: "웹 빌드를 담은 릴리스 빌드로 실행하므로 개발 서버가 필요 없습니다.",
        }),
      },
      {
        key: "--device",
        type: "string",
        tags: ["start-ios", "start-android"],
        desc: l.trans({
          en: "A simulator, emulator or device by id or name. A paired iPhone's name makes a signed phone build.",
          ko: "시뮬레이터, 에뮬레이터, 기기의 id나 이름입니다. 페어링한 iPhone 이름을 주면 서명한 폰 빌드를 만듭니다.",
        }),
      },
      {
        key: "-T, --team",
        type: "string",
        tags: ["start-ios", "release-ios"],
        desc: l.trans({
          en: "The Apple team id to sign with, when the Mac holds profiles of several teams.",
          ko: "Mac에 여러 팀의 프로필이 있을 때 서명에 쓸 Apple 팀 id입니다.",
        }),
      },
      {
        key: "--debug",
        type: "boolean",
        default: "false",
        tags: ["build-*"],
        desc: l.trans({ en: "A debug build instead of a release one.", ko: "릴리스 대신 디버그 빌드를 만듭니다." }),
      },
      {
        key: "--ad-hoc",
        type: "boolean",
        default: "false",
        tags: ["release-ios"],
        desc: l.trans({
          en: "Sign with an ad-hoc profile instead of an App Store one.",
          ko: "App Store 프로필 대신 ad-hoc 프로필로 서명합니다.",
        }),
      },
      {
        key: "--assemble-type",
        type: "aab | apk",
        default: "aab",
        tags: ["release-android"],
        desc: l.trans({
          en: "`aab` for a Play Store upload, `apk` to install the file directly.",
          ko: "`aab`는 Play Store 업로드용, `apk`는 파일을 직접 설치할 때 씁니다.",
        }),
      },
      {
        key: "-l, --allow-local-release",
        type: "boolean",
        default: "false",
        tags: ["release-*"],
        desc: l.trans({
          en: "Allow `--env local` in a release build. For local testing only.",
          ko: "릴리스 빌드에서 `--env local`을 허용합니다. 로컬 테스트용입니다.",
        }),
      },
    ];

    const signingNotes = [
      l.trans({
        en: (
          <>
            <strong>
              <code>MYAPP_RELEASE_STORE_FILE</code> is relative to the app folder.
            </strong>{" "}
            Keep the keystore under <code>secrets/</code>, never in <code>public/</code>.
          </>
        ),
        ko: (
          <>
            <strong>
              <code>MYAPP_RELEASE_STORE_FILE</code>은 앱 폴더 기준 경로입니다.
            </strong>{" "}
            keystore 파일은 <code>secrets/</code>에 두고, <code>public/</code>에는 두지 마세요.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Keep passwords out of git.</strong> A CI sets the same names as secrets. The passwords reach the
            signer through the environment, never the command line or the log.
          </>
        ),
        ko: (
          <>
            <strong>비밀번호는 git에 올리지 마세요.</strong> CI에서는 같은 이름을 secret으로 넣습니다. 비밀번호는
            명령줄이나 로그가 아니라 환경 변수로만 서명 도구에 전달됩니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Where the file lands.</strong> <code>dist/native/myapp/default/build/android</code>.{" "}
            <code>release-android</code> prints the path.
          </>
        ),
        ko: (
          <>
            <strong>결과물 위치.</strong> <code>dist/native/myapp/default/build/android</code>에 생기며,{" "}
            <code>release-android</code>가 경로를 출력합니다.
          </>
        ),
      }),
    ];

    const signingChecks = [
      l.trans({
        en: (
          <>
            Sign in to your team in Xcode (Settings › Accounts) and download its profiles, so the Mac holds an Apple
            Development certificate and a profile for the app ID. The runtime reads Xcode's profile folders; there is no
            project to open.
          </>
        ),
        ko: (
          <>
            Xcode(Settings › Accounts)에서 팀에 로그인하고 프로필을 내려받아, Mac에 Apple Development 인증서와 이 App
            ID의 프로필이 있게 합니다. 런타임은 Xcode의 프로필 폴더를 읽으며, 따로 열 프로젝트는 없습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            The profile's App ID is <code>native.appId</code>. A wildcard ID is used only when the app asks for neither
            push nor associated domains.
          </>
        ),
        ko: (
          <>
            프로필의 App ID가 <code>native.appId</code>와 같아야 합니다. 와일드카드 ID는 앱이 푸시도 associated
            domains도 요청하지 않을 때만 씁니다.
          </>
        ),
      }),
      l.trans({
        en: "For a phone run, the development profile lists that phone: register it once (build to it from Xcode, or add it on the developer site) and download the profile again. A release needs an Apple Distribution certificate and an App Store (or ad-hoc) profile.",
        ko: "폰에서 실행하려면 development 프로필에 그 폰이 들어 있어야 합니다. 폰을 한 번 등록하고(Xcode에서 그 폰으로 빌드하거나 개발자 사이트에서 추가) 프로필을 다시 내려받습니다. 출시에는 Apple Distribution 인증서와 App Store(또는 ad-hoc) 프로필이 필요합니다.",
      }),
      l.trans({
        en: "Run on a simulator first, then move to a phone for device-only features.",
        ko: "먼저 시뮬레이터에서 실행하고, 기기 전용 기능은 폰으로 옮겨 확인합니다.",
      }),
    ];

    const iosNotes = [
      l.trans({
        en: (
          <>
            <strong>
              <code>--device</code> picks the device.
            </strong>{" "}
            It takes a simulator's name or UDID, or a paired iPhone's name. Left out, a booted iPhone simulator is used,
            else the newest one is started.
          </>
        ),
        ko: (
          <>
            <strong>
              <code>--device</code>로 기기를 고릅니다.
            </strong>{" "}
            시뮬레이터 이름이나 UDID, 페어링한 iPhone 이름을 받습니다. 생략하면 켜져 있는 iPhone 시뮬레이터를 쓰고,
            없으면 가장 최신 것을 띄웁니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>The signing is found, not made.</strong> A phone run and a release pick the certificate and profile
            that fit, and print the one they used. <code>--team</code> chooses when several teams fit,{" "}
            <code>AKAN_NATIVE_IOS_IDENTITY</code> when one team has several certificates.
          </>
        ),
        ko: (
          <>
            <strong>서명은 만들지 않고 찾습니다.</strong> 폰 실행과 출시는 맞는 인증서와 프로필을 골라 쓰고, 무엇을
            썼는지 출력합니다. 여러 팀이 맞으면 <code>--team</code>으로, 한 팀에 인증서가 여럿이면{" "}
            <code>AKAN_NATIVE_IOS_IDENTITY</code>로 고릅니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>When nothing fits.</strong> The error lists every profile for the bundle ID and why it does not fit:
            expired, another team, a missing capability such as push, or the phone not in it.
          </>
        ),
        ko: (
          <>
            <strong>맞는 것이 없을 때.</strong> 오류가 그 bundle ID의 프로필마다 맞지 않는 이유를 보여 줍니다. 만료,
            다른 팀, 푸시 같은 capability 누락, 폰이 빠진 프로필 등입니다.
          </>
        ),
      }),
    ];

    const desktopPrereqs = [
      {
        name: "macOS",
        desc: l.trans({
          en: "Xcode command line tools (`xcode-select --install`).",
          ko: "Xcode command line tools (`xcode-select --install`).",
        }),
      },
      {
        name: "Windows",
        desc: l.trans({
          en: 'Visual Studio 2022 Build Tools with "Desktop development with C++".',
          ko: 'Visual Studio 2022 Build Tools의 "Desktop development with C++".',
        }),
      },
      {
        name: "Linux",
        desc: l.trans({
          en: "A C compiler, pkg-config, WebKitGTK 4.1, GTK 3 and libsoup 3 to build with; `squashfs-tools` for an installer.",
          ko: "C 컴파일러, pkg-config, WebKitGTK 4.1·GTK 3·libsoup 3 개발 패키지. 설치 프로그램에는 `squashfs-tools`.",
        }),
      },
    ];

    const desktopServerNotes = [
      l.trans({
        en: (
          <>
            <strong>Guard it like a network server.</strong> It listens on a loopback port, and any program on the
            computer can call it.
          </>
        ),
        ko: (
          <>
            <strong>네트워크 서버처럼 가드하세요.</strong> loopback 포트로 뜨며, 이 컴퓨터의 어떤 프로그램이든 그 포트를
            부를 수 있습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Anyone with the app can read what it carries.</strong> The server's <code>private/</code> (each
            lib's too), the <code>--env</code>'s <code>env.server.&lt;env&gt;.ts</code> and the libs' server env
            defaults ship in plain text, so keep cloud keys and license files out of them.
          </>
        ),
        ko: (
          <>
            <strong>앱에 실린 것은 누구나 읽을 수 있습니다.</strong> 서버의 <code>private/</code>(lib의 것도),{" "}
            <code>--env</code>의 <code>env.server.&lt;env&gt;.ts</code>, lib의 서버 env 기본값이 평문으로 실리므로
            클라우드 키나 라이선스 파일은 두지 마세요.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>
              Read runtime files from <code>AKAN_APP_DIR</code>.
            </strong>{" "}
            The server has no <code>public/</code>, and its working folder is its data folder, not the app.
          </>
        ),
        ko: (
          <>
            <strong>
              실행 중에 읽는 파일은 <code>AKAN_APP_DIR</code> 기준입니다.
            </strong>{" "}
            서버에는 <code>public/</code>이 없고, 작업 폴더는 앱이 아니라 데이터 폴더입니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Switching takes a reinstall.</strong> An installed app refuses an update that adds or drops the
            server, and the reinstall moves no data.
          </>
        ),
        ko: (
          <>
            <strong>켜고 끄려면 다시 설치해야 합니다.</strong> 설치된 앱은 서버를 더하거나 빼는 업데이트를 받지 않으며,
            다시 설치해도 데이터는 옮겨지지 않습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Stored data is migrated only if you ask for it.</strong> No migration reaches a user's computer
            until <code>desktop.server.migrate</code> is on, and new code must read every older shape until then.
          </>
        ),
        ko: (
          <>
            <strong>저장된 데이터는 켜야만 마이그레이션됩니다.</strong> <code>desktop.server.migrate</code>를 켜기
            전에는 사용자의 컴퓨터에서 마이그레이션이 돌지 않으므로, 새 코드가 이전 모양을 모두 읽어야 합니다.
          </>
        ),
      }),
    ];

    const updateNotes = [
      l.trans({
        en: (
          <>
            <strong>
              <code>updates.automatic: false</code> leaves a desktop app's timing to the app.
            </strong>{" "}
            It then neither looks for releases nor installs one at quit: a kiosk that applies at night calls{" "}
            <code>updates</code> itself.
          </>
        ),
        ko: (
          <>
            <strong>
              <code>updates.automatic: false</code>면 데스크톱 앱의 업데이트 시점을 앱이 정합니다.
            </strong>{" "}
            릴리스를 스스로 찾지도, 종료할 때 설치하지도 않으므로, 밤에 적용하는 키오스크라면 <code>updates</code>를
            직접 부릅니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Ask before you draw an update button.</strong> An app built with <code>--package</code> is updated
            by its package, so <code>updates.check()</code> finds nothing there and{" "}
            <code>updates.isSupported("download")</code> is false, as it is for <code>apply</code> and{" "}
            <code>setChannel</code>.
          </>
        ),
        ko: (
          <>
            <strong>업데이트 버튼은 지원하는지 물어보고 그리세요.</strong> <code>--package</code>로 만든 앱은 패키지가
            업데이트하므로, <code>updates.check()</code>는 아무것도 찾지 않고{" "}
            <code>updates.isSupported("download")</code>는 false입니다. <code>apply</code>와 <code>setChannel</code>도
            같습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>
              Pass the same <code>--env</code> to build and publish.
            </strong>{" "}
            An app takes only its channel's releases, <code>updates.channel</code> or else the <code>--env</code> it was
            built with, and <code>build-desktop</code> defaults to <code>debug</code> while <code>publish-update</code>{" "}
            defaults to <code>main</code>.
          </>
        ),
        ko: (
          <>
            <strong>
              빌드와 게시에 같은 <code>--env</code>를 주세요.
            </strong>{" "}
            앱은 자기 채널(<code>updates.channel</code>, 없으면 빌드할 때의 <code>--env</code>)의 릴리스만 받는데,{" "}
            <code>build-desktop</code>의 기본값은 <code>debug</code>, <code>publish-update</code>는 <code>main</code>
            입니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>A new release runs on trial</strong> until the page its visitor lands on is shown, and a carried
            server is up. A failed trial rolls back, and <code>check()</code> and <code>apply()</code> refuse meanwhile.
          </>
        ),
        ko: (
          <>
            <strong>새 릴리스는 시험 실행부터 합니다.</strong> 사용자가 도착한 페이지가 보이고 실린 서버가 뜰
            때까지이며, 실패하면 되돌리고, 그동안 <code>check()</code>와 <code>apply()</code>는 거부합니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Upload the manifest last, uncached behind a CDN.</strong> A phone's is one file,{" "}
            <code>&lt;platform&gt;/&lt;channel&gt;/&lt;nativeApi&gt;.json</code>, after <code>files/</code>. A desktop
            app's is <code>&lt;os&gt;-&lt;arch&gt;/&lt;channel&gt;/app.json</code>, after <code>app/</code>. An older
            desktop app reads <code>&lt;channel&gt;.json</code>, which goes up after its <code>.sig</code>: paired with
            another release's signature, it stops those apps updating.
          </>
        ),
        ko: (
          <>
            <strong>매니페스트는 마지막에, CDN에서 캐시하지 않고 올리세요.</strong> 폰의 매니페스트는{" "}
            <code>files/</code> 다음에 올리는 <code>&lt;platform&gt;/&lt;channel&gt;/&lt;nativeApi&gt;.json</code> 파일
            하나입니다. 데스크톱 앱의 매니페스트는 <code>app/</code> 다음에 올리는{" "}
            <code>&lt;os&gt;-&lt;arch&gt;/&lt;channel&gt;/app.json</code>입니다. 이전 데스크톱 앱이 읽는{" "}
            <code>&lt;channel&gt;.json</code>은 그 <code>.sig</code> 다음에 올리며, 다른 릴리스의 서명과 짝지어지면 그
            앱들의 업데이트가 멈춥니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>The server outlives the builds that call it.</strong> An app nobody updated keeps calling the
            endpoints it was built with, so{" "}
            <Link href="/cheatsheet/interface/endpoint#retire" className={inlineLink}>
              retire an endpoint
            </Link>{" "}
            instead of renaming it.
          </>
        ),
        ko: (
          <>
            <strong>서버는 옛 빌드의 호출도 받습니다.</strong> 업데이트하지 않은 앱은 빌드할 때의 endpoint를 계속
            부르므로, 이름을 바꾸지 말고{" "}
            <Link href="/cheatsheet/interface/endpoint#retire" className={inlineLink}>
              endpoint를 걷어내는 순서
            </Link>
            를 따르세요.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>
              <code>updates.url</code> is public.
            </strong>{" "}
            The updater sends no credentials, and a desktop release is the whole app, carried server included.
          </>
        ),
        ko: (
          <>
            <strong>
              <code>updates.url</code>은 공개됩니다.
            </strong>{" "}
            업데이터는 인증 정보를 보내지 않고, 데스크톱 릴리스는 실린 서버까지 포함한 앱 전체입니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>If an update key leaks, revoke it.</strong> A key revokes only those listed before it in{" "}
            <code>updates.publicKeys</code>, so keep spares after the signing key. Point{" "}
            <code>AKAN_NATIVE_UPDATE_KEY</code> at a spare's file and publish every platform on every channel with{" "}
            <code>--revoke &lt;keyId&gt;</code> (<code>akan update-keygen</code> prints a key's keyId). Then add the
            keyId to <code>updates.revokedKeys</code>, so every later release, signed with the spare, keeps revoking it,
            and keep it there after a new binary drops the key: older binaries still need it. A build already trusts
            none of the keys it lists. An older desktop app trusts only the first key and sees no release a spare signs:
            only a new install ends its trust.
          </>
        ),
        ko: (
          <>
            <strong>업데이트 키가 새면 폐기합니다.</strong> 키는 <code>updates.publicKeys</code>에서 자기보다 앞에 있는
            키만 폐기하므로, 예비 키를 서명 키 뒤에 둡니다. <code>AKAN_NATIVE_UPDATE_KEY</code>로 예비 키 파일을 고르고
            모든 채널에서 모든 플랫폼을 <code>--revoke &lt;keyId&gt;</code>로 게시합니다(keyId는{" "}
            <code>akan update-keygen</code>이 출력합니다). 그다음 그 keyId를 <code>updates.revokedKeys</code>에 넣어,
            예비 키로 서명하는 이후 릴리스가 모두 폐기를 이어 가게 하고, 새 바이너리에서 그 키를 뺀 뒤에도 남겨 둡니다.
            옛 바이너리는 계속 폐기를 받아야 합니다. 빌드는 이 목록의 키를 처음부터 믿지 않습니다. 이전 데스크톱 앱은 첫
            키만 믿으므로 예비 키로 서명한 릴리스를 보지 못하며, 그 신뢰는 새로 설치해야 끝납니다.
          </>
        ),
      }),
    ];

    const symptomRows = [
      {
        symptom: "`camera.takePhoto() is not supported on ios`",
        check: l.trans({
          en: "The target does not ship that plugin. Add its permission, or name it in `native.plugins`, then run again.",
          ko: "target에 그 플러그인이 들어 있지 않습니다. 권한을 적거나 `native.plugins`에 이름을 적고 다시 실행합니다.",
        }),
      },
      {
        symptom: l.trans({ en: "`No dev server answers on …`", ko: "`No dev server answers on …`" }),
        check: l.trans({
          en: "A dev build loads its pages from `akan start myapp`. Start it first, or pass `--release`.",
          ko: "개발 빌드는 `akan start myapp`에서 화면을 불러옵니다. 먼저 켜거나 `--release`를 줍니다.",
        }),
      },
      {
        symptom: l.trans({
          en: "A save reloads the whole app instead of updating it in place",
          ko: "저장하면 그 자리에서 바뀌지 않고 앱 전체가 다시 뜸",
        }),
        check: l.trans({
          en: "Expected after a `*.constant.ts` change, a route added or removed, or a new dependency; other edits apply in place.",
          ko: "`*.constant.ts` 변경, 라우트 추가·삭제, 새 의존성 뒤에는 정상입니다. 나머지 수정은 그 자리에서 바뀝니다.",
        }),
      },
      {
        symptom: l.trans({
          en: "No permission prompt, or an iOS crash on first use",
          ko: "권한 창이 뜨지 않거나, iOS에서 처음 쓸 때 앱이 꺼짐",
        }),
        check: l.trans({
          en: "Add the feature to `permissions` and rerun, so the usage text and native entries are written.",
          ko: "`permissions`에 기능을 적고 다시 실행해, 사용 안내 문구와 네이티브 설정이 들어가게 합니다.",
        }),
      },
      {
        symptom: l.trans({ en: "A native file is missing", ko: "네이티브 파일이 없음" }),
        check: l.trans({
          en: "`ios.files` keys are bundle paths, `android.files` keys `res/…` or `assets/…`; values are app-relative.",
          ko: "`ios.files`의 키는 앱 번들 안 경로, `android.files`의 키는 `res/…`나 `assets/…`이고, 값은 앱 폴더 기준 경로입니다.",
        }),
      },
      {
        symptom: l.trans({ en: "A notification tap opens the wrong screen", ko: "알림을 누르면 엉뚱한 화면이 열림" }),
        check: l.trans({
          en: 'Send `url: "/some/path"` in the data and check that the tap opens that CSR route.',
          ko: '데이터에 `url: "/some/path"`를 넣어 보내고, 누르면 그 CSR route가 열리는지 확인합니다.',
        }),
      },
    ];

    const pushChecks = [
      {
        title: l.trans({ en: "Android push", ko: "Android 푸시" }),
        items: [
          l.trans({
            en: "The package name matches the Android app registered in Firebase.",
            ko: "package name이 Firebase에 등록한 Android 앱과 같습니다.",
          }),
          l.trans({
            en: (
              <>
                <code>native.android.googleServices</code> points at that app's <code>google-services.json</code>.
              </>
            ),
            ko: (
              <>
                <code>native.android.googleServices</code>가 그 앱의 <code>google-services.json</code>을 가리킵니다.
              </>
            ),
          }),
          l.trans({
            en: "The notification permission is granted on the phone.",
            ko: "폰에서 알림 권한을 허용했습니다.",
          }),
          l.trans({
            en: "The server's Firebase credentials are for the same project.",
            ko: "서버의 Firebase 인증 정보가 같은 프로젝트의 것입니다.",
          }),
        ],
      },
      {
        title: l.trans({ en: "iOS push", ko: "iOS 푸시" }),
        items: [
          l.trans({ en: "You test on a real device.", ko: "실기기에서 테스트합니다." }),
          l.trans({
            en: (
              <>
                The profile allows push; <code>aps-environment</code> follows it, <code>development</code> for a phone
                run and <code>production</code> for a release.
              </>
            ),
            ko: (
              <>
                프로필이 푸시를 허용합니다. <code>aps-environment</code>는 프로필을 따라 폰 실행에서는{" "}
                <code>development</code>, 출시에서는 <code>production</code>입니다.
              </>
            ),
          }),
          l.trans({
            en: "The server holds an APNs key (team ID, key ID, the .p8 file) for this bundle ID; iOS push does not go through Firebase.",
            ko: "서버에 이 bundle ID의 APNs 키(팀 ID, 키 ID, .p8 파일)가 있습니다. iOS 푸시는 Firebase를 거치지 않습니다.",
          }),
        ],
      },
    ];

    const nextLinks = [
      {
        href: "/references/akanjs/native/overview",
        title: l.trans({ en: "Every Native Feature", ko: "네이티브 기능 전체" }),
        desc: l.trans({
          en: "What an app can call, and where each feature works.",
          ko: "앱이 부를 수 있는 기능과 기능마다 되는 플랫폼입니다.",
        }),
      },
      {
        href: "/cheatsheet/mobile/push",
        title: l.trans({ en: "Push Notifications", ko: "푸시 알림" }),
        desc: l.trans({
          en: "APNs, FCM and the client API, per platform.",
          ko: "플랫폼별 APNs, FCM 설정과 클라이언트 API입니다.",
        }),
      },
      {
        href: "/cheatsheet/mobile/links",
        title: l.trans({ en: "Deep Links", ko: "딥링크" }),
        desc: l.trans({
          en: "Custom URL schemes and verified HTTPS app links.",
          ko: "커스텀 URL scheme과 검증된 HTTPS 앱 링크입니다.",
        }),
      },
      {
        href: "/docs/core/config#native",
        title: l.trans({ en: "Every Native Field", ko: "native 필드 전체" }),
        desc: l.trans({
          en: "Icons, splash images, files and the ios, android and desktop sections.",
          ko: "아이콘, 스플래시 이미지, 파일, ios·android·desktop 섹션까지 모두 봅니다.",
        }),
      },
      {
        href: "/references/cli/application",
        title: l.trans({ en: "CLI Reference", ko: "CLI 레퍼런스" }),
        desc: l.trans({
          en: "Every flag of the native commands.",
          ko: "네이티브 명령의 모든 플래그입니다.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="overview" title={l.trans({ en: "Native Setup Flow", ko: "네이티브 설정 흐름" })}>
          <Docs.Title>{l.trans({ en: "Native Setup Flow", ko: "네이티브 설정 흐름" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "An Akan native app is your CSR web app running inside a native shell that akanjs's own runtime generates for iOS and Android, and for macOS, Windows and Linux too. The web app owns the pages and business logic. The shell owns the package ID, device permissions, plugins, native files, signing and store builds, all declared in akan.config.ts.",
                ko: "Akan 네이티브 앱은 akanjs의 자체 런타임이 iOS·Android용으로, 그리고 macOS·Windows·Linux용으로도 만들어 내는 네이티브 셸 안에서 CSR 웹 앱을 실행한 것입니다. 페이지와 비즈니스 로직은 웹 앱이 맡습니다. 패키지 ID, 기기 권한, 플러그인, 네이티브 파일, 서명, 스토어 빌드는 셸이 맡으며, 모두 akan.config.ts에 선언합니다.",
              })}
            </div>
            <Docs.SubSubTitle>
              {l.trans({ en: "Words used on this page", ko: "이 페이지에서 쓰는 말" })}
            </Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Term", ko: "용어" })} items={termRows} />
            <Docs.SubSubTitle>{l.trans({ en: "Four steps", ko: "네 단계" })}</Docs.SubSubTitle>
            <div className={cardGridRecipe({ cols: "mdTwo" }, "my-4")}>
              {flowCards.map(({ title, desc }, idx) => (
                <div key={idx} className={panelRecipe({ radius: "lg", padding: "sm" }, "min-w-0")}>
                  <div className="font-semibold text-primary">{title}</div>
                  <div className="mt-1 text-sm text-foreground/70">{desc}</div>
                </div>
              ))}
            </div>
            <div>
              {l.trans({
                en: "Push notifications and deep links are optional. Set them up after this page, and only if the app needs them.",
                ko: "푸시 알림과 딥링크는 선택 기능입니다. 이 페이지를 끝낸 뒤, 앱에 필요할 때만 설정하세요.",
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="native-config" title={l.trans({ en: "Native Config", ko: "native 설정" })}>
          <Docs.Title>{l.trans({ en: "Native Config", ko: "native 설정" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    The <code>native</code> block in <code>akan.config.ts</code> describes the native app: its name, ID,
                    version and permissions, with what only one platform reads under <code>ios</code>,{" "}
                    <code>android</code> or <code>desktop</code>. An app that ships one native app needs nothing more:
                  </span>
                ),
                ko: (
                  <span>
                    <code>akan.config.ts</code>의 <code>native</code> 블록이 네이티브 앱의 이름, ID, 버전, 권한을
                    정하고, 한 플랫폼만 읽는 값은 <code>ios</code>, <code>android</code>, <code>desktop</code> 아래에
                    둡니다. 네이티브 앱을 하나만 내는 앱은 이것으로 충분합니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/akan.config.ts"
              code={`import type { AppConfig } from "akanjs";

const config: AppConfig = {
  native: {
    appName: "Acme Shop",
    appId: "com.acme.shop",
    version: "1.0.0",
    buildNum: 1,
    indexPath: "/home",
    permissions: ["camera", "push"],
    android: { googleServices: "secrets/google-services.json" },
  },
};

export default config;`}
            />
            <Docs.OptionTable items={nativeFields} />
            <div>
              {l.trans({
                en: (
                  <span>
                    Icons, splash images and deep links are also <code>native</code> fields; see{" "}
                    <Link href="/docs/core/config#native" className={inlineLink}>
                      Config
                    </Link>{" "}
                    and{" "}
                    <Link href="/cheatsheet/mobile/links" className={inlineLink}>
                      Deep Links
                    </Link>
                    .
                  </span>
                ),
                ko: (
                  <span>
                    아이콘, 스플래시 이미지, 딥링크도 <code>native</code> 필드입니다.{" "}
                    <Link href="/docs/core/config#native" className={inlineLink}>
                      설정
                    </Link>
                    과{" "}
                    <Link href="/cheatsheet/mobile/links" className={inlineLink}>
                      딥링크
                    </Link>{" "}
                    문서를 보세요.
                  </span>
                ),
              })}
            </div>

            <Docs.SubSubTitle>
              {l.trans({ en: "What each permission adds", ko: "권한마다 들어가는 네이티브 설정" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "A permission brings the feature's plugin and writes its native settings on the next run. For speech the runtime has no plugin yet: the build says so and ships without it, and a lib that claims the permission adds only its own entries.",
                ko: "권한을 적으면 다음 실행 때 그 기능의 플러그인이 들어가고 네이티브 설정이 쓰입니다. 음성은 런타임에 아직 플러그인이 없어, 빌드가 그렇게 알리고 없이 빌드합니다. 그 권한을 맡은 lib는 자기 항목만 더합니다.",
              })}
            </div>
            <Docs.Table
              columns={[
                { key: "permission", label: l.trans({ en: "Permission", ko: "권한" }), code: true },
                { key: "plugin", label: l.trans({ en: "Plugin", ko: "플러그인" }) },
                { key: "android", label: "Android" },
                { key: "ios", label: "iOS" },
              ]}
              rows={permissionRows}
            />

            <Docs.SubSubTitle>
              {l.trans({ en: "Several native apps from one app", ko: "앱 하나로 네이티브 앱 여러 개 만들기" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    When one repo ships customer, admin or partner apps, split the clients with <code>basePath</code>{" "}
                    and give each a key under <code>targets</code>. A target takes the same fields as{" "}
                    <code>native</code> and wins: objects such as <code>ios</code> merge key by key, lists are replaced,
                    so a target's <code>permissions</code> replace <code>native</code>'s. A target with its own{" "}
                    <code>appId</code> is a separate store app:
                  </span>
                ),
                ko: (
                  <span>
                    한 저장소에서 고객용, 관리자용, 파트너용 앱을 따로 낸다면 <code>basePath</code>로 클라이언트를
                    나누고 <code>targets</code>에 앱마다 키를 하나씩 둡니다. target은 <code>native</code>와 같은 필드를
                    받고 target의 값이 이깁니다. <code>ios</code> 같은 객체는 키마다 합치지만 목록은 통째로 바꾸므로,
                    target의 <code>permissions</code>는 <code>native</code>의 목록을 대신합니다. <code>appId</code>를
                    따로 정한 target은 별개의 스토어 앱이 됩니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/akan.config.ts"
              code={`const config: AppConfig = {
  routes: [
    { basePath: "shop", domains: { main: ["shop.acme.com"] } },
    { basePath: "partner", domains: { main: ["partner.acme.com"] } },
  ],
  native: {
    appName: "Acme Shop",
    appId: "com.acme.shop",
    version: "1.0.0",
    buildNum: 1,
    permissions: ["push"],
    targets: {
      shop: { basePath: "shop" },
      partner: {
        basePath: "partner",
        appName: "Acme Partner",
        appId: "com.acme.partner",
        permissions: ["camera", "push"],
      },
    },
  },
};`}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>
                        <code>basePath</code> must exist in <code>routes</code>.
                      </strong>{" "}
                      Declare the client first; the{" "}
                      <Link href="/docs/core/multi-client" className={inlineLink}>
                        Multi Client
                      </Link>{" "}
                      page shows how.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>
                        <code>basePath</code>는 <code>routes</code>에 있어야 합니다.
                      </strong>{" "}
                      클라이언트를 먼저 선언하세요. 방법은{" "}
                      <Link href="/docs/core/multi-client" className={inlineLink}>
                        다중 클라이언트
                      </Link>{" "}
                      문서에 있습니다.
                    </>
                  ),
                })}
              </li>
              {configPitfalls.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>Never change appId after release.</strong> Android and iOS treat a different{" "}
                    <code>appId</code> as a different app.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>출시한 뒤에는 appId를 바꾸지 마세요.</strong> Android와 iOS는 <code>appId</code>가 다르면
                    완전히 다른 앱으로 봅니다.
                  </span>
                ),
              })}
            </Docs.Alert>
            <Docs.SubSubTitle>
              {l.trans({
                en: "A debug build installs beside the store app",
                ko: "debug 빌드는 스토어 앱 옆에 설치됩니다",
              })}
            </Docs.SubSubTitle>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "On iOS and Android, a debug build takes `debugAppIdSuffix` on its id and `debugAppNameSuffix` on its name. Akan fixes both, to `.debug` and ` Dev`: `com.myapp.app` named MyApp installs as `com.myapp.app.debug` named MyApp Dev. A release build carries neither.",
                  ko: "iOS와 Android에서 debug 빌드는 id에 `debugAppIdSuffix`가, 이름에 `debugAppNameSuffix`가 붙습니다. Akan은 두 값을 `.debug`와 ` Dev`로 고정합니다. 이름이 MyApp인 `com.myapp.app`은 MyApp Dev라는 이름의 `com.myapp.app.debug`로 설치됩니다. release 빌드에는 붙지 않습니다.",
                })}
              </Docs.CodeText>
            </div>
            <div>
              {l.trans({
                en: (
                  <span>
                    Whatever is registered per app id needs the debug id too: a Firebase app for{" "}
                    <Link href="/cheatsheet/mobile/push" className={inlineLink}>
                      push
                    </Link>
                    , and the association files of{" "}
                    <Link href="/cheatsheet/mobile/links" className={inlineLink}>
                      deep links
                    </Link>
                    .
                  </span>
                ),
                ko: (
                  <span>
                    앱 id별로 등록하는 것에는 debug id도 필요합니다.{" "}
                    <Link href="/cheatsheet/mobile/push" className={inlineLink}>
                      푸시
                    </Link>
                    의 Firebase 앱, 그리고{" "}
                    <Link href="/cheatsheet/mobile/links" className={inlineLink}>
                      딥 링크
                    </Link>
                    의 association 파일이 그렇습니다.
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="native-plugins" title={l.trans({ en: "Native Plugins", ko: "네이티브 플러그인" })}>
          <Docs.Title>{l.trans({ en: "Native Plugins", ko: "네이티브 플러그인" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    The runtime ships a plugin only when the target asks for it. A base set every Akan page relies on is
                    always in; <code>permissions</code> bring their feature's plugin; anything else is named in{" "}
                    <code>native.plugins</code>. Calling a plugin the app does not ship rejects with{" "}
                    <code>UNSUPPORTED</code>.
                  </span>
                ),
                ko: (
                  <span>
                    런타임은 target이 요청한 플러그인만 앱에 넣습니다. 모든 Akan 페이지가 쓰는 기본 묶음은 항상
                    들어가고, <code>permissions</code>가 그 기능의 플러그인을 가져오며, 그 밖의 것은{" "}
                    <code>native.plugins</code>에 적습니다. 앱에 없는 플러그인을 호출하면 <code>UNSUPPORTED</code>로
                    거부됩니다.
                  </span>
                ),
              })}
            </div>
            <Docs.Matrix
              type={l.trans({ en: "Package", ko: "패키지" })}
              columns={pluginColumns}
              groups={pluginGroups}
              markLabel={l.trans({ en: "Yes", ko: "해당" })}
              emptyLabel={l.trans({ en: "No", ko: "해당 없음" })}
            />
            <div>
              {l.trans({
                en: "What each one does, call by call:",
                ko: "플러그인마다 하는 일과 호출은 여기에 있습니다:",
              })}{" "}
              <Link
                href="/references/akanjs/native/overview"
                className="font-semibold text-primary underline underline-offset-4"
              >
                {l.trans({ en: "Every Native Feature", ko: "네이티브 기능 전체" })}
              </Link>
            </div>
            <div>
              {l.trans({
                en: "Beyond the base set and the permissions, name only the plugins the app actually calls. In-app purchase, for example, has no permission of its own:",
                ko: "기본 묶음과 권한 밖의 플러그인은 앱이 실제로 호출하는 것만 적습니다. 예를 들어 인앱 결제에는 따로 권한이 없습니다:",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/akan.config.ts"
              code={`native: {
  permissions: ["push"],
  plugins: ["iap"],
},`}
            />
            <ul className={bulletList}>
              {pluginNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
            <Docs.SubSubTitle>{l.trans({ en: "Printing", ko: "인쇄" })}</Docs.SubSubTitle>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "With `print` in `native.plugins`, a page prints itself or one of its elements, on a phone as on a desktop:",
                  ko: "`native.plugins`에 `print`를 넣으면 폰과 데스크톱에서 페이지 전체나 그 안의 한 요소를 인쇄합니다:",
                })}
              </Docs.CodeText>
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/usePrintReceipt.tsx"
              code={`import { print } from "akanjs/client/native/print";

export const usePrintReceipt = () => ({
  ask: () => print.open({ element: "#receipt", title: "Receipt 1042" }),
  printers: () => print.printers(), // { printers: [{ name, isDefault }] }
  send: (printer: string) =>
    print.send({ element: "#receipt", printer, paper: { width: 80, height: 200 } }),
  save: () => print.toPdf({ element: "#receipt" }), // { file: { url } }
});`}
            />
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: 'A phone prints through its dialog alone: it has `open`, and an iPhone `toPdf` too. The rest answers `UNSUPPORTED`. Before you show a button, ask `print.isSupported("send")`, or `"openFile"` and `"sendFile"` for a PDF:',
                  ko: '폰은 대화상자로만 인쇄합니다. `open`이 있고, iPhone에는 `toPdf`도 있습니다. 나머지는 `UNSUPPORTED`로 답합니다. 버튼을 보여 주기 전에 `print.isSupported("send")`로, PDF라면 `"openFile"`과 `"sendFile"`로 물어보세요:',
                })}
              </Docs.CodeText>
            </div>
            <Docs.Matrix
              type={l.trans({ en: "Method", ko: "메서드" })}
              columns={printColumns}
              groups={printGroups}
              markLabel={l.trans({ en: "Yes", ko: "됨" })}
              emptyLabel={l.trans({ en: "No", ko: "안 됨" })}
            />
            <ul className={bulletList}>
              {printNotes.map((note, idx) => (
                <li key={idx}>
                  <Docs.CodeText>{note}</Docs.CodeText>
                </li>
              ))}
            </ul>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "`open` and `send` also print a PDF, and `sendRaw` sends a receipt or label printer the commands it knows. An app at a till or a label printer turns on what it prints without asking:",
                  ko: "`open`과 `send`는 PDF도 인쇄하고, `sendRaw`는 영수증·라벨 프린터가 아는 명령을 그대로 보냅니다. 계산대나 라벨 프린터 앞의 앱은 묻지 않고 인쇄할 것을 켭니다:",
                })}
              </Docs.CodeText>
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/till/akan.config.ts"
              code={`native: {
  plugins: ["print"],
  desktop: { print: { sendFile: true, sendRaw: true } },
},`}
            />
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/usePrintOrder.tsx"
              code={`import { print } from "akanjs/client/native/print";

const CUT = [0x1d, 0x56, 0x00]; // ESC/POS

export const usePrintOrder = () => ({
  invoice: (pdf: Blob) => print.open({ file: pdf, title: "Invoice" }),
  label: (pdf: Blob) => print.send({ file: pdf, printer: "Labels", paper: { width: 62, height: 29 } }),
  ticket: (order: string) =>
    print.sendRaw({ printer: "Kitchen", data: new Uint8Array([...new TextEncoder().encode(order), ...CUT]) }),
});`}
            />
            <ul className={bulletList}>
              {printFileNotes.map((note, idx) => (
                <li key={idx}>
                  <Docs.CodeText>{note}</Docs.CodeText>
                </li>
              ))}
            </ul>
            <Docs.SubSubTitle>{l.trans({ en: "Your Own Plugins", ko: "앱이 가진 플러그인" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    A device feature no builtin covers, such as a kiosk's boot receiver, is a plugin in the app's{" "}
                    <code>{"native/<id>/"}</code> folder. Every target ships it unlisted, and its manifest says what
                    runs on each platform. A lib's plugins reach the apps that depend on it. Where one brings an outside
                    library or an iOS extension, <code>native.plugins</code> has to name it.
                  </span>
                ),
                ko: (
                  <span>
                    키오스크의 부팅 수신처럼 빌트인에 없는 장치 기능은 앱의 <code>{"native/<id>/"}</code> 폴더에
                    플러그인으로 둡니다. 어디에도 적지 않습니다. 모든 target에 들어가고, 플랫폼마다 무엇이 도는지는
                    manifest가 정합니다. lib의 <code>native/</code> 플러그인은 그 lib에 의존하는 앱에 들어갑니다. 다만
                    아래의 외부 라이브러리나 iOS 확장을 가져오는 플러그인은, 그 플랫폼에서는 <code>native.plugins</code>
                    에 적은 앱에만 들어갑니다.
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/native/kiosk"
              language="bash"
              code={`native-plugin.json   { "id": "kiosk", "apiVersion": 1, "methods": ["hideTaskbar"], "desktop": "./src/desktop.ts", … }
src/index.ts         export const kiosk = definePlugin<KioskApi>("kiosk", { methods: ["hideTaskbar"] });
src/desktop.ts       export default defineDesktopPlugin<KioskApi>({ id: "kiosk", methods: { hideTaskbar: … } });
android/KioskPlugin.kt`}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    <code>definePlugin</code> comes from <code>akanjs/client/native</code> and{" "}
                    <code>defineDesktopPlugin</code> from <code>akanjs/native/desktop</code>; the runtime's own package
                    is not installed in an app's workspace. A <code>webkit/</code> hook imports the plugin's API from{" "}
                    <code>../native/kiosk/src</code>, and pages call the hook. A desktop method hands a page a file with{" "}
                    <code>ctx.registerFile(path, mime)</code>; with <code>{"{ temporary: true }"}</code>,{" "}
                    <code>releaseFile</code> deletes it.
                  </span>
                ),
                ko: (
                  <span>
                    <code>definePlugin</code>은 <code>akanjs/client/native</code>에서, <code>defineDesktopPlugin</code>
                    은 <code>akanjs/native/desktop</code>에서 가져옵니다. 런타임 패키지 자체는 앱의 작업 공간에 설치되지
                    않습니다. 플러그인 API는 <code>webkit/</code> 훅이 <code>../native/kiosk/src</code>에서 가져오고,
                    페이지는 그 훅을 부릅니다. 데스크톱 메서드는 <code>ctx.registerFile(path, mime)</code>로 페이지에
                    파일을 건네고, <code>{"{ temporary: true }"}</code>를 주면 <code>releaseFile</code>이 그 파일을
                    지웁니다.
                  </span>
                ),
              })}
            </div>
            <Docs.SubSubTitle>
              {l.trans({
                en: "Android libraries",
                ko: "Android 라이브러리",
              })}
            </Docs.SubSubTitle>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "A login or a scanner from another company is a Maven library that a plugin of yours calls. This command writes it into the plugin's `android.maven`, makes the plugin when it is missing, and locks the library. The Kotlin code that calls it is yours to write, and the library's size, terms and privacy answers are your app's own responsibility.",
                  ko: "다른 회사의 로그인이나 스캐너는 내 플러그인이 부르는 Maven 라이브러리입니다. 이 명령은 라이브러리를 플러그인의 `android.maven`에 적고, 플러그인이 없으면 만들고, 라이브러리를 고정합니다. 부르는 Kotlin 코드는 직접 쓰며, 라이브러리의 크기, 약관, 개인정보 답변은 앱의 책임입니다.",
                })}
              </Docs.CodeText>
            </div>
            <Code.Snippet
              className="w-full"
              language="bash"
              code={`akan add-native-library com.google.mlkit:barcode-scanning:17.3.0 myapp --plugin barcodes`}
            />
            <Code.Snippet
              className="w-full"
              title="apps/myapp/native/barcodes/native-plugin.json"
              code={`{
  "id": "barcodes",
  "apiVersion": 1,
  "methods": ["scan"],
  "android": {
    "sources": ["android/*.kt"],
    "class": "com.myapp.barcodes.BarcodesPlugin",
    "maven": ["com.google.mlkit:barcode-scanning:17.3.0"] // [!code highlight]
  }
}`}
            />
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Every file the libraries need is written with its hash into `apps/myapp/native/native.lock.json`. Commit that file: a build takes only what it names. `akan verify` and the build say when it no longer fits the plugins, for example after an update of Akan, and `akan lock-native myapp` writes it again. The sets of `push` and `iap` need no lock.",
                  ko: "라이브러리에 필요한 모든 파일은 해시와 함께 `apps/myapp/native/native.lock.json`에 적힙니다. 이 파일은 커밋합니다. 빌드는 여기 적힌 것만 씁니다. Akan 업데이트 후처럼 플러그인과 맞지 않게 되면 `akan verify`와 빌드가 알려 주고, `akan lock-native myapp`이 다시 씁니다. `push`와 `iap`의 조합에는 필요 없습니다.",
                })}
              </Docs.CodeText>
            </div>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: 'A library that neither Google\'s repository nor Maven Central has needs `--repository` with the vendor\'s address. The manifest then holds it as `"mavenRepositories": [{ "url": "https://maven.example.com/", "groups": ["com.example"] }]`, and those groups are looked for only there.',
                  ko: 'Google 저장소와 Maven Central에 없는 라이브러리에는 `--repository`에 회사 저장소 주소를 줍니다. manifest에는 `"mavenRepositories": [{ "url": "https://maven.example.com/", "groups": ["com.example"] }]`로 적히고, 이 그룹은 그곳에서만 찾습니다.',
                })}
              </Docs.CodeText>
            </div>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "If that repository asks for a login, set it in your shell and in CI as `AKAN_NATIVE_LOGIN_MAVEN_EXAMPLE_COM`, with `<user>:<password>` in it. The name is the host's, with `_` for a dot and `__` for a dash. It is sent to that host alone and written nowhere, and it works for an XCFramework's address too.",
                  ko: "그 저장소에 로그인이 필요하면 셸과 CI에 `AKAN_NATIVE_LOGIN_MAVEN_EXAMPLE_COM`을 두고 `<사용자>:<비밀번호>`를 넣습니다. 이름은 호스트에서 오며 점은 `_`, 하이픈은 `__`로 바꿉니다. 이 호스트에만 보내고 어디에도 적지 않습니다. XCFramework 주소에도 쓸 수 있습니다.",
                })}
              </Docs.CodeText>
            </div>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "A key the vendor gave your app goes into `native.values`. The build puts it into the plugin's `infoPlist`, `entitlements`, `applicationXml` and `manifestXml`, and into the library's own manifest, and stops when one is missing. Anyone who has the app can read it, so a secret stays on the server.",
                  ko: "회사가 앱에 발급한 키는 `native.values`에 적습니다. 빌드가 플러그인의 `infoPlist`, `entitlements`, `applicationXml`, `manifestXml`과 라이브러리의 manifest에 채워 넣고, 빠진 값이 있으면 멈춥니다. 앱을 가진 누구나 읽을 수 있으므로 비밀 값은 서버에 둡니다.",
                })}
              </Docs.CodeText>
            </div>
            <Code.Snippet
              className="w-full"
              code={`// apps/myapp/akan.config.ts
native: { values: { loginKey: "a1b2c3" } },

// apps/myapp/native/login/native-plugin.json
"applicationXml": "<meta-data android:name=\\"com.example.key\\" android:value=\\"\${loginKey}\\" />"`}
            />
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: 'A library also brings its permissions, components, resources, assets and R8 rules. To leave a permission out, name it in `native.android.manifest` with `tools:node="remove"`; for a component, use `native.android.application`. A component of the library that you declare there yourself, such as an activity with your own scheme, is merged with the library\'s, and your values win.',
                  ko: '라이브러리의 권한, 컴포넌트, 리소스, asset, R8 규칙도 함께 들어옵니다. 권한을 빼려면 `native.android.manifest`에 `tools:node="remove"`와 함께 적고, 컴포넌트는 `native.android.application`에 적습니다. 자기 스킴을 단 액티비티처럼 라이브러리의 컴포넌트를 그곳에 직접 선언하면 라이브러리의 선언과 합쳐지며, 직접 적은 값이 이깁니다.',
                })}
              </Docs.CodeText>
            </div>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "R8 rules from the vendor go into `android.proguard` of your plugin: without them a release can build and still fail when it calls the library.",
                  ko: "회사 안내서에 있는 R8 규칙은 플러그인의 `android.proguard`에 적습니다. 빠뜨리면 릴리스가 빌드되고도 라이브러리를 부를 때 실패할 수 있습니다.",
                })}
              </Docs.CodeText>
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/akan.config.ts"
              code={`native: {
  android: {
    manifest: [
      '<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" tools:node="remove" />',
    ],
  },
}`}
            />
            <Docs.SubSubTitle>{l.trans({ en: "iOS libraries", ko: "iOS 라이브러리" })}</Docs.SubSubTitle>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "The same command takes a Swift package, with `--product` for what the plugin links of it, or the address of an XCFramework's `.zip`. Take the package when the vendor has one: it also names the other frameworks the library needs. It can bring finished frameworks or source.",
                  ko: "같은 명령에 Swift 패키지나 XCFramework의 `.zip` 주소를 줍니다. 패키지에는 플러그인이 링크할 것을 `--product`로 적습니다. 회사가 패키지를 내놓았다면 패키지를 쓰세요. 라이브러리에 필요한 다른 프레임워크까지 적혀 있습니다. 완성된 프레임워크로 된 패키지도, 소스로 된 패키지도 됩니다.",
                })}
              </Docs.CodeText>
            </div>
            <Code.Snippet
              className="w-full"
              language="bash"
              code={`akan add-native-library https://github.com/example/maps-ios@3.2.0 myapp --plugin maps --product Maps
akan add-native-library https://example.com/Login.xcframework.zip myapp --plugin login`}
            />
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Locking them needs a Mac with Xcode. On another computer the iOS part stays as it is, and the command says what is missing. A framework without a part for the simulator on Apple silicon is left out there, and its plugin's methods answer `UNSUPPORTED`; an iPhone gets it.",
                  ko: "iOS 라이브러리를 고정하려면 Xcode가 있는 Mac이 필요합니다. 다른 컴퓨터에서는 iOS 부분이 그대로 남고, 빠진 것을 명령이 알려 줍니다. Apple silicon용 시뮬레이터 부분이 없는 프레임워크는 시뮬레이터 앱에서 빠지고, 그 플러그인의 메서드는 `UNSUPPORTED`로 답합니다. iPhone에는 들어갑니다.",
                })}
              </Docs.CodeText>
            </div>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "A package of source is built by Xcode at the first build that needs it, which takes about as long as a small app. The result is kept and used again until the lock or Xcode changes. A package that runs a program of its own while it is built, such as a macro or a build plugin, is refused.",
                  ko: "소스로 된 패키지는 처음 필요한 빌드에서 Xcode가 빌드하고, 작은 앱 하나만큼 걸립니다. 결과는 남겨 두고, 고정 파일이나 Xcode가 바뀔 때까지 다시 씁니다. 매크로나 빌드 플러그인처럼 빌드 중에 자기 프로그램을 실행하는 패키지는 거절합니다.",
                })}
              </Docs.CodeText>
            </div>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "The lock also holds who signed each framework. If a newer version is signed by another company, or by nobody, the command stops. Check it with the vendor, then run `akan lock-native myapp --accept-signer`.",
                  ko: "각 프레임워크에 누가 서명했는지도 함께 고정합니다. 새 버전에 다른 회사의 서명이 있거나 서명이 없어지면 명령이 멈춥니다. 회사에 확인한 뒤 `akan lock-native myapp --accept-signer`를 실행합니다.",
                })}
              </Docs.CodeText>
            </div>
            <div>
              {l.trans({
                en: "Some libraries, on either system, want to be called at other moments. The plugin's Kotlin or Swift class has a function for each:",
                ko: "두 시스템 모두, 다른 때에 불러 달라는 라이브러리도 있습니다. 플러그인의 Kotlin이나 Swift 클래스에 그때마다 함수가 있습니다.",
              })}
            </div>
            <ul className={bulletList}>
              {libraryCalls.map((call, idx) => (
                <li key={idx}>
                  <Docs.CodeText>{call}</Docs.CodeText>
                </li>
              ))}
            </ul>
            <Docs.SubSubTitle>{l.trans({ en: "An iOS extension", ko: "iOS 확장" })}</Docs.SubSubTitle>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "A preview of your files, a custom keyboard or a filter for push texts is an app extension: a small program of its own that iOS starts without your app. Your plugin brings it in Swift with `ios.extensions`, and may bring nothing else. It has no page. What it does, its memory and its review are your app's responsibility.",
                  ko: "내 파일의 미리보기, 키보드, 푸시 문구를 바꾸는 필터는 앱 확장입니다. 앱 없이 iOS가 따로 켜는 작은 프로그램입니다. 플러그인이 `ios.extensions`에 적어 Swift로 가져오고, 확장만 있는 플러그인도 됩니다. 페이지는 없으며, 하는 일과 메모리, 심사는 앱의 책임입니다.",
                })}
              </Docs.CodeText>
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/native/board-preview/native-plugin.json"
              code={`{
  "id": "board-preview",
  "apiVersion": 1,
  "methods": [],
  "ios": {
    "extensions": [{
      "name": "Preview",
      "suffix": "preview",
      "point": "com.apple.quicklook.preview",
      "principalClass": "PreviewController",
      "sources": ["ios/preview/*.swift"],
      "frameworks": ["QuickLook"],
      "appGroup": true,
      "infoPlist": { "NSExtension": { "NSExtensionAttributes": { "QLSupportedContentTypes": ["com.myapp.board"] } } }
    }]
  }
}`}
            />
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "The build gives it the app's version and signs it. An iPhone build needs an App ID for `<bundle id>.<suffix>` with a profile of its own, and `appGroup: true` needs the app's App Group on both App IDs; the name is in both Info.plists as `AkanNativeAppGroup`. `entitlements`, `privacyApis` and `resources` are optional.",
                  ko: "버전은 앱과 같게 들어가고, 서명도 빌드가 합니다. iPhone 빌드에는 `<bundle id>.<suffix>` App ID와 그 프로파일이 필요합니다. `appGroup: true`면 두 App ID에 앱의 App Group도 추가합니다. 그 이름은 양쪽 Info.plist의 `AkanNativeAppGroup`에 있습니다. `entitlements`, `privacyApis`, `resources`는 필요할 때만 적습니다.",
                })}
              </Docs.CodeText>
            </div>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Not built: storyboards, Swift packages inside an extension, and the ExtensionKit kinds without a principal class. An app has one notification service, and with pushes Akan brings it: set `native.ios.push.pictures: false` to bring your own.",
                  ko: "스토리보드, 확장 안의 Swift 패키지, 주 클래스가 없는 ExtensionKit 종류는 빌드하지 않습니다. 알림 서비스 확장은 앱에 하나뿐이고, 푸시를 쓰면 Akan이 넣습니다. 직접 만든 것을 쓰려면 `native.ios.push.pictures: false`로 둡니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="android-setup" title={l.trans({ en: "Android Setup", ko: "Android 설정" })}>
          <Docs.Title>{l.trans({ en: "Android Setup", ko: "Android 설정" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    This gets the Android app running on an emulator or a phone. Keep one value consistent:{" "}
                    <code>native.appId</code> becomes the Android <code>applicationId</code>.
                  </span>
                ),
                ko: (
                  <span>
                    Android 앱을 에뮬레이터나 폰에서 띄우는 과정입니다. 꼭 맞춰야 할 값은 하나입니다.{" "}
                    <code>native.appId</code>가 Android의 <code>applicationId</code>가 됩니다.
                  </span>
                ),
              })}
            </div>
            <Docs.SubSubTitle>{l.trans({ en: "Prerequisites", ko: "준비물" })}</Docs.SubSubTitle>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: "The Android SDK, and an emulator or a phone with USB debugging. Android Studio installs both; the SDK packages the build pins are below. On Linux the build needs an x86-64 computer.",
                  ko: "Android SDK, 그리고 에뮬레이터나 USB 디버깅을 켠 폰. Android Studio가 둘 다 설치해 줍니다. 빌드가 쓰는 SDK 패키지는 아래에 있습니다. Linux에서는 x86-64 컴퓨터여야 합니다.",
                })}
                <ExternalLink
                  href="https://developer.android.com/studio"
                  label={l.trans({ en: "Open the Android Studio download", ko: "Android Studio 다운로드 열기" })}
                />
              </li>
              <li>
                {l.trans({
                  en: "A JDK 17 or newer. Android Studio bundles one; `JAVA_HOME` picks another. The Kotlin compiler is fetched on the first build.",
                  ko: "JDK 17 이상. Android Studio에 들어 있는 것을 쓰며, 다른 JDK는 `JAVA_HOME`으로 고릅니다. Kotlin 컴파일러는 첫 빌드 때 받아 옵니다.",
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      A stable <code>native.appId</code> such as <code>com.acme.shop</code>.
                    </>
                  ),
                  ko: (
                    <>
                      <code>com.acme.shop</code>처럼 바뀌지 않을 <code>native.appId</code>.
                    </>
                  ),
                })}
                <ExternalLink
                  href="https://developer.android.com/build/configure-app-module#set-application-id"
                  label={l.trans({
                    en: "Open the Android application ID docs",
                    ko: "Android application ID 문서 열기",
                  })}
                />
              </li>
            </ul>

            <Docs.SubSubTitle>{l.trans({ en: "Run on a device", ko: "기기에서 실행하기" })}</Docs.SubSubTitle>
            <ol className={stepList}>
              <li>
                {l.trans({
                  en: "Android Studio puts the SDK in ~/Library/Android/sdk on a Mac and in ~/Android/Sdk on Linux, where the build finds it. Install the packages the build pins with its sdkmanager; for an SDK elsewhere, set ANDROID_HOME:",
                  ko: "Android Studio는 SDK를 Mac에서는 ~/Library/Android/sdk에, Linux에서는 ~/Android/Sdk에 두고, 빌드는 거기서 찾습니다. SDK의 sdkmanager로 빌드가 쓰는 패키지를 설치하고, 다른 곳에 둔 SDK는 ANDROID_HOME으로 알려 줍니다:",
                })}
                <Code.Snippet
                  className="w-full"
                  title="Terminal"
                  language="bash"
                  code={`export ANDROID_HOME="$HOME/Android/Sdk"
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" "platform-tools" "build-tools;37.0.0" "platforms;android-36"`}
                />
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      Check that <code>native.appId</code> is final (see Native Config above), then start the dev
                      server. Without <code>--release</code>, the app loads its screens from it:
                    </>
                  ),
                  ko: (
                    <>
                      <code>native.appId</code>가 확정됐는지 확인하고(위 native 설정 참고) 개발 서버를 켭니다.{" "}
                      <code>--release</code> 없이 실행하면 앱이 이 서버에서 화면을 불러옵니다:
                    </>
                  ),
                })}
                <Code.Snippet className="w-full" title="Terminal" language="bash" code="akan start myapp" />
              </li>
              <li>
                {l.trans({
                  en: "In a second terminal, run the app on an emulator or a connected phone:",
                  ko: "두 번째 터미널에서 에뮬레이터나 연결한 폰으로 앱을 실행합니다:",
                })}
                <Code.Snippet className="w-full" title="Terminal" language="bash" code="akan start-android myapp" />
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      Success looks like this: the app opens on the target's <code>indexPath</code>, and a save in the
                      app shows up without a rebuild. A phone reaches the dev server over its USB connection.
                    </>
                  ),
                  ko: (
                    <>
                      앱이 target의 <code>indexPath</code>로 열리고, 저장하면 다시 빌드하지 않아도 반영되면 성공입니다.
                      폰은 USB 연결로 개발 서버에 닿습니다.
                    </>
                  ),
                })}
              </li>
            </ol>

            <Docs.SubSubTitle>
              {l.trans({ en: "Commands and store builds", ko: "명령과 스토어 빌드" })}
            </Docs.SubSubTitle>
            <Docs.Table columns={commandColumns} rows={androidCommandRows} stacked />
            <div>
              {l.trans({
                en: (
                  <span>
                    Check that the app builds, then make the Play Store AAB against the <code>main</code> backend:
                  </span>
                ),
                ko: (
                  <span>
                    앱이 빌드되는지 확인한 뒤, Play Store에 올릴 AAB를 <code>main</code> 백엔드로 만듭니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`akan build-android myapp --target default
akan release-android myapp --target default --env main`}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    <code>release-android</code> signs with your upload key, which it reads from the environment. Set
                    three names, and a fourth when the key has its own password; a missing one stops the command before
                    it builds:
                  </span>
                ),
                ko: (
                  <span>
                    <code>release-android</code>는 환경 변수에서 읽은 업로드 키로 서명합니다. 이름 세 개를 두고, 키에
                    비밀번호가 따로 있으면 네 번째도 둡니다. 하나라도 없으면 빌드 전에 멈춥니다:
                  </span>
                ),
              })}
              <ExternalLink
                href="https://developer.android.com/studio/publish/app-signing"
                label={l.trans({ en: "Open the Android app signing docs", ko: "Android 앱 서명 문서 열기" })}
              />
            </div>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`export MYAPP_RELEASE_STORE_FILE=secrets/release.keystore
export MYAPP_RELEASE_STORE_PASSWORD=<store password>
export MYAPP_RELEASE_KEY_ALIAS=upload
export MYAPP_RELEASE_KEY_PASSWORD=<key password>`}
            />
            <ul className={bulletList}>
              {signingNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>

            <Docs.SubSubTitle>{l.trans({ en: "Native command flags", ko: "네이티브 명령 플래그" })}</Docs.SubSubTitle>
            <Docs.OptionTable items={commandFlags} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="ios-setup" title={l.trans({ en: "iOS Setup", ko: "iOS 설정" })}>
          <Docs.Title>{l.trans({ en: "iOS Setup", ko: "iOS 설정" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "This prepares the bundle ID, signing, simulator runs and store builds. There is no Xcode project: the runtime compiles the app with Xcode's tools and reads the signing Xcode keeps. Run on a simulator first, then on a phone for device-only features.",
                ko: "bundle ID, 서명, 시뮬레이터 실행, 스토어 빌드를 준비하는 과정입니다. Xcode 프로젝트는 없습니다. 런타임이 Xcode의 도구로 앱을 컴파일하고, Xcode가 둔 서명을 읽습니다. 먼저 시뮬레이터에서 실행하고, 기기 전용 기능은 폰에서 확인합니다.",
              })}
            </div>
            <Docs.SubSubTitle>{l.trans({ en: "Prerequisites", ko: "준비물" })}</Docs.SubSubTitle>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: "Xcode 26 or newer, with an iOS 26 simulator runtime (Xcode › Settings › Components).",
                  ko: "Xcode 26 이상과 iOS 26 시뮬레이터 런타임 (Xcode › Settings › Components).",
                })}
                <ExternalLink
                  href="https://developer.apple.com/xcode/"
                  label={l.trans({ en: "Open the Xcode download", ko: "Xcode 다운로드 열기" })}
                />
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      A stable <code>native.appId</code>, used as the bundle ID.
                    </>
                  ),
                  ko: (
                    <>
                      bundle ID로 쓸, 바뀌지 않을 <code>native.appId</code>.
                    </>
                  ),
                })}
                <ExternalLink
                  href="https://developer.apple.com/help/account/identifiers/register-an-app-id"
                  label={l.trans({ en: "Open the Apple bundle ID docs", ko: "Apple bundle ID 문서 열기" })}
                />
              </li>
              <li>
                {l.trans({
                  en: "An Apple developer team, for phone runs and releases.",
                  ko: "폰 실행과 출시에 쓸 Apple 개발자 팀.",
                })}
                <ExternalLink
                  href="https://developer.apple.com/help/account/certificates/create-a-certificate-signing-request"
                  label={l.trans({ en: "Open the Apple signing docs", ko: "Apple 서명 문서 열기" })}
                />
              </li>
            </ul>

            <Docs.SubSubTitle>{l.trans({ en: "Run on a device", ko: "기기에서 실행하기" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    With <code>akan start myapp</code> running, launch the app on a simulator, or name a paired iPhone:
                  </span>
                ),
                ko: (
                  <span>
                    <code>akan start myapp</code>을 켜 둔 채 시뮬레이터에서 앱을 실행하거나, 페어링한 iPhone 이름을
                    줍니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`akan start-ios myapp
akan start-ios myapp --device "iPhone 17"
akan start-ios myapp --device "Jane's iPhone" --team ABCDE12345`}
            />
            <ul className={bulletList}>
              {iosNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>

            <Docs.SubSubTitle>{l.trans({ en: "Signing checks", ko: "서명에서 확인할 것" })}</Docs.SubSubTitle>
            <ol className={stepList}>
              {signingChecks.map((check, idx) => (
                <li key={idx}>{check}</li>
              ))}
            </ol>

            <Docs.SubSubTitle>
              {l.trans({ en: "Commands and store builds", ko: "명령과 스토어 빌드" })}
            </Docs.SubSubTitle>
            <Docs.Table columns={commandColumns} rows={iosCommandRows} stacked />
            <div>
              {l.trans({
                en: (
                  <span>
                    Check that the app builds, then make the App Store build against the <code>main</code> backend,
                    which <code>release-ios</code> uses by default:
                  </span>
                ),
                ko: (
                  <span>
                    앱이 빌드되는지 확인한 뒤, App Store용 빌드를 <code>main</code> 백엔드로 만듭니다.{" "}
                    <code>release-ios</code>는 기본으로 <code>main</code>을 씁니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`akan build-ios myapp --target default
akan release-ios myapp --target default --env main`}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    A build machine names its certificate and a folder of profiles in the environment; without them the
                    signing is found on the Mac. The folder, relative to the app's, holds one profile for the app and
                    one for each extension, such as widgets, and each is found by its bundle id:
                  </span>
                ),
                ko: (
                  <span>
                    빌드 머신은 인증서와 프로필 폴더를 환경 변수로 적습니다. 적지 않으면 Mac에서 맞는 서명을 찾습니다.
                    폴더 경로는 앱 폴더 기준이고, 앱과 위젯 같은 확장마다 프로필을 하나씩 넣어 두면 번들 id로 찾습니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`export AKAN_NATIVE_IOS_IDENTITY="Apple Distribution: Acme Inc. (ABCDE12345)"
export AKAN_NATIVE_IOS_PROFILES=secrets/ios-profiles`}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="desktop" title={l.trans({ en: "Desktop", ko: "데스크톱" })}>
          <Docs.Title>{l.trans({ en: "Desktop", ko: "데스크톱" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    The same target also runs as a desktop app, which is the quickest way to try a change outside the
                    browser. <code>akan start-desktop</code> builds for this computer's own OS, since a desktop app
                    builds only there, and loads its pages from <code>akan start</code> like the phone commands:
                  </span>
                ),
                ko: (
                  <span>
                    같은 target은 데스크톱 앱으로도 실행되며, 브라우저 밖에서 변경을 가장 빨리 확인하는 방법입니다.{" "}
                    <code>akan start-desktop</code>은 데스크톱 앱이 자기 OS에서만 빌드되므로 지금 컴퓨터의 OS용으로
                    빌드하고, 폰 명령처럼 <code>akan start</code>에서 화면을 불러옵니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={`akan start myapp
akan start-desktop myapp
akan start-desktop myapp --release true --env debug`}
            />
            <div>
              {l.trans({
                en: "It needs Rust through rustup, which installs the toolchain the build pins, plus this OS's native build tools:",
                ko: "rustup으로 설치한 Rust(빌드가 고정한 toolchain을 rustup이 받습니다)와 OS별 네이티브 빌드 도구가 필요합니다:",
              })}
              <ExternalLink href="https://rustup.rs" label={l.trans({ en: "Open rustup", ko: "rustup 열기" })} />
            </div>
            <Docs.IntroTable type="OS" items={desktopPrereqs} />
            <Code.Snippet
              className="w-full"
              title={l.trans({ en: "Ubuntu or Debian", ko: "Ubuntu나 Debian" })}
              language="bash"
              code={`curl https://sh.rustup.rs -sSf | sh
sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev libgtk-3-dev libsoup-3.0-dev squashfs-tools`}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    The first start compiles the shell, which takes a few minutes; later ones open in seconds. The
                    command ends when you close the window. Without a screen, as in CI, start it with{" "}
                    <code>xvfb-run -a akan start-desktop myapp</code>.
                  </span>
                ),
                ko: (
                  <span>
                    첫 실행은 앱 셸을 컴파일하느라 몇 분 걸리고, 그다음부터는 몇 초 만에 열립니다. 창을 닫으면 명령도
                    끝납니다. CI처럼 화면이 없는 곳에서는 <code>xvfb-run -a akan start-desktop myapp</code>으로
                    실행합니다.
                  </span>
                ),
              })}
            </div>

            <Docs.SubSubTitle>{l.trans({ en: "Carry the server", ko: "서버 싣기" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    <code>{"desktop: { server: true }"}</code> in <code>native</code>, or in one target, puts the app's
                    own server inside the desktop app, so it works on one computer with no backend elsewhere. It needs{" "}
                    <code>single</code> in <code>database.modes</code>, and <code>akan start-desktop</code> then starts{" "}
                    <code>akan start</code> itself when none is running:
                  </span>
                ),
                ko: (
                  <span>
                    <code>native</code>나 한 target에 <code>{"desktop: { server: true }"}</code>를 주면 앱의 서버가
                    데스크톱 앱 안에 실려, 다른 곳의 백엔드 없이 컴퓨터 한 대에서 동작합니다.{" "}
                    <code>database.modes</code>에 <code>single</code>이 있어야 하며, <code>akan start-desktop</code>은
                    떠 있는 개발 서버가 없으면 <code>akan start</code>를 직접 띄웁니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/akan.config.ts"
              code={`const config: AppConfig = {
  native: { desktop: { server: true } },
};`}
            />
            <ul className={bulletList}>
              {desktopServerNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>

            <Docs.SubSubTitle>{l.trans({ en: "Executables and files", ko: "실행 파일과 파일" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    A desktop app gets none of the image's <code>docker</code> steps. An executable its server or a
                    native plugin spawns, such as ffmpeg, goes in <code>bin</code>: per platform, a checked download or
                    a local file, which every desktop build puts first on the app's PATH.
                  </span>
                ),
                ko: (
                  <span>
                    데스크톱 앱에는 이미지의 <code>docker</code> 단계가 들어가지 않습니다. 서버나 네이티브 플러그인이
                    실행하는 ffmpeg 같은 파일은 <code>bin</code>에 적습니다. 플랫폼마다 해시로 확인하는 다운로드나 로컬
                    파일을 적으면, 모든 데스크톱 빌드가 그것을 앱의 PATH 맨 앞에 둡니다.
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/akan.config.ts"
              code={`const config: AppConfig = {
  bin: {
    ffmpeg: {
      "darwin-arm64": { url: "https://files.example.com/ffmpeg-lgpl-darwin-arm64.zip", sha256: "…", file: "bin/ffmpeg" },
      "win32-x64": { url: "https://files.example.com/ffmpeg-lgpl-win64.zip", sha256: "…", file: "bin/ffmpeg.exe" },
      "linux-x64": { path: "tools/linux-x64/ffmpeg" },
    },
  },
};`}
            />
            <Docs.Alert type="warning">
              {l.trans({
                en: "Carry a static LGPL build: one that loads its own shared libraries runs only where it was built, and an --enable-nonfree build may not be redistributed.",
                ko: "정적 LGPL 빌드를 넣으세요. 공유 라이브러리를 따로 불러오는 빌드는 만든 컴퓨터에서만 돌고, --enable-nonfree 빌드는 재배포할 수 없습니다.",
              })}
            </Docs.Alert>
            <div>
              {l.trans({
                en: (
                  <span>
                    A file the user picks reaches the server as a grant, never a copy or a path, so a large video is not
                    uploaded. Name <code>file-picker</code> in <code>native.plugins</code>, pick with{" "}
                    <code>forServer: true</code>, and resolve the grant with <code>NativeFile</code>:
                  </span>
                ),
                ko: (
                  <span>
                    사용자가 고른 파일은 복사본이나 경로가 아니라 grant로 서버에 닿으므로, 큰 영상도 업로드하지
                    않습니다. <code>native.plugins</code>에 <code>file-picker</code>를 적고,{" "}
                    <code>forServer: true</code>로 고른 뒤 <code>NativeFile</code>로 grant를 풉니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="page → server"
              language="typescript"
              code={`// webkit/usePickVideo.tsx (akanjs/client/native)
const { files } = await filePicker.pickFiles({ types: ["video/*"], forServer: true });
await fetch.trimVideo(files[0].grant, 0, 30);

// lib/video/video.service.ts (akanjs/server)
const input = await NativeFile.resolve(grant, "read");`}
            />
            <div>
              <div>
                {l.trans({
                  en: (
                    <>
                      A secret the user gives the server, such as their own API key, goes to the OS credential store
                      with <code>NativeSecret</code>, never into a file. The page's <code>secretStorage</code> keeps
                      another store, so no page script reads it.
                    </>
                  ),
                  ko: (
                    <>
                      사용자가 서버에 맡기는 비밀값(사용자 자신의 API 키 등)은 파일이 아니라 <code>NativeSecret</code>
                      으로 OS 자격 증명 저장소에 둡니다. 페이지의 <code>secretStorage</code>와는 저장소가 달라서 페이지
                      스크립트는 이 값을 읽지 못합니다.
                    </>
                  ),
                })}
              </div>
              <div className="mt-2">
                {l.trans({
                  en: (
                    <>
                      Outside the desktop app <code>NativeSecret.available</code> is false and every call rejects; keep
                      secrets in the env there. Read one when a request needs it, not while the server boots, when a
                      call can wait up to 8 s for the window.
                    </>
                  ),
                  ko: (
                    <>
                      데스크톱 앱 밖에서는 <code>NativeSecret.available</code>이 false이고 모든 호출이 거부되므로,
                      그곳에서는 비밀값을 env에 둡니다. 비밀값은 서버가 부팅하는 동안이 아니라 요청이 필요로 할 때
                      읽습니다. 부팅 중의 호출은 창이 열릴 때까지 최대 8초 기다릴 수 있습니다.
                    </>
                  ),
                })}
              </div>
            </div>
            <Code.Snippet
              className="w-full"
              title="server"
              language="typescript"
              code={`// lib/_llm/llm.service.ts (akanjs/server)
await NativeSecret.set("llm.apiKey", apiKey);
const kept = await NativeSecret.get("llm.apiKey"); // null when none is kept
await NativeSecret.remove("llm.apiKey");`}
            />
            <Docs.Alert type="info">
              {l.trans({
                en: (
                  <span>
                    Displays, windows, volume, global shortcuts, keep-awake and launch at login are native plugins, not
                    server work: name each in native.plugins and import it from akanjs/client/native/{"<id>"}. A device
                    on a serial port is the server's:{" "}
                    <Link href="/cheatsheet/mobile/serial" className={inlineLink}>
                      Serial & USB Devices
                    </Link>
                    .
                  </span>
                ),
                ko: (
                  <span>
                    디스플레이, 창, 볼륨, 전역 단축키, 절전 막기, 로그인 시 실행은 서버가 아니라 네이티브 플러그인이
                    다룹니다. 각각 native.plugins에 적고 akanjs/client/native/{"<id>"}에서 가져옵니다. 시리얼 포트의
                    장치는 서버가 엽니다:{" "}
                    <Link href="/cheatsheet/mobile/serial" className={inlineLink}>
                      시리얼·USB 장치
                    </Link>
                  </span>
                ),
              })}
            </Docs.Alert>

            <Docs.SubSubTitle>
              {l.trans({ en: "Camera, screen, location and calls", ko: "카메라, 화면, 위치, 통화" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    A page uses the web's own calls, and each system's engine asks in its own way. A call that has to
                    work on Linux opens in the person's browser, where{" "}
                    <code>typeof RTCPeerConnection === "undefined"</code>:
                  </span>
                ),
                ko: (
                  <span>
                    페이지는 웹의 API를 그대로 쓰고, 묻는 방식은 시스템의 엔진마다 다릅니다. Linux에서도 되어야 하는
                    통화는 <code>typeof RTCPeerConnection === "undefined"</code>일 때 사용자의 브라우저에서 엽니다:
                  </span>
                ),
              })}
            </div>
            <Docs.Table
              columns={[
                { key: "feature", label: l.trans({ en: "What", ko: "기능" }) },
                { key: "macos", label: "macOS" },
                { key: "windows", label: "Windows" },
                { key: "linux", label: "Linux" },
              ]}
              rows={pageMediaRows}
              stacked
            />

            <Docs.SubSubTitle>{l.trans({ en: "An app nobody attends", ko: "지키는 사람이 없는 앱" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    A kiosk or a signage screen has nobody to click Reload. <code>desktop.recovery: "reload"</code>{" "}
                    reloads a crashed page and relaunches the app, and <code>desktop.window</code> opens it fullscreen
                    without a taskbar button. <code>desktop.screenCapture: "auto"</code> shares the screen on Windows
                    without the picker, for every media request, so leave it off in an app that uses a camera or a
                    microphone. With <code>"reload"</code> its pages also open nothing outside the window: no print or
                    file dialog, no share sheet, no download on Windows, no link handed to the OS, and on macOS no text
                    service such as Search With Google in the right-click menu. The app's own <code>opener</code> and{" "}
                    <code>file-picker</code> plugin calls still work, so open what it needs through them.
                  </span>
                ),
                ko: (
                  <span>
                    키오스크나 전광판에는 새로고침을 누를 사람이 없습니다. <code>desktop.recovery: "reload"</code>는
                    멈춘 페이지를 다시 불러오고 앱을 다시 띄우며, <code>desktop.window</code>는 창을 전체화면, 작업
                    표시줄 버튼 없이 엽니다. <code>desktop.screenCapture: "auto"</code>는 Windows에서 선택 창 없이
                    화면을 공유하는데, 모든 미디어 요청에 적용되므로 카메라나 마이크를 쓰는 앱에서는 켜지 않습니다.{" "}
                    <code>"reload"</code>
                    이면 페이지가 창 밖으로 아무것도 열지 못합니다. 인쇄·파일 대화상자, 공유 시트, Windows의 다운로드,
                    OS에 넘기는 링크, macOS 우클릭 메뉴의 Search With Google 같은 텍스트 서비스가 모두 막힙니다. 앱이
                    직접 부르는 <code>opener</code>와 <code>file-picker</code> 플러그인은 그대로 동작하므로, 필요한 것은
                    그것으로 엽니다.
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/board/akan.config.ts"
              code={`native: {
  desktop: { recovery: "reload", window: { fullscreen: true, skipTaskbar: true }, screenCapture: "auto" },
  android: { autoplay: true },
},`}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    A third-party page on such a screen, a scoreboard or a menu board, is an <code>external-view</code>.
                    It opens only the origins <code>desktop.externalView.allowOrigins</code> lists, and none without it.
                    Running script in it and typing into it are off until <code>evaluate</code> and <code>sendKey</code>{" "}
                    turn them on. An id opened again after closing keeps its browser profile.
                  </span>
                ),
                ko: (
                  <span>
                    전광판에 띄우는 외부 페이지(점수판, 메뉴판)는 <code>external-view</code>입니다.{" "}
                    <code>desktop.externalView.allowOrigins</code>에 적은 오리진만 열고, 없으면 아무것도 열지 않습니다.
                    뷰 안에서 스크립트를 실행하는 것과 키를 입력하는 것은 <code>evaluate</code>와 <code>sendKey</code>로
                    켜기 전까지 꺼져 있습니다. 닫은 뒤 같은 id로 다시 열면 브라우저 프로필이 그대로 이어집니다.
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/board/akan.config.ts"
              code={`native: {
  plugins: ["external-view"],
  desktop: { externalView: { allowOrigins: ["https://board.example"], evaluate: true, sendKey: true } },
},`}
            />

            <Docs.SubSubTitle>{l.trans({ en: "Updates", ko: "업데이트" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    An installed app updates from releases you sign. <code>akan update-keygen</code> prints the public
                    key for <code>native.updates</code>, and <code>akan publish-update</code> writes a release to{" "}
                    <code>dist/native/&lt;app&gt;/&lt;target&gt;/updates</code> to upload to <code>updates.url</code>. A
                    phone runs a new web bundle from its next start. A desktop app downloads a release in the background
                    and installs it on quit; to install now, the app applies it:
                  </span>
                ),
                ko: (
                  <span>
                    설치된 앱은 직접 서명한 릴리스로 스스로 업데이트합니다. <code>akan update-keygen</code>이{" "}
                    <code>native.updates</code>에 넣을 공개 키를 출력하고, <code>akan publish-update</code>가{" "}
                    <code>updates.url</code>에 올릴 릴리스를 <code>dist/native/&lt;app&gt;/&lt;target&gt;/updates</code>
                    에 씁니다. 폰은 새 웹 번들을 다음 실행부터 씁니다. 데스크톱 앱은 릴리스를 백그라운드에서 받아
                    두었다가 종료할 때 설치하며, 지금 설치하려면 앱이 적용합니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="webkit/useAppUpdates.tsx"
              language="typescript"
              code={`import { updates } from "akanjs/client/native";

// e.g. behind a "Restart to update" button
export const useAppUpdates = () => {
  const takeUpdate = async () => {
    if ((await updates.getState()).trial) return;
    const { available } = await updates.check();
    if (!available) return;
    await updates.download();
    await updates.apply();
  };
  return { takeUpdate };
};`}
            />
            <ul className={bulletList}>
              {updateNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
            <Docs.Alert type="info">
              {l.trans({
                en: (
                  <span>
                    Signing, notarization, the dmg, Windows setup and AppImage people download, and a CI recipe are on{" "}
                    <Link href="/cheatsheet/mobile/desktop-release" className={inlineLink}>
                      Desktop Release
                    </Link>
                    .
                  </span>
                ),
                ko: (
                  <span>
                    서명과 공증, 사람들이 내려받는 dmg·Windows 설치 프로그램·AppImage, CI 레시피는{" "}
                    <Link href="/cheatsheet/mobile/desktop-release" className={inlineLink}>
                      데스크톱 배포
                    </Link>{" "}
                    문서에 있습니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="crash-reports" title={l.trans({ en: "Crash Reports", ko: "크래시 리포트" })}>
          <Docs.Title>{l.trans({ en: "Crash Reports", ko: "크래시 리포트" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    A crash of the app's native code is reported as addresses. A release build keeps what turns them
                    into files and lines in a <code>symbols</code> folder beside its output, and prints the path. The
                    next build replaces it, and nothing uploads it: keep the folder with every release you ship.
                  </span>
                ),
                ko: (
                  <span>
                    네이티브 코드의 크래시는 주소로만 보고됩니다. 릴리스 빌드는 그 주소를 파일과 줄로 바꿔 주는 것을
                    결과물 옆 <code>symbols</code> 폴더에 두고 경로를 출력합니다. 다음 빌드가 이 폴더를 바꾸고, 어디에도
                    올리지 않습니다. 출시한 릴리스마다 폴더를 함께 보관하세요.
                  </span>
                ),
              })}
            </div>
            <Docs.Table
              columns={[
                { key: "platform", label: l.trans({ en: "Platform", ko: "플랫폼" }) },
                { key: "file", label: l.trans({ en: "In symbols/", ko: "symbols/ 안의 파일" }), code: true },
                { key: "use", label: l.trans({ en: "Read a report with it", ko: "리포트를 읽는 법" }) },
              ]}
              rows={symbolRows}
              stacked
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    The Bun runtime in a desktop app sends a crash report of its own to Bun's service. Akan turns that
                    off on macOS and for the carried server; on Windows the app still sends it unless{" "}
                    <code className="wrap-anywhere">BUN_ENABLE_CRASH_REPORTING=0</code> was set before it started. Set{" "}
                    <code>1</code> to turn it on again.
                  </span>
                ),
                ko: (
                  <span>
                    데스크톱 앱에 든 Bun 런타임은 크래시가 나면 Bun의 서비스로 따로 리포트를 보냅니다. Akan은 macOS 앱과
                    함께 싣는 서버에서 이것을 끕니다. Windows 앱은 시작하기 전에{" "}
                    <code className="wrap-anywhere">BUN_ENABLE_CRASH_REPORTING=0</code>이 설정되어 있지 않으면 여전히
                    보냅니다. 다시 켜려면 <code>1</code>로 두세요.
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="verify" title={l.trans({ en: "Verify Setup", ko: "설정 확인" })}>
          <Docs.Title>{l.trans({ en: "Verify Setup", ko: "설정 확인" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A green build is not the finish line. On a real device, check that plugins load, native files are in place, permission prompts appear, and push arrives and opens the right screen.",
                ko: "빌드 성공이 끝이 아닙니다. 실제 기기에서 플러그인이 불러와지는지, 네이티브 파일이 제자리에 있는지, 권한 창이 뜨는지, 푸시가 도착해 맞는 화면을 여는지 확인하세요.",
              })}
            </div>
            <Docs.Table
              columns={[
                { key: "symptom", label: l.trans({ en: "Symptom", ko: "증상" }) },
                { key: "check", label: l.trans({ en: "What to check", ko: "확인할 것" }) },
              ]}
              rows={symptomRows}
              stacked
            />

            <Docs.SubSubTitle>{l.trans({ en: "Push on each platform", ko: "플랫폼별 푸시 점검" })}</Docs.SubSubTitle>
            <div className={cardGridRecipe({ cols: "mdTwo" }, "my-4")}>
              {pushChecks.map(({ title, items }, idx) => (
                <div key={idx} className={panelRecipe({ radius: "lg", padding: "sm" }, "min-w-0")}>
                  <div className="font-semibold text-primary">{title}</div>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-foreground/70">
                    {items.map((item, itemIdx) => (
                      <li key={itemIdx}>{item}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>

            <Docs.SubSubTitle>{l.trans({ en: "Next", ko: "다음 단계" })}</Docs.SubSubTitle>
            <Docs.LinkGrid items={nextLinks} />
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
