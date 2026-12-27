import { usePage } from "@apps/akan/client";
import { Code, Docs, DocsToc, ExternalLink, NativeMore } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";
import { Link } from "akanjs/ui";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "Native: 블루투스 장치 | Akan.js" : "Native: Bluetooth Devices | Akan.js";
    const description =
      lang === "ko"
        ? "심박계나 센서 같은 Bluetooth LE 장치를 찾아 연결하고, 값을 주고받고, 화면 밖에서도 계속 받는 방법."
        : "Find a Bluetooth LE device such as a heart-rate strap or a sensor, connect to it, read and write its values, and keep it while the app is out of sight.";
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

    const systemRows = [
      {
        system: "iOS, macOS",
        find: "`scanDevices`",
        asks: l.trans({ en: "For Bluetooth, once", ko: "블루투스 권한을 한 번 묻습니다" }),
      },
      {
        system: l.trans({ en: "Android 12 and later", ko: "Android 12 이상" }),
        find: "`scanDevices`",
        asks: l.trans({ en: 'For "Nearby devices"', ko: '"주변 기기" 권한을 묻습니다' }),
      },
      {
        system: "Android 10, 11",
        find: "`scanDevices`",
        asks: l.trans({
          en: "For the precise location, which must also be turned on",
          ko: "정확한 위치 권한을 묻습니다. 위치 기능도 켜져 있어야 합니다",
        }),
      },
      {
        system: "Chrome, Edge",
        find: "`pickDevice`",
        asks: l.trans({
          en: "The browser shows its own list, after a click",
          ko: "클릭하면 브라우저가 자기 목록을 보여 줍니다",
        }),
      },
      {
        system: "Linux",
        find: "`scanDevices`",
        asks: l.trans({
          en: "Nothing. It needs BlueZ, which most desktops have",
          ko: "묻지 않습니다. 대부분의 데스크톱에 있는 BlueZ가 필요합니다",
        }),
      },
      {
        system: "Windows",
        find: "`scanDevices`",
        asks: l.trans({ en: "Nothing", ko: "묻지 않습니다" }),
      },
      {
        system: "Safari, Firefox",
        find: l.trans({ en: "None yet", ko: "아직 없음" }),
        asks: "—",
      },
    ];

    const notes = [
      {
        lead: l.trans({
          en: "`bluetooth.getState()` asks nobody.",
          ko: "`bluetooth.getState()`는 아무것도 묻지 않습니다.",
        }),
        text: l.trans({
          en: "It says `on`, `off`, `prompt`, `denied` or `unsupported`, so a page can explain itself before the first scan asks.",
          ko: "`on`, `off`, `prompt`, `denied`, `unsupported` 중 하나를 줍니다. 처음 찾기 전에 권한이 왜 필요한지 먼저 설명할 수 있습니다.",
        }),
      },
      {
        lead: l.trans({ en: "Values are bytes.", ko: "값은 바이트입니다." }),
        text: l.trans({
          en: "`read` and `subscribe` give a `DataView`; the device's manual says what its bytes mean. Every value arrives, in order.",
          ko: "`read`와 `subscribe`는 `DataView`를 줍니다. 바이트의 뜻은 장치의 설명서에 있습니다. 값은 빠짐없이 차례대로 옵니다.",
        }),
      },
      {
        lead: l.trans({
          en: "`reconnect: true` brings a lost device back.",
          ko: "`reconnect: true`면 끊긴 장치에 다시 연결합니다.",
        }),
        text: l.trans({
          en: "`onState` says `reconnecting`, then `connected` once the subscriptions are set again. Without it the connection ends as `disconnected`. The same goes for Bluetooth switched off, and for a computer that slept.",
          ko: "`onState`가 `reconnecting`을 알리고, 구독까지 되살린 뒤 `connected`를 알립니다. 없으면 `disconnected`로 끝납니다. 블루투스를 껐다 켜거나 컴퓨터가 잠들었다 깨어나도 같습니다.",
        }),
      },
      {
        lead: l.trans({
          en: "`write` takes any length and splits it for you.",
          ko: "`write`는 길이에 상관없이 받아 나누어 보냅니다.",
        }),
        text: l.trans({
          en: "For a progress bar, write 16 KB at a time. `{ response: false }` is faster, if the device takes it, and nobody confirms the bytes.",
          ko: "진행률을 보이려면 16 KB씩 나누어 부르세요. 장치가 지원하면 `{ response: false }`가 더 빠르지만, 도착을 확인해 주지 않습니다.",
        }),
      },
      {
        lead: l.trans({
          en: "`bond: true` pairs the device on Android, Windows and Linux.",
          ko: "`bond: true`면 Android, Windows, Linux에서 장치를 페어링합니다.",
        }),
        text: l.trans({
          en: "On Windows the question is in English only. iOS and macOS ask by themselves when the app reads a protected value.",
          ko: "Windows에서는 질문이 영어로만 나옵니다. iOS와 macOS는 앱이 보호된 값을 읽을 때 스스로 묻습니다.",
        }),
      },
      {
        lead: l.trans({
          en: "Keep `device.id` on this phone or computer only.",
          ko: "`device.id`는 이 폰이나 컴퓨터에만 저장하세요.",
        }),
        text: l.trans({
          en: "Another one can have another id for the same device. For your server, read a serial number from the device.",
          ko: "같은 장치라도 폰과 컴퓨터마다 id가 다를 수 있습니다. 서버에는 장치에서 읽은 일련번호를 보내세요.",
        }),
      },
      {
        lead: l.trans({
          en: "A page that leaves or reloads closes its connections.",
          ko: "페이지를 떠나거나 새로고침하면 연결이 닫힙니다.",
        }),
        text: l.trans({
          en: "On a computer each window has its own, and leaves the others theirs. Out of sight, iOS stops the app within seconds, and values with it, unless the device is kept as below.",
          ko: "컴퓨터에서는 창마다 자기 연결이 있고, 닫혀도 다른 창의 연결은 그대로입니다. 앱이 화면에서 사라지면 iOS는 몇 초 안에 앱을 멈추고, 값도 오지 않습니다. 계속 받으려면 아래처럼 장치를 지켜 둡니다.",
        }),
      },
    ];

    const keptNotes = [
      {
        lead: l.trans({ en: "Nothing comes twice.", ko: "같은 값이 두 번 오지 않습니다." }),
        text: l.trans({
          en: "A page on the screen that listens gets each value at once, and what waited first. Otherwise the `device` handler gets them, at most about once a minute and 500 at a time. What it fails to send comes again. The last of a stream may wait until the device sends again or the app opens.",
          ko: "화면에서 듣는 페이지가 있으면 기다리던 값부터 바로 받습니다. 없으면 `device` 핸들러가 많아야 1분에 한 번쯤, 한 번에 500개까지 받습니다. 보내지 못한 값은 다시 옵니다. 이어지던 값의 마지막은 장치가 다시 보내거나 앱을 열 때까지 기다릴 수 있습니다.",
        }),
      },
      {
        lead: l.trans({ en: "1 MB waits for each device.", ko: "장치마다 1 MB까지 기다립니다." }),
        text: l.trans({
          en: "Beyond that the oldest go, and `lost` says how many. `at` is when a value reached the phone.",
          ko: "넘으면 오래된 값부터 지우고, 몇 개인지 `lost`로 알립니다. `at`은 값이 폰에 닿은 시각입니다.",
        }),
      },
      {
        lead: l.trans({ en: "`keptDevices()` lists them,", ko: "`keptDevices()`가 지켜 둔 장치를 알려 줍니다." }),
        text: l.trans({
          en: 'with `connected` for each. A browser and the desktops keep none: ask `bluetoothBackground.isSupported("keep")` before you show the button.',
          ko: '장치마다 `connected`가 있습니다. 브라우저와 데스크톱은 장치를 지켜 두지 못하니, 버튼을 보이기 전에 `bluetoothBackground.isSupported("keep")`로 확인하세요.',
        }),
      },
      {
        lead: l.trans({
          en: "iOS starts the app again for the device,",
          ko: "iOS는 장치 때문에 앱을 다시 켭니다.",
        }),
        text: l.trans({
          en: "also after it ended the app or the phone restarted. Not after the user swiped the app away or switched Bluetooth off and on: then it goes on once they open the app.",
          ko: "시스템이 앱을 끝냈거나 폰이 재시작한 뒤에도 그렇습니다. 사용자가 앱을 밀어서 끄거나 블루투스를 껐다 켠 뒤에는 앱을 열어야 이어집니다.",
        }),
      },
      {
        lead: l.trans({
          en: "Android shows your `title` in a notification,",
          ko: "Android는 `title`을 알림으로 보여 줍니다.",
        }),
        text: l.trans({
          en: "and goes on after a swipe, a restart and an update. Connect once with `bond: true` before: Android finds a device it has not paired with no more after a restart.",
          ko: "앱을 밀어서 끄거나, 재시작하거나, 업데이트한 뒤에도 이어집니다. 먼저 `bond: true`로 한 번 연결하세요. 페어링하지 않은 장치는 재시작한 뒤에 다시 찾지 못합니다.",
        }),
      },
      {
        lead: l.trans({ en: "A sign-out lets go of the device", ko: "로그아웃하면 장치를 놓고" }),
        text: l.trans({
          en: "and deletes what waited. Ask `background.left()` before, and keep the device again after a sign-in.",
          ko: "기다리던 값을 지웁니다. 그 전에 `background.left()`로 확인하고, 로그인한 뒤에 다시 지켜 둡니다.",
        }),
      },
      {
        lead: l.trans({ en: "Both stores ask about it.", ko: "두 스토어 모두 이유를 묻습니다." }),
        text: l.trans({
          en: "Apple wants to read in the review notes which device it is and what comes from it, with a video if the reviewer has none. Google asks for the connected device service in a form of the Play Console, with a video. A release build prints both.",
          ko: "Apple에는 심사 메모에 어떤 장치이고 무엇을 받는지 적고, 심사자에게 장치가 없으면 영상을 붙입니다. Google은 Play Console의 양식에서 connected device 서비스를 쓰는 이유와 영상을 요구합니다. 릴리스 빌드가 둘 다 알려 줍니다.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide
          id="connect-a-device"
          title={l.trans({ en: "Connect A Bluetooth Device", ko: "블루투스 장치 연결" })}
        >
          <Docs.Title>{l.trans({ en: "Connect A Bluetooth Device", ko: "블루투스 장치 연결" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    An app finds Bluetooth LE devices, such as a heart-rate strap, a thermometer or a lock, and talks to
                    several at once. Name the permission:
                  </span>
                ),
                ko: (
                  <span>
                    앱은 심박계, 온도계, 도어록 같은 Bluetooth LE 장치를 찾아 여러 대와 동시에 통신할 수 있습니다.
                    권한을 적습니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/akan.config.ts"
              code={`native: {
  permissions: ["bluetooth"],
},`}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    <code>scanDevices</code> gives the whole list each time it changes and returns a function that stops
                    it. The first scan asks the user:
                  </span>
                ),
                ko: (
                  <span>
                    <code>scanDevices</code>는 목록이 바뀔 때마다 전체를 주고, 멈추는 함수를 돌려줍니다. 처음 찾을 때
                    사용자에게 권한을 묻습니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/useHeartRate.tsx"
              code={`"use client";
import { type BluetoothDevice, connectDevice, scanDevices } from "akanjs/client/native/bluetooth";
import { useEffect, useState } from "react";

const HEART_RATE = "180d";
const MEASUREMENT = "2a37";

export const useHeartRate = () => {
  const [devices, setDevices] = useState<BluetoothDevice[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [rate, setRate] = useState<number | null>(null);
  useEffect(() => scanDevices({ services: [HEART_RATE], onError: ({ code }) => setError(code) }, setDevices), []);
  const open = async (id: string) => {
    const device = await connectDevice(id, { reconnect: true });
    await device.subscribe(HEART_RATE, MEASUREMENT, (value) => setRate(value.getUint8(1)));
    return device;
  };
  return { devices, error, rate, open };
};`}
            />
            <Docs.Table
              columns={[
                { key: "system", label: l.trans({ en: "System", ko: "시스템" }) },
                { key: "find", label: l.trans({ en: "Find with", ko: "찾는 함수" }) },
                { key: "asks", label: l.trans({ en: "What the user is asked", ko: "사용자에게 묻는 것" }) },
              ]}
              rows={systemRows}
            />
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>A preview: no real phone or computer has tried it yet.</strong> The tests use a scripted
                    device. Try your device on every system you ship for.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>미리 보기입니다. 아직 실제 폰이나 컴퓨터로는 확인하지 못했습니다.</strong> 테스트는 가상
                    장치로 했습니다. 배포하려는 모든 시스템에서 쓰려는 장치를 확인하세요.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Scroll.Slide id="read-and-write" title={l.trans({ en: "Read, Write, Reconnect", ko: "읽기, 쓰기, 재연결" })}>
          <Docs.Title>{l.trans({ en: "Read, Write, Reconnect", ko: "읽기, 쓰기, 재연결" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    A connection has <code>services</code>, <code>read</code>, <code>write</code>,{" "}
                    <code>subscribe</code>, <code>onState</code> and <code>disconnect</code>. Services and
                    characteristics go by their short number or their whole UUID:
                  </span>
                ),
                ko: (
                  <span>
                    연결에는 <code>services</code>, <code>read</code>, <code>write</code>, <code>subscribe</code>,{" "}
                    <code>onState</code>, <code>disconnect</code>가 있습니다. service와 characteristic은 짧은 번호나
                    전체 UUID로 적습니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/useLamp.tsx"
              code={`"use client";
import { connectDevice } from "akanjs/client/native/bluetooth";

const LAMP = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const COMMAND = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";

export const useLamp = () => ({
  light: async (id: string) => {
    const lamp = await connectDevice(id);
    const battery = (await lamp.read("180f", "2a19")).getUint8(0);
    await lamp.write(LAMP, COMMAND, new Uint8Array([1, 255]));
    await lamp.disconnect();
    return battery;
  },
});`}
            />
            <ul className={bulletList}>
              {notes.map((note, idx) => (
                <li key={idx}>
                  <strong>
                    <Docs.CodeText>{note.lead}</Docs.CodeText>
                  </strong>{" "}
                  <Docs.CodeText>{note.text}</Docs.CodeText>
                </li>
              ))}
            </ul>
            <Docs.SubSubTitle>{l.trans({ en: "In a browser", ko: "브라우저에서" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    Call <code>pickDevice</code> from a click. It gives <code>null</code> when the user closes the list.
                    The browser refuses every service you do not name, so put the further ones into{" "}
                    <code>optionalServices</code>. <code>bluetooth.isSupported("pickDevice")</code> tells where the
                    button belongs.
                  </span>
                ),
                ko: (
                  <span>
                    클릭 이벤트에서 <code>pickDevice</code>를 부릅니다. 사용자가 목록을 닫으면 <code>null</code>입니다.
                    브라우저는 적지 않은 service를 모두 거절하니, 더 쓸 것은 <code>optionalServices</code>에 적으세요.
                    이 버튼을 보일 곳인지는 <code>bluetooth.isSupported("pickDevice")</code>로 확인합니다.
                  </span>
                ),
              })}
              <ExternalLink
                href="https://developer.mozilla.org/en-US/docs/Web/API/Web_Bluetooth_API"
                label="Web Bluetooth"
              />
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/usePickedStrap.tsx"
              code={`"use client";
import { bluetooth, connectDevice, pickDevice } from "akanjs/client/native/bluetooth";

export const usePickedStrap = () => ({
  canPick: bluetooth.isSupported("pickDevice"),
  pick: async () => {
    const device = await pickDevice({ services: ["180d"], optionalServices: ["180f"] });
    return device && (await connectDevice(device.id));
  },
});`}
            />
            <NativeMore to="device#bluetooth" />
          </Docs.Description>
        </Scroll.Slide>
        <Scroll.Slide id="keep-a-device" title={l.trans({ en: "Out Of Sight", ko: "화면 밖에서" })}>
          <Docs.Title>{l.trans({ en: "Out Of Sight", ko: "화면 밖에서" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    A sensor goes on sending while the phone is in a pocket, on iOS and Android. Name it as{" "}
                    <Link href="/cheatsheet/mobile/background" className="text-primary">
                      work out of sight
                    </Link>{" "}
                    too:
                  </span>
                ),
                ko: (
                  <span>
                    iOS와 Android에서는 폰이 주머니에 있어도 센서의 값을 계속 받습니다.{" "}
                    <Link href="/cheatsheet/mobile/background" className="text-primary">
                      화면 밖에서 하는 일
                    </Link>
                    에도 적습니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/akan.config.ts"
              code={`native: {
  permissions: ["bluetooth"],
  background: ["bluetooth"],
},`}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    <code>keepDevice</code> takes a device the user picked and does not wait for it: the phone connects
                    each time it comes near, until <code>releaseDevice</code>.
                  </span>
                ),
                ko: (
                  <span>
                    <code>keepDevice</code>에 사용자가 고른 장치를 넘깁니다. 연결을 기다리지 않고 바로 끝나며,{" "}
                    <code>releaseDevice</code>를 부를 때까지 장치가 가까이 올 때마다 폰이 연결합니다.
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/useKeptStrap.tsx"
              code={`"use client";
import { keepDevice, onKeptDevice, releaseDevice } from "akanjs/client/native/bluetooth-background";
import { useEffect, useState } from "react";

export const useKeptStrap = () => {
  const [rate, setRate] = useState<number | null>(null);
  useEffect(
    () =>
      onKeptDevice(({ values }) => {
        const last = values.at(-1);
        if (last) setRate(last.value.getUint8(1));
      }),
    [],
  );
  const keep = async (id: string) =>
    await keepDevice(id, { title: "Your heart rate", subscribe: [{ service: "180d", characteristic: "2a37" }] });
  return { rate, keep, release: releaseDevice };
};`}
            />
            <Code.Snippet
              className="w-full"
              title="apps/myapp/background.ts"
              code={`export default background({
  device: async ({ values }) => {
    if (!values.length) return false;
    await fetch.addHeartRates(values.map(({ at, value }) => ({ at, rate: value.getUint8(1) })));
  },
});`}
            />
            <ul className={bulletList}>
              {keptNotes.map((note, idx) => (
                <li key={idx}>
                  <strong>
                    <Docs.CodeText>{note.lead}</Docs.CodeText>
                  </strong>{" "}
                  <Docs.CodeText>{note.text}</Docs.CodeText>
                </li>
              ))}
            </ul>
            <NativeMore to="device#bluetooth-background" />
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
