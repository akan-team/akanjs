import { usePage } from "@apps/akan/client";
import { DocsToc, NativeFeature } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "네이티브 기능: 앱과 화면 | Akan.js" : "Native Features: App and Screen | Akan.js";
    const description =
      lang === "ko"
        ? "앱 정보, 테마, 회전, 키보드, 대화상자, 햅틱, 업데이트, 결제처럼 앱 자신과 화면을 다루는 네이티브 기능."
        : "Native features of the app itself and its screen: info, theme, rotation, keyboard, dialogs, haptics, updates and purchases.";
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

    return (
      <Scroll>
        <NativeFeature
          id="app"
          title={l.trans({ en: "App", ko: "앱" })}
          desc={l.trans({
            en: "The app itself: its version, the link that started it, and how it ends or starts again.",
            ko: "앱 자신을 다룹니다. 버전, 앱을 연 링크, 종료와 재시작입니다.",
          })}
          calls={[
            {
              key: "getInfo()",
              type: "{ id, name, version, build }",
              desc: l.trans({ en: "Which app this is, and which version.", ko: "어떤 앱의 어떤 버전인지 답합니다." }),
            },
            {
              key: "getLaunchUrl()",
              type: "{ url }",
              desc: l.trans({
                en: "The deep link that started the app, or `null`.",
                ko: "앱을 연 딥링크입니다. 없으면 `null`입니다.",
              }),
            },
            {
              key: "exit()",
              desc: l.trans({
                en: "Ends the app without asking the page. An iPhone app may not end itself.",
                ko: "페이지에 묻지 않고 앱을 끝냅니다. iPhone 앱은 스스로 끝날 수 없습니다.",
              }),
            },
            {
              key: "relaunch()",
              desc: l.trans({
                en: "Ends the app and starts it again. In a browser it reloads the page.",
                ko: "앱을 끝내고 다시 켭니다. 브라우저에서는 페이지를 새로고침합니다.",
              }),
            },
            {
              key: "minimize()",
              desc: l.trans({
                en: "Sends the app behind the others: Android's home screen, a desktop's taskbar.",
                ko: "앱을 뒤로 보냅니다. Android에서는 홈 화면이 나오고 데스크톱에서는 창이 접힙니다.",
              }),
            },
            {
              key: "setBackEnabled({ enabled })",
              desc: l.trans({
                en: "Android: `false` hands the next back press to the system. Akan sets it as pages change.",
                ko: "Android: `false`면 다음 뒤로 가기를 시스템이 처리합니다. Akan이 페이지에 맞춰 바꿉니다.",
              }),
            },
            {
              key: "urlOpen",
              type: "{ url }",
              desc: l.trans({
                en: "A deep link arrived while the app runs. Akan already opens the page it names.",
                ko: "앱이 켜져 있을 때 딥링크가 들어왔습니다. 링크가 가리키는 페이지는 Akan이 엽니다.",
              }),
            },
            {
              key: "backButton",
              type: "{ canGoBack }",
              desc: l.trans({
                en: "Android's back button or swipe. Akan already goes back a page.",
                ko: "Android의 뒤로 가기 버튼이나 스와이프입니다. 이전 페이지로 가는 일은 Akan이 합니다.",
              }),
            },
            {
              key: "backProgress",
              type: "{ phase, progress, swipeEdge }",
              desc: l.trans({
                en: "Android 14 and newer: a back swipe while the finger still moves, from 0 to 1.",
                ko: "Android 14부터: 손가락이 움직이는 동안의 뒤로 가기 스와이프입니다. 0에서 1까지입니다.",
              }),
            },
            {
              key: "serverState",
              type: "{ state }",
              desc: l.trans({
                en: "A desktop app that carries its own server: where that server is.",
                ko: "서버를 함께 담은 데스크톱 앱에서 그 서버의 상태를 알려 줍니다.",
              }),
            },
            {
              key: "useUrlOpen(handler)",
              desc: l.trans({ en: "`urlOpen` as a hook.", ko: "`urlOpen`을 훅으로 씁니다." }),
            },
            {
              key: "useBackButton(handler)",
              desc: l.trans({ en: "`backButton` as a hook.", ko: "`backButton`을 훅으로 씁니다." }),
            },
            {
              key: "useBeforeQuit(handler)",
              desc: l.trans({
                en: "Desktop: asks before the app quits; `event.preventDefault()` keeps it open. `onBeforeQuit` is the plain function.",
                ko: "데스크톱: 앱이 끝나기 전에 묻습니다. `event.preventDefault()`면 계속 켜 둡니다. 훅이 아닌 함수는 `onBeforeQuit`입니다.",
              }),
            },
          ]}
          code={`import { app } from "akanjs/client/native/app";

const { version, build } = await app.getInfo();`}
        />
        <NativeFeature
          id="app-state"
          title={l.trans({ en: "App State", ko: "앱 상태" })}
          desc={l.trans({
            en: "Whether the app is in front, half covered or out of sight. Stop a timer or a camera when nobody looks.",
            ko: "앱이 앞에 있는지, 일부 가려졌는지, 보이지 않는지 알려 줍니다. 아무도 보지 않을 때 타이머나 카메라를 멈추는 데 씁니다.",
          })}
          calls={[
            {
              key: "getState()",
              type: "{ state }",
              desc: l.trans({
                en: "`active` in front, `inactive` visible without the focus, `background` out of sight.",
                ko: "앞에 있으면 `active`, 보이지만 포커스가 없으면 `inactive`, 보이지 않으면 `background`입니다.",
              }),
            },
            {
              key: "change",
              type: "{ state }",
              desc: l.trans({ en: "The state changed.", ko: "상태가 바뀌었습니다." }),
            },
            {
              key: "memoryWarning",
              type: "{ level }",
              desc: l.trans({
                en: "The phone runs short of memory. `critical` means it may end the app next.",
                ko: "휴대폰 메모리가 모자랍니다. `critical`이면 곧 앱을 끝낼 수 있습니다.",
              }),
            },
            {
              key: "useAppState()",
              desc: l.trans({
                en: "The state as a value that draws the component again.",
                ko: "상태를 값으로 돌려주고, 바뀌면 컴포넌트를 다시 그립니다.",
              }),
            },
          ]}
          code={`import { useAppState } from "akanjs/client/native/app-state";

const isWatched = useAppState() !== "background";`}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>A phone stops the page soon after `background`.</strong> Save what matters when the state
                  changes, not later.
                </span>
              ),
              ko: (
                <span>
                  <strong>`background`가 된 뒤에는 휴대폰이 곧 페이지를 멈춥니다.</strong> 중요한 것은 상태가 바뀔 때
                  바로 저장합니다.
                </span>
              ),
            }),
          ]}
        />
        <NativeFeature
          id="appearance"
          title={l.trans({ en: "Appearance", ko: "라이트·다크 테마" })}
          desc={l.trans({
            en: "Light or dark for the whole app: the page, the system's dialogs, the keyboard and the status bar. To follow the system, `prefers-color-scheme` in CSS is enough.",
            ko: "페이지뿐 아니라 시스템 대화상자, 키보드, 상태 표시줄까지 앱 전체를 라이트나 다크로 바꿉니다. 시스템 설정을 따르기만 한다면 CSS의 `prefers-color-scheme`으로 충분합니다.",
          })}
          calls={[
            {
              key: "get()",
              type: "{ mode, setting }",
              desc: l.trans({
                en: "`mode` is what is drawn, `setting` what was asked for: `light`, `dark` or `system`.",
                ko: "`mode`는 지금 그려진 테마, `setting`은 고른 값(`light`, `dark`, `system`)입니다.",
              }),
            },
            {
              key: "set({ mode })",
              desc: l.trans({
                en: "Chooses the theme. The app remembers it for the next launch.",
                ko: "테마를 고릅니다. 다음에 앱을 켤 때도 그대로입니다.",
              }),
            },
            {
              key: "setThemeColor({ color })",
              desc: l.trans({
                en: "The color behind the status bar, as `#rrggbb`: its icons turn dark or light to match.",
                ko: "상태 표시줄 뒤에 칠한 색입니다(`#rrggbb`). 아이콘이 그에 맞춰 어둡거나 밝게 바뀝니다.",
              }),
            },
            {
              key: "change",
              type: "{ mode, setting }",
              desc: l.trans({
                en: "The person or the system switched the theme.",
                ko: "사용자나 시스템이 테마를 바꿨습니다.",
              }),
            },
            {
              key: "useAppearance()",
              desc: l.trans({ en: "The same state as a hook.", ko: "같은 상태를 훅으로 받습니다." }),
            },
          ]}
          code={`import { appearance } from "akanjs/client/native/appearance";

const chooseTheme = async (mode: "light" | "dark" | "system") => {
  await appearance.set({ mode });
};`}
        />
        <NativeFeature
          id="accessibility"
          title={l.trans({ en: "Accessibility", ko: "접근성" })}
          desc={l.trans({
            en: "What the person set up to read and move more easily, and a way to speak to a screen reader.",
            ko: "사용자가 읽기와 움직임을 위해 켜 둔 설정을 읽고, 화면 읽기 프로그램에 말을 건넵니다.",
          })}
          calls={[
            {
              key: "getState()",
              type: "{ screenReader, reduceMotion, fontScale }",
              desc: l.trans({
                en: "Whether a screen reader is on, whether to move less, and the text size as a factor of 1.",
                ko: "화면 읽기 프로그램이 켜졌는지, 움직임을 줄여야 하는지, 글자 크기가 몇 배인지 답합니다.",
              }),
            },
            {
              key: "announce({ text, priority })",
              desc: l.trans({
                en: "Has the screen reader say a change that takes no focus. `assertive` interrupts it.",
                ko: "포커스를 옮기지 않는 변화를 화면 읽기 프로그램이 읽게 합니다. `assertive`면 읽던 것을 끊습니다.",
              }),
            },
            {
              key: "change",
              type: "{ screenReader, reduceMotion, fontScale }",
              desc: l.trans({ en: "One of the settings changed.", ko: "설정 하나가 바뀌었습니다." }),
            },
            {
              key: "useAccessibility()",
              desc: l.trans({ en: "The same state as a hook.", ko: "같은 상태를 훅으로 받습니다." }),
            },
          ]}
          code={`import { accessibility } from "akanjs/client/native/accessibility";

await accessibility.announce({ text: "3 results" });`}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>`null` is not `false`.</strong> A computer does not tell a page whether a screen reader is on,
                  so call `announce` either way: without a reader, nothing is said.
                </span>
              ),
              ko: (
                <span>
                  <strong>`null`은 `false`가 아닙니다.</strong> 컴퓨터는 화면 읽기 프로그램이 켜졌는지 페이지에 알려
                  주지 않습니다. 그래도 `announce`는 부릅니다. 프로그램이 없으면 아무 말도 하지 않을 뿐입니다.
                </span>
              ),
            }),
          ]}
        />
        <NativeFeature
          id="splash-screen"
          title={l.trans({ en: "Splash Screen", ko: "스플래시 화면" })}
          desc={l.trans({
            en: "The picture a phone shows until the app is ready. Akan takes it away once the first page is drawn, so most apps never call this.",
            ko: "앱이 준비될 때까지 휴대폰이 보여 주는 그림입니다. 첫 페이지가 그려지면 Akan이 치우므로 대부분의 앱은 부를 일이 없습니다.",
          })}
          calls={[
            {
              key: "hide({ fadeOutDuration })",
              desc: l.trans({
                en: "Takes the splash away, fading for that many milliseconds. It may be called again at any time.",
                ko: "정한 밀리초 동안 흐려지며 스플래시를 치웁니다. 몇 번을 불러도 됩니다.",
              }),
            },
          ]}
          code={`import { splashScreen } from "akanjs/client/native/splash-screen";

await splashScreen.hide({ fadeOutDuration: 400 });`}
        />
        <NativeFeature
          id="screen-orientation"
          title={l.trans({ en: "Screen Orientation", ko: "화면 방향" })}
          desc={l.trans({
            en: "Which way the phone is held, and a lock for a screen that needs one way, such as a video.",
            ko: "휴대폰을 어느 방향으로 들고 있는지 읽고, 동영상처럼 한 방향이 필요한 화면을 고정합니다.",
          })}
          calls={[
            {
              key: "get()",
              type: "{ type }",
              desc: l.trans({
                en: "`portrait-primary`, `landscape-primary` or their upside-down `-secondary`.",
                ko: "`portrait-primary`, `landscape-primary`, 또는 뒤집힌 `-secondary`입니다.",
              }),
            },
            {
              key: "lock({ orientation })",
              desc: l.trans({
                en: "Keeps the app that way, and turns it if needed. It stays until `unlock`.",
                ko: "앱을 그 방향으로 돌려 고정합니다. `unlock`까지 이어집니다.",
              }),
            },
            {
              key: "unlock()",
              desc: l.trans({ en: "Lets the screen turn freely again.", ko: "화면이 다시 자유롭게 돕니다." }),
            },
            {
              key: "change",
              type: "{ type }",
              desc: l.trans({ en: "The screen turned.", ko: "화면이 돌았습니다." }),
            },
            {
              key: "useScreenOrientation()",
              desc: l.trans({ en: "The same value as a hook.", ko: "같은 값을 훅으로 받습니다." }),
            },
          ]}
          code={`import { screenOrientation } from "akanjs/client/native/screen-orientation";

await screenOrientation.lock({ orientation: "landscape" });
await screenOrientation.unlock();`}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>Big screens refuse the lock.</strong> An iPad that shows several apps, and an Android 16
                  tablet, answer `UNSUPPORTED`. Draw the page so that it works both ways.
                </span>
              ),
              ko: (
                <span>
                  <strong>큰 화면은 고정을 받지 않습니다.</strong> 여러 앱을 함께 띄우는 iPad와 Android 16 태블릿은
                  `UNSUPPORTED`로 답합니다. 어느 방향에서도 쓸 수 있게 화면을 만듭니다.
                </span>
              ),
            }),
          ]}
        />
        <NativeFeature
          id="keep-awake"
          title={l.trans({ en: "Keep Awake", ko: "화면 켜 두기" })}
          desc={l.trans({
            en: "Keeps the screen from dimming while the app is in front: a recipe, a timer, a boarding pass.",
            ko: "앱이 앞에 있는 동안 화면이 꺼지지 않게 합니다. 요리법, 타이머, 탑승권 같은 화면에 씁니다.",
          })}
          calls={[
            {
              key: "useKeepAwake(enabled)",
              desc: l.trans({
                en: "Keeps the screen on while the component is there and `enabled` is true.",
                ko: "컴포넌트가 있고 `enabled`가 true인 동안 화면을 켜 둡니다.",
              }),
            },
            {
              key: "holdKeepAwake()",
              type: "() => release",
              desc: l.trans({
                en: "The same outside a component. The screen may sleep once every holder has released.",
                ko: "컴포넌트 밖에서 씁니다. 잡은 곳이 모두 놓으면 화면이 꺼질 수 있습니다.",
              }),
            },
            {
              key: "keepAwake()",
              desc: l.trans({
                en: "Turns it on directly. Do not mix it with the two above.",
                ko: "직접 켭니다. 위의 둘과 섞어 쓰지 않습니다.",
              }),
            },
            {
              key: "allowSleep()",
              desc: l.trans({ en: "Lets the screen sleep again.", ko: "화면이 다시 꺼질 수 있게 합니다." }),
            },
            {
              key: "isKeptAwake()",
              type: "{ value }",
              desc: l.trans({ en: "Whether it is on.", ko: "지금 켜 두고 있는지 답합니다." }),
            },
          ]}
          code={`import { useKeepAwake } from "akanjs/client/native/keep-awake";

useKeepAwake(isCooking);`}
          notes={[
            l.trans({
              en: "A phone in low battery mode may answer `PERMISSION_DENIED` in the browser. A reload lets the screen sleep again.",
              ko: "저전력 모드의 휴대폰 브라우저는 `PERMISSION_DENIED`로 답할 수 있습니다. 새로고침하면 화면은 다시 꺼질 수 있습니다.",
            }),
          ]}
        />
        <NativeFeature
          id="keyboard"
          title={l.trans({ en: "Keyboard", ko: "화면 키보드" })}
          desc={l.trans({
            en: "The keyboard on a phone's screen: whether it is up, how high it is, and a way to put it away.",
            ko: "휴대폰 화면에 올라오는 키보드입니다. 올라왔는지, 얼마나 높은지 알려 주고 내릴 수도 있습니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/ui#keyboard-inset",
            label: l.trans({ en: "Move the page above the keyboard", ko: "페이지를 키보드 위로 올리기" }),
          }}
          calls={[
            {
              key: "getState()",
              type: "{ visible, height }",
              desc: l.trans({ en: "The height is in CSS pixels.", ko: "높이는 CSS 픽셀입니다." }),
            },
            {
              key: "hide()",
              desc: l.trans({ en: "Puts the keyboard away.", ko: "키보드를 내립니다." }),
            },
            {
              key: "setResizeMode({ mode })",
              desc: l.trans({
                en: "`none`: the page moves itself, as Akan's pages do. `resize`: the keyboard makes the page shorter.",
                ko: "`none`이면 Akan 페이지처럼 페이지가 스스로 움직입니다. `resize`면 키보드만큼 페이지가 짧아집니다.",
              }),
            },
            {
              key: "change",
              type: "{ visible, height }",
              desc: l.trans({
                en: "It came up, went away or changed its height.",
                ko: "올라오거나 내려가거나 높이가 바뀌었습니다.",
              }),
            },
            {
              key: "willShow",
              type: "{ height, duration }",
              desc: l.trans({
                en: "It is about to come up. `duration` is the length of its animation.",
                ko: "곧 올라옵니다. `duration`은 애니메이션 길이입니다.",
              }),
            },
            {
              key: "didShow",
              type: "{ height, duration }",
              desc: l.trans({ en: "It is up.", ko: "다 올라왔습니다." }),
            },
            {
              key: "willHide",
              type: "{ height, duration }",
              desc: l.trans({ en: "It is about to go away.", ko: "곧 내려갑니다." }),
            },
            {
              key: "didHide",
              type: "{ height, duration }",
              desc: l.trans({ en: "It is gone.", ko: "다 내려갔습니다." }),
            },
            {
              key: "useKeyboard()",
              type: "{ visible, height, supported, hide }",
              desc: l.trans({ en: "All of it as a hook.", ko: "이 모두를 훅으로 받습니다." }),
            },
          ]}
        />
        <NativeFeature
          id="dialog"
          title={l.trans({ en: "Dialog", ko: "대화상자" })}
          desc={l.trans({
            en: "The system's own small windows: a message, a yes or no, a line of text, a list to pick from.",
            ko: "시스템이 그리는 작은 창입니다. 알림, 예·아니요, 한 줄 입력, 고르는 목록이 있습니다.",
          })}
          calls={[
            {
              key: "alert({ title, message, buttonTitle })",
              desc: l.trans({ en: "A message with one button.", ko: "버튼 하나짜리 메시지입니다." }),
            },
            {
              key: "confirm({ title, message, okButtonTitle, cancelButtonTitle })",
              type: "{ value }",
              desc: l.trans({
                en: "`value` is true only for the OK button.",
                ko: "확인 버튼을 눌렀을 때만 `value`가 true입니다.",
              }),
            },
            {
              key: "prompt({ message, inputPlaceholder, inputText })",
              type: "{ value, cancelled }",
              desc: l.trans({ en: "Asks for one line of text.", ko: "글 한 줄을 입력받습니다." }),
            },
            {
              key: "actionSheet({ title, options })",
              type: "{ index, cancelled }",
              desc: l.trans({
                en: 'A list of choices. `style: "destructive"` draws one in red, `"cancel"` sets one apart.',
                ko: '고를 수 있는 목록입니다. `style: "destructive"`는 빨갛게, `"cancel"`은 따로 떼어 그립니다.',
              }),
            },
            {
              key: "useDialog()",
              desc: l.trans({ en: "The same calls for a component.", ko: "컴포넌트에서 쓰는 같은 호출입니다." }),
            },
          ]}
          code={`import { dialog } from "akanjs/client/native/dialog";

const { index } = await dialog.actionSheet({
  title: "Photo",
  options: [
    { title: "Share" },
    { title: "Delete", style: "destructive" },
    { title: "Cancel", style: "cancel" },
  ],
});
if (index === 1) await removePhoto();`}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>Closing a dialog is an answer, not an error.</strong> Read `value`, `cancelled` or `index:
                  -1`; no `catch` is needed.
                </span>
              ),
              ko: (
                <span>
                  <strong>창을 닫는 것은 오류가 아니라 답입니다.</strong> `value`, `cancelled`, `index: -1`을 읽습니다.
                  `catch`는 필요 없습니다.
                </span>
              ),
            }),
          ]}
        />
        <NativeFeature
          id="toast"
          title={l.trans({ en: "Toast", ko: "토스트" })}
          desc={l.trans({
            en: "A short message that goes away by itself and takes no touch.",
            ko: "잠시 떴다가 스스로 사라지는 짧은 메시지입니다. 터치를 가로막지 않습니다.",
          })}
          calls={[
            {
              key: "show({ text, duration, position })",
              desc: l.trans({
                en: "`short` is two seconds, `long` three and a half. `position` is `top`, `center` or `bottom`.",
                ko: "`short`는 2초, `long`은 3.5초입니다. `position`은 `top`, `center`, `bottom`입니다.",
              }),
            },
          ]}
          code={`import { toast } from "akanjs/client/native/toast";

await toast.show({ text: "Saved" });`}
          notes={[
            l.trans({
              en: "Android always shows it at the bottom, in two lines at most. Five toasts wait in line; more are dropped.",
              ko: "Android는 늘 아래쪽에, 두 줄까지만 보여 줍니다. 다섯 개까지 차례를 기다리고 그보다 많으면 버려집니다.",
            }),
          ]}
        />
        <NativeFeature
          id="haptics"
          title={l.trans({ en: "Haptics", ko: "햅틱" })}
          desc={l.trans({
            en: "A small tap the hand feels: something snapped into place, a task went well, a value moved.",
            ko: "손에 느껴지는 짧은 떨림입니다. 무언가 맞물렸을 때, 일이 잘 끝났을 때, 값이 바뀔 때 씁니다.",
          })}
          calls={[
            {
              key: "impact({ style })",
              desc: l.trans({
                en: "Two things met. `light`, `medium`, `heavy`, `soft` or `rigid`.",
                ko: "둘이 부딪친 느낌입니다. `light`, `medium`, `heavy`, `soft`, `rigid`가 있습니다.",
              }),
            },
            {
              key: "notification({ type })",
              desc: l.trans({
                en: "How a task ended: `success`, `warning` or `error`.",
                ko: "일이 어떻게 끝났는지 알립니다. `success`, `warning`, `error`입니다.",
              }),
            },
            {
              key: "selection()",
              desc: l.trans({ en: "A picker moved to its next value.", ko: "선택하는 값이 한 칸 움직였습니다." }),
            },
            {
              key: "vibrate({ duration })",
              desc: l.trans({
                en: "A plain buzz, 300 milliseconds unless you say otherwise. For an alarm, not for a button.",
                ko: "단순한 진동입니다. 기본은 300밀리초입니다. 버튼이 아니라 알람에 씁니다.",
              }),
            },
          ]}
          code={`import { haptics } from "akanjs/client/native/haptics";

if (haptics.isSupported("impact"))
  await haptics.impact({ style: "light" }).catch(() => undefined);`}
          notes={[
            l.trans({
              en: "A device without a motor feels nothing and answers as usual. On phones, `impact`, `notification` and `selection` obey the person's own touch feedback setting.",
              ko: "진동 장치가 없는 기기는 평소처럼 답하고 아무것도 느껴지지 않습니다. 휴대폰에서 `impact`, `notification`, `selection`은 사용자의 터치 피드백 설정을 따릅니다.",
            }),
          ]}
        />
        <NativeFeature
          id="volume"
          title={l.trans({ en: "Volume", ko: "음량" })}
          desc={l.trans({
            en: "The system's own volume, as its slider shows it: for a player, a kiosk or a wall display.",
            ko: "시스템 음량입니다. 플레이어, 키오스크, 벽걸이 화면에서 씁니다.",
          })}
          calls={[
            {
              key: "getVolume()",
              type: "{ level, muted, settable }",
              desc: l.trans({
                en: "`level` runs from 0 to 1, and is `null` where the output has no volume, such as HDMI on a Mac.",
                ko: "`level`은 0에서 1까지입니다. Mac의 HDMI처럼 음량이 없는 출력이면 `null`입니다.",
              }),
            },
            {
              key: "setVolume({ level })",
              type: "{ level, muted, settable }",
              desc: l.trans({ en: "Sets it and answers the new state.", ko: "음량을 정하고 바뀐 상태를 답합니다." }),
            },
            {
              key: "setMuted({ muted })",
              type: "{ level, muted, settable }",
              desc: l.trans({ en: "Mutes or unmutes.", ko: "소리를 끄거나 켭니다." }),
            },
            {
              key: "change",
              type: "{ level, muted, settable }",
              desc: l.trans({
                en: "Somebody changed it, in the app or outside.",
                ko: "앱 안팎에서 누군가 음량을 바꿨습니다.",
              }),
            },
          ]}
          code={`import { volume } from "akanjs/client/native/volume";

const { settable } = await volume.getVolume();
if (settable) await volume.setVolume({ level: 0.4 });`}
        />
        <NativeFeature
          id="store-review"
          title={l.trans({ en: "Store Review", ko: "스토어 리뷰" })}
          from={'import { useStoreReview } from "akanjs/webkit";'}
          desc={l.trans({
            en: 'Asks for a rating in the store\'s own sheet, and opens the store page for a "Rate us" button.',
            ko: '스토어가 그리는 창으로 별점을 부탁하고, "평가하기" 버튼에는 스토어 페이지를 엽니다.',
          })}
          task={{
            href: "/references/akanjs/webkit#useStoreReview",
            label: l.trans({ en: "useStoreReview", ko: "useStoreReview" }),
          }}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>The store decides whether the sheet appears.</strong> Apple shows it at most three times a
                  year and never under TestFlight, and no store tells what the person answered.
                </span>
              ),
              ko: (
                <span>
                  <strong>창을 띄울지는 스토어가 정합니다.</strong> Apple은 한 해에 세 번까지만 보여 주고
                  TestFlight에서는 보여 주지 않습니다. 사용자가 무엇을 골랐는지는 어느 스토어도 알려 주지 않습니다.
                </span>
              ),
            }),
          ]}
        />
        <NativeFeature
          id="updates"
          title={l.trans({ en: "Updates", ko: "업데이트" })}
          desc={l.trans({
            en: "New versions without the store. A phone replaces its pages, a desktop app replaces all of itself.",
            ko: "스토어를 거치지 않고 새 버전을 받습니다. 휴대폰은 페이지만, 데스크톱 앱은 앱 전체를 바꿉니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/setup#desktop",
            label: l.trans({ en: "Set up and publish updates", ko: "업데이트 설정하고 배포하기" }),
          }}
          calls={[
            {
              key: "getState()",
              type: "{ bundle, sequence, pending, trial, rolledBack, channel }",
              desc: l.trans({
                en: "What runs, what waits for the next launch, and what was taken back.",
                ko: "지금 무엇이 돌고, 무엇이 다음 실행을 기다리고, 무엇이 되돌려졌는지 답합니다.",
              }),
            },
            {
              key: "check()",
              type: "{ available, version, downloadSize }",
              desc: l.trans({
                en: "Asks whether a newer version was published.",
                ko: "더 새로운 버전이 올라왔는지 묻습니다.",
              }),
            },
            {
              key: "download()",
              type: "{ bundle }",
              desc: l.trans({
                en: "Fetches it. It runs at the next launch, or after `apply`.",
                ko: "내려받습니다. 다음 실행이나 `apply` 뒤에 돌아갑니다.",
              }),
            },
            {
              key: "apply()",
              desc: l.trans({
                en: "Changes over now: a phone loads the page again, a desktop app starts again.",
                ko: "바로 바꿉니다. 휴대폰은 페이지를 다시 불러오고 데스크톱 앱은 다시 켜집니다.",
              }),
            },
            {
              key: "notifyReady()",
              desc: l.trans({
                en: "Says the new version works, or the old one comes back. Akan calls it for you.",
                ko: "새 버전이 잘 돈다고 알립니다. 알리지 않으면 이전 버전으로 돌아갑니다. Akan이 대신 부릅니다.",
              }),
            },
            {
              key: "reset()",
              desc: l.trans({
                en: "A phone goes back to its installed version at the next launch. A desktop app drops the download.",
                ko: "휴대폰은 다음 실행부터 설치된 버전으로 돌아갑니다. 데스크톱 앱은 내려받은 것을 버립니다.",
              }),
            },
            {
              key: "setChannel({ channel })",
              desc: l.trans({
                en: "Follows another channel, such as `beta`. `null` goes back to the app's own.",
                ko: "`beta` 같은 다른 채널을 따릅니다. `null`이면 앱의 원래 채널로 돌아갑니다.",
              }),
            },
            {
              key: "progress",
              type: "{ received, total }",
              desc: l.trans({ en: "Bytes of the running download.", ko: "내려받고 있는 바이트 수입니다." }),
            },
            {
              key: "useUpdateState()",
              type: "{ state, refresh }",
              desc: l.trans({ en: "`getState` as a hook.", ko: "`getState`를 훅으로 받습니다." }),
            },
            {
              key: "markReady()",
              desc: l.trans({
                en: "`notifyReady` that does nothing where there are no updates.",
                ko: "업데이트가 없는 곳에서는 아무 일도 하지 않는 `notifyReady`입니다.",
              }),
            },
          ]}
        />
        <NativeFeature
          id="iap"
          title={l.trans({ en: "In-App Purchase", ko: "인앱 결제" })}
          desc={l.trans({
            en: "Sells through the App Store and Google Play. `usePurchase` of `akanjs/webkit/usePurchase` does the usual steps; these are the calls under it.",
            ko: "App Store와 Google Play로 판매합니다. 보통의 순서는 `akanjs/webkit/usePurchase`의 `usePurchase`가 맡고, 아래는 그 밑의 호출입니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/purchase",
            label: l.trans({ en: "Sell in the app", ko: "앱에서 판매하기" }),
          }}
          calls={[
            {
              key: "canMakePayments()",
              type: "{ value }",
              desc: l.trans({
                en: "Whether this person may buy at all.",
                ko: "이 사용자가 결제할 수 있는지 답합니다.",
              }),
            },
            {
              key: "getProducts({ ids, type })",
              type: "{ products, invalidIds }",
              desc: l.trans({ en: "Names and prices from the store.", ko: "스토어에 적힌 이름과 가격입니다." }),
            },
            {
              key: "purchase({ productId })",
              type: "{ status, transaction }",
              desc: l.trans({
                en: "Opens the store's sheet. `pending` means the payment is still to come.",
                ko: "스토어의 결제 창을 엽니다. `pending`이면 결제가 아직 끝나지 않았습니다.",
              }),
            },
            {
              key: "changePlan({ productId, replaces })",
              type: "{ status, transaction }",
              desc: l.trans({ en: "Moves a subscription to another plan.", ko: "구독을 다른 요금제로 옮깁니다." }),
            },
            {
              key: "finish({ transactionId, consume })",
              desc: l.trans({
                en: "Tells the store you delivered. `consume` lets the person buy it again.",
                ko: "상품을 줬다고 스토어에 알립니다. `consume`이면 다시 살 수 있습니다.",
              }),
            },
            {
              key: "getUnfinished()",
              type: "{ transactions }",
              desc: l.trans({ en: "Paid for, and not yet finished.", ko: "결제했지만 아직 끝내지 않은 거래입니다." }),
            },
            {
              key: "getEntitlements()",
              type: "{ transactions }",
              desc: l.trans({ en: "What the person owns right now.", ko: "사용자가 지금 가진 것입니다." }),
            },
            {
              key: "restore()",
              type: "{ transactions }",
              desc: l.trans({
                en: "Purchases from another device. Apple asks for a button that does this.",
                ko: "다른 기기에서 산 것을 되살립니다. Apple은 이 버튼을 요구합니다.",
              }),
            },
            {
              key: "manageSubscriptions({ productId })",
              desc: l.trans({
                en: "Opens the store's page to cancel or change.",
                ko: "해지하거나 바꾸는 스토어 화면을 엽니다.",
              }),
            },
            {
              key: "transaction",
              type: "IapTransaction",
              desc: l.trans({
                en: "A purchase that finished outside `purchase`: approved later, renewed, or refunded.",
                ko: "`purchase` 밖에서 생긴 거래입니다. 늦은 승인, 갱신, 환불이 있습니다.",
              }),
            },
            {
              key: "useIapTransaction(handler)",
              desc: l.trans({ en: "`transaction` as a hook.", ko: "`transaction`을 훅으로 씁니다." }),
            },
          ]}
        />
        <DocsToc />
      </Scroll>
    );
  });
