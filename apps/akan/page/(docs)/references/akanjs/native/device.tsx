import { usePage } from "@apps/akan/client";
import { DocsToc, NativeFeature } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title =
      lang === "ko" ? "네이티브 기능: 기기와 센서 | Akan.js" : "Native Features: Device and Sensors | Akan.js";
    const description =
      lang === "ko"
        ? "기기 정보, 네트워크, 카메라, 바코드, 위치, 연락처, 생체 인증, 건강 데이터, NFC, 블루투스 같은 네이티브 기능."
        : "Native features of the hardware and what is around it: network, camera, barcodes, location, contacts, biometrics, health data, NFC and Bluetooth.";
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
          id="device"
          title={l.trans({ en: "Device", ko: "기기 정보" })}
          desc={l.trans({
            en: "What the app runs on: the model, the system, the language, the battery.",
            ko: "앱이 어떤 기기에서 돌고 있는지 알려 줍니다. 모델, 운영체제, 언어, 배터리입니다.",
          })}
          calls={[
            {
              key: "getInfo()",
              type: "{ platform, model, osName, osVersion, … }",
              desc: l.trans({
                en: "Also the maker, the engine that draws the page, and whether this is a simulator.",
                ko: "제조사, 페이지를 그리는 엔진, 시뮬레이터인지도 함께 답합니다.",
              }),
            },
            {
              key: "getId()",
              type: "{ identifier }",
              desc: l.trans({
                en: "A lasting name for this app on this device. It is no hardware number.",
                ko: "이 기기의 이 앱을 가리키는, 바뀌지 않는 값입니다. 하드웨어 번호는 아닙니다.",
              }),
            },
            {
              key: "getLanguage()",
              type: "{ tag, code }",
              desc: l.trans({
                en: "The person's language, such as `ko-KR` and `ko`. In an app it is surer than `navigator.language`.",
                ko: "`ko-KR`과 `ko` 같은 사용자의 언어입니다. 앱에서는 `navigator.language`보다 정확합니다.",
              }),
            },
            {
              key: "getBattery()",
              type: "{ level, charging }",
              desc: l.trans({
                en: "`level` from 0 to 1. Both are `null` on a computer without a battery.",
                ko: "`level`은 0에서 1까지입니다. 배터리가 없는 컴퓨터에서는 둘 다 `null`입니다.",
              }),
            },
            {
              key: "useDeviceInfo()",
              desc: l.trans({
                en: "`getInfo` as a hook, `null` until it is read.",
                ko: "`getInfo`를 훅으로 받습니다. 읽기 전에는 `null`입니다.",
              }),
            },
          ]}
          code={`import { device } from "akanjs/client/native/device";

const { osName, osVersion, model } = await device.getInfo();`}
        />
        <NativeFeature
          id="network"
          title={l.trans({ en: "Network", ko: "네트워크" })}
          desc={l.trans({
            en: "Whether the device is online, and over what.",
            ko: "온라인인지, 무엇으로 연결됐는지 알려 줍니다.",
          })}
          calls={[
            {
              key: "getStatus()",
              type: "{ connected, type }",
              desc: l.trans({
                en: "`type` is `wifi`, `cellular`, `ethernet`, `none` or `unknown`.",
                ko: "`type`은 `wifi`, `cellular`, `ethernet`, `none`, `unknown` 중 하나입니다.",
              }),
            },
            {
              key: "change",
              type: "{ connected, type }",
              desc: l.trans({
                en: "It went on, off, or to another network.",
                ko: "연결되거나 끊기거나 다른 망으로 바뀌었습니다.",
              }),
            },
            {
              key: "useNetwork()",
              desc: l.trans({ en: "The same as a hook.", ko: "같은 값을 훅으로 받습니다." }),
            },
          ]}
          code={`import { useNetwork } from "akanjs/client/native/network";

const { connected, type } = useNetwork();
const isCostly = type === "cellular";`}
          notes={[
            l.trans({
              en: "`connected` says there is a way out, not that your server answers. Only Android notices a Wi-Fi that asks to sign in first.",
              ko: "`connected`는 나가는 길이 있다는 뜻이지 서버가 답한다는 뜻이 아닙니다. 먼저 로그인해야 하는 Wi-Fi를 알아채는 것은 Android뿐입니다.",
            }),
          ]}
        />
        <NativeFeature
          id="camera"
          title={l.trans({ en: "Camera", ko: "카메라" })}
          desc={l.trans({
            en: "Takes a photo or lets the person choose some. The page gets a JPEG behind a `url`. For live video, use `getUserMedia` as in a browser.",
            ko: "사진을 찍거나 고르게 합니다. 페이지는 `url`로 JPEG를 받습니다. 실시간 영상은 브라우저처럼 `getUserMedia`를 씁니다.",
          })}
          calls={[
            {
              key: "takePhoto({ source, direction, quality, maxWidth })",
              type: "{ url, mime, size, width, height }",
              desc: l.trans({
                en: 'Opens the camera. With `source: "library"` the person chooses one photo.',
                ko: '카메라를 엽니다. `source: "library"`면 사진 하나를 고르게 합니다.',
              }),
            },
            {
              key: "pickImages({ limit, maxWidth })",
              type: "{ photos }",
              desc: l.trans({
                en: "Several photos from the library, up to 20. Phones ask for no permission.",
                ko: "사진첩에서 여러 장을 고릅니다. 20장까지이고 휴대폰은 권한을 묻지 않습니다.",
              }),
            },
            {
              key: "saveToGallery({ url })",
              desc: l.trans({
                en: "Puts a photo into the library, or a desktop's Pictures folder.",
                ko: "사진을 사진첩에, 데스크톱에서는 사진 폴더에 넣습니다.",
              }),
            },
            {
              key: "checkPermission()",
              type: "{ camera }",
              desc: l.trans({
                en: "`granted`, `denied`, or `prompt` while nobody was asked.",
                ko: "`granted`, `denied`, 아직 묻지 않았으면 `prompt`입니다.",
              }),
            },
            {
              key: "requestPermission()",
              type: "{ camera }",
              desc: l.trans({ en: "Asks, if it was not asked yet.", ko: "아직 묻지 않았다면 묻습니다." }),
            },
            {
              key: "takeRestored({ restoreKey })",
              type: "{ photos }",
              desc: l.trans({
                en: "A photo from a call with that `restoreKey`, after Android ended the app behind the camera.",
                ko: "카메라가 열린 동안 Android가 앱을 끝냈다면, 같은 `restoreKey`로 찍은 사진을 돌려받습니다.",
              }),
            },
            {
              key: "useCamera({ restoreKey })",
              type: "{ photo, takePhoto, pending, error }",
              desc: l.trans({
                en: "For a photo button. It takes the restored photo by itself.",
                ko: "사진 버튼에 쓰는 훅입니다. 돌려받을 사진도 알아서 챙깁니다.",
              }),
            },
          ]}
          code={`import { camera } from "akanjs/client/native/camera";

const photo = await camera.takePhoto({ maxWidth: 1600 });
const content = await (await fetch(photo.url)).blob();`}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>Closing the camera throws `CANCELLED`.</strong> Catch it, or use the hook, which leaves
                  `photo` as it was.
                </span>
              ),
              ko: (
                <span>
                  <strong>카메라를 닫으면 `CANCELLED` 오류가 납니다.</strong> 잡아서 처리하거나, `photo`를 그대로 두는
                  훅을 씁니다.
                </span>
              ),
            }),
            l.trans({
              en: "A phone short of memory may end the app while the camera is open. Give the call a `restoreKey`, and the photo is not lost.",
              ko: "메모리가 모자란 휴대폰은 카메라가 열린 동안 앱을 끝낼 수 있습니다. `restoreKey`를 넘기면 사진을 잃지 않습니다.",
            }),
          ]}
        />
        <NativeFeature
          id="barcode"
          title={l.trans({ en: "Barcode", ko: "바코드" })}
          desc={l.trans({
            en: "Apple's own reader for barcodes and QR codes. The `Barcode` component uses it where it is there and reads by itself everywhere else, so a page rarely calls this.",
            ko: "Apple이 만든 바코드·QR 코드 판독기입니다. `Barcode` 컴포넌트가 되는 곳에서는 이것을, 다른 곳에서는 자기 판독기를 쓰므로 직접 부를 일은 드뭅니다.",
          })}
          task={{
            href: "/references/ui/forms#Scanner",
            label: l.trans({ en: "The Barcode component", ko: "Barcode 컴포넌트" }),
          }}
          calls={[
            {
              key: "read({ picture, formats })",
              type: "{ codes }",
              desc: l.trans({
                en: "Every code in a picture, given as base64. It asks for no permission.",
                ko: "base64로 넘긴 사진 속의 코드를 모두 읽습니다. 권한을 묻지 않습니다.",
              }),
            },
            {
              key: "scan({ formats })",
              type: "{ code }",
              desc: l.trans({
                en: "Opens the system's scan screen. `code` is `null` when the person closed it.",
                ko: "시스템의 스캔 화면을 엽니다. 사용자가 닫으면 `code`가 `null`입니다.",
              }),
            },
          ]}
          code={`import { barcode } from "akanjs/client/native/barcode";

if (barcode.isSupported("scan")) {
  const { code } = await barcode.scan({ formats: ["qr_code"] });
  if (code) setTicket(code.value);
}`}
          notes={[
            l.trans({
              en: "What a code says is a stranger's text: check an address before you open it. `scan` needs an iPhone from 2018 or later.",
              ko: "코드의 내용은 모르는 사람이 쓴 글입니다. 주소라면 열기 전에 확인합니다. `scan`은 2018년 이후의 iPhone에서 됩니다.",
            }),
          ]}
        />
        <NativeFeature
          id="geolocation"
          title={l.trans({ en: "Location", ko: "위치" })}
          desc={l.trans({
            en: "Where the device is, once or as it moves.",
            ko: "기기가 지금 어디에 있는지, 어디로 움직이는지 알려 줍니다.",
          })}
          calls={[
            {
              key: "getCurrentPosition({ enableHighAccuracy, timeout, maximumAge })",
              type: "Position",
              desc: l.trans({
                en: "One position, with `latitude`, `longitude` and `accuracy` in meters. It asks for permission first.",
                ko: "위치 하나를 답합니다. `latitude`, `longitude`, 미터 단위 `accuracy`가 있습니다. 권한은 알아서 묻습니다.",
              }),
            },
            {
              key: "watchPosition(onPosition, { enableHighAccuracy, onError })",
              type: "() => stop",
              desc: l.trans({
                en: "Every new position until you stop it.",
                ko: "멈출 때까지 새 위치를 계속 알려 줍니다.",
              }),
            },
            {
              key: "useGeolocation({ enableHighAccuracy })",
              type: "{ position, error }",
              desc: l.trans({
                en: "The same while a component is there.",
                ko: "컴포넌트가 있는 동안 위치를 따라갑니다.",
              }),
            },
            {
              key: "checkPermission()",
              type: "{ location, precise }",
              desc: l.trans({
                en: "`precise` is false when the person allows only a rough place.",
                ko: "사용자가 대략적인 위치만 허락했으면 `precise`가 false입니다.",
              }),
            },
            {
              key: "requestPermission()",
              type: "{ location, precise }",
              desc: l.trans({ en: "Asks, if it was not asked yet.", ko: "아직 묻지 않았다면 묻습니다." }),
            },
            {
              key: "position",
              type: "Position",
              desc: l.trans({
                en: "A new position, about 100 meters exact and easy on the battery.",
                ko: "새 위치입니다. 100미터쯤의 정확도로 배터리를 아낍니다.",
              }),
            },
            {
              key: "highAccuracyPosition",
              type: "Position",
              desc: l.trans({ en: "The same with GPS.", ko: "GPS로 잰 새 위치입니다." }),
            },
            {
              key: "error",
              type: "{ code, message }",
              desc: l.trans({ en: "Following the position failed.", ko: "위치를 따라가지 못했습니다." }),
            },
          ]}
          code={`import { geolocation } from "akanjs/client/native/geolocation";

const { latitude, longitude } = await geolocation.getCurrentPosition({
  enableHighAccuracy: true,
});`}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>Phones stop the updates when the app leaves the screen.</strong> For a run or a delivery use
                  Track, for arriving at a place use Places.
                </span>
              ),
              ko: (
                <span>
                  <strong>휴대폰은 앱이 화면을 떠나면 위치를 멈춥니다.</strong> 달리기나 배달에는 경로 기록을, 도착을 알
                  때는 장소 알림을 씁니다.
                </span>
              ),
            }),
          ]}
        />
        <NativeFeature
          id="track"
          title={l.trans({ en: "Track", ko: "경로 기록" })}
          desc={l.trans({
            en: 'Records where the phone goes, with the screen locked too. It needs `permissions: ["location"]` as well.',
            ko: '화면이 잠겨 있어도 휴대폰이 지나간 길을 기록합니다. `permissions: ["location"]`도 함께 적습니다.',
          })}
          task={{
            href: "/cheatsheet/mobile/background#background-track",
            label: l.trans({ en: "Record a route", ko: "경로 기록하기" }),
          }}
          calls={[
            {
              key: "start({ title, distance, append })",
              desc: l.trans({
                en: "Begins. Android shows `title` in a notification while it records.",
                ko: "시작합니다. 기록하는 동안 Android는 `title`을 알림으로 보여 줍니다.",
              }),
            },
            { key: "stop()", desc: l.trans({ en: "Ends the track.", ko: "기록을 끝냅니다." }) },
            {
              key: "getState()",
              type: "{ recording, since, count }",
              desc: l.trans({
                en: "Whether it records, and how many points it has.",
                ko: "기록 중인지, 점이 몇 개인지 답합니다.",
              }),
            },
            {
              key: "points({ after, limit })",
              type: "{ points }",
              desc: l.trans({
                en: "The recorded points, 5,000 at a time.",
                ko: "기록된 점입니다. 한 번에 5,000개까지입니다.",
              }),
            },
            {
              key: "point",
              type: "TrackPoint",
              desc: l.trans({
                en: "A new one, for a page that draws the way.",
                ko: "새 점입니다. 길을 그리는 페이지가 씁니다.",
              }),
            },
          ]}
        />
        <NativeFeature
          id="places"
          title={l.trans({ en: "Places", ko: "장소 알림" })}
          desc={l.trans({
            en: 'Tells when the phone comes to a place or leaves it, also while the app is closed. It needs `permissions: ["location"]` as well.',
            ko: '앱이 꺼져 있어도 휴대폰이 어떤 장소에 오거나 떠나면 알려 줍니다. `permissions: ["location"]`도 함께 적습니다.',
          })}
          task={{
            href: "/cheatsheet/mobile/background#background-places",
            label: l.trans({ en: "Notice an arrival", ko: "도착을 알아채기" }),
          }}
          calls={[
            {
              key: "set({ places })",
              desc: l.trans({
                en: "Watches these and no others: 20 at most, each 100 meters wide or more.",
                ko: "이 장소들만 지켜봅니다. 20곳까지, 반지름은 100미터 이상입니다.",
              }),
            },
            {
              key: "list()",
              type: "{ places }",
              desc: l.trans({ en: "What is being watched.", ko: "지켜보고 있는 장소입니다." }),
            },
            {
              key: "checkPermission()",
              type: "{ location, precise, always }",
              desc: l.trans({ en: "`always` is the one it needs.", ko: "필요한 것은 `always`입니다." }),
            },
            {
              key: "requestPermission()",
              type: "{ location, precise, always }",
              desc: l.trans({
                en: "Asks the next of two questions: first `location`, then `always`.",
                ko: "두 질문 중 다음 것을 묻습니다. `location`이 먼저, 그다음이 `always`입니다.",
              }),
            },
            {
              key: "place",
              type: "{ id, event, at }",
              desc: l.trans({
                en: "`enter` or `leave`, for a page on the screen. A closed app hears it in `background.ts`.",
                ko: "화면에 있는 페이지가 듣는 `enter`나 `leave`입니다. 꺼진 앱은 `background.ts`에서 받습니다.",
              }),
            },
          ]}
        />
        <NativeFeature
          id="contact-picker"
          title={l.trans({ en: "Contact Picker", ko: "연락처 고르기" })}
          desc={l.trans({
            en: "The person chooses someone from the address book, or saves a new one. No permission is asked.",
            ko: "사용자가 주소록에서 누군가를 고르거나 새로 저장합니다. 권한을 묻지 않습니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/contacts#pick-a-contact",
            label: l.trans({ en: "Pick a contact", ko: "연락처 고르기" }),
          }}
          calls={[
            {
              key: "pickContacts({ fields, multiple })",
              type: "{ contacts }",
              desc: l.trans({
                en: "`fields` says what you need: `name`, `phones`, `emails`.",
                ko: "`fields`에 필요한 것(`name`, `phones`, `emails`)을 적습니다.",
              }),
            },
            {
              key: "addContact({ name, phones, emails })",
              type: "{ result }",
              desc: l.trans({
                en: "Opens a filled-in form the person saves.",
                ko: "내용을 채운 양식을 열고, 저장은 사용자가 합니다.",
              }),
            },
          ]}
        />
        <NativeFeature
          id="contacts"
          title={l.trans({ en: "Contacts", ko: "연락처 전체" })}
          desc={l.trans({
            en: "Reads the whole address book, for an app that is about it: a dialer, a backup. To choose one person, use the Contact Picker.",
            ko: "주소록 전체를 읽습니다. 전화 앱이나 백업 앱처럼 주소록이 목적인 앱에만 씁니다. 한 사람을 고를 때는 연락처 고르기를 씁니다.",
          })}
          calls={[
            {
              key: "getContacts({ projection })",
              type: "{ contacts }",
              desc: l.trans({
                en: "Everybody, with names and phones. `projection: { emails: true }` adds the mail addresses.",
                ko: "모든 사람의 이름과 전화번호입니다. `projection: { emails: true }`면 메일 주소도 옵니다.",
              }),
            },
            {
              key: "checkPermission()",
              type: "{ contacts }",
              desc: l.trans({
                en: "`granted` on an iPhone may cover only the people the person shared.",
                ko: "iPhone에서는 사용자가 고른 사람만 볼 수 있어도 `granted`입니다.",
              }),
            },
            {
              key: "requestPermission()",
              type: "{ contacts }",
              desc: l.trans({ en: "Asks, if it was not asked yet.", ko: "아직 묻지 않았다면 묻습니다." }),
            },
          ]}
          code={`import { contacts } from "akanjs/client/native/contacts";

const { contacts: people } = await contacts.getContacts();`}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>Google Play asks why.</strong> It turns down an app that reads all contacts where choosing one
                  would do.
                </span>
              ),
              ko: (
                <span>
                  <strong>Google Play는 이유를 묻습니다.</strong> 한 명만 고르면 될 일에 전체를 읽는 앱은 통과시키지
                  않습니다.
                </span>
              ),
            }),
          ]}
        />
        <NativeFeature
          id="calendar"
          title={l.trans({ en: "Calendar", ko: "캘린더" })}
          desc={l.trans({
            en: "Hands an event to the person's calendar, where they save it. The app reads nothing and asks for no permission.",
            ko: "일정을 사용자의 캘린더로 넘기고, 저장은 사용자가 합니다. 앱은 아무것도 읽지 않고 권한도 묻지 않습니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/contacts#add-an-event",
            label: l.trans({ en: "Add an event", ko: "일정 추가하기" }),
          }}
          calls={[
            {
              key: "addEvent({ title, start, end, location, notes })",
              type: "{ result }",
              desc: l.trans({
                en: "Only an iPhone tells `saved` or `cancelled`. Everywhere else it is `unknown`.",
                ko: "`saved`나 `cancelled`를 알려 주는 것은 iPhone뿐입니다. 다른 곳에서는 `unknown`입니다.",
              }),
            },
          ]}
        />
        <NativeFeature
          id="biometric"
          title={l.trans({ en: "Biometrics", ko: "생체 인증" })}
          desc={l.trans({
            en: "Asks for a face, a finger or the device's passcode, to be sure the owner holds the device.",
            ko: "얼굴이나 지문, 기기 암호를 물어 기기를 든 사람이 주인인지 확인합니다.",
          })}
          calls={[
            {
              key: "isAvailable()",
              type: "{ available, type, reason, deviceCredential }",
              desc: l.trans({
                en: "Whether a face or a finger can be asked now, and if not, why.",
                ko: "지금 얼굴이나 지문을 물을 수 있는지, 없다면 이유를 답합니다.",
              }),
            },
            {
              key: "authenticate({ reason, title, allowDeviceCredential })",
              desc: l.trans({
                en: "Shows the question and ends when the person passed. `allowDeviceCredential` takes the passcode too.",
                ko: "확인 창을 띄우고, 통과하면 끝납니다. `allowDeviceCredential`이면 기기 암호도 받습니다.",
              }),
            },
            {
              key: "useBiometricStatus()",
              desc: l.trans({
                en: "`isAvailable` as a hook, `null` until it is read.",
                ko: "`isAvailable`을 훅으로 받습니다. 읽기 전에는 `null`입니다.",
              }),
            },
          ]}
          code={`import { biometric } from "akanjs/client/native/biometric";

await biometric.authenticate({
  reason: "Open your diary",
  allowDeviceCredential: true,
});
openDiary();`}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>It is no sign-in.</strong> The answer stays on the device, and your server cannot check it.
                  For a secret that only the owner may read, use `setLocked` of Secure Storage.
                </span>
              ),
              ko: (
                <span>
                  <strong>로그인을 대신하지 못합니다.</strong> 답은 기기 안에만 있고 서버는 확인할 수 없습니다. 주인만
                  읽어야 하는 값은 보안 저장소의 `setLocked`로 둡니다.
                </span>
              ),
            }),
            l.trans({
              en: "A person who closes the question ends the call with `CANCELLED`. `PERMISSION_DENIED` means nothing is enrolled, or too many tries failed.",
              ko: "사용자가 창을 닫으면 `CANCELLED`로 끝납니다. `PERMISSION_DENIED`면 등록된 것이 없거나 너무 많이 틀린 것입니다.",
            }),
          ]}
        />
        <NativeFeature
          id="health"
          title={l.trans({ en: "Health Data", ko: "건강 데이터" })}
          desc={l.trans({
            en: "Steps, heart rate, weight, sleep and workouts, from Health on an iPhone and Health Connect on Android.",
            ko: "걸음 수, 심박수, 체중, 수면, 운동을 iPhone의 건강 앱과 Android의 Health Connect에서 가져옵니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/health",
            label: l.trans({ en: "Read and write health data", ko: "건강 데이터 읽고 쓰기" }),
          }}
          calls={[
            {
              key: "requestAccess()",
              desc: l.trans({
                en: "Asks for the types in the app's config. It never says what the person refused.",
                ko: "앱 설정에 적은 종류를 묻습니다. 무엇을 거절했는지는 알려 주지 않습니다.",
              }),
            },
            {
              key: "readDaily({ type, from, to })",
              type: "{ days }",
              desc: l.trans({
                en: "A number for each day, for `steps`, `heartRate` or `weight`. A day without data is left out.",
                ko: "`steps`, `heartRate`, `weight`의 하루치 값입니다. 데이터가 없는 날은 빠집니다.",
              }),
            },
            {
              key: "readSamples({ type, from, to, limit })",
              type: "{ samples, more }",
              desc: l.trans({
                en: "The records one by one, the newest first, each with the app or device it came from.",
                ko: "기록을 최신순으로 하나씩 가져옵니다. 기록마다 출처가 있습니다.",
              }),
            },
            {
              key: "writeSamples({ type, samples })",
              desc: l.trans({
                en: "Adds `weight` or `workouts`. The same `key` replaces what your app wrote before.",
                ko: "`weight`나 `workouts`를 씁니다. 같은 `key`로 쓰면 앱이 전에 쓴 기록을 바꿉니다.",
              }),
            },
          ]}
          notes={[
            l.trans({
              en: "A preview: no real phone has tried it yet.",
              ko: "미리 보기입니다. 아직 실제 폰으로는 확인하지 못했습니다.",
            }),
          ]}
        />
        <NativeFeature
          id="nfc"
          title="NFC"
          desc={l.trans({
            en: "Reads and writes the small tags a phone is held to: a sticker, a card, a shelf label.",
            ko: "휴대폰을 갖다 대는 작은 태그를 읽고 씁니다. 스티커, 카드, 선반 라벨 같은 것입니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/nfc",
            label: l.trans({ en: "Read and write tags", ko: "태그 읽고 쓰기" }),
          }}
          calls={[
            {
              key: "getState()",
              type: "{ state }",
              desc: l.trans({
                en: "`on`, `off` in Android's settings, or `unsupported`, as on every iPad.",
                ko: "`on`, Android 설정에서 끈 `off`, 또는 `unsupported`입니다. iPad는 모두 `unsupported`입니다.",
              }),
            },
            {
              key: "readTag({ message })",
              type: "{ records }",
              desc: l.trans({ en: "Waits for one tag and reads it.", ko: "태그 하나를 기다렸다가 읽습니다." }),
            },
            {
              key: "writeTag({ message, records })",
              desc: l.trans({
                en: "Waits for one tag and replaces all it holds.",
                ko: "태그 하나를 기다렸다가 내용을 통째로 바꿉니다.",
              }),
            },
          ]}
        />
        <NativeFeature
          id="bluetooth"
          title={l.trans({ en: "Bluetooth", ko: "블루투스" })}
          desc={l.trans({
            en: "Talks to a Bluetooth Low Energy device nearby: a scale, a sensor, a lock.",
            ko: "가까이 있는 저전력 블루투스 기기와 통신합니다. 체중계, 센서, 도어록 같은 것입니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/bluetooth",
            label: l.trans({ en: "Talk to a Bluetooth device", ko: "블루투스 기기와 통신하기" }),
          }}
          calls={[
            {
              key: "scanDevices({ services }, onDevices)",
              type: "() => stop",
              desc: l.trans({
                en: "The devices nearby, until you stop it. A browser cannot: use `pickDevice` there.",
                ko: "멈출 때까지 가까운 기기를 알려 줍니다. 브라우저에서는 대신 `pickDevice`를 씁니다.",
              }),
            },
            {
              key: "pickDevice({ services })",
              type: "BluetoothDevice | null",
              desc: l.trans({
                en: "The browser's own list, from a click.",
                ko: "클릭했을 때 여는 브라우저의 기기 목록입니다.",
              }),
            },
            {
              key: "connectDevice(id, { reconnect, bond })",
              type: "BluetoothConnection",
              desc: l.trans({
                en: "Connects. The answer has `read`, `write`, `subscribe`, `onState` and `disconnect`.",
                ko: "연결합니다. 답으로 온 연결에 `read`, `write`, `subscribe`, `onState`, `disconnect`가 있습니다.",
              }),
            },
            {
              key: "getState()",
              type: "{ state }",
              desc: l.trans({
                en: "`on`, `off`, `prompt`, `denied` or `unsupported`.",
                ko: "`on`, `off`, `prompt`, `denied`, `unsupported` 중 하나입니다.",
              }),
            },
            {
              key: "state",
              type: "{ state }",
              desc: l.trans({ en: "Bluetooth was switched on or off.", ko: "블루투스가 켜지거나 꺼졌습니다." }),
            },
          ]}
          notes={[
            l.trans({
              en: "A preview on every system: no real phone or computer has tried it with a device yet.",
              ko: "모든 시스템에서 미리 보기입니다. 아직 실제 폰이나 컴퓨터로 기기와 통신해 보지 못했습니다.",
            }),
          ]}
        />
        <NativeFeature
          id="bluetooth-background"
          title={l.trans({ en: "Bluetooth Out of Sight", ko: "화면 밖 블루투스" })}
          desc={l.trans({
            en: 'Stays connected to a device while the phone is in a pocket, and hears it with the app closed. It needs `permissions: ["bluetooth"]` as well.',
            ko: '휴대폰이 주머니에 있거나 앱이 꺼져 있어도 기기와 연결하고 값을 받습니다. `permissions: ["bluetooth"]`도 함께 적습니다.',
          })}
          task={{
            href: "/cheatsheet/mobile/bluetooth#keep-a-device",
            label: l.trans({ en: "Keep a device out of sight", ko: "화면 밖에서 기기 지켜 두기" }),
          }}
          calls={[
            {
              key: "keepDevice(id, { title, subscribe })",
              desc: l.trans({
                en: "Connects each time the device comes near. Android shows `title` in a notification.",
                ko: "기기가 가까이 올 때마다 연결합니다. Android는 `title`을 알림으로 보여 줍니다.",
              }),
            },
            {
              key: "releaseDevice(id)",
              desc: l.trans({
                en: "Lets go of it. Values nobody had yet still arrive.",
                ko: "기기를 놓습니다. 아직 아무도 받지 못한 값은 마저 옵니다.",
              }),
            },
            {
              key: "keptDevices()",
              type: "KeptDevice[]",
              desc: l.trans({
                en: "What is kept, and whether each is connected now.",
                ko: "지켜 둔 기기와 지금 연결되어 있는지를 알려 줍니다.",
              }),
            },
            {
              key: "onKeptDevice(heard)",
              type: "() => stop",
              desc: l.trans({
                en: "What waited, then each value, while a page is on the screen.",
                ko: "화면에 페이지가 있는 동안 기다리던 값부터 차례로 받습니다.",
              }),
            },
          ]}
          notes={[
            l.trans({
              en: "Without a page on the screen the `device` handler of `background.ts` gets the values.",
              ko: "화면에 페이지가 없으면 `background.ts`의 `device` 핸들러가 값을 받습니다.",
            }),
            l.trans({
              en: "A preview: no real phone has tried it with a device yet.",
              ko: "미리 보기입니다. 아직 실제 폰으로 기기와 통신해 보지 못했습니다.",
            }),
          ]}
        />
        <NativeFeature
          id="local-network"
          title={l.trans({ en: "Local Network", ko: "로컬 네트워크" })}
          desc={l.trans({
            en: "Finds printers, screens and servers on the same network, and asks for the right to reach them.",
            ko: "같은 네트워크에 있는 프린터, 화면, 서버를 찾고, 접근해도 되는지 묻습니다.",
          })}
          task={{
            href: "/cheatsheet/mobile/local-network",
            label: l.trans({ en: "Find a device on the network", ko: "네트워크에서 기기 찾기" }),
          }}
          calls={[
            {
              key: "discoverServices(type, onServices, { onError })",
              type: "() => stop",
              desc: l.trans({
                en: "The devices that announce a type, such as `_ipp._tcp`, until you stop it.",
                ko: "`_ipp._tcp` 같은 종류를 알리는 기기를 멈출 때까지 알려 줍니다.",
              }),
            },
            {
              key: "pickService({ type })",
              type: "LocalService | null",
              desc: l.trans({
                en: "Android's own list. The chosen device needs no permission.",
                ko: "Android가 보여 주는 목록입니다. 고른 기기에는 권한이 필요 없습니다.",
              }),
            },
            {
              key: "checkPermission()",
              type: "{ access }",
              desc: l.trans({
                en: "`unknown` where the system asks by itself and tells no app the answer.",
                ko: "시스템이 직접 묻고 답을 알려 주지 않는 곳에서는 `unknown`입니다.",
              }),
            },
            {
              key: "requestPermission()",
              type: "{ access }",
              desc: l.trans({ en: "Asks on Android 17 and newer.", ko: "Android 17부터 묻습니다." }),
            },
          ]}
          notes={[
            l.trans({
              en: (
                <span>
                  <strong>Name the types you look for.</strong> List them in `native.localNetwork.services`, such as
                  `_ipp._tcp`: any other type answers `NOT_ALLOWED`.
                </span>
              ),
              ko: (
                <span>
                  <strong>찾을 종류를 적어 둡니다.</strong> `native.localNetwork.services`에 `_ipp._tcp`처럼 적습니다.
                  적지 않은 종류는 `NOT_ALLOWED`로 끝납니다.
                </span>
              ),
            }),
            l.trans({
              en: "On Android 17 `discoverServices` and `requestPermission` need `access: true` beside it.",
              ko: "Android 17에서 `discoverServices`와 `requestPermission`을 쓰려면 `access: true`도 적습니다.",
            }),
          ]}
        />
        <DocsToc />
      </Scroll>
    );
  });
