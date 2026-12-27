import { usePage } from "@apps/akan/client";
import { Code, Divider, Docs, DocsToc, NativeLegend, NativeTable } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";
import { Link } from "akanjs/ui";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "네이티브 기능 | Akan.js" : "Native Features | Akan.js";
    const description =
      lang === "ko"
        ? "앱이 쓸 수 있는 네이티브 기능 전부와, 기능마다 iPhone·Android·macOS·Windows·Linux·브라우저 중 어디에서 되는지."
        : "Every native feature an app can use, and where each one works: iPhone, Android, macOS, Windows, Linux and the browser.";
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

    const errorRows = [
      {
        key: "UNSUPPORTED",
        desc: l.trans({
          en: "This platform, browser or device has no such thing, or the app was built without it. Offer another way.",
          ko: "이 플랫폼이나 브라우저, 기기에 없거나 앱에 넣지 않은 기능입니다. 다른 길을 보여 줍니다.",
        }),
      },
      {
        key: "PERMISSION_DENIED",
        desc: l.trans({
          en: "The person or the system said no. When it no longer asks, `opener.openSettings()` leads to the switch.",
          ko: "사용자나 시스템이 거절했습니다. 더는 묻지 않는다면 `opener.openSettings()`로 설정을 열어 줍니다.",
        }),
      },
      {
        key: "NOT_ALLOWED",
        desc: l.trans({
          en: "`akan.config.ts` does not open this address, folder or service. Change the config and build again.",
          ko: "`akan.config.ts`가 이 주소나 폴더, 서비스를 열어 두지 않았습니다. 설정을 고치고 다시 빌드합니다.",
        }),
      },
      {
        key: "CANCELLED",
        desc: l.trans({
          en: "The person closed it, or your own `signal` ended it. Say nothing and stay where you are.",
          ko: "사용자가 닫았거나 내가 넘긴 `signal`이 끝냈습니다. 아무 말 없이 그대로 둡니다.",
        }),
      },
      {
        key: "TIMEOUT",
        desc: l.trans({
          en: "It took too long. Let the person try again.",
          ko: "너무 오래 걸렸습니다. 다시 해 보게 합니다.",
        }),
      },
      {
        key: "NOT_FOUND",
        desc: l.trans({
          en: "What you named is not there: a file, a printer, a device.",
          ko: "이름을 댄 파일, 프린터, 기기가 없습니다.",
        }),
      },
      {
        key: "INVALID_ARGS",
        desc: l.trans({ en: "A wrong argument. Fix the call.", ko: "인자가 잘못됐습니다. 호출을 고칩니다." }),
      },
      {
        key: "INTERNAL",
        desc: l.trans({
          en: "The system failed in another way. The message says how.",
          ko: "시스템이 다른 이유로 실패했습니다. 메시지에 이유가 있습니다.",
        }),
      },
    ];

    const setupRows = [
      {
        key: "permissions",
        type: '["camera", "location"]',
        desc: l.trans({
          en: "What the system asks the person about. It brings the feature and the question.",
          ko: "시스템이 사용자에게 묻는 기능입니다. 기능과 질문을 함께 넣습니다.",
        }),
      },
      {
        key: "background",
        type: '["audio", "transfers"]',
        desc: l.trans({
          en: "What goes on while the app is not on the screen.",
          ko: "앱이 화면에 없을 때도 이어지는 일입니다.",
        }),
      },
      {
        key: "plugins",
        type: '["share", "print"]',
        desc: l.trans({ en: "Everything else, by its name.", ko: "나머지 기능의 이름입니다." }),
      },
      {
        key: "updates, widgets, incoming, shortcuts, localNetwork, health",
        desc: l.trans({
          en: "Features with settings of their own. Writing the setting adds the feature.",
          ko: "자기 설정이 따로 있는 기능입니다. 설정을 적으면 기능도 들어갑니다.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="overview" title={l.trans({ en: "Native Features", ko: "네이티브 기능" })}>
          <Docs.Title>{l.trans({ en: "Native Features", ko: "네이티브 기능" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "What an app can do beyond a web page, on phones and on computers. Each feature is one import, and the same call works on every platform that has it. Ask first, then call:",
                ko: "휴대폰과 컴퓨터에서 앱이 웹 페이지보다 더 할 수 있는 일입니다. 기능마다 import 한 줄이고, 되는 플랫폼에서는 모두 같은 호출을 씁니다. 먼저 묻고 부릅니다:",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/useTicketScan.tsx"
              code={`"use client";
import { isAkanNativeError } from "akanjs/client/native";
import { barcode } from "akanjs/client/native/barcode";

export const useTicketScan = () => {
  const canScan = barcode.isSupported("scan");
  const scanTicket = async () => {
    try {
      const { code } = await barcode.scan({ formats: ["qr_code"] });
      return code?.value ?? null;
    } catch (error) {
      if (isAkanNativeError(error, "PERMISSION_DENIED")) return null;
      throw error;
    }
  };
  return { canScan, scanTicket };
};`}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Show a button only where it works.</strong> `isSupported("scan")` is false on a platform
                      without the call, and in an app that was built without the feature.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>버튼은 되는 곳에서만 보여 줍니다.</strong> 그 호출이 없는 플랫폼이나 그 기능을 넣지 않은
                      앱에서는 `isSupported("scan")`이 false입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Catch the error too.</strong> `isSupported` knows the platform, not the device: an old
                      browser or a phone without the hardware answers `UNSUPPORTED` when you call.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>오류도 잡습니다.</strong> `isSupported`는 플랫폼만 알고 기기는 모릅니다. 오래된 브라우저나
                      장치가 없는 휴대폰은 부를 때 `UNSUPPORTED`로 답합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Follow an event with `listen`.</strong> `network.listen("change", handler)` returns the
                      function that stops it.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>이벤트는 `listen`으로 듣습니다.</strong> `network.listen("change", handler)`가 돌려주는
                      함수를 부르면 멈춥니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />
        <Scroll.Slide id="app-and-screen" title={l.trans({ en: "App and Screen", ko: "앱과 화면" })}>
          <Docs.Title>{l.trans({ en: "App and Screen", ko: "앱과 화면" })}</Docs.Title>
          <NativeLegend />
          <NativeTable
            href="/references/akanjs/native/app"
            items={[
              {
                id: "app",
                name: l.trans({ en: "App", ko: "앱" }),
                desc: l.trans({
                  en: "Its version, its deep links, quit and restart.",
                  ko: "버전, 딥링크, 종료와 재시작입니다.",
                }),
              },
              {
                id: "app-state",
                name: l.trans({ en: "App State", ko: "앱 상태" }),
                desc: l.trans({
                  en: "Tells whether anybody is looking at the app.",
                  ko: "앱을 보고 있는 사람이 있는지 알려 줍니다.",
                }),
              },
              {
                id: "appearance",
                name: l.trans({ en: "Appearance", ko: "라이트·다크 테마" }),
                desc: l.trans({ en: "Light or dark for the whole app.", ko: "앱 전체를 라이트나 다크로 바꿉니다." }),
              },
              {
                id: "accessibility",
                name: l.trans({ en: "Accessibility", ko: "접근성" }),
                desc: l.trans({
                  en: "Screen reader, less motion and text size.",
                  ko: "화면 읽기 프로그램, 움직임 줄이기, 글자 크기입니다.",
                }),
              },
              {
                id: "splash-screen",
                name: l.trans({ en: "Splash Screen", ko: "스플래시 화면" }),
                desc: l.trans({ en: "Takes the start picture away.", ko: "시작할 때 뜨는 그림을 치웁니다." }),
              },
              {
                id: "screen-orientation",
                name: l.trans({ en: "Screen Orientation", ko: "화면 방향" }),
                desc: l.trans({
                  en: "Reads and locks which way the screen turns.",
                  ko: "화면이 도는 방향을 읽고 고정합니다.",
                }),
              },
              {
                id: "keep-awake",
                name: l.trans({ en: "Keep Awake", ko: "화면 켜 두기" }),
                desc: l.trans({ en: "Keeps the screen from going dark.", ko: "화면이 꺼지지 않게 합니다." }),
              },
              {
                id: "keyboard",
                name: l.trans({ en: "Keyboard", ko: "화면 키보드" }),
                desc: l.trans({
                  en: "How high a phone's keyboard stands.",
                  ko: "휴대폰 키보드가 얼마나 올라왔는지 알려 줍니다.",
                }),
              },
              {
                id: "dialog",
                name: l.trans({ en: "Dialog", ko: "대화상자" }),
                desc: l.trans({ en: "The system's own question windows.", ko: "시스템이 그리는 질문 창입니다." }),
              },
              {
                id: "toast",
                name: l.trans({ en: "Toast", ko: "토스트" }),
                desc: l.trans({ en: "A short message that goes by itself.", ko: "잠시 떴다가 사라지는 메시지입니다." }),
              },
              {
                id: "haptics",
                name: l.trans({ en: "Haptics", ko: "햅틱" }),
                desc: l.trans({ en: "A small tap the hand feels.", ko: "손에 느껴지는 짧은 떨림입니다." }),
              },
              {
                id: "volume",
                name: l.trans({ en: "Volume", ko: "음량" }),
                desc: l.trans({ en: "Reads and sets the system's volume.", ko: "시스템 음량을 읽고 바꿉니다." }),
              },
              {
                id: "store-review",
                name: l.trans({ en: "Store Review", ko: "스토어 리뷰" }),
                desc: l.trans({ en: "Asks for a rating.", ko: "별점을 부탁합니다." }),
              },
              {
                id: "updates",
                name: l.trans({ en: "Updates", ko: "업데이트" }),
                desc: l.trans({
                  en: "New versions without the store.",
                  ko: "스토어를 거치지 않고 새 버전을 받습니다.",
                }),
              },
              {
                id: "iap",
                name: l.trans({ en: "In-App Purchase", ko: "인앱 결제" }),
                desc: l.trans({ en: "Sells through the phone's store.", ko: "휴대폰 스토어로 판매합니다." }),
              },
            ]}
          />
        </Scroll.Slide>
        <Divider />
        <Scroll.Slide id="files-and-links" title={l.trans({ en: "Files and Links", ko: "파일과 링크" })}>
          <Docs.Title>{l.trans({ en: "Files and Links", ko: "파일과 링크" })}</Docs.Title>
          <NativeTable
            href="/references/akanjs/native/files"
            items={[
              {
                id: "preferences",
                name: l.trans({ en: "Preferences", ko: "간단한 저장" }),
                desc: l.trans({ en: "Small values the app remembers.", ko: "앱이 기억하는 작은 값입니다." }),
              },
              {
                id: "secure-storage",
                name: l.trans({ en: "Secure Storage", ko: "보안 저장소" }),
                desc: l.trans({ en: "Secrets in the system's vault.", ko: "비밀 값을 시스템 보관소에 둡니다." }),
              },
              {
                id: "filesystem",
                name: l.trans({ en: "Files", ko: "파일" }),
                desc: l.trans({ en: "Files in the app's own folders.", ko: "앱 자신의 폴더에 있는 파일입니다." }),
              },
              {
                id: "sqlite",
                name: "SQLite",
                desc: l.trans({ en: "A database in a file of the app.", ko: "앱 파일 속의 데이터베이스입니다." }),
              },
              {
                id: "file-picker",
                name: l.trans({ en: "File Picker", ko: "파일 고르기" }),
                desc: l.trans({ en: "The windows to open and save a file.", ko: "파일 열기·저장 창입니다." }),
              },
              {
                id: "documents",
                name: l.trans({ en: "Documents", ko: "원본 파일" }),
                desc: l.trans({
                  en: "Saves into the person's own file.",
                  ko: "사용자의 원본 파일에 저장합니다.",
                }),
              },
              {
                id: "transfers",
                name: l.trans({ en: "Transfers", ko: "파일 전송" }),
                desc: l.trans({
                  en: "Downloads and uploads behind other apps.",
                  ko: "다른 앱을 쓰는 동안에도 이어지는 전송입니다.",
                }),
              },
              {
                id: "clipboard",
                name: l.trans({ en: "Clipboard", ko: "클립보드" }),
                desc: l.trans({ en: "Copies and reads text.", ko: "텍스트를 복사하고 읽습니다." }),
              },
              {
                id: "share",
                name: l.trans({ en: "Share", ko: "공유" }),
                desc: l.trans({
                  en: "Sends a text, a link or files to another app.",
                  ko: "텍스트, 링크, 파일을 다른 앱으로 보냅니다.",
                }),
              },
              {
                id: "incoming",
                name: l.trans({ en: "Incoming Shares", ko: "공유받기" }),
                desc: l.trans({
                  en: "Takes what other apps share, and opens files.",
                  ko: "다른 앱이 공유한 것을 받고 파일을 엽니다.",
                }),
              },
              {
                id: "print",
                name: l.trans({ en: "Print", ko: "인쇄" }),
                desc: l.trans({ en: "Prints part of a page, or a PDF.", ko: "페이지의 한 부분이나 PDF를 인쇄합니다." }),
              },
              {
                id: "opener",
                name: l.trans({ en: "Open in Another App", ko: "다른 앱으로 열기" }),
                desc: l.trans({
                  en: "Links, mail, phone numbers, settings.",
                  ko: "링크, 메일, 전화번호, 설정 화면을 엽니다.",
                }),
              },
              {
                id: "browser",
                name: l.trans({ en: "In-App Browser", ko: "인앱 브라우저" }),
                desc: l.trans({ en: "Shows a website over the app.", ko: "앱 위에 웹사이트를 띄웁니다." }),
              },
              {
                id: "auth-session",
                name: l.trans({ en: "Sign-In Session", ko: "로그인 세션" }),
                desc: l.trans({ en: "Signs in with another service.", ko: "다른 서비스로 로그인합니다." }),
              },
              {
                id: "http",
                name: "HTTP",
                desc: l.trans({
                  en: "A request the page itself may not send.",
                  ko: "페이지가 직접 보낼 수 없는 요청입니다.",
                }),
              },
            ]}
          />
        </Scroll.Slide>
        <Divider />
        <Scroll.Slide id="device-and-sensors" title={l.trans({ en: "Device and Sensors", ko: "기기와 센서" })}>
          <Docs.Title>{l.trans({ en: "Device and Sensors", ko: "기기와 센서" })}</Docs.Title>
          <NativeTable
            href="/references/akanjs/native/device"
            items={[
              {
                id: "device",
                name: l.trans({ en: "Device", ko: "기기 정보" }),
                desc: l.trans({ en: "Model, system, language, battery.", ko: "모델, 운영체제, 언어, 배터리입니다." }),
              },
              {
                id: "network",
                name: l.trans({ en: "Network", ko: "네트워크" }),
                desc: l.trans({
                  en: "Online or not, and over what.",
                  ko: "온라인인지, 무엇으로 연결됐는지 알려 줍니다.",
                }),
              },
              {
                id: "camera",
                name: l.trans({ en: "Camera", ko: "카메라" }),
                desc: l.trans({ en: "Takes photos and picks them.", ko: "사진을 찍고 고릅니다." }),
              },
              {
                id: "barcode",
                name: l.trans({ en: "Barcode", ko: "바코드" }),
                desc: l.trans({
                  en: "Apple's own reader. The `Barcode` component reads everywhere.",
                  ko: "Apple의 판독기입니다. `Barcode` 컴포넌트는 어디서나 읽습니다.",
                }),
              },
              {
                id: "geolocation",
                name: l.trans({ en: "Location", ko: "위치" }),
                desc: l.trans({ en: "Where the device is.", ko: "기기가 어디 있는지 알려 줍니다." }),
              },
              {
                id: "track",
                name: l.trans({ en: "Track", ko: "경로 기록" }),
                desc: l.trans({
                  en: "Records a way, with the screen locked too.",
                  ko: "화면이 잠겨 있어도 지나간 길을 기록합니다.",
                }),
              },
              {
                id: "places",
                name: l.trans({ en: "Places", ko: "장소 알림" }),
                desc: l.trans({
                  en: "Notices when the phone arrives or leaves.",
                  ko: "휴대폰이 오거나 떠나면 알아챕니다.",
                }),
              },
              {
                id: "contact-picker",
                name: l.trans({ en: "Contact Picker", ko: "연락처 고르기" }),
                desc: l.trans({ en: "Lets the person choose someone.", ko: "사용자가 주소록에서 고르게 합니다." }),
              },
              {
                id: "contacts",
                name: l.trans({ en: "Contacts", ko: "연락처 전체" }),
                desc: l.trans({ en: "Reads the whole address book.", ko: "주소록 전체를 읽습니다." }),
              },
              {
                id: "calendar",
                name: l.trans({ en: "Calendar", ko: "캘린더" }),
                desc: l.trans({ en: "Hands an event to the calendar.", ko: "일정을 캘린더로 넘깁니다." }),
              },
              {
                id: "biometric",
                name: l.trans({ en: "Biometrics", ko: "생체 인증" }),
                desc: l.trans({ en: "Asks for a face or a finger.", ko: "얼굴이나 지문을 묻습니다." }),
              },
              {
                id: "health",
                name: l.trans({ en: "Health Data", ko: "건강 데이터" }),
                desc: l.trans({ en: "Reads steps, sleep and more.", ko: "걸음 수, 수면 등을 읽습니다." }),
              },
              {
                id: "nfc",
                name: "NFC",
                desc: l.trans({ en: "Reads and writes tags.", ko: "태그를 읽고 씁니다." }),
              },
              {
                id: "bluetooth",
                name: l.trans({ en: "Bluetooth", ko: "블루투스" }),
                desc: l.trans({ en: "Talks to devices nearby.", ko: "가까운 기기와 통신합니다." }),
              },
              {
                id: "bluetooth-background",
                name: l.trans({ en: "Bluetooth Out of Sight", ko: "화면 밖 블루투스" }),
                desc: l.trans({ en: "Keeps a device in a pocket.", ko: "주머니에서도 기기와 연결합니다." }),
              },
              {
                id: "local-network",
                name: l.trans({ en: "Local Network", ko: "로컬 네트워크" }),
                desc: l.trans({ en: "Finds printers and servers around.", ko: "주변의 프린터와 서버를 찾습니다." }),
              },
            ]}
          />
        </Scroll.Slide>
        <Divider />
        <Scroll.Slide
          id="notifications-and-background"
          title={l.trans({ en: "Notifications and Background", ko: "알림과 백그라운드" })}
        >
          <Docs.Title>{l.trans({ en: "Notifications and Background", ko: "알림과 백그라운드" })}</Docs.Title>
          <NativeTable
            href="/references/akanjs/native/notifications"
            items={[
              {
                id: "push",
                name: l.trans({ en: "Push", ko: "푸시" }),
                desc: l.trans({ en: "Messages from your server.", ko: "서버가 보내는 메시지입니다." }),
              },
              {
                id: "local-notifications",
                name: l.trans({ en: "Local Notifications", ko: "로컬 알림" }),
                desc: l.trans({ en: "Reminders without a server.", ko: "서버 없이 뜨는 알림입니다." }),
              },
              {
                id: "badge",
                name: l.trans({ en: "Badge", ko: "아이콘 배지" }),
                desc: l.trans({ en: "The number on the app's icon.", ko: "앱 아이콘에 붙는 숫자입니다." }),
              },
              {
                id: "live-activity",
                name: l.trans({ en: "Live Activity", ko: "라이브 액티비티" }),
                desc: l.trans({
                  en: "Something going on, on the lock screen.",
                  ko: "진행 중인 일을 잠금 화면에 보여 줍니다.",
                }),
              },
              {
                id: "widget",
                name: l.trans({ en: "Widget", ko: "위젯" }),
                desc: l.trans({ en: "A tile on the home screen.", ko: "홈 화면에 놓는 조각입니다." }),
              },
              {
                id: "shortcuts",
                name: l.trans({ en: "Icon Shortcuts", ko: "아이콘 메뉴" }),
                desc: l.trans({
                  en: "The menu of a long press on the icon.",
                  ko: "아이콘을 길게 누르면 나오는 메뉴입니다.",
                }),
              },
              {
                id: "schedule",
                name: l.trans({ en: "Schedule", ko: "정기 작업" }),
                desc: l.trans({ en: "Work that runs every now and then.", ko: "가끔 한 번씩 돌아가는 일입니다." }),
              },
              {
                id: "background",
                name: l.trans({ en: "Background Page", ko: "백그라운드 페이지" }),
                desc: l.trans({ en: "Your code while the app is closed.", ko: "앱이 꺼져 있을 때 도는 코드입니다." }),
              },
              {
                id: "media-session",
                name: l.trans({ en: "Background Sound", ko: "백그라운드 소리" }),
                desc: l.trans({ en: "Sound behind a locked screen.", ko: "화면을 잠가도 소리가 이어집니다." }),
              },
              {
                id: "recording",
                name: l.trans({ en: "Background Recording", ko: "백그라운드 녹음" }),
                desc: l.trans({ en: "Recording behind a locked screen.", ko: "화면을 잠가도 녹음이 이어집니다." }),
              },
            ]}
          />
        </Scroll.Slide>
        <Divider />
        <Scroll.Slide id="desktop" title={l.trans({ en: "Desktop", ko: "데스크톱" })}>
          <Docs.Title>{l.trans({ en: "Desktop", ko: "데스크톱" })}</Docs.Title>
          <NativeTable
            href="/references/akanjs/native/desktop"
            items={[
              {
                id: "window",
                name: l.trans({ en: "Window", ko: "창" }),
                desc: l.trans({ en: "Sizes, moves and opens windows.", ko: "창의 크기와 자리를 바꾸고 새로 엽니다." }),
              },
              {
                id: "window-state",
                name: l.trans({ en: "Window State", ko: "창 자리 기억" }),
                desc: l.trans({ en: "Opens the window where it was.", ko: "창을 두었던 자리에 엽니다." }),
              },
              {
                id: "screen",
                name: l.trans({ en: "Displays", ko: "디스플레이" }),
                desc: l.trans({ en: "The displays and the mouse.", ko: "디스플레이와 마우스 위치입니다." }),
              },
              {
                id: "menu",
                name: l.trans({ en: "Menu", ko: "메뉴" }),
                desc: l.trans({ en: "The menu bar and right-click menus.", ko: "메뉴 막대와 오른쪽 클릭 메뉴입니다." }),
              },
              {
                id: "tray",
                name: l.trans({ en: "Tray Icon", ko: "트레이 아이콘" }),
                desc: l.trans({ en: "An icon beside the clock.", ko: "시계 옆에 놓는 아이콘입니다." }),
              },
              {
                id: "dock",
                name: l.trans({ en: "Dock and Taskbar", ko: "Dock과 작업 표시줄" }),
                desc: l.trans({
                  en: "A label and a progress bar on the icon.",
                  ko: "아이콘에 글자와 진행 막대를 얹습니다.",
                }),
              },
              {
                id: "global-shortcut",
                name: l.trans({ en: "Global Shortcut", ko: "전역 단축키" }),
                desc: l.trans({ en: "A key that works from any app.", ko: "다른 앱에서도 듣는 단축키입니다." }),
              },
              {
                id: "autostart",
                name: l.trans({ en: "Autostart", ko: "자동 시작" }),
                desc: l.trans({ en: "Starts the app at sign-in.", ko: "컴퓨터에 로그인하면 앱을 켭니다." }),
              },
              {
                id: "single-instance",
                name: l.trans({ en: "Single Instance", ko: "한 번만 켜기" }),
                desc: l.trans({ en: "One running app, not two.", ko: "앱이 두 번 켜지지 않습니다." }),
              },
              {
                id: "external-view",
                name: l.trans({ en: "External View", ko: "외부 화면" }),
                desc: l.trans({ en: "Another website inside the window.", ko: "창 안에 다른 웹사이트를 띄웁니다." }),
              },
            ]}
          />
        </Scroll.Slide>
        <Divider />
        <Scroll.Slide id="into-the-app" title={l.trans({ en: "Put One in Your App", ko: "앱에 넣기" })}>
          <Docs.Title>{l.trans({ en: "Put One in Your App", ko: "앱에 넣기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A browser has all it can do without a word. An app carries what `native` in `akan.config.ts` names, and each feature's page shows its line:",
                ko: "브라우저는 아무것도 적지 않아도 할 수 있는 것을 다 합니다. 앱에는 `akan.config.ts`의 `native`에 적은 것이 들어가며, 적을 줄은 기능마다 나와 있습니다:",
              })}
            </div>
          </Docs.Description>
          <Docs.OptionTable items={setupRows} />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A new feature needs a new app.</strong> It is native code, so a web deploy or an update of
                      the pages does not bring it: build the app again and send it to the store.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>새 기능에는 새 앱이 필요합니다.</strong> 네이티브 코드라서 웹 배포나 페이지 업데이트로는
                      들어가지 않습니다. 앱을 다시 빌드해 스토어에 올립니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Name only what you use.</strong> The stores ask about every permission.{" "}
                      <Link
                        href="/cheatsheet/mobile/setup#native-plugins"
                        className="font-semibold text-primary underline underline-offset-4"
                      >
                        Native plugins
                      </Link>{" "}
                      shows the config, and how to write a plugin of your own.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>쓰는 것만 적습니다.</strong> 스토어는 권한마다 이유를 묻습니다. 설정 방법과 플러그인을
                      직접 만드는 방법은{" "}
                      <Link
                        href="/cheatsheet/mobile/setup#native-plugins"
                        className="font-semibold text-primary underline underline-offset-4"
                      >
                        네이티브 플러그인
                      </Link>
                      에 있습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />
        <Scroll.Slide id="errors" title={l.trans({ en: "Errors", ko: "오류" })}>
          <Docs.Title>{l.trans({ en: "Errors", ko: "오류" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A failed call throws an error with one of these in `code`. `isAkanNativeError(error, code)` checks for it, and `error.retryable` says whether the same call may work later.",
                ko: "실패한 호출은 `code`에 다음 중 하나가 든 오류를 던집니다. `isAkanNativeError(error, code)`로 확인하고, 같은 호출이 나중에 될 수 있으면 `error.retryable`이 true입니다.",
              })}
            </div>
          </Docs.Description>
          <Docs.OptionTable items={errorRows} />
          <Docs.Description>
            <div>
              {l.trans({
                en: "Every call takes a `signal` last, so a page can give up on it. A call without arguments of its own takes `undefined` before it:",
                ko: "모든 호출은 마지막에 `signal`을 받아, 페이지가 그만둘 수 있습니다. 인자가 없는 호출에는 그 앞에 `undefined`를 넘깁니다:",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title={l.trans({ en: "Give up after ten seconds", ko: "10초 뒤에 그만두기" })}
              code={`import { nfc } from "akanjs/client/native/nfc";

const { records } = await nfc.readTag(
  { message: "Hold the phone to the tag" },
  { signal: AbortSignal.timeout(10_000) },
);`}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Permissions have four answers.</strong> `granted`, `denied`, `prompt` while nobody was
                      asked, and on Android `prompt-with-rationale` after one refusal: say why before you ask again.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>권한의 답은 네 가지입니다.</strong> `granted`, `denied`, 아직 묻지 않은 `prompt`, 그리고
                      Android에서 한 번 거절된 뒤의 `prompt-with-rationale`입니다. 마지막 경우에는 이유를 먼저 설명하고
                      다시 묻습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
