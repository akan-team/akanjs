import { usePage } from "@apps/akan/client";
import { DocsToc, NativeFeature } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "네이티브 기능: 데스크톱 | Akan.js" : "Native Features: Desktop | Akan.js";
    const description =
      lang === "ko"
        ? "창, 화면, 메뉴, 트레이, Dock과 작업 표시줄, 전역 단축키, 자동 시작처럼 데스크톱 앱에만 있는 네이티브 기능."
        : "Native features only a desktop app has: windows, displays, menus, tray icons, the Dock, global shortcuts and autostart.";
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
          id="window"
          title={l.trans({ en: "Window", ko: "창" })}
          desc={l.trans({
            en: "The app's windows: their size, their place, their title bar, and more of them. Each call acts on the page's own window unless you give it `window`, another one's number.",
            ko: "앱의 창을 다룹니다. 크기, 자리, 제목 표시줄을 바꾸고 창을 더 엽니다. 다른 창의 번호를 `window`로 넘기지 않으면 페이지 자신의 창에 작용합니다.",
          })}
          calls={[
            {
              key: "createWindow({ path, title, width, height, … })",
              type: "WindowHandle",
              desc: l.trans({
                en: "Opens another window on a page of the app. It can be frameless, transparent or on top.",
                ko: "앱의 다른 페이지로 새 창을 엽니다. 테두리 없이, 투명하게, 늘 위에 띄울 수도 있습니다.",
              }),
            },
            {
              key: "getCurrentWindow()",
              type: "WindowHandle",
              desc: l.trans({
                en: "This window, with the calls below as methods. `windowHandle(id)` gives any other.",
                ko: "이 창입니다. 아래 호출을 메서드로 씁니다. 다른 창은 `windowHandle(id)`입니다.",
              }),
            },
            {
              key: "getAllWindows()",
              type: "WindowHandle[]",
              desc: l.trans({ en: "Every window, hidden ones too.", ko: "숨은 창까지 모두입니다." }),
            },
            {
              key: "getState()",
              type: "WindowState",
              desc: l.trans({
                en: "Position, size, title, and whether it is maximized, full screen, focused or visible.",
                ko: "위치, 크기, 제목, 그리고 최대화, 전체 화면, 포커스, 표시 여부입니다.",
              }),
            },
            {
              key: "useWindowState()",
              desc: l.trans({ en: "The same as a hook.", ko: "같은 값을 훅으로 받습니다." }),
            },
            { key: "setTitle({ title })", desc: l.trans({ en: "Changes the title.", ko: "제목을 바꿉니다." }) },
            {
              key: "setSize({ width, height })",
              desc: l.trans({ en: "In CSS pixels.", ko: "CSS 픽셀로 크기를 정합니다." }),
            },
            {
              key: "setMinSize({ width, height })",
              desc: l.trans({
                en: "The smallest size. It is 320×240 until you change it.",
                ko: "가장 작은 크기입니다. 바꾸지 않으면 320×240입니다.",
              }),
            },
            {
              key: "setPosition({ x, y })",
              desc: l.trans({
                en: "Moves it. Wayland does not follow.",
                ko: "옮깁니다. Wayland에서는 움직이지 않습니다.",
              }),
            },
            { key: "center()", desc: l.trans({ en: "To the middle of the display.", ko: "화면 가운데로 옮깁니다." }) },
            {
              key: "placeOnDisplay({ display, bounds, fullscreen })",
              desc: l.trans({
                en: "Puts it on one display, such as a kiosk's.",
                ko: "키오스크 화면처럼 정한 디스플레이에 놓습니다.",
              }),
            },
            { key: "minimize()", desc: l.trans({ en: "Folds it away.", ko: "접습니다." }) },
            { key: "maximize()", desc: l.trans({ en: "Fills the display.", ko: "화면을 채웁니다." }) },
            { key: "unmaximize()", desc: l.trans({ en: "Back to its size.", ko: "원래 크기로 돌아갑니다." }) },
            { key: "toggleMaximize()", desc: l.trans({ en: "The one or the other.", ko: "둘을 번갈아 바꿉니다." }) },
            {
              key: "restore()",
              desc: l.trans({ en: "Unfolds it and gives it the focus.", ko: "접힌 창을 펴고 포커스를 줍니다." }),
            },
            {
              key: "setFullscreen({ value })",
              desc: l.trans({ en: "Full screen on or off.", ko: "전체 화면을 켜고 끕니다." }),
            },
            { key: "show()", desc: l.trans({ en: "Shows a hidden window.", ko: "숨은 창을 보입니다." }) },
            {
              key: "hide()",
              desc: l.trans({ en: "Hides it; the page goes on.", ko: "창을 숨깁니다. 페이지는 계속 돕니다." }),
            },
            { key: "focus()", desc: l.trans({ en: "Brings it to the front.", ko: "앞으로 가져옵니다." }) },
            {
              key: "close()",
              desc: l.trans({ en: "Closes it without asking the page.", ko: "페이지에 묻지 않고 닫습니다." }),
            },
            {
              key: "setAlwaysOnTop({ value })",
              desc: l.trans({ en: "Keeps it over other apps.", ko: "다른 앱 위에 둡니다." }),
            },
            {
              key: "setLevel({ level })",
              desc: l.trans({
                en: "How far on top: `floating`, `status` or `screenSaver`. Only macOS tells them apart.",
                ko: "얼마나 위에 둘지 정합니다. `floating`, `status`, `screenSaver`의 차이는 macOS에만 있습니다.",
              }),
            },
            {
              key: "setVisibleOnAllWorkspaces({ value })",
              desc: l.trans({ en: "Shows it on every desktop.", ko: "모든 데스크톱에 보입니다." }),
            },
            {
              key: "setDecorations({ value })",
              desc: l.trans({
                en: "Shows or hides the title bar and the border.",
                ko: "제목 표시줄과 테두리를 보이거나 숨깁니다.",
              }),
            },
            {
              key: "startDragging()",
              desc: l.trans({
                en: "Moves the window with the mouse. The attribute below does it for you.",
                ko: "마우스로 창을 끕니다. 아래의 속성이 대신해 줍니다.",
              }),
            },
            {
              key: "setContentProtection({ value })",
              desc: l.trans({
                en: "Leaves it out of screenshots and screen sharing.",
                ko: "스크린샷과 화면 공유에 나오지 않게 합니다.",
              }),
            },
            {
              key: "setCursorVisible({ value })",
              desc: l.trans({ en: "Hides the pointer over this window.", ko: "이 창 위에서 포인터를 숨깁니다." }),
            },
            {
              key: "setIgnoreCursorEvents({ value })",
              desc: l.trans({
                en: "Lets clicks fall through to what is behind.",
                ko: "클릭이 뒤에 있는 것으로 넘어가게 합니다.",
              }),
            },
            {
              key: "create({ path, … })",
              desc: l.trans({ en: "What `createWindow` calls.", ko: "`createWindow`가 부르는 호출입니다." }),
            },
            {
              key: "list()",
              desc: l.trans({ en: "What `getAllWindows` calls.", ko: "`getAllWindows`가 부르는 호출입니다." }),
            },
            {
              key: "resize",
              type: "{ width, height }",
              desc: l.trans({ en: "This window changed its size.", ko: "이 창의 크기가 바뀌었습니다." }),
            },
            { key: "move", type: "{ x, y }", desc: l.trans({ en: "This window moved.", ko: "이 창이 움직였습니다." }) },
            {
              key: "focus",
              type: "{ focused }",
              desc: l.trans({ en: "This window got or lost the focus.", ko: "이 창이 포커스를 얻거나 잃었습니다." }),
            },
            {
              key: "created",
              type: "{ id }",
              desc: l.trans({ en: "Some window was opened.", ko: "어떤 창이 열렸습니다." }),
            },
            {
              key: "destroyed",
              type: "{ id }",
              desc: l.trans({ en: "Some window is gone.", ko: "어떤 창이 사라졌습니다." }),
            },
            {
              key: "useCloseRequested(handler)",
              desc: l.trans({
                en: "Asks before the window closes; `event.preventDefault()` keeps it. Outside React: `onCloseRequested`.",
                ko: "창이 닫히기 전에 묻습니다. `event.preventDefault()`면 남습니다. 훅이 아닌 함수는 `onCloseRequested`입니다.",
              }),
            },
            {
              key: "onDragDrop(handler)",
              type: "() => stop",
              desc: l.trans({
                en: "Files dragged over the window, with their paths. It listens to the `dragDrop` event.",
                ko: "창 위로 끌어온 파일을 경로와 함께 알려 줍니다. `dragDrop` 이벤트를 듣습니다.",
              }),
            },
            {
              key: "dragDrop",
              type: "{ type, paths, files }",
              desc: l.trans({
                en: "`enter`, `over`, `drop` or `leave`.",
                ko: "`enter`, `over`, `drop`, `leave` 중 하나입니다.",
              }),
            },
          ]}
          code={`import { createWindow } from "akanjs/client/native/window";

const player = await createWindow({
  path: "/player",
  width: 360,
  height: 200,
  alwaysOnTop: true,
});
player.onDestroyed(() => setPlaying(false));`}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>Your own title bar needs a place to hold on to.</strong> Hide the system's with
                  `setDecorations`, and put the attribute `data-akan-native-drag-region` on the element that moves the
                  window.
                </span>
              ),
              ko: (
                <span>
                  <strong>직접 그린 제목 표시줄에는 잡을 곳이 필요합니다.</strong> `setDecorations`로 시스템의 것을
                  숨기고, 창을 끌 요소에 `data-akan-native-drag-region` 속성을 붙입니다.
                </span>
              ),
            }),
            l.trans({
              en: "Windows share the page's storage and can talk over a `BroadcastChannel`. Closing the last one quits the app.",
              ko: "창끼리는 페이지 저장소를 함께 쓰고 `BroadcastChannel`로 이야기합니다. 마지막 창을 닫으면 앱이 끝납니다.",
            }),
            l.trans({
              en: "On macOS a page draws as often as its screen does, 120 times a second on a 120 Hz one. A window opened with `auxiliary: true`, a companion that stays on the screen, draws 60 times to spare the battery.",
              ko: "macOS에서 페이지는 화면의 주사율만큼 그립니다. 120Hz 화면이면 초당 120번입니다. `auxiliary: true`로 연, 화면에 늘 떠 있는 창은 배터리를 아끼려고 60번만 그립니다.",
            }),
          ]}
        />
        <NativeFeature
          id="window-state"
          title={l.trans({ en: "Window State", ko: "창 자리 기억" })}
          desc={l.trans({
            en: "Opens the window where the person left it, at the size it had. Naming the plugin is enough; no call is needed.",
            ko: "사용자가 두었던 자리와 크기 그대로 창을 엽니다. 플러그인 이름만 적으면 되고 부를 것은 없습니다.",
          })}
          calls={[
            {
              key: "getSaved()",
              type: "{ state }",
              desc: l.trans({
                en: "What the next launch will use, or `null`.",
                ko: "다음 실행에서 쓸 값입니다. 없으면 `null`입니다.",
              }),
            },
            {
              key: "save()",
              type: "{ state }",
              desc: l.trans({ en: "Saves it right now.", ko: "지금 바로 저장합니다." }),
            },
            {
              key: "clear()",
              desc: l.trans({
                en: "Forgets it: the next launch starts at the app's own size.",
                ko: "잊습니다. 다음에는 앱의 기본 크기로 열립니다.",
              }),
            },
          ]}
          code={`import { windowState } from "akanjs/client/native/window-state";

await windowState.clear();`}
        />
        <NativeFeature
          id="screen"
          title={l.trans({ en: "Displays", ko: "디스플레이" })}
          desc={l.trans({
            en: "The displays connected to the computer, and where the mouse is.",
            ko: "컴퓨터에 연결된 디스플레이와 마우스의 위치입니다.",
          })}
          calls={[
            {
              key: "getDisplays()",
              type: "Display[]",
              desc: l.trans({
                en: "The main one first. `workArea` leaves out the menu bar and the taskbar.",
                ko: "주 디스플레이가 먼저입니다. `workArea`는 메뉴 막대와 작업 표시줄을 뺀 넓이입니다.",
              }),
            },
            {
              key: "getCursorPoint()",
              type: "{ x, y }",
              desc: l.trans({
                en: "The mouse, also outside the app.",
                ko: "앱 밖에 있을 때도 마우스의 위치를 답합니다.",
              }),
            },
            {
              key: "change",
              type: "{ displays }",
              desc: l.trans({
                en: "One was added, removed or rearranged.",
                ko: "디스플레이가 늘거나 줄거나 자리가 바뀌었습니다.",
              }),
            },
            {
              key: "useDisplays()",
              desc: l.trans({ en: "The displays as a hook.", ko: "디스플레이를 훅으로 받습니다." }),
            },
            {
              key: "displayAt(point, displays)",
              desc: l.trans({ en: "The display a point lies on.", ko: "어떤 점이 놓인 디스플레이입니다." }),
            },
          ]}
          code={`import { screen } from "akanjs/client/native/screen";
import { appWindow } from "akanjs/client/native/window";

const [, second] = await screen.getDisplays();
if (second)
  await appWindow.placeOnDisplay({ display: second.id, fullscreen: true });`}
        />
        <NativeFeature
          id="menu"
          title={l.trans({ en: "Menu", ko: "메뉴" })}
          desc={l.trans({
            en: "The menu bar of the app, and the menu a right click opens.",
            ko: "앱의 메뉴 막대와 오른쪽 클릭으로 여는 메뉴입니다.",
          })}
          calls={[
            {
              key: "setAppMenu({ items })",
              desc: l.trans({
                en: "Replaces the menu bar. The top level holds submenus only.",
                ko: "메뉴 막대를 바꿉니다. 맨 위 단계에는 하위 메뉴만 둡니다.",
              }),
            },
            {
              key: "getAppMenu()",
              type: "{ items }",
              desc: l.trans({ en: "The menu as it is.", ko: "지금의 메뉴입니다." }),
            },
            { key: "resetAppMenu()", desc: l.trans({ en: "Back to the usual menu.", ko: "기본 메뉴로 돌아갑니다." }) },
            {
              key: "popupContextMenu({ items, x, y })",
              desc: l.trans({
                en: "Opens a menu at the mouse or at a point of the page, and ends when it closes.",
                ko: "마우스 자리나 페이지의 한 점에 메뉴를 열고, 닫히면 끝납니다.",
              }),
            },
            {
              key: "triggerItem({ id })",
              desc: l.trans({
                en: "Chooses an item as a person would, for tests.",
                ko: "테스트에서 사람처럼 항목을 고릅니다.",
              }),
            },
            {
              key: "click",
              type: "{ id, source, checked }",
              desc: l.trans({ en: "An item was chosen.", ko: "항목을 골랐습니다." }),
            },
            {
              key: "onMenuClick(handler)",
              type: "() => stop",
              desc: l.trans({ en: "`click` as a function.", ko: "`click`을 함수로 듣습니다." }),
            },
          ]}
          code={`import { menu, onMenuClick } from "akanjs/client/native/menu";

await menu.setAppMenu({
  items: [
    { role: "appMenu" },
    {
      label: "File",
      submenu: [{ id: "new", label: "New Note", accelerator: "CmdOrCtrl+N" }],
    },
    { role: "editMenu" },
  ],
});
const stop = onMenuClick(({ id }) => {
  if (id === "new") addNote();
});`}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>Keep the Edit menu on a Mac.</strong> Without `role: "editMenu"`, copy and paste stop working
                  in the page.
                </span>
              ),
              ko: (
                <span>
                  <strong>Mac에서는 편집 메뉴를 남겨 둡니다.</strong> `role: "editMenu"`가 없으면 페이지에서 복사와
                  붙여넣기가 되지 않습니다.
                </span>
              ),
            }),
          ]}
        />
        <NativeFeature
          id="tray"
          title={l.trans({ en: "Tray Icon", ko: "트레이 아이콘" })}
          desc={l.trans({
            en: "A small icon in the Mac's menu bar or beside the clock, with a menu of its own. It stays when no window is open.",
            ko: "Mac의 메뉴 막대나 시계 옆에 놓는 작은 아이콘과 그 메뉴입니다. 창이 없어도 남아 있습니다.",
          })}
          calls={[
            {
              key: "createTray({ id, icon, title, tooltip, menu })",
              type: "TrayHandle",
              desc: l.trans({
                en: "Adds one and gives you `onClick`, `onMenuClick`, `setMenu`, `remove` and more on it.",
                ko: "아이콘을 더하고 `onClick`, `onMenuClick`, `setMenu`, `remove` 등을 가진 핸들을 돌려줍니다.",
              }),
            },
            {
              key: "create({ id, icon, menu })",
              type: "TrayInfo",
              desc: l.trans({
                en: "What `createTray` calls. A known `id` is updated.",
                ko: "`createTray`가 부르는 호출입니다. 같은 `id`는 바뀝니다.",
              }),
            },
            {
              key: "update({ id, … })",
              desc: l.trans({ en: "Changes only what you give.", ko: "넘긴 것만 바꿉니다." }),
            },
            {
              key: "setIcon({ id, icon, iconAsTemplate })",
              desc: l.trans({
                en: "A PNG of `public/`. As a template, a Mac tints it for light and dark.",
                ko: "`public/`의 PNG입니다. template이면 Mac이 밝기에 맞춰 색을 입힙니다.",
              }),
            },
            {
              key: "setTitle({ id, title })",
              desc: l.trans({ en: "Text beside the icon, on a Mac.", ko: "Mac에서 아이콘 옆에 쓰는 글자입니다." }),
            },
            {
              key: "setTooltip({ id, tooltip })",
              desc: l.trans({ en: "Text under the mouse.", ko: "마우스를 올리면 나오는 글자입니다." }),
            },
            {
              key: "setMenu({ id, menu })",
              desc: l.trans({ en: "Its menu, in the shape of Menu.", ko: "메뉴입니다. 모양은 앱 메뉴와 같습니다." }),
            },
            { key: "remove({ id })", desc: l.trans({ en: "Takes it away.", ko: "없앱니다." }) },
            {
              key: "list()",
              type: "TrayInfo[]",
              desc: l.trans({ en: "Every tray icon of the app.", ko: "앱의 모든 트레이 아이콘입니다." }),
            },
            {
              key: "trigger({ id, button })",
              desc: l.trans({ en: "Clicks it as a person would, for tests.", ko: "테스트에서 사람처럼 누릅니다." }),
            },
            {
              key: "click",
              type: "{ id, button }",
              desc: l.trans({ en: "It was clicked.", ko: "아이콘을 눌렀습니다." }),
            },
            {
              key: "menuClick",
              type: "{ id, item }",
              desc: l.trans({ en: "An item of its menu was chosen.", ko: "메뉴의 항목을 골랐습니다." }),
            },
          ]}
          code={`import { createTray } from "akanjs/client/native/tray";

const tray = await createTray({
  id: "main",
  icon: "/tray.png",
  iconAsTemplate: true,
  menu: [{ id: "pause", label: "Pause" }, { role: "quit" }],
});
tray.onMenuClick((item) => {
  if (item === "pause") pauseTimer();
});`}
          notes={[
            l.trans({
              en: "The icon belongs to the app and stays through a reload. Give it an `id`, so that the page finds the same one again.",
              ko: "아이콘은 앱의 것이라 페이지를 새로고침해도 남습니다. `id`를 주면 페이지가 같은 아이콘을 다시 찾습니다.",
            }),
          ]}
        />
        <NativeFeature
          id="dock"
          title={l.trans({ en: "Dock and Taskbar", ko: "Dock과 작업 표시줄" })}
          desc={l.trans({
            en: "The app's icon in the Dock or the taskbar: a label on it, a progress bar, or no icon at all.",
            ko: "Dock이나 작업 표시줄에 있는 앱 아이콘입니다. 글자를 붙이고, 진행 막대를 그리고, 아이콘을 없앨 수도 있습니다.",
          })}
          calls={[
            {
              key: "setBadge({ label })",
              desc: l.trans({
                en: "A short text on the icon. `null` takes it away.",
                ko: "아이콘에 붙는 짧은 글자입니다. `null`이면 없앱니다.",
              }),
            },
            {
              key: "setProgress({ progress, state })",
              desc: l.trans({
                en: "A bar from 0 to 1. `state` colors it: `normal`, `paused` or `error`.",
                ko: "0에서 1까지의 막대입니다. `state`(`normal`, `paused`, `error`)로 색이 바뀝니다.",
              }),
            },
            {
              key: "setVisible({ visible })",
              desc: l.trans({
                en: "`false` for an app that lives in the tray.",
                ko: "트레이에서만 사는 앱이라면 `false`입니다.",
              }),
            },
            {
              key: "getState()",
              type: "{ visible, badge, progress }",
              desc: l.trans({
                en: "All of it, for a page that was reloaded.",
                ko: "새로고침한 페이지가 다시 읽을 수 있는 상태입니다.",
              }),
            },
          ]}
          code={`import { dock } from "akanjs/client/native/dock";

await dock.setProgress({ progress: sentBytes / allBytes });
await dock.setProgress({ progress: null });`}
          notes={[
            l.trans({
              en: "For a number that phones show as well, use Badge.",
              ko: "휴대폰에도 보일 숫자라면 아이콘 배지를 씁니다.",
            }),
          ]}
        />
        <NativeFeature
          id="global-shortcut"
          title={l.trans({ en: "Global Shortcut", ko: "전역 단축키" })}
          desc={l.trans({
            en: "A key combination that reaches the app while another one is in front.",
            ko: "다른 앱을 쓰고 있을 때도 내 앱에 닿는 단축키입니다.",
          })}
          calls={[
            {
              key: "onShortcut(accelerator, handler)",
              type: "() => stop",
              desc: l.trans({
                en: "Registers one and calls you when it is pressed. The answer takes it back.",
                ko: "단축키를 등록하고 눌리면 부릅니다. 돌려받은 함수로 되돌립니다.",
              }),
            },
            {
              key: "register({ accelerator })",
              type: "{ accelerator }",
              desc: l.trans({
                en: "Only registers. Listen to `pressed` yourself.",
                ko: "등록만 합니다. `pressed`는 직접 듣습니다.",
              }),
            },
            {
              key: "unregister({ accelerator })",
              type: "{ removed }",
              desc: l.trans({ en: "Gives one back.", ko: "하나를 되돌립니다." }),
            },
            { key: "unregisterAll()", desc: l.trans({ en: "Gives all back.", ko: "모두 되돌립니다." }) },
            {
              key: "isRegistered({ accelerator })",
              type: "{ registered }",
              desc: l.trans({ en: "Whether the app holds it.", ko: "앱이 이 단축키를 갖고 있는지 답합니다." }),
            },
            {
              key: "list()",
              type: "string[]",
              desc: l.trans({ en: "All it holds.", ko: "앱이 가진 단축키 전부입니다." }),
            },
            {
              key: "pressed",
              type: "{ accelerator }",
              desc: l.trans({ en: "One was pressed.", ko: "단축키가 눌렸습니다." }),
            },
          ]}
          code={`import { onShortcut } from "akanjs/client/native/global-shortcut";

const stop = await onShortcut("CmdOrCtrl+Shift+K", () => openSearch());`}
          notes={[
            l.trans({
              en: "A combination holds `CmdOrCtrl`, `Cmd`, `Ctrl` or `Alt`. Only `F1` to `F20` work alone or with `Shift`; any other answers `INVALID_ARGS`.",
              ko: "조합에는 `CmdOrCtrl`, `Cmd`, `Ctrl`, `Alt` 중 하나가 들어갑니다. `F1`~`F20`만 단독이나 `Shift`와 함께 쓸 수 있고, 나머지는 `INVALID_ARGS`로 끝납니다.",
            }),
            l.trans({
              en: "Another app may hold the combination already, and then the call fails. Let the person choose a different one. `CmdOrCtrl` is Command on a Mac and Ctrl elsewhere.",
              ko: "다른 앱이 이미 쓰는 조합이면 호출이 실패합니다. 사용자가 바꿀 수 있게 합니다. `CmdOrCtrl`은 Mac에서 Command, 다른 곳에서 Ctrl입니다.",
            }),
          ]}
        />
        <NativeFeature
          id="autostart"
          title={l.trans({ en: "Autostart", ko: "자동 시작" })}
          desc={l.trans({
            en: "Starts the app when the person signs in to the computer.",
            ko: "사용자가 컴퓨터에 로그인하면 앱을 켭니다.",
          })}
          calls={[
            { key: "enable()", type: "{ enabled, status }", desc: l.trans({ en: "Turns it on.", ko: "켭니다." }) },
            { key: "disable()", type: "{ enabled, status }", desc: l.trans({ en: "Turns it off.", ko: "끕니다." }) },
            {
              key: "isEnabled()",
              type: "{ enabled, status }",
              desc: l.trans({
                en: "`requiresApproval` means the person switched it off in the system's settings.",
                ko: "`requiresApproval`이면 사용자가 시스템 설정에서 끈 것입니다.",
              }),
            },
            {
              key: "openSettings()",
              desc: l.trans({ en: "Opens that page of the settings.", ko: "그 설정 화면을 엽니다." }),
            },
          ]}
          code={`import { autostart } from "akanjs/client/native/autostart";

const { status } = await autostart.isEnabled();
if (status === "requiresApproval") await autostart.openSettings();
else await autostart.enable();`}
          notes={[
            l.trans({
              en: "Once the person switched it off, `enable` answers `PERMISSION_DENIED` on macOS and Windows: only they can turn it on again.",
              ko: "사용자가 한 번 끄면 macOS와 Windows에서 `enable`은 `PERMISSION_DENIED`로 끝납니다. 다시 켤 수 있는 사람은 사용자뿐입니다.",
            }),
          ]}
        />
        <NativeFeature
          id="single-instance"
          title={l.trans({ en: "Single Instance", ko: "한 번만 켜기" })}
          desc={l.trans({
            en: "Starting the app a second time brings the running one to the front. Naming the plugin turns it on. An app with deep links, incoming files or icon shortcuts has it already.",
            ko: "앱을 또 켜면 이미 켜진 앱이 앞으로 나옵니다. 플러그인 이름을 적으면 켜집니다. 딥링크, 파일 받기, 아이콘 메뉴를 쓰는 앱에는 이미 들어 있습니다.",
          })}
          calls={[
            {
              key: "secondInstance",
              type: "{ args, cwd }",
              desc: l.trans({ en: "What the second start was given.", ko: "두 번째로 켤 때 넘어온 인자입니다." }),
            },
          ]}
          code={`import { singleInstance } from "akanjs/client/native/single-instance";

const stop = singleInstance.listen("secondInstance", ({ args }) => {
  openProject(args[0]);
});`}
        />
        <NativeFeature
          id="external-view"
          title={l.trans({ en: "External View", ko: "외부 화면" })}
          desc={l.trans({
            en: "Another website laid over a part of the window, for a wall display: a scoreboard, a menu board. It sees nothing of your app.",
            ko: "창의 한 부분에 다른 웹사이트를 얹습니다. 점수판이나 메뉴판 같은 벽걸이 화면에 씁니다. 그 사이트는 앱을 전혀 볼 수 없습니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/setup#desktop",
            label: l.trans({ en: "Show another site in a desktop app", ko: "데스크톱 앱에 다른 사이트 띄우기" }),
          }}
          calls={[
            {
              key: "open({ id, url, allowOrigins, bounds })",
              type: "ExternalViewState",
              desc: l.trans({
                en: "Opens it. Its origins must be in `native.desktop.externalView.allowOrigins` too.",
                ko: "화면을 엽니다. origin은 `native.desktop.externalView.allowOrigins`에도 있어야 합니다.",
              }),
            },
            {
              key: "navigate({ id, url })",
              desc: l.trans({ en: "Goes to another page.", ko: "다른 페이지로 갑니다." }),
            },
            { key: "reload({ id })", desc: l.trans({ en: "Loads the page again.", ko: "페이지를 다시 불러옵니다." }) },
            { key: "close({ id })", desc: l.trans({ en: "Takes it away.", ko: "닫습니다." }) },
            {
              key: "list()",
              type: "ExternalViewState[]",
              desc: l.trans({ en: "The open ones.", ko: "열려 있는 화면들입니다." }),
            },
            {
              key: "setVisible({ id, visible })",
              desc: l.trans({ en: "Hides it, so that your page shows.", ko: "숨겨서 내 페이지가 보이게 합니다." }),
            },
            {
              key: "setBounds({ id, bounds })",
              desc: l.trans({
                en: "Where it lies, or `fill` for the whole window.",
                ko: "놓을 자리입니다. `fill`이면 창 전체입니다.",
              }),
            },
            {
              key: "evaluate({ id, script })",
              type: "{ value }",
              desc: l.trans({
                en: "Runs a script in it, once `externalView.evaluate` is true in the config.",
                ko: "그 안에서 스크립트를 돌립니다. 설정의 `externalView.evaluate`가 true여야 합니다.",
              }),
            },
            {
              key: "sendKey({ id, key, code })",
              desc: l.trans({
                en: "Presses a key in it, once `externalView.sendKey` is true in the config.",
                ko: "그 안에서 키를 누릅니다. 설정의 `externalView.sendKey`가 true여야 합니다.",
              }),
            },
            {
              key: "setMuted({ id, muted })",
              desc: l.trans({ en: "Its own sound on or off.", ko: "그 화면의 소리만 켜고 끕니다." }),
            },
            {
              key: "clearData({ id })",
              desc: l.trans({
                en: "Forgets its cookies and storage, not yours.",
                ko: "그 사이트의 쿠키와 저장소만 지웁니다.",
              }),
            },
            {
              key: "capture({ id })",
              type: "{ url, width, height }",
              desc: l.trans({ en: "A picture of it.", ko: "그 화면의 사진입니다." }),
            },
            {
              key: "load",
              type: "{ id, state, url }",
              desc: l.trans({
                en: "A page started or finished loading.",
                ko: "페이지를 불러오기 시작하거나 마쳤습니다.",
              }),
            },
            {
              key: "loadFailed",
              type: "{ id, url, errorCode }",
              desc: l.trans({ en: "A page did not load.", ko: "페이지를 불러오지 못했습니다." }),
            },
            {
              key: "gone",
              type: "{ id, reason, restarts }",
              desc: l.trans({ en: "Its process ended.", ko: "그 화면의 프로세스가 끝났습니다." }),
            },
            {
              key: "consoleMessage",
              type: "{ id, level, text }",
              desc: l.trans({
                en: "What it wrote to its console, when opened with `console`.",
                ko: "`console`과 함께 열었다면 그 사이트가 콘솔에 쓴 글입니다.",
              }),
            },
          ]}
          notes={[
            l.trans({
              en: "Your page cannot draw over it. Hide the view before you open a dialog of your own.",
              ko: "내 페이지는 그 위에 그릴 수 없습니다. 내 대화상자를 열기 전에 화면을 숨깁니다.",
            }),
          ]}
        />
        <DocsToc />
      </Scroll>
    );
  });
