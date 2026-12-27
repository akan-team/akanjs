import { usePage } from "@apps/akan/client";
import { cardGridRecipe, Code, Divider, Docs, DocsToc, ExternalLink, NativeMore, panelRecipe } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";
import { Link } from "akanjs/ui";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "Native: Push Notifications | Akan.js" : "Native: Push Notifications | Akan.js";
    const description =
      lang === "ko"
        ? "네이티브 플러그인 하나와 웹·Android·iOS·데스크톱 push, 토큰, APNs 환경 선택."
        : "One native plugin plus web, Android, iOS and desktop push, tokens and the APNs environment.";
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

    const termRows = [
      {
        name: "FCM",
        desc: l.trans({
          en: "Firebase Cloud Messaging. Akan sends to Android apps and browsers through it.",
          ko: "Firebase Cloud Messaging입니다. Akan은 Android 앱과 브라우저에 이것으로 보냅니다.",
        }),
      },
      {
        name: "APNs",
        desc: l.trans({
          en: "Apple's push service. The server sends to iOS apps through it directly; Firebase is not involved.",
          ko: "Apple의 푸시 서비스입니다. 서버가 iOS 앱에 이것으로 직접 보내며, Firebase는 거치지 않습니다.",
        }),
      },
      {
        name: l.trans({ en: "push token", ko: "푸시 토큰" }),
        desc: l.trans({
          en: "The address of one app install. `register()` returns it with the `provider` that delivers to it.",
          ko: "앱 설치 하나의 주소입니다. `register()`가 이 주소로 배달하는 `provider`와 함께 돌려줍니다.",
        }),
      },
      {
        name: "provider",
        desc: l.trans({
          en: "`apns` on iOS, `fcm` on Android and the web, `akan` on desktops. The server picks the sender by it.",
          ko: "iOS는 `apns`, Android와 웹은 `fcm`, 데스크톱은 `akan`입니다. 서버는 이 값으로 발송기를 고릅니다.",
        }),
      },
      {
        name: "deviceId",
        desc: l.trans({
          en: "A random id the app keeps in its own storage, so a rotated token replaces the old one.",
          ko: "앱이 자기 저장소에 두는 임의의 설치 id입니다. 토큰이 바뀌면 이전 토큰을 대신합니다.",
        }),
      },
      {
        name: l.trans({ en: "VAPID key", ko: "VAPID 키" }),
        desc: l.trans({
          en: "The web push key pair. Its public half goes in the client env as `vapidKey`.",
          ko: "웹 푸시용 키 쌍입니다. 공개 키를 client env의 `vapidKey`에 넣습니다.",
        }),
      },
      {
        name: l.trans({ en: "service account", ko: "서비스 계정" }),
        desc: l.trans({
          en: "The Firebase service account the server sends to FCM with. It never reaches the client.",
          ko: "서버가 FCM에 발송할 때 쓰는 Firebase 서비스 계정입니다. 클라이언트로 가지 않습니다.",
        }),
      },
      {
        name: l.trans({ en: "APNs auth key", ko: "APNs 인증 키" }),
        desc: l.trans({
          en: "The `.p8` key the server signs its APNs requests with. One key serves both APNs environments.",
          ko: "서버가 APNs 요청에 서명하는 `.p8` 키입니다. 키 하나로 두 APNs 환경을 모두 씁니다.",
        }),
      },
      {
        name: "aps-environment",
        desc: l.trans({
          en: "The iOS entitlement that says whether the app's tokens belong to APNs development or production.",
          ko: "앱의 토큰이 APNs development와 production 중 어느 쪽 것인지 정하는 iOS entitlement입니다.",
        }),
      },
    ];

    const platformColumns = [
      { key: "web", label: l.trans({ en: "Web", ko: "웹" }) },
      { key: "android", label: "Android" },
      { key: "ios", label: "iOS" },
    ];

    const prepareGroups = [
      {
        label: l.trans({ en: "In the consoles", ko: "콘솔에서" }),
        rows: [
          {
            name: <span className="font-sans">{l.trans({ en: "Firebase app", ko: "Firebase 앱" })}</span>,
            desc: l.trans({
              en: "One Firebase project, with the web app and the Android app registered in it.",
              ko: "Firebase 프로젝트 하나에 웹 앱과 Android 앱을 등록합니다.",
            }),
            marks: { web: true, android: true },
          },
          {
            name: <span className="font-sans">{l.trans({ en: "VAPID key", ko: "VAPID 키" })}</span>,
            desc: l.trans({
              en: "A Web Push certificate key pair, generated in Firebase's Cloud Messaging settings.",
              ko: "Firebase의 Cloud Messaging 설정에서 만드는 Web Push 인증서 키 쌍입니다.",
            }),
            marks: { web: true },
          },
          {
            name: <span className="font-sans">{l.trans({ en: "Push capability", ko: "Push 기능" })}</span>,
            desc: l.trans({
              en: "Push Notifications turned on for the App ID in Apple Developer, so its profiles carry the entitlement.",
              ko: "Apple Developer의 App ID에서 Push Notifications를 켭니다. 그래야 프로파일에 entitlement가 들어갑니다.",
            }),
            marks: { ios: true },
          },
          {
            name: <span className="font-sans">{l.trans({ en: "APNs auth key (.p8)", ko: "APNs 인증 키 (.p8)" })}</span>,
            desc: l.trans({
              en: "Created under Keys in Apple Developer, with its Key ID and your Team ID. It goes to your server.",
              ko: "Apple Developer의 Keys에서 만들고, Key ID와 Team ID를 함께 적어 둡니다. 서버에 넣습니다.",
            }),
            marks: { ios: true },
          },
        ],
      },
      {
        label: l.trans({ en: "In the app folder", ko: "앱 폴더에" }),
        rows: [
          {
            name: "env.client.*",
            desc: l.trans({
              en: "The public Firebase web config and `vapidKey`, under `firebase`.",
              ko: "`firebase` 아래에 공개 Firebase 웹 설정과 `vapidKey`를 넣습니다.",
            }),
            marks: { web: true },
          },
          {
            name: "google-services.json",
            desc: l.trans({
              en: "The Android Firebase config, named by `native.android.googleServices` in `akan.config.ts`.",
              ko: "Android용 Firebase 설정 파일이며, `akan.config.ts`의 `native.android.googleServices`로 지정합니다.",
            }),
            marks: { android: true },
          },
          {
            name: 'permissions: ["push"]',
            desc: l.trans({
              en: "Adds the native push plugin; it goes in `native` in `akan.config.ts`.",
              ko: "네이티브 푸시 플러그인을 넣습니다. `akan.config.ts`의 `native`에 적습니다.",
            }),
            marks: { android: true, ios: true },
          },
        ],
      },
      {
        label: l.trans({ en: "On the server", ko: "서버에" }),
        rows: [
          {
            name: "pushNoti.firebase",
            desc: l.trans({
              en: "In `env.server.*`: the service account the server sends to FCM with.",
              ko: "`env.server.*`에 둡니다. 서버가 FCM에 발송할 때 쓰는 서비스 계정입니다.",
            }),
            marks: { web: true, android: true },
          },
          {
            name: "pushNoti.apns",
            desc: l.trans({
              en: "In `env.server.*`: the APNs key, its Key ID, your Team ID and the app's bundle id.",
              ko: "`env.server.*`에 둡니다. APNs 키와 Key ID, Team ID, 앱의 bundle id입니다.",
            }),
            marks: { ios: true },
          },
        ],
      },
    ];

    const pluginCards = [
      {
        title: "iOS · APNs",
        chip: 'push.register() → { provider: "apns" }',
        desc: l.trans({
          en: "Registers with APNs directly, with no Firebase SDK. A tap, and a message that arrives in front, come through the shell's notification router.",
          ko: "Firebase SDK 없이 APNs에 직접 등록합니다. 알림 탭과 앱이 앞에 있을 때 온 메시지는 셸의 알림 라우터로 들어옵니다.",
        }),
      },
      {
        title: "Android · FCM",
        chip: 'push.register() → { provider: "fcm" }',
        desc: l.trans({
          en: "An FCM module pinned with the runtime. The build reads `google-services.json` itself, so no Gradle plugin is involved.",
          ko: "런타임과 함께 고정된 FCM 모듈입니다. 빌드가 `google-services.json`을 직접 읽으므로 Gradle 플러그인이 필요 없습니다.",
        }),
      },
      {
        title: "macOS · Windows · Linux",
        chip: 'push.register() → { provider: "akan" }',
        desc: l.trans({
          en: "A connection to your own server, kept by the app's background part. No console and no credential.",
          ko: "앱의 백그라운드 부분이 직접 운영하는 서버와 연결을 유지합니다. 콘솔 등록도 인증 정보도 없습니다.",
        }),
      },
    ];

    const desktopNotes = [
      l.trans({
        en: (
          <>
            <strong>
              <code>quitOnLastWindowClosed</code>
            </strong>{" "}
            is <code>true</code> unless you set it: the app quits with its last window. With <code>false</code> the
            window only hides.
          </>
        ),
        ko: (
          <>
            <strong>
              <code>quitOnLastWindowClosed</code>
            </strong>
            는 적지 않으면 <code>true</code>이고, 마지막 창을 닫으면 앱이 종료됩니다. <code>false</code>이면 창만
            숨깁니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Launch at login is the person&apos;s choice.</strong> Call <code>autostart.enable()</code> from{" "}
            <code>akanjs/client/native/autostart</code> behind a switch.
          </>
        ),
        ko: (
          <>
            <strong>로그인 시 실행은 사용자가 고릅니다.</strong> 스위치를 두고{" "}
            <code>akanjs/client/native/autostart</code>의 <code>autostart.enable()</code>을 부르세요.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>A click starts a closed app</strong> on macOS and Windows, and the page gets it as if it had been
            open. On Linux a click counts only while the app runs.
          </>
        ),
        ko: (
          <>
            <strong>꺼진 앱도 알림을 누르면 켜집니다.</strong> macOS와 Windows에서 그렇고, 페이지는 켜져 있을 때처럼
            클릭을 받습니다. Linux에서는 앱이 켜져 있을 때만 받습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>One running copy.</strong> Two copies of an app would each show a push; <code>single-instance</code>{" "}
            prevents the second.
          </>
        ),
        ko: (
          <>
            <strong>앱은 하나만 실행합니다.</strong> 앱이 두 개 떠 있으면 푸시도 두 번 뜹니다.{" "}
            <code>single-instance</code>가 두 번째 실행을 막습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Push connects to the app&apos;s own servers:</strong> the one the build calls and those in{" "}
            <code>allowedServerOrigins</code>. For any other, <code>connect</code> answers <code>NOT_ALLOWED</code>.
          </>
        ),
        ko: (
          <>
            <strong>푸시는 앱의 서버에만 연결합니다.</strong> 빌드가 호출하는 서버와 <code>allowedServerOrigins</code>에
            적은 서버입니다. 다른 주소면 <code>connect</code>가 <code>NOT_ALLOWED</code>로 거절합니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Installed apps need a new release.</strong> Push is native code, so an app built before it answers{" "}
            <code>unsupported</code> until it is updated. The server has to be on <code>https</code>.
          </>
        ),
        ko: (
          <>
            <strong>이미 설치된 앱은 새로 배포해야 합니다.</strong> 푸시는 네이티브 코드라, 이전에 빌드한 앱은
            업데이트하기 전까지 <code>unsupported</code>로 답합니다. 서버는 <code>https</code>여야 합니다.
          </>
        ),
      }),
    ];

    const webNotes = [
      l.trans({
        en: (
          <>
            <strong>Only public values go here.</strong> <code>env.client.*</code> ships to the browser; the server's
            service account belongs in <code>env.server.*</code>.
          </>
        ),
        ko: (
          <>
            <strong>공개해도 되는 값만 넣습니다.</strong> <code>env.client.*</code>는 브라우저로 전달됩니다. 서버의
            서비스 계정은 <code>env.server.*</code>에 둡니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Four fields are required.</strong> Without <code>apiKey</code>, <code>projectId</code>,{" "}
            <code>messagingSenderId</code> or <code>appId</code>, <code>register()</code> returns <code>undefined</code>{" "}
            on the web.
          </>
        ),
        ko: (
          <>
            <strong>필수 필드는 네 개입니다.</strong> <code>apiKey</code>, <code>projectId</code>,{" "}
            <code>messagingSenderId</code>, <code>appId</code> 중 하나라도 없으면 웹에서 <code>register()</code>가{" "}
            <code>undefined</code>를 돌려줍니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>One file per environment.</strong> <code>env.client.ts</code> picks{" "}
            <code>{"env.client.<env>.ts"}</code> by <code>AKAN_PUBLIC_ENV</code>, so fill in every environment you
            deploy.
          </>
        ),
        ko: (
          <>
            <strong>환경마다 파일이 하나씩 있습니다.</strong> <code>env.client.ts</code>가 <code>AKAN_PUBLIC_ENV</code>
            에 따라 <code>{"env.client.<env>.ts"}</code>를 고르므로, 배포하는 모든 환경에 채워 둡니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>The service worker is generated.</strong> With <code>firebase</code> in the client env,{" "}
            <code>akan sync</code> writes <code>public/firebase-messaging-sw.js</code> for each environment.
          </>
        ),
        ko: (
          <>
            <strong>서비스 워커는 생성됩니다.</strong> client env에 <code>firebase</code>가 있으면{" "}
            <code>akan sync</code>가 환경마다 <code>public/firebase-messaging-sw.js</code>를 써 줍니다.
          </>
        ),
      }),
    ];

    const androidFileNotes = [
      l.trans({
        en: (
          <>
            <strong>The build converts the file itself.</strong> It picks the client whose package name is the
            target&apos;s <code>appId</code> (a debug build falls back to it too), and a file without that app fails the
            build with the names it has.
          </>
        ),
        ko: (
          <>
            <strong>빌드가 파일을 직접 변환합니다.</strong> 패키지 이름이 타깃의 <code>appId</code>인 client를
            고르고(디버그 빌드도 그것을 씁니다), 그 앱이 없는 파일이면 들어 있는 이름을 알려 주며 빌드를 멈춥니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>
              <code>secrets/</code>, not <code>public/</code>.
            </strong>{" "}
            Everything in <code>public/</code> is served to every visitor. <code>secrets</code> keeps the file out of
            git and carries it with <code>akan upload-env</code> and <code>akan download-env</code>.
          </>
        ),
        ko: (
          <>
            <strong>
              <code>public/</code>이 아니라 <code>secrets/</code>에 둡니다.
            </strong>{" "}
            <code>public/</code>의 파일은 모든 방문자에게 그대로 제공됩니다. <code>secrets</code>에 등록한 파일은
            git에서 빠지고, <code>akan upload-env</code>와 <code>akan download-env</code>로 함께 옮겨집니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>
              <code>permissions: ["push"]</code>
            </strong>{" "}
            adds the push plugin and <code>POST_NOTIFICATIONS</code> to the app.
          </>
        ),
        ko: (
          <>
            <strong>
              <code>permissions: ["push"]</code>
            </strong>
            가 앱에 푸시 플러그인과 <code>POST_NOTIFICATIONS</code> 권한을 넣습니다.
          </>
        ),
      }),
    ];

    const androidDisplayNotes = [
      l.trans({
        en: (
          <>
            <strong>Foreground.</strong> The framework asks the plugin to show a push that arrives while the app is open
            (banner, list, sound, badge), so it can be tapped like any other.
          </>
        ),
        ko: (
          <>
            <strong>포그라운드.</strong> 앱이 열려 있을 때 온 푸시도 보이도록 프레임워크가 플러그인에 요청합니다(배너,
            목록, 소리, 배지). 그래서 다른 알림처럼 누를 수 있습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Background.</strong> FCM draws the notification itself while the app is not in front. A tap opens
            the app and routes the push&apos;s <code>url</code>.
          </>
        ),
        ko: (
          <>
            <strong>백그라운드.</strong> 앱이 앞에 없으면 FCM이 알림을 직접 그립니다. 누르면 앱이 열리고 푸시의{" "}
            <code>url</code>로 이동합니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Channel, icon and color.</strong> Firebase posts into its default channel with the launcher icon,
            which the status bar draws as a gray square. <code>native.android.push</code> names a <code>channel</code> (
            <code>{"{ id, name, importance? }"}</code>), a <code>smallIcon</code> (a white-on-transparent PNG in the app
            folder) and an accent <code>color</code> instead.
          </>
        ),
        ko: (
          <>
            <strong>채널, 아이콘, 색.</strong> Firebase는 기본 채널에 런처 아이콘으로 올리고, 상태 표시줄은 그 아이콘을
            회색 사각형으로 그립니다. <code>native.android.push</code>로 <code>channel</code>(
            <code>{"{ id, name, importance? }"}</code>), <code>smallIcon</code>(앱 폴더 안의 흰색·투명 PNG), 강조{" "}
            <code>color</code>를 대신 정합니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Sounds.</strong> Each file of <code>native.sounds</code> becomes a channel, which a person can mute
            by itself. A phone keeps the first sound it got under a name, so give a changed sound a new name.
          </>
        ),
        ko: (
          <>
            <strong>소리.</strong> <code>native.sounds</code>의 파일마다 채널이 하나씩 생기고, 사용자는 채널별로 끌 수
            있습니다. 폰은 한 이름으로 처음 받은 소리를 계속 쓰므로, 소리를 바꿀 때는 파일 이름도 바꿉니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Sender&apos;s photo.</strong> With <code>native.android.push.senderPhoto</code>, a push whose{" "}
            <code>sender</code> has an <code>avatarUrl</code> shows that photo where the app icon would be. The phone
            loads it itself, over https and without a session, and after 5 seconds shows the push without it. Another
            server puts <code>senderName</code> and <code>senderAvatarUrl</code> into the data.
          </>
        ),
        ko: (
          <>
            <strong>보낸 사람 사진.</strong> <code>native.android.push.senderPhoto</code>를 켜면 <code>sender</code>에{" "}
            <code>avatarUrl</code>이 있는 푸시가 앱 아이콘 자리에 그 사진을 보여줍니다. 사진은 폰이 세션 없이 https로
            직접 받고, 5초 안에 오지 않으면 사진 없이 알립니다. 다른 서버라면 데이터에 <code>senderName</code>과{" "}
            <code>senderAvatarUrl</code>을 넣습니다.
          </>
        ),
      }),
    ];

    const iosNotes = [
      l.trans({
        en: (
          <>
            <strong>
              No <code>GoogleService-Info.plist</code>, no firebase-ios-sdk.
            </strong>{" "}
            The push plugin adds <code>UIBackgroundModes</code> and <code>aps-environment</code> to the app itself.
          </>
        ),
        ko: (
          <>
            <strong>
              <code>GoogleService-Info.plist</code>도, firebase-ios-sdk도 필요 없습니다.
            </strong>{" "}
            <code>UIBackgroundModes</code>와 <code>aps-environment</code>는 푸시 플러그인이 앱에 직접 넣습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>An iOS token is an APNs device token</strong>, with <code>provider: "apns"</code>. FCM does not
            accept it, so the server sends it to APNs itself.
          </>
        ),
        ko: (
          <>
            <strong>iOS 토큰은 APNs 기기 토큰입니다.</strong> <code>provider: "apns"</code>로 오며, FCM은 이 토큰을 받지
            않으므로 서버가 직접 APNs로 보냅니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>
              <code>xcrun simctl push</code> needs no server.
            </strong>{" "}
            It hands a payload to a simulator, which tests the tap and the routing. Put <code>url</code> at the top
            level, beside <code>aps</code>, as the server does.
          </>
        ),
        ko: (
          <>
            <strong>
              <code>xcrun simctl push</code>에는 서버가 필요 없습니다.
            </strong>{" "}
            시뮬레이터에 payload를 바로 넘겨 탭과 라우팅을 시험합니다. 서버처럼 <code>url</code>은 <code>aps</code> 옆,
            최상위에 둡니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Pictures.</strong> An iPhone shows a push&apos;s picture through an extension that the build adds.
            It needs an App ID and a profile for <code>&lt;appId&gt;.notifications</code>. Until 5.0 a build without
            them only warns, and its pushes show no picture. <code>native.ios.push.pictures: true</code> stops such a
            build, and <code>false</code> leaves the extension out.
          </>
        ),
        ko: (
          <>
            <strong>사진.</strong> iPhone은 빌드가 넣는 확장으로 푸시의 사진을 보여 줍니다. 이 확장에는{" "}
            <code>&lt;appId&gt;.notifications</code>용 App ID와 프로파일이 필요합니다. 5.0 전까지는 없어도 경고만
            나오고, 그 앱의 푸시에는 사진이 없습니다. <code>native.ios.push.pictures: true</code>면 그런 빌드를 멈추고,{" "}
            <code>false</code>면 확장을 뺍니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Sender&apos;s photo.</strong> <code>native.ios.push.senderPhoto</code> does the same here. A device
            build then needs Communication Notifications on the App ID, and an App ID and profile for{" "}
            <code>&lt;appId&gt;.notifications</code>. Another server sends <code>mutable-content</code>, and{" "}
            <code>sender</code> (<code>{"{ id, name, avatarUrl }"}</code>) beside <code>aps</code>.
          </>
        ),
        ko: (
          <>
            <strong>보낸 사람 사진.</strong> <code>native.ios.push.senderPhoto</code>가 같은 일을 합니다. 기기 빌드에는
            App ID의 Communication Notifications와 <code>&lt;appId&gt;.notifications</code>용 App ID·프로파일이
            필요합니다. 다른 서버라면 <code>mutable-content</code>를 넣고, <code>aps</code> 옆에 <code>sender</code>(
            <code>{"{ id, name, avatarUrl }"}</code>)를 둡니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Sign-out with sender photos.</strong> Both systems keep a list of who wrote, to suggest them. Call{" "}
            <code>push.unregister()</code> from <code>akanjs/client/native/push</code> when someone signs out: nothing
            else clears it. The next <code>register()</code> gets a token again.
          </>
        ),
        ko: (
          <>
            <strong>보낸 사람 사진과 로그아웃.</strong> 두 시스템 모두 추천에 쓰려고 누가 보냈는지 목록을 간직합니다.
            로그아웃할 때 <code>akanjs/client/native/push</code>의 <code>push.unregister()</code>를 부르세요. 그 밖에는
            목록을 지우는 것이 없습니다. 다음 <code>register()</code>가 토큰을 다시 받습니다.
          </>
        ),
      }),
    ];

    const apnsNotes = [
      l.trans({
        en: (
          <>
            <strong>The server tries both.</strong> With <code>environment</code> unset, a send goes to production first
            and, when APNs answers <code>BadDeviceToken</code> (a development build&apos;s token), to the sandbox. Set{" "}
            <code>environment</code> to pin one. On a server that holds a copy of production&apos;s data, name{" "}
            <code>{`apns.environment: "sandbox"`}</code>, or its pushes reach real phones.
          </>
        ),
        ko: (
          <>
            <strong>서버가 두 곳을 모두 시도합니다.</strong> <code>environment</code>를 비워 두면 production에 먼저
            보내고, APNs가 <code>BadDeviceToken</code>으로 답하면(development 빌드의 토큰) 샌드박스로 보냅니다. 하나로
            고정하려면 <code>environment</code>를 적습니다. 운영 데이터의 사본을 가진 서버에는{" "}
            <code>{`apns.environment: "sandbox"`}</code>를 적습니다. 그러지 않으면 푸시가 실제 사용자의 휴대폰에
            도착합니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>One key serves both.</strong> An APNs auth key is not tied to an environment, so a development run
            and a TestFlight build need nothing different on the server.
          </>
        ),
        ko: (
          <>
            <strong>키 하나로 둘 다 됩니다.</strong> APNs 인증 키는 환경에 묶이지 않으므로, development 실행과
            TestFlight 빌드에 서버 설정을 따로 둘 필요가 없습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>A token no environment knows is dropped.</strong> A <code>410</code>, or <code>BadDeviceToken</code>{" "}
            from both environments, removes the token from its owner. With <code>environment</code> set, only a{" "}
            <code>410</code> does.
          </>
        ),
        ko: (
          <>
            <strong>어느 환경도 모르는 토큰은 지웁니다.</strong> <code>410</code>이거나 두 환경이 모두{" "}
            <code>BadDeviceToken</code>으로 답하면 그 토큰을 주인에게서 지웁니다. <code>environment</code>를 적었다면{" "}
            <code>410</code>일 때만 지웁니다.
          </>
        ),
      }),
    ];

    const hookRows = [
      {
        name: "register()",
        desc: l.trans({
          en: "Asks for permission, then returns a `PushToken`, or `undefined` when refused or unsupported.",
          ko: "권한을 요청한 뒤 `PushToken`을 돌려줍니다. 거부되거나 지원하지 않으면 `undefined`입니다.",
        }),
      },
      {
        name: "enable()",
        desc: l.trans({
          en: "Does the same and says why it failed: `{ pushToken }`, or `{ failure }` such as `denied` or `needsHomeScreen`.",
          ko: "같은 일을 하고 실패한 이유를 알려 줍니다. `{ pushToken }`이나, `denied`·`needsHomeScreen` 같은 `{ failure }`입니다.",
        }),
      },
      {
        name: "getBlock()",
        desc: l.trans({
          en: "Why push cannot be turned on here, before anyone asks: the same names as `failure`, or `null`.",
          ko: "묻기 전에, 여기서 푸시를 켤 수 없는 이유를 알려 줍니다. `failure`와 같은 이름이거나 `null`입니다.",
        }),
      },
      {
        name: "getToken()",
        desc: l.trans({
          en: "Returns the token without asking. Registering shows no prompt, so check `getPermission()` first.",
          ko: "묻지 않고 토큰을 돌려줍니다. 등록 자체는 창을 띄우지 않으므로 먼저 `getPermission()`을 확인합니다.",
        }),
      },
      {
        name: "getPermission()",
        desc: l.trans({
          en: "Reads the current permission state.",
          ko: "현재 권한 상태를 읽습니다.",
        }),
      },
      {
        name: "requestPermission()",
        desc: l.trans({
          en: "Shows the permission prompt and returns the answer.",
          ko: "권한 요청 창을 띄우고 결과를 돌려줍니다.",
        }),
      },
      {
        name: "isSupported()",
        desc: l.trans({
          en: "Whether push can work here: the native plugin in a shell, the Firebase web config in a browser.",
          ko: "지금 푸시를 쓸 수 있는지 알려 줍니다. 셸에서는 네이티브 플러그인, 브라우저에서는 Firebase 웹 설정을 봅니다.",
        }),
      },
      {
        name: "onTokenChange(listener)",
        desc: l.trans({
          en: "A native token rotates on its own; the listener gets each new `PushToken`. Returns the unsubscribe.",
          ko: "네이티브 토큰은 저절로 바뀝니다. 바뀔 때마다 새 `PushToken`을 리스너에 넘기고, 해제 함수를 돌려줍니다.",
        }),
      },
      {
        name: "initClickBridge()",
        desc: l.trans({
          en: "Routes the browser's notification clicks. The hook runs it on mount; a native shell needs nothing.",
          ko: "브라우저의 알림 클릭을 라우팅합니다. 훅이 마운트될 때 실행하며, 네이티브 셸에서는 할 일이 없습니다.",
        }),
      },
    ];

    const registerNotes = [
      l.trans({
        en: (
          <>
            <strong>PushToken</strong> holds <code>token</code>, <code>platform</code> (<code>web</code>,{" "}
            <code>android</code>, <code>ios</code>, <code>macos</code>, <code>windows</code> or <code>linux</code>),{" "}
            <code>provider</code> (<code>apns</code>, <code>fcm</code> or <code>akan</code>) and <code>deviceId</code>,
            the installation id <code>getPushDeviceId()</code> keeps in the app&apos;s storage.
          </>
        ),
        ko: (
          <>
            <strong>PushToken</strong>에는 <code>token</code>, <code>platform</code>(<code>web</code>,{" "}
            <code>android</code>, <code>ios</code>, <code>macos</code>, <code>windows</code>, <code>linux</code>),{" "}
            <code>provider</code>(<code>apns</code>, <code>fcm</code>, <code>akan</code>), 그리고{" "}
            <code>getPushDeviceId()</code>가 앱 저장소에 두는 설치 id인 <code>deviceId</code>가 들어 있습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Built-in storage.</strong> With <code>libs/shared</code>,{" "}
            <code>st.do.registerPushToken(pushToken)</code> stores it on the signed-in user. The next section shows
            where.
          </>
        ),
        ko: (
          <>
            <strong>저장은 내장입니다.</strong> <code>libs/shared</code>를 쓰면{" "}
            <code>st.do.registerPushToken(pushToken)</code>이 로그인한 사용자에게 저장합니다. 어디에 두는지는 다음
            섹션에서 봅니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Click routing.</strong> Send a <code>url</code> and a tap opens it through the CSR router. In a
            native shell the framework routes it from boot, the tap that launched the app included; in a browser the
            service worker hands it to the open tab. Only a path inside the app is followed, once, and the page checks
            it like a link&apos;s.
          </>
        ),
        ko: (
          <>
            <strong>클릭 라우팅.</strong> <code>url</code>을 보내면 탭했을 때 CSR router로 그 경로를 엽니다. 네이티브
            셸에서는 앱을 띄운 탭까지 포함해 프레임워크가 부팅 때부터 라우팅하고, 브라우저에서는 서비스 워커가 열린 탭에
            넘깁니다. 앱 안의 경로만 한 번 따라가며, 페이지는 이 경로를 링크로 들어온 경로처럼 확인해야 합니다.
          </>
        ),
      }),
    ];

    const constantNotes = [
      l.trans({
        en: (
          <>
            <strong>One entry per installation.</strong> Registering again with the same <code>token</code> or the same{" "}
            <code>deviceId</code> replaces that entry, so a rotated token does not pile up.
          </>
        ),
        ko: (
          <>
            <strong>설치 하나에 항목 하나입니다.</strong> 같은 <code>token</code>이나 같은 <code>deviceId</code>로 다시
            등록하면 그 항목을 바꾸므로, 바뀐 토큰이 쌓이지 않습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>
              <code>updatedAt</code> is the server&apos;s.
            </strong>{" "}
            It is written when the token is registered; the value a client sends is not used.
          </>
        ),
        ko: (
          <>
            <strong>
              <code>updatedAt</code>은 서버가 씁니다.
            </strong>{" "}
            토큰을 등록할 때 기록하며, 클라이언트가 보낸 값은 쓰지 않습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Signing out drops this device.</strong> <code>signoutUser</code> sends the installation&apos;s{" "}
            <code>deviceId</code>, so a handed-down phone does not get the previous person&apos;s notifications.
          </>
        ),
        ko: (
          <>
            <strong>로그아웃하면 이 기기를 지웁니다.</strong> <code>signoutUser</code>가 설치의 <code>deviceId</code>를
            보내므로, 물려받은 폰이 앞 사람의 알림을 받지 않습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Older tokens are skipped.</strong> A token stored as a plain string before this shape is not read;{" "}
            <code>Notification.Zone.Initialize</code> registers the device again on its next visit.
          </>
        ),
        ko: (
          <>
            <strong>예전 토큰은 건너뜁니다.</strong> 이 모양 이전에 문자열로 저장된 토큰은 읽지 않으며,{" "}
            <code>Notification.Zone.Initialize</code>가 다음 방문 때 기기를 다시 등록합니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>A desktop&apos;s token opens nothing.</strong> It is the SHA-256 of a random key that stays in the
            computer&apos;s secret store, so neither a page nor your database holds what the app connects with. Signing
            out throws the key away.
          </>
        ),
        ko: (
          <>
            <strong>데스크톱의 토큰으로는 아무것도 열 수 없습니다.</strong> 토큰은 컴퓨터의 비밀 저장소에만 있는 임의
            키의 SHA-256입니다. 앱이 연결할 때 쓰는 키는 페이지에도 데이터베이스에도 없으며, 로그아웃하면 버립니다.
          </>
        ),
      }),
    ];

    const endpointRows = [
      {
        name: "addNotiDeviceTokenOfSelf(deviceToken)",
        desc: l.trans({
          en: "Stores this device's `DeviceToken` on the caller, replacing its earlier entry.",
          ko: "이 기기의 `DeviceToken`을 호출한 사용자에게 저장하고, 이전 항목을 바꿉니다.",
        }),
      },
      {
        name: "subNotiDeviceTokenOfSelf(token)",
        desc: l.trans({
          en: "Removes one token from the caller: the push switch turned off.",
          ko: "호출한 사용자에게서 토큰 하나를 지웁니다. 푸시 스위치를 끈 경우입니다.",
        }),
      },
      {
        name: "hasNotiDeviceTokenOfSelf(token)",
        desc: l.trans({
          en: "Whether this device is registered, which is what the switch shows.",
          ko: "이 기기가 등록되어 있는지 알려 줍니다. 스위치가 보여 주는 상태입니다.",
        }),
      },
    ];

    const signalNotes = [
      l.trans({
        en: (
          <>
            <strong>
              <code>Self</code> supplies the owner,
            </strong>{" "}
            so a client cannot register a token under someone else&apos;s account.
          </>
        ),
        ko: (
          <>
            <strong>
              소유자는 <code>Self</code>가 넘겨줍니다.
            </strong>{" "}
            그래서 클라이언트가 다른 사람 계정으로 토큰을 등록할 수 없습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Kept off MCP.</strong> An agent has no device, so the token endpoints are <code>mcp: false</code>.
          </>
        ),
        ko: (
          <>
            <strong>MCP에는 올리지 않습니다.</strong> 에이전트에게는 기기가 없으므로 토큰 엔드포인트는{" "}
            <code>mcp: false</code>입니다.
          </>
        ),
      }),
    ];

    const credentialNotes = [
      l.trans({
        en: (
          <>
            <strong>
              <code>firebase</code> is the service account
            </strong>{" "}
            from Firebase Console, under Project settings, then Service accounts. Copy the five fields above from the
            downloaded JSON. Android and the web need it.
          </>
        ),
        ko: (
          <>
            <strong>
              <code>firebase</code>는 서비스 계정입니다.
            </strong>{" "}
            Firebase Console의 프로젝트 설정 → 서비스 계정에서 받고, 내려받은 JSON에서 위 다섯 필드를 옮겨 적습니다.
            Android와 웹에 필요합니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>
              <code>apns</code> is the <code>.p8</code> key.
            </strong>{" "}
            <code>privateKey</code> is the file&apos;s text (<code>\n</code> escapes are fine), <code>keyId</code> and{" "}
            <code>teamId</code> come from Apple Developer, and <code>bundleId</code> is the app&apos;s{" "}
            <code>native.appId</code>. iOS needs it.
          </>
        ),
        ko: (
          <>
            <strong>
              <code>apns</code>는 <code>.p8</code> 키입니다.
            </strong>{" "}
            <code>privateKey</code>는 파일의 텍스트이고(<code>\n</code> 이스케이프도 됩니다), <code>keyId</code>와{" "}
            <code>teamId</code>는 Apple Developer에서, <code>bundleId</code>는 앱의 <code>native.appId</code>입니다.
            iOS에 필요합니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>
              Neither is <code>google-services.json</code>.
            </strong>{" "}
            That file is the Android app&apos;s config; these sign every send.
          </>
        ),
        ko: (
          <>
            <strong>
              어느 것도 <code>google-services.json</code>이 아닙니다.
            </strong>{" "}
            그 파일은 Android 앱 설정이고, 이것들은 모든 발송에 서명합니다.
          </>
        ),
      }),
    ];

    const serviceNotes = [
      l.trans({
        en: (
          <>
            <strong>The settings gate is one function.</strong> <code>NotificationService.accepts</code>:{" "}
            <code>block</code> and <code>disagree</code> stop everything, <code>fewer</code> lets only{" "}
            <code>actionRequired</code> and <code>essential</code> through, a future <code>pauseUntil</code> stops
            everything, and a user without tokens is skipped.
          </>
        ),
        ko: (
          <>
            <strong>수신 설정은 함수 하나가 판정합니다.</strong> <code>NotificationService.accepts</code>입니다.{" "}
            <code>block</code>과 <code>disagree</code>는 전부 막고, <code>fewer</code>는 <code>actionRequired</code>와{" "}
            <code>essential</code>만 통과시키며, <code>pauseUntil</code>이 미래면 전부 막고, 토큰이 없는 사용자는
            건너뜁니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Dead tokens go at once.</strong> APNs <code>410</code> or <code>BadDeviceToken</code>, and FCM{" "}
            <code>messaging/registration-token-not-registered</code>, remove the token from its owner in the same call.
          </>
        ),
        ko: (
          <>
            <strong>죽은 토큰은 바로 지웁니다.</strong> APNs의 <code>410</code>이나 <code>BadDeviceToken</code>, FCM의{" "}
            <code>messaging/registration-token-not-registered</code>를 받으면 같은 호출 안에서 주인에게서 지웁니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>A busy answer is sent again.</strong> When Apple or Google is too busy to take a push, or the
            connection never opened, it goes up to three more times within seven seconds, unless a newer push of the
            same <code>tag</code> went out meanwhile. The call waits for that, so <code>void</code> it.
          </>
        ),
        ko: (
          <>
            <strong>바쁘다는 답을 받으면 다시 보냅니다.</strong> Apple이나 Google이 바빠서 받지 못했거나 연결이 열리지
            않은 푸시는 7초 안에 세 번까지 다시 보냅니다. 그사이 같은 <code>tag</code>의 새 푸시가 나갔다면 보내지
            않습니다. 호출이 그만큼 기다리므로 <code>void</code>로 부르세요.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>It never throws.</strong> A push is best effort: <code>push()</code> answers what it reached (
            <code>targetUserIds</code>, <code>tokenNum</code>, <code>successCount</code>, <code>prunedTokens</code>),
            and a failed send never fails the caller&apos;s own work.
          </>
        ),
        ko: (
          <>
            <strong>오류를 던지지 않습니다.</strong> 푸시는 최선을 다할 뿐입니다. <code>push()</code>는 닿은 범위(
            <code>targetUserIds</code>, <code>tokenNum</code>, <code>successCount</code>, <code>prunedTokens</code>)를
            돌려주고, 발송 실패가 호출한 쪽의 일을 실패시키지 않습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>The log says why.</strong> One warning counts the failures of a batch by code, each with its first
            reason. <code>app/unsent</code> means Google never had the push: no connection, or a line that answered
            nobody for 15 seconds. <code>app/invalid-credential</code> means Google refused your service account.
          </>
        ),
        ko: (
          <>
            <strong>이유는 로그에 남습니다.</strong> 경고 한 줄이 묶음의 실패를 code별로 세고 code마다 첫 이유를
            적습니다. <code>app/unsent</code>는 연결이 없었거나 15초 동안 아무에게도 답이 없어 Google에 닿지 않은
            푸시입니다. <code>app/invalid-credential</code>은 Google이 서비스 계정을 거절했다는 뜻입니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>A megaphone takes the same gate.</strong> An admin notification of <code>type: "all"</code> goes to
            every active user, 500 at a time, through <code>accepts</code> like any other push.
          </>
        ),
        ko: (
          <>
            <strong>전체 발송도 같은 판정을 거칩니다.</strong> 관리자가 쓴 <code>type: "all"</code> 알림은 모든 활성
            사용자에게 500명씩 나가며, 다른 푸시처럼 <code>accepts</code>를 거칩니다.
          </>
        ),
      }),
    ];

    const payloadRows = [
      {
        key: "title",
        type: "string",
        tags: [l.trans({ en: "required", ko: "필수" })],
        desc: l.trans({ en: "The notification title.", ko: "알림 제목입니다." }),
      },
      {
        key: "level",
        type: "cnst.NotiLevel",
        tags: [l.trans({ en: "required", ko: "필수" })],
        desc: l.trans({
          en: "`actionRequired`, `notice`, `essential`, `suggestion` or `advertise`. The settings gate reads it.",
          ko: "`actionRequired`, `notice`, `essential`, `suggestion`, `advertise` 중 하나입니다. 수신 설정 판정이 읽습니다.",
        }),
      },
      {
        key: "content",
        type: "string",
        desc: l.trans({ en: "The notification body.", ko: "알림 본문입니다." }),
      },
      {
        key: "contentKey",
        type: "string",
        desc: l.trans({
          en: "A dictionary key for the body instead, resolved in the app's default locale.",
          ko: "본문 대신 쓰는 사전 키입니다. 앱의 기본 로케일로 풀어 씁니다.",
        }),
      },
      {
        key: "url",
        type: "string",
        desc: l.trans({
          en: "Where a tap lands: a path inside the app.",
          ko: "알림을 눌렀을 때 열 경로입니다. 앱 안의 경로를 씁니다.",
        }),
      },
      {
        key: "tag",
        type: "string",
        desc: l.trans({
          en: "A collapse key: a second push with the same tag replaces the first.",
          ko: "합치기 키입니다. 같은 tag의 두 번째 푸시가 첫 번째를 대신합니다.",
        }),
      },
      {
        key: "group",
        type: "string",
        desc: l.trans({
          en: "Pushes of one group stand together in the tray. Without it, an iPhone groups by `tag`.",
          ko: "같은 group의 푸시는 알림 목록에 한데 모입니다. 비우면 iPhone은 `tag`로 묶습니다.",
        }),
      },
      {
        key: "image",
        type: "File | PrivFile | string",
        desc: l.trans({
          en: "A picture your server stores, or its id. A private one is shown too, as the note below says.",
          ko: "서버에 저장한 사진이나 그 id입니다. 비공개 사진도 보여 주며, 아래 안내에서 설명합니다.",
        }),
      },
      {
        key: "imageUrl",
        type: "string",
        desc: l.trans({
          en: "The https address of a public picture instead.",
          ko: "`image` 대신 쓰는 공개 사진의 https 주소입니다.",
        }),
      },
      {
        key: "sound",
        type: "string",
        desc: l.trans({
          en: "A file of `native.sounds` without `.wav`. An app or a browser without it plays the usual sound.",
          ko: "`native.sounds`의 파일 이름에서 `.wav`를 뺀 것입니다. 그 소리가 없는 앱과 브라우저는 기본 소리를 냅니다.",
        }),
      },
      {
        key: "badge",
        type: "number",
        desc: l.trans({
          en: "The app icon's badge count. Unset, each iPhone and desktop gets its owner's own from `useBadgeCounter`.",
          ko: "앱 아이콘의 배지 숫자입니다. 비우면 iPhone과 데스크톱마다 `useBadgeCounter`가 센 주인의 숫자를 넣습니다.",
        }),
      },
      {
        key: "sender",
        type: "{ name, avatarUrl? }",
        desc: l.trans({
          en: "Who it is from: a name, and a picture's absolute URL for the app icon's place (web, `push.senderPhoto`).",
          ko: "보낸 사람입니다. 이름과, 앱 아이콘 자리에 보일 사진의 절대 URL을 씁니다(웹, `push.senderPhoto`).",
        }),
      },
      {
        key: "conversationTitle",
        type: "string",
        desc: l.trans({
          en: "The room of a group talk, named beside the sender's photo.",
          ko: "여럿이 하는 대화의 방 이름입니다. 보낸 사람 사진 옆에 나옵니다.",
        }),
      },
      {
        key: "subtitle",
        type: "string",
        desc: l.trans({
          en: "A second line in place of the sender's name.",
          ko: "보낸 사람 이름 대신 쓰는 둘째 줄입니다.",
        }),
      },
      {
        key: "expireAt",
        type: "Date",
        desc: l.trans({
          en: "A device out of reach until then is told nothing: for a reminder that is worthless late.",
          ko: "그때까지 닿지 않은 기기에는 알리지 않습니다. 늦으면 쓸모없는 알림에 씁니다.",
        }),
      },
      {
        key: "buttons",
        type: "string",
        desc: l.trans({
          en: "The name of a set of buttons the app registered, as the next section shows.",
          ko: "앱이 등록한 버튼 묶음의 이름입니다. 다음 섹션에서 다룹니다.",
        }),
      },
      {
        key: "data",
        type: "Record<string, string>",
        desc: l.trans({
          en: "Your own keys, which a tap or a press brings to the page on phones. FCM and APNs can read them.",
          ko: "앱이 정한 값입니다. 폰에서 알림이나 버튼을 누르면 페이지에 전해집니다. FCM과 APNs가 읽을 수 있습니다.",
        }),
      },
    ];

    const buttonNotes = [
      l.trans({
        en: (
          <>
            <strong>Nobody loses a push.</strong> A device shows the buttons once it has registered with them. Until
            then, and in an app from before them, the same push arrives without buttons.
          </>
        ),
        ko: (
          <>
            <strong>푸시를 놓치는 사람은 없습니다.</strong> 기기는 버튼과 함께 등록한 다음부터 버튼을 보여 줍니다. 그
            전이거나 버튼을 모르는 예전 앱이면 같은 푸시가 버튼 없이 옵니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Not everywhere.</strong> Chrome and Edge draw two buttons. Safari and desktop apps draw none, so
            their push arrives without them.
          </>
        ),
        ko: (
          <>
            <strong>모든 곳에 있지는 않습니다.</strong> Chrome과 Edge는 두 개를 보여 줍니다. Safari와 데스크톱 앱은
            버튼을 보여 주지 않아 버튼 없는 푸시가 옵니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Keep a set&apos;s name.</strong> A phone goes on naming the sets it registered last, so a changed
            button reaches it with the person&apos;s next visit.
          </>
        ),
        ko: (
          <>
            <strong>묶음의 이름은 그대로 두세요.</strong> 폰은 마지막으로 등록한 묶음을 씁니다. 바꾼 버튼은 그 사람이
            다음에 앱을 열 때 폰에 닿습니다.
          </>
        ),
      }),
    ];

    const localNotes = [
      l.trans({
        en: (
          <>
            <strong>Every button opens the app.</strong> The <code>locked</code> and <code>opens</code> of a set are for
            pushes. iOS, Android, macOS and Windows let the person type. Linux shows the buttons without a field, where
            its desktop has buttons at all, and a browser shows none.
          </>
        ),
        ko: (
          <>
            <strong>모든 버튼이 앱을 엽니다.</strong> 묶음의 <code>locked</code>와 <code>opens</code>는 푸시에만
            쓰입니다. iOS, Android, macOS, Windows에서는 글을 입력할 수 있습니다. Linux는 데스크톱이 버튼을 지원하면
            입력란 없이 보여 주고, 브라우저는 버튼을 보여 주지 않습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>One place for a group.</strong> Phones and macOS keep the notifications of one <code>group</code>{" "}
            together. Elsewhere it changes nothing.
          </>
        ),
        ko: (
          <>
            <strong>같은 묶음은 한자리에 모입니다.</strong> 폰과 macOS는 <code>group</code>이 같은 알림을 모아 보여
            줍니다. 다른 곳에서는 달라지는 것이 없습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>The picture is a file of the page.</strong> <code>image</code> takes what a picker or the camera
            gave you, <code>imageUrl</code> a path of the app or an address your page may <code>fetch</code>. It is read
            as you call <code>schedule</code>.
          </>
        ),
        ko: (
          <>
            <strong>사진은 페이지가 가진 파일입니다.</strong> <code>image</code>에는 파일 선택기나 카메라가 준 파일을,{" "}
            <code>imageUrl</code>에는 앱 안의 경로나 페이지가 <code>fetch</code>할 수 있는 주소를 적습니다. 사진은{" "}
            <code>schedule</code>을 부를 때 읽습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Its own sound.</strong> <code>sound</code> names a file of <code>native.sounds</code>, as in a push.
            Windows and browsers play their own.
          </>
        ),
        ko: (
          <>
            <strong>앱의 소리를 냅니다.</strong> <code>sound</code>는 푸시처럼 <code>native.sounds</code>의 파일
            이름입니다. Windows와 브라우저는 자기 소리를 냅니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Small data on Windows.</strong> A notification there holds about 2 KB of <code>data</code>, or 500
            bytes with buttons, and <code>schedule</code> refuses more. Send an id and load the rest.
          </>
        ),
        ko: (
          <>
            <strong>Windows에서는 data를 작게 두세요.</strong> 알림 하나는 <code>data</code>를 2KB쯤, 버튼이 있으면
            500바이트쯤 담고, 넘으면 <code>schedule</code>이 거절합니다. id를 보내고 나머지는 불러오세요.
          </>
        ),
      }),
    ];

    const buttonRows = [
      {
        key: "id",
        type: "string",
        tags: [l.trans({ en: "required", ko: "필수" })],
        desc: l.trans({ en: "What the press is told as.", ko: "눌렀을 때 전해지는 이름입니다." }),
      },
      {
        key: "title",
        type: "string | { en, ko, … }",
        tags: [l.trans({ en: "required", ko: "필수" })],
        desc: l.trans({
          en: "The words on it, one text or one for each language.",
          ko: "버튼에 쓸 말입니다. 하나로 쓰거나 언어마다 씁니다.",
        }),
      },
      {
        key: "input",
        type: "boolean",
        desc: l.trans({
          en: "Lets the person type an answer in the notification. A browser opens the page instead.",
          ko: "알림 안에서 답을 입력하게 합니다. 브라우저에서는 대신 페이지가 열립니다.",
        }),
      },
      {
        key: "locked",
        type: "boolean",
        desc: l.trans({
          en: "With `useAnswers`: works on a locked phone. Without it, the person unlocks the phone first.",
          ko: "`useAnswers`와 함께 씁니다. 잠긴 폰에서도 눌립니다. 없으면 폰을 먼저 풀어야 합니다.",
        }),
      },
      {
        key: "opens",
        type: "boolean",
        desc: l.trans({
          en: "With `useAnswers`: this one opens the app all the same.",
          ko: "`useAnswers`와 함께 씁니다. 이 버튼만은 앱을 엽니다.",
        }),
      },
    ];

    const answerNotes = [
      l.trans({
        en: (
          <>
            <strong>The handler acts as that person.</strong> Check what <code>userId</code> may do, as an endpoint
            does, and pass over a <code>button</code> you do not know. A text has at most 4,000 letters.
          </>
        ),
        ko: (
          <>
            <strong>핸들러는 그 사람으로서 일합니다.</strong> 엔드포인트처럼 <code>userId</code>에게 권한이 있는지
            확인하고, 모르는 <code>button</code>은 넘기세요. 글은 4,000자까지 옵니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Not for a payment.</strong> The right to answer travels in the push, through Google and Apple.
            Whoever reads it can give that one answer. Ask for anything weighty in the app, with{" "}
            <code>opens: true</code>.
          </>
        ),
        ko: (
          <>
            <strong>결제에는 쓰지 마세요.</strong> 답할 권한이 푸시에 실려 Google과 Apple을 지납니다. 그것을 읽은 쪽은
            그 답을 한 번 대신할 수 있습니다. 무거운 일은 <code>opens: true</code>로 앱을 열어 확인하세요.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>One push, one answer.</strong> The device tries a few times, and the handler still runs once. Be
            done within a few seconds, and leave longer work to a queue.
          </>
        ),
        ko: (
          <>
            <strong>푸시 하나에 답 하나입니다.</strong> 기기가 여러 번 시도해도 핸들러는 한 번만 실행됩니다. 몇 초 안에
            끝내고, 긴 일은 큐에 맡기세요.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Not sent.</strong> When the handler throws or the server is out of reach, the notification comes
            back with what was typed. The buttons work until <code>expireAt</code>, for three days at most, and end when
            the person signs out.
          </>
        ),
        ko: (
          <>
            <strong>보내지 못함.</strong> 핸들러가 오류를 던지거나 서버에 닿지 못하면, 입력한 글과 함께 알림이 다시
            뜹니다. 버튼은 <code>expireAt</code>까지, 길어도 사흘 동안 쓸 수 있고, 로그아웃하면 끝납니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Keep the page&apos;s listener.</strong> The app still opens for a browser&apos;s text button, for a
            locked phone with Android 10 or 11, and for a push whose <code>data</code> is long.
          </>
        ),
        ko: (
          <>
            <strong>페이지의 리스너도 남겨 두세요.</strong> 브라우저의 글 입력 버튼, 잠긴 Android 10·11 폰,{" "}
            <code>data</code>가 긴 푸시에서는 여전히 앱이 열립니다.
          </>
        ),
      }),
    ];

    return (
      <Scroll>
        <Scroll.Slide id="push-setup" title={l.trans({ en: "Push Setup", ko: "푸시 설정" })}>
          <Docs.Title>{l.trans({ en: "Push Setup", ko: "푸시 설정" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "The prompt appears, a token comes back, and the server logs a send. Nothing arrives on the phone.",
                ko: "권한 창이 뜨고, 토큰이 돌아오고, 서버 로그에는 발송이 찍힙니다. 그런데 폰에는 아무것도 오지 않습니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: (
                  <span>
                    Push is one client API, <code>usePushNotification()</code>, and two senders on the server: APNs for
                    iOS, FCM for Android and the web. A token sent without its sender&apos;s credential is skipped with
                    one log line, so prepare every row that applies to you. A{" "}
                    <a href="#desktop-push" className="text-primary">
                      desktop app
                    </a>{" "}
                    needs only the permission.
                  </span>
                ),
                ko: (
                  <span>
                    푸시는 클라이언트 API <code>usePushNotification()</code> 하나와 서버의 발송기 둘로 이루어집니다.
                    iOS는 APNs, Android와 웹은 FCM입니다. 발송기 인증 정보가 없는 토큰은 로그 한 줄만 남기고 건너뛰니,
                    아래 표에서 해당하는 줄을 빠짐없이 준비하세요.{" "}
                    <a href="#desktop-push" className="text-primary">
                      데스크톱 앱
                    </a>
                    은 권한만 있으면 됩니다.
                  </span>
                ),
              })}
            </div>
            <Docs.SubSubTitle>
              {l.trans({ en: "Words used on this page", ko: "이 페이지에서 쓰는 말" })}
            </Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Term", ko: "용어" })} items={termRows} />
            <Docs.SubSubTitle>{l.trans({ en: "What you prepare", ko: "준비할 것" })}</Docs.SubSubTitle>
            <Docs.Matrix
              type={l.trans({ en: "Item", ko: "항목" })}
              columns={platformColumns}
              groups={prepareGroups}
              markLabel={l.trans({ en: "Needed", ko: "필요" })}
              emptyLabel={l.trans({ en: "Not needed", ko: "필요 없음" })}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="push-plugins" title={l.trans({ en: "One Native Plugin", ko: "네이티브 플러그인 하나" })}>
          <Docs.Title>{l.trans({ en: "One Native Plugin", ko: "네이티브 플러그인 하나" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    A native app gets push from the runtime&apos;s <code>push</code> plugin, and{" "}
                    <code>permissions: ["push"]</code> in <code>native</code> is all that adds it. There is no package
                    to install. The plugin speaks each platform&apos;s own service:
                  </span>
                ),
                ko: (
                  <span>
                    네이티브 앱의 푸시는 런타임의 <code>push</code> 플러그인이 맡고, <code>native</code>의{" "}
                    <code>permissions: ["push"]</code>만으로 들어갑니다. 설치할 패키지는 없습니다. 플러그인은 플랫폼마다
                    그 플랫폼의 서비스를 씁니다:
                  </span>
                ),
              })}
            </div>
            <div className={cardGridRecipe({ cols: "mdTwo" }, "my-4")}>
              {pluginCards.map(({ title, chip, desc }) => (
                <div key={title} className={panelRecipe({ radius: "lg", padding: "sm" }, "min-w-0")}>
                  <div className="mb-1 font-mono font-semibold wrap-anywhere text-primary">{title}</div>
                  <div className="text-sm text-foreground/70">{desc}</div>
                  <code className="mt-2 block overflow-x-auto rounded-md bg-muted/60 px-2.5 py-1.5 font-mono text-xs whitespace-nowrap">
                    {chip}
                  </code>
                </div>
              ))}
            </div>
            <div>
              {l.trans({
                en: (
                  <span>
                    <code>usePushNotification()</code> hides which is which: it calls the plugin in a native shell and
                    Firebase in a browser, and hands back one <code>PushToken</code> shape either way. Which permission
                    adds which plugin is on{" "}
                    <Link href="/cheatsheet/mobile/setup#native-plugins" className="text-primary">
                      Setup
                    </Link>
                    .
                  </span>
                ),
                ko: (
                  <span>
                    <code>usePushNotification()</code>이 그 차이를 감춥니다. 네이티브 셸에서는 플러그인을,
                    브라우저에서는 Firebase를 부르고, 어느 쪽이든 같은 모양의 <code>PushToken</code>을 돌려줍니다. 어떤
                    권한이 어떤 플러그인을 넣는지는{" "}
                    <Link href="/cheatsheet/mobile/setup#native-plugins" className="text-primary">
                      설정
                    </Link>{" "}
                    문서에서 다룹니다.
                  </span>
                ),
              })}
            </div>
            <NativeMore to="notifications#push" />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="web-push" title={l.trans({ en: "Web Push", ko: "웹 푸시" })}>
          <Docs.Title>{l.trans({ en: "Web Push", ko: "웹 푸시" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Web push needs no native project at all. Register a Firebase web app and copy its public config into the client env.",
                ko: "웹 푸시에는 네이티브 프로젝트가 전혀 필요 없습니다. Firebase 웹 앱을 등록하고, 공개 설정값을 client env에 옮기면 됩니다.",
              })}
            </div>
            <ol className={stepList}>
              <li>
                {l.trans({
                  en: "Create or open a web app in Firebase Console.",
                  ko: "Firebase Console에서 웹 앱을 만들거나 기존 웹 앱을 엽니다.",
                })}
                <ExternalLink
                  href="https://console.firebase.google.com/"
                  label={l.trans({ en: "Open Firebase Console", ko: "Firebase Console 열기" })}
                />
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      Copy its public config into <code>env.client.*</code>, under <code>firebase</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      공개 설정값을 <code>env.client.*</code>의 <code>firebase</code> 아래에 넣습니다.
                    </span>
                  ),
                })}
                <ExternalLink
                  href="https://firebase.google.com/docs/web/setup#config-object"
                  label={l.trans({ en: "Open Firebase web config docs", ko: "Firebase 웹 설정 문서 열기" })}
                />
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      Generate a Web Push certificate key pair and put its public key in <code>vapidKey</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      Web Push 인증서 키 쌍을 만들고, 공개 키를 <code>vapidKey</code>에 넣습니다.
                    </span>
                  ),
                })}
                <ExternalLink
                  href="https://firebase.google.com/docs/cloud-messaging/js/client#configure_web_credentials_in_your_app"
                  label={l.trans({
                    en: "Open Firebase web push credentials docs",
                    ko: "Firebase 웹 푸시 인증 정보 문서 열기",
                  })}
                />
              </li>
            </ol>
            <div>
              {l.trans({
                en: "The client env file then looks like this:",
                ko: "그러면 client env 파일은 이렇게 됩니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/env/env.client.local.ts"
            code={`export const env = {
  firebase: {
    apiKey: "...",
    authDomain: "...",
    projectId: "...",
    storageBucket: "...",
    messagingSenderId: "...",
    appId: "...",
    vapidKey: "...",
  },
};`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              {webNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="android-push" title={l.trans({ en: "Android Push", ko: "Android 푸시" })}>
          <Docs.Title>{l.trans({ en: "Android Push", ko: "Android 푸시" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    Android push is a Firebase Android app whose package name matches <code>native.appId</code> exactly,
                    plus one config file <code>native.android.googleServices</code> names.
                  </span>
                ),
                ko: (
                  <span>
                    Android 푸시는 패키지 이름이 <code>native.appId</code>와 정확히 같은 Firebase Android 앱 등록,
                    그리고 <code>native.android.googleServices</code>가 지정하는 설정 파일 하나로 끝납니다.
                  </span>
                ),
              })}
            </div>
            <ol className={stepList}>
              <li>
                {l.trans({
                  en: "Open Firebase Console and select the project.",
                  ko: "Firebase Console에서 프로젝트를 엽니다.",
                })}
                <ExternalLink
                  href="https://console.firebase.google.com/"
                  label={l.trans({ en: "Open Firebase Console", ko: "Firebase Console 열기" })}
                />
              </li>
              <li>
                {l.trans({ en: "Add an Android app.", ko: "Android 앱을 추가합니다." })}
                <ExternalLink
                  href="https://firebase.google.com/docs/android/setup"
                  label={l.trans({ en: "Open Firebase Android setup docs", ko: "Firebase Android 설정 문서 열기" })}
                />
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      Enter the same package name as <code>native.appId</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <code>native.appId</code>와 같은 패키지 이름을 입력합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      Download <code>google-services.json</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <code>google-services.json</code>을 내려받습니다.
                    </span>
                  ),
                })}
                <ExternalLink
                  href="https://firebase.google.com/docs/android/setup#add-config-file"
                  label={l.trans({ en: "Open google-services.json docs", ko: "google-services.json 문서 열기" })}
                />
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      Place it at <code>apps/myapp/secrets/google-services.json</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <code>apps/myapp/secrets/google-services.json</code>에 둡니다.
                    </span>
                  ),
                })}
              </li>
            </ol>
            <div>
              {l.trans({
                en: (
                  <span>
                    Then name it in <code>native.android</code> in <code>akan.config.ts</code>:
                  </span>
                ),
                ko: (
                  <span>
                    그리고 <code>akan.config.ts</code>의 <code>native.android</code>에서 지정합니다:
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/akan.config.ts"
            code={`import type { AppConfig } from "akanjs";

const config: AppConfig = {
  secrets: ["secrets/**"],
  native: {
    appId: "com.myapp.app",
    permissions: ["push"],
    android: { googleServices: "secrets/google-services.json" },
  },
};

export default config;`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              {androidFileNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>
                      <code>google-services.json</code> is not the server credential.
                    </strong>{" "}
                    It is the Android app&apos;s Firebase config, not the Firebase Admin service account JSON. The
                    server credential goes in <code>env.server.*</code>, as the last section shows.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>
                      <code>google-services.json</code>은 서버 인증 정보가 아닙니다.
                    </strong>{" "}
                    Android 앱용 Firebase 설정 파일이지, Firebase Admin 서비스 계정 JSON이 아닙니다. 서버 인증 정보는
                    마지막 섹션처럼 <code>env.server.*</code>에 둡니다.
                  </span>
                ),
              })}
            </Docs.Alert>
            <Docs.SubSubTitle>
              {l.trans({ en: "Android Notification Details", ko: "Android 알림 표시 설정" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "How a notification shows depends on whether the app is in front:",
                ko: "알림이 어떻게 보이는지는 앱이 앞에 있는지에 따라 다릅니다:",
              })}
              <ExternalLink
                href="https://developer.android.com/develop/ui/views/notifications/channels"
                label={l.trans({
                  en: "Open Android notification channel docs",
                  ko: "Android 알림 채널 문서 열기",
                })}
              />
            </div>
            <ul className={bulletList}>
              {androidDisplayNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="ios-push" title={l.trans({ en: "iOS Push", ko: "iOS 푸시" })}>
          <Docs.Title>{l.trans({ en: "iOS Push", ko: "iOS 푸시" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "iOS push needs no Firebase at all: the app registers with APNs, and the server sends to APNs itself. What you own is the capability on the App ID and the key the server signs with.",
                ko: "iOS 푸시에는 Firebase가 전혀 필요 없습니다. 앱은 APNs에 등록하고, 서버도 APNs로 직접 보냅니다. 직접 챙길 것은 App ID의 기능 설정과 서버가 서명할 키입니다.",
              })}
            </div>
            <ol className={stepList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      In Apple Developer, open Identifiers, pick the App ID that matches <code>native.appId</code>, and
                      turn on Push Notifications.
                    </span>
                  ),
                  ko: (
                    <span>
                      Apple Developer의 Identifiers에서 <code>native.appId</code>와 같은 App ID를 골라 Push
                      Notifications를 켭니다.
                    </span>
                  ),
                })}
                <ExternalLink
                  href="https://developer.apple.com/documentation/usernotifications/registering-your-app-with-apns"
                  label={l.trans({
                    en: "Open Apple push notification registration docs",
                    ko: "Apple 푸시 알림 등록 문서 열기",
                  })}
                />
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      Under Keys, create a key with Apple Push Notifications service enabled and download its{" "}
                      <code>.p8</code>. Apple lets you download it once; note its Key ID and your Team ID.
                    </span>
                  ),
                  ko: (
                    <span>
                      Keys에서 Apple Push Notifications service를 켠 키를 만들고 <code>.p8</code>을 내려받습니다. 한
                      번만 받을 수 있으니, Key ID와 Team ID도 함께 적어 둡니다.
                    </span>
                  ),
                })}
                <ExternalLink
                  href="https://developer.apple.com/documentation/usernotifications/establishing-a-token-based-connection-to-apns"
                  label={l.trans({ en: "Open APNs token-based connection docs", ko: "APNs 토큰 기반 연결 문서 열기" })}
                />
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      Put the three into <code>pushNoti.apns</code> on the server, as the last section shows.
                    </span>
                  ),
                  ko: (
                    <span>
                      셋을 서버의 <code>pushNoti.apns</code>에 넣습니다. 마지막 섹션에서 봅니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      Add <code>permissions: ["push"]</code> to <code>native</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <code>native</code>에 <code>permissions: ["push"]</code>를 추가합니다.
                    </span>
                  ),
                })}
              </li>
            </ol>
            <div>
              {l.trans({
                en: "Nothing else goes in the config:",
                ko: "설정에는 그 밖에 더 넣을 것이 없습니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/akan.config.ts"
            code={`import type { AppConfig } from "akanjs";

const config: AppConfig = {
  native: {
    appId: "com.myapp.app",
    permissions: ["push"],
  },
};

export default config;`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              {iosNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>
                      Keep the <code>.p8</code> on the server.
                    </strong>{" "}
                    It signs pushes to every app of your team. It belongs in <code>env.server.*</code>, never in{" "}
                    <code>env.client.*</code> or <code>public/</code>.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>
                      <code>.p8</code>은 서버에만 둡니다.
                    </strong>{" "}
                    이 키는 팀의 모든 앱에 푸시를 서명합니다. <code>env.server.*</code>에 두고,{" "}
                    <code>env.client.*</code>나 <code>public/</code>에는 절대 두지 않습니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide
          id="apns-environment"
          title={l.trans({ en: "Which APNs Environment You Built", ko: "빌드한 APNs 환경 확인하기" })}
        >
          <Docs.Title>
            {l.trans({ en: "Which APNs Environment You Built", ko: "빌드한 APNs 환경 확인하기" })}
          </Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    You never write <code>aps-environment</code>: the push plugin declares <code>development</code>, and
                    a build signed with a provisioning profile takes the profile&apos;s value. It decides which APNs
                    environment the device&apos;s token belongs to.
                  </span>
                ),
                ko: (
                  <span>
                    <code>aps-environment</code>는 직접 쓰지 않습니다. 푸시 플러그인이 <code>development</code>를
                    선언하고, 프로비저닝 프로파일로 서명한 빌드는 프로파일의 값을 씁니다. 이 값이 기기 토큰이 어느 APNs
                    환경의 것인지를 정합니다.
                  </span>
                ),
              })}
            </div>
            <Docs.Table
              columns={[
                { key: "command", label: l.trans({ en: "Command", ko: "명령" }), code: true },
                { key: "env", label: "aps-environment", code: true },
                { key: "desc", label: l.trans({ en: "Used for", ko: "용도" }) },
              ]}
              rows={[
                {
                  command: "akan start-ios",
                  env: "development",
                  desc: l.trans({
                    en: "Simulator and development-signed iPhone runs, through the APNs sandbox.",
                    ko: "시뮬레이터와 development로 서명한 iPhone 실행이며, APNs 샌드박스를 씁니다.",
                  }),
                },
                {
                  command: "akan build-ios",
                  env: "development",
                  desc: l.trans({ en: "A simulator build.", ko: "시뮬레이터 빌드입니다." }),
                },
                {
                  command: "akan release-ios",
                  env: "production",
                  desc: l.trans({
                    en: "The App Store profile: TestFlight and the App Store.",
                    ko: "App Store 프로파일입니다. TestFlight와 App Store에 씁니다.",
                  }),
                },
                {
                  command: "akan release-ios --adHoc",
                  env: "production",
                  desc: l.trans({ en: "An ad hoc profile.", ko: "ad hoc 프로파일입니다." }),
                },
              ]}
            />
            <ul className={bulletList}>
              {apnsNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="desktop-push" title={l.trans({ en: "Desktop Push", ko: "데스크톱 푸시" })}>
          <Docs.Title>{l.trans({ en: "Desktop Push", ko: "데스크톱 푸시" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    A macOS, Windows or Linux app gets its pushes from your own server, with the same{" "}
                    <code>push()</code> call and the same page code. The app holds one connection while it runs, with no
                    window open too. <strong>Nothing arrives while the app is closed:</strong> the newest 20 wait on the
                    server for an hour and show at the next start.
                  </span>
                ),
                ko: (
                  <span>
                    macOS, Windows, Linux 앱은 직접 운영하는 서버에서 푸시를 받습니다. 서버의 <code>push()</code>도
                    페이지 코드도 그대로입니다. 앱이 켜져 있는 동안 연결 하나를 유지하며, 창을 모두 닫아도 이어집니다.{" "}
                    <strong>앱이 꺼져 있으면 오지 않습니다.</strong> 최근 20개가 서버에서 한 시간까지 기다렸다가 다음
                    실행 때 뜹니다.
                  </span>
                ),
              })}
            </div>
            <div>
              {l.trans({
                en: "So keep the app running: let it outlive its last window, reachable from the tray, and open at login.",
                ko: "그래서 앱을 계속 켜 두는 설정이 필요합니다. 마지막 창을 닫아도 트레이에 남고, 로그인할 때 열리게 합니다.",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/akan.config.ts"
            code={`native: {
  permissions: ["push"],
  plugins: ["tray", "autostart", "single-instance"],
  desktop: { quitOnLastWindowClosed: false },
},`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              {desktopNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="client-registration" title={l.trans({ en: "Client Registration", ko: "클라이언트 등록" })}>
          <Docs.Title>{l.trans({ en: "Client Registration", ko: "클라이언트 등록" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    An app that mounts <code>libs/shared</code> needs no code of its own. Mount{" "}
                    <code>Notification.Zone.Initialize</code> once in a signed-in layout: it registers the device again
                    on every visit and on every token a native shell rotates, and never asks for permission.
                  </span>
                ),
                ko: (
                  <span>
                    <code>libs/shared</code>를 쓰는 앱은 직접 짤 코드가 없습니다. 로그인한 사용자의 레이아웃에{" "}
                    <code>Notification.Zone.Initialize</code>를 한 번 둡니다. 방문할 때마다, 그리고 네이티브 셸이 토큰을
                    바꿀 때마다 기기를 다시 등록하며, 권한은 묻지 않습니다.
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/page/(user)/_layout.tsx"
            code={`import { Notification } from "@libs/shared/client";
import { layout } from "akanjs/client";

export default layout().render(({ children }) => (
  <>
    <Notification.Zone.Initialize />
    {children}
  </>
));`}
          />
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    The permission prompt belongs to a user action, because Chrome ignores a request with no gesture
                    behind it and iOS refuses one. <code>Notification.Util.PushSetting</code> is that switch. A button
                    of your own calls <code>register()</code> and hands the <code>PushToken</code> to the store:
                  </span>
                ),
                ko: (
                  <span>
                    권한 요청은 사용자 동작에서 해야 합니다. 동작 없이 요청하면 Chrome은 무시하고 iOS는 거절합니다.{" "}
                    <code>Notification.Util.PushSetting</code>이 그 스위치입니다. 직접 만든 버튼이라면{" "}
                    <code>register()</code>를 부르고 받은 <code>PushToken</code>을 스토어에 넘깁니다:
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/ui/EnablePush.tsx"
            code={`"use client";
import { st } from "@apps/myapp/client";
import { usePushNotification } from "@libs/util/webkit";
import { buttonRecipe } from "akanjs/ui";
import type { ReactNode } from "react";

interface EnablePushProps {
  className?: string;
  children: ReactNode;
}
export const EnablePush = ({ className, children }: EnablePushProps) => {
  const push = usePushNotification();
  return (
    <button
      type="button"
      className={buttonRecipe({ variant: "primary" }, className)}
      onClick={async () => {
        const pushToken = await push.register();
        if (pushToken) await st.do.registerPushToken(pushToken);
      }}
    >
      {children}
    </button>
  );
};`}
          />
          <Docs.Description>
            <Docs.Alert type="info">
              {l.trans({
                en: (
                  <span>
                    <strong>
                      <code>registerPushToken</code> comes with <code>libs/shared</code>.
                    </strong>{" "}
                    Without it, hand the <code>PushToken</code> to an endpoint of your own; its fields map one to one
                    onto the <code>DeviceToken</code> shown next.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>
                      <code>registerPushToken</code>은 <code>libs/shared</code>에 들어 있습니다.
                    </strong>{" "}
                    쓰지 않는다면 <code>PushToken</code>을 직접 만든 엔드포인트에 넘기면 됩니다. 필드는 다음 섹션의{" "}
                    <code>DeviceToken</code>과 하나씩 맞습니다.
                  </span>
                ),
              })}
            </Docs.Alert>
            <Docs.SubSubTitle>
              {l.trans({ en: "What usePushNotification() returns", ko: "usePushNotification()이 돌려주는 것" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    Import it from <code>@libs/util/webkit</code>. Most screens need only <code>register()</code>.
                  </span>
                ),
                ko: (
                  <span>
                    <code>@libs/util/webkit</code>에서 가져옵니다. 대부분의 화면은 <code>register()</code>만 있으면
                    됩니다.
                  </span>
                ),
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Method", ko: "메서드" })} items={hookRows} />
            <ul className={bulletList}>
              {registerNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="token-store" title={l.trans({ en: "Where Tokens Live", ko: "토큰이 저장되는 곳" })}>
          <Docs.Title>{l.trans({ en: "Where Tokens Live", ko: "토큰이 저장되는 곳" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    <code>libs/shared</code> keeps every device&apos;s token on its owner:{" "}
                    <code>user.notiInfo.deviceTokens</code>, one <code>DeviceToken</code> per installation. The field is
                    secret, so it never leaves the server.
                  </span>
                ),
                ko: (
                  <span>
                    <code>libs/shared</code>는 기기마다의 토큰을 그 주인에게 둡니다.{" "}
                    <code>user.notiInfo.deviceTokens</code>에 설치 하나당 <code>DeviceToken</code> 하나씩입니다. secret
                    필드라 서버 밖으로 나가지 않습니다.
                  </span>
                ),
              })}
            </div>
            <Docs.Flow
              title={l.trans({ en: "Push token lifecycle", ko: "푸시 토큰 생명주기" })}
              direction="TB"
              nodes={{
                register: { label: l.trans({ en: "Client: register()", ko: "클라이언트: register()" }) },
                add: {
                  label: l.trans({ en: "Server: addNotiDeviceTokenOfSelf", ko: "서버: addNotiDeviceTokenOfSelf" }),
                },
                db: { label: "user.notiInfo.deviceTokens", tone: "muted" },
                push: { label: l.trans({ en: "Server: push(userIds)", ko: "서버: push(userIds)" }) },
                gate: { label: l.trans({ en: "Settings accept it?", ko: "수신 설정이 받는가?" }), tone: "info" },
                send: { label: l.trans({ en: "sendEach by provider", ko: "provider별 sendEach" }) },
                apns: { label: "APNs" },
                fcm: { label: "FCM" },
                device: { label: l.trans({ en: "User device", ko: "사용자 기기" }) },
                gone: { label: l.trans({ en: "Gone?", ko: "사라진 토큰인가?" }), tone: "info" },
                prune: {
                  label: l.trans({ en: "Server: drop the token", ko: "서버: 토큰 삭제" }),
                  tone: "muted",
                },
              }}
              edges={[
                ["register", "add"],
                ["add", "db"],
                ["db", "push"],
                ["push", "gate"],
                ["gate", "send", { label: l.trans({ en: "yes", ko: "예" }) }],
                ["send", "apns"],
                ["send", "fcm"],
                ["apns", "device"],
                ["fcm", "device"],
                ["send", "gone"],
                ["gone", "prune", { label: l.trans({ en: "yes", ko: "예" }) }],
                ["prune", "db", { dashed: true }],
              ]}
            />
            <Docs.SubSubTitle>deviceToken.constant.ts</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    The scalar holds what <code>register()</code> returned, plus when the server stored it:
                  </span>
                ),
                ko: (
                  <span>
                    스칼라에는 <code>register()</code>가 돌려준 값과, 서버가 저장한 시각을 담습니다:
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="libs/shared/lib/__scalar/deviceToken/deviceToken.constant.ts"
            code={`import { dayjs, enumOf } from "akanjs/base";
import { via } from "akanjs/constant";

export class PushProvider extends enumOf("pushProvider", ["apns", "fcm", "akan"] as const) {}

export class DevicePlatform extends enumOf(
  "devicePlatform",
  ["ios", "android", "web", "macos", "windows", "linux"] as const,
) {}

export class DeviceToken extends via((field) => ({
  token: field(String),
  provider: field(PushProvider, { default: "fcm" }),
  platform: field(DevicePlatform, { default: "web" }),
  deviceId: field(String).optional(),
  draws: field([String]).optional(),
  updatedAt: field(Date, { default: () => dayjs() }),
})) {}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              {constantNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
            <Docs.SubSubTitle>{l.trans({ en: "The endpoints", ko: "엔드포인트" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    All three are <code>User</code>-guarded mutations and queries on the <code>user</code> signal,
                    called through the notification store&apos;s <code>registerPushToken</code>,{" "}
                    <code>unregisterPushToken</code> and <code>loadPushState</code>:
                  </span>
                ),
                ko: (
                  <span>
                    셋 모두 <code>user</code> 시그널에 있는 <code>User</code> 가드 엔드포인트이며, notification 스토어의{" "}
                    <code>registerPushToken</code>, <code>unregisterPushToken</code>, <code>loadPushState</code>가
                    부릅니다:
                  </span>
                ),
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Endpoint", ko: "엔드포인트" })} items={endpointRows} />
            <ul className={bulletList}>
              {signalNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide
          id="token-lifecycle"
          title={l.trans({ en: "Send And Retire Dead Tokens", ko: "발송과 죽은 토큰 정리" })}
        >
          <Docs.Title>{l.trans({ en: "Send And Retire Dead Tokens", ko: "발송과 죽은 토큰 정리" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    <code>notificationService.push(userIds, payload)</code> is the one call a domain service makes. It
                    reads each recipient&apos;s settings, sends every accepted device through its own provider, and
                    drops the tokens APNs or FCM call gone.
                  </span>
                ),
                ko: (
                  <span>
                    도메인 서비스가 부르는 것은 <code>notificationService.push(userIds, payload)</code> 하나입니다. 받는
                    사람마다 수신 설정을 읽고, 받아 준 기기마다 그 기기의 provider로 보내며, APNs나 FCM이 사라졌다고
                    답한 토큰을 지웁니다.
                  </span>
                ),
              })}
            </div>
            <Docs.SubSubTitle>{l.trans({ en: "Server credentials", ko: "서버 인증 정보" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    Put both senders&apos; credentials under <code>pushNoti</code> in each server env file:
                  </span>
                ),
                ko: (
                  <span>
                    두 발송기의 인증 정보를 각 서버 env 파일의 <code>pushNoti</code> 아래에 넣습니다:
                  </span>
                ),
              })}
              <ExternalLink
                href="https://firebase.google.com/docs/admin/setup"
                label={l.trans({ en: "Open Firebase Admin setup docs", ko: "Firebase Admin 설정 문서 열기" })}
              />
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/env/env.server.local.ts"
            code={`import type { ModulesOptions } from "../lib/option";
import { libEnv } from "./env.server.type";

export const env: ModulesOptions = {
  ...libEnv,
  pushNoti: {
    firebase: {
      type: "service_account",
      project_id: "...",
      private_key_id: "...",
      private_key: "...",
      client_email: "...",
    },
    apns: {
      teamId: "...",
      keyId: "...",
      privateKey: "-----BEGIN PRIVATE KEY-----\\n...\\n-----END PRIVATE KEY-----",
      bundleId: "com.myapp.app",
    },
  },
};`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              {credentialNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>A sender without credentials sends nothing and throws nothing.</strong> Its tokens are
                    skipped with one <code>warn</code> line, such as <code>pushNoti.apns is not configured</code>, and
                    counted as failures.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>인증 정보가 없는 발송기는 아무것도 보내지 않고, 오류도 던지지 않습니다.</strong>{" "}
                    <code>pushNoti.apns is not configured</code> 같은 <code>warn</code> 로그 한 줄만 남기고 그 토큰들을
                    건너뛰며, 실패로 셉니다.
                  </span>
                ),
              })}
            </Docs.Alert>
            <Docs.SubSubTitle>{l.trans({ en: "Sending from a service", ko: "서비스에서 보내기" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "Load, save, then notify, with the push fire-and-forget:",
                ko: "불러오고, 저장한 뒤 알립니다. 푸시는 기다리지 않고 보냅니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/order/order.service.ts"
            code={`import { serve } from "akanjs/service";
import * as db from "../db";
import type * as srv from "../srv";

export class OrderService extends serve(db.order, ({ service }) => ({
  notificationService: service<srv.NotificationService>(),
})) {
  async shipOrder(orderId: string) {
    const order = await this.orderModel.pickById(orderId);
    await order.ship().save({ refuseOverwrite: true });
    void this.notificationService.push([order.buyerId], {
      title: order.title,
      contentKey: "order.pushShipped",
      level: "notice",
      url: \`/order/\${order.id}\`,
      tag: \`order-\${order.id}\`,
    });
    return order;
  }
}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              {serviceNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
            <Docs.SubSubTitle>{l.trans({ en: "What push() takes", ko: "push()가 받는 값" })}</Docs.SubSubTitle>
            <Docs.OptionTable items={payloadRows} />
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>A private picture leaves your server.</strong> The phone loads it before the app opens, so{" "}
                    <code>image</code> gives a <code>PrivFile</code> an address that needs no sign-in, until{" "}
                    <code>expireAt</code> or for a day. Google and Apple carry it. Check that the sender may read a file
                    whose id came with a request. Keep a secret picture in the app.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>비공개 사진이 서버 밖으로 나갑니다.</strong> 폰은 앱을 열기 전에 사진을 받으므로,{" "}
                    <code>image</code>는 <code>PrivFile</code>에 로그인 없이 열리는 주소를 만들어 줍니다. 주소는{" "}
                    <code>expireAt</code>까지, 없으면 하루 동안 열리고 Google과 Apple을 거쳐 갑니다. 요청에서 받은 파일
                    id는 보내는 사람이 볼 수 있는 파일인지 먼저 확인하세요. 다른 사람이 절대 보면 안 되는 사진은 앱
                    안에서만 보여 주세요.
                  </span>
                ),
              })}
            </Docs.Alert>
            <Docs.SubSubTitle>
              {l.trans({ en: "The number on the app's icon", ko: "앱 아이콘의 숫자" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    An iOS or desktop icon keeps the number the last push named, so the server has to bring it down too.
                    Hand <code>notificationService.useBadgeCounter</code> a function that counts what each person has
                    not read, in your service&apos;s <code>onInit</code>, and call <code>syncBadgeOfUser(userId)</code>{" "}
                    after someone has read: it sends the number alone. Android and browsers count for themselves;
                    Firefox draws none.
                  </span>
                ),
                ko: (
                  <span>
                    iOS와 데스크톱 앱의 아이콘은 마지막 푸시가 적은 숫자를 그대로 둡니다. 그래서 숫자를 줄이는 일도
                    서버가 합니다. 서비스의 <code>onInit</code>에서 <code>notificationService.useBadgeCounter</code>에
                    사람마다 안 읽은 수를 세는 함수를 넘기고, 누가 읽고 나면 <code>syncBadgeOfUser(userId)</code>를
                    부르세요. 알림 없이 숫자만 보냅니다. Android와 브라우저는 스스로 세고, Firefox는 아이콘에 숫자를
                    그리지 않습니다.
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/message/message.service.ts"
            code={`override onInit() {
  this.notificationService.useBadgeCounter(
    async (userIds) => await this.messageModel.countUnreadOf(userIds), // Map<userId, number>
  );
}
async readAll(userId: string) {
  await this.messageModel.markRead(userId);
  void this.notificationService.syncBadgeOfUser(userId);
}`}
          />
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    <strong>No topics.</strong> A topic cannot hold an APNs token, cannot ask a person&apos;s settings
                    and never reports a dead token, so every send goes to stored tokens. Without{" "}
                    <code>libs/shared</code>, call <code>PushNotificationServer.sendEach(targets, message)</code> from{" "}
                    <code>@libs/util/srvkit</code> with <code>{"{ token, provider }"}</code> targets, and stop storing
                    the <code>invalidTokens</code> it returns.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>토픽은 쓰지 않습니다.</strong> 토픽은 APNs 토큰을 담지 못하고, 사람마다의 수신 설정을 물을
                    수 없으며, 죽은 토큰도 알려 주지 않습니다. 그래서 모든 발송은 저장된 토큰으로 나갑니다.{" "}
                    <code>libs/shared</code> 없이 쓴다면 <code>@libs/util/srvkit</code>의{" "}
                    <code>PushNotificationServer.sendEach(targets, message)</code>를{" "}
                    <code>{"{ token, provider }"}</code> 목록으로 부르고, 돌려받은 <code>invalidTokens</code>는 더 이상
                    저장하지 않습니다.
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="push-buttons" title={l.trans({ en: "Buttons In A Notification", ko: "알림 속 버튼" })}>
          <Docs.Title>{l.trans({ en: "Buttons In A Notification", ko: "알림 속 버튼" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    A push can carry up to three buttons, and one of them can take typed text. Name the sets in a plain
                    object under <code>common/</code>, so that the layout and the server read the same names:
                  </span>
                ),
                ko: (
                  <span>
                    푸시에 버튼을 세 개까지 달 수 있고, 그중 하나로 글을 입력받을 수 있습니다. 버튼 묶음은{" "}
                    <code>common/</code>의 평범한 객체로 정해, 레이아웃과 서버가 같은 이름을 읽게 합니다:
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/common/pushButtons.ts"
            code={`export const pushButtons = {
  chat: [
    { id: "reply", title: { en: "Reply", ko: "답장" }, input: true },
    { id: "mute", title: { en: "Mute", ko: "알림 끄기" } },
  ],
} as const;`}
          />
          <Docs.Description>
            <Docs.OptionTable items={buttonRows} />
            <div>
              {l.trans({
                en: (
                  <span>
                    Hand them to <code>Notification.Zone.Initialize</code>, and name a set in a push:
                  </span>
                ),
                ko: (
                  <span>
                    <code>Notification.Zone.Initialize</code>에 넘기고, 푸시에서 묶음의 이름을 부릅니다:
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/page/(user)/_layout.tsx"
            code={`<Notification.Zone.Initialize buttons={pushButtons} />`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/chat/chat.service.ts"
            code={`void this.notificationService.push([chat.peerId], {
  title: sender.nickname,
  content: message.text,
  level: "notice",
  url: \`/chat/\${chat.id}\`,
  tag: \`chat-\${chat.id}\`,
  buttons: "chat" satisfies keyof typeof pushButtons,
  data: { chatId: chat.id },
});`}
          />
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    A pressed button opens the app at the push&apos;s <code>url</code>. In a native app, a page hears
                    which one it was, and what was typed:
                  </span>
                ),
                ko: (
                  <span>
                    버튼을 누르면 앱이 푸시의 <code>url</code>에서 열립니다. 네이티브 앱의 페이지는 어느 버튼이었는지와
                    입력한 글을 받습니다:
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/chat/Chat.Util.tsx"
            code={`import { push } from "akanjs/client/native/push";

useEffect(
  () =>
    push.listen("action", ({ actionId, text, message }) => {
      if (actionId === "reply" && text) void st.do.sendMessage(String(message.data.chatId), text);
    }),
  [],
);`}
          />
          <Docs.Description>
            <Docs.SubSubTitle>
              {l.trans({ en: "Answered while the app is closed", ko: "앱이 닫힌 채로 답하기" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    Give a set a handler with <code>notificationService.useAnswers</code>, and its buttons no longer
                    open the app: the device tells the server.
                  </span>
                ),
                ko: (
                  <span>
                    <code>notificationService.useAnswers</code>로 묶음에 핸들러를 주면, 버튼을 눌러도 앱이 열리지 않고
                    기기가 서버에 바로 알립니다.
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/chat/chat.service.ts"
            code={`override onInit() {
  this.notificationService.useAnswers({
    chat: async ({ userId, button, text, data }) => {
      const chat = await this.chatModel.getChatOfMember(data.chatId, userId);
      if (button === "reply" && text) await this.sendMessage(chat, userId, text);
      if (button === "mute") await this.mute(chat, userId);
    },
  });
}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              {answerNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
            <Docs.SubSubTitle>{l.trans({ en: "Where buttons show", ko: "버튼이 보이는 곳" })}</Docs.SubSubTitle>
            <ul className={bulletList}>
              {buttonNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="local-notifications" title={l.trans({ en: "Local Notifications", ko: "로컬 알림" })}>
          <Docs.Title>{l.trans({ en: "Local Notifications", ko: "로컬 알림" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    A reminder needs no server. <code>localNotifications</code> shows one now or <code>at</code> a time,
                    and on phones, macOS and Windows also while the app is closed. It takes a push&apos;s names, and a
                    set of the same buttons:
                  </span>
                ),
                ko: (
                  <span>
                    알림을 예약하는 데는 서버가 필요 없습니다. <code>localNotifications</code>는 알림을 바로, 또는{" "}
                    <code>at</code>에 정한 때에 보여 주고, 폰과 macOS, Windows에서는 앱이 닫혀 있어도 보여 줍니다.
                    푸시와 같은 이름에 같은 버튼 묶음을 씁니다:
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/chat/Chat.Util.tsx"
            code={`import { localNotifications } from "akanjs/client/native/local-notifications";

const { display } = await localNotifications.requestPermission();
if (display === "granted")
  await localNotifications.schedule({
    notifications: [
      {
        id: 7,
        title: "Mina is still waiting",
        at: Date.now() + 3_600_000,
        group: \`chat-\${chat.id}\`,
        image: photo,
        sound: "ding",
        buttons: pushButtons.chat,
        data: { chatId: chat.id },
      },
    ],
  });`}
          />
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    Its <code>action</code> has the shape of a push&apos;s, so one handler takes both. A press that
                    started the app waits for the page to listen, and arrives once:
                  </span>
                ),
                ko: (
                  <span>
                    <code>action</code>의 모양이 푸시와 같아 핸들러 하나로 둘 다 받습니다. 앱을 켠 버튼은 페이지가 들을
                    때까지 기다렸다가 한 번만 전해집니다:
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/chat/Chat.Util.tsx"
            code={`import { localNotifications, type NotificationAction } from "akanjs/client/native/local-notifications";
import { push, type PushAction } from "akanjs/client/native/push";

useEffect(() => {
  const onPress = ({ actionId, text, message }: NotificationAction | PushAction) => {
    if (actionId === "reply" && text) void st.do.sendMessage(String(message.data.chatId), text);
  };
  const stops = [push.listen("action", onPress), localNotifications.listen("action", onPress)];
  return () => {
    for (const stop of stops) stop();
  };
}, []);`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              {localNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
            <NativeMore to="notifications#local-notifications" />
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
