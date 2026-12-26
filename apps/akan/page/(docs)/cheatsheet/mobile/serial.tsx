import { usePage } from "@apps/akan/client";
import { Code, Docs, DocsToc, ExternalLink } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";
import { Link } from "akanjs/ui";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "Native: 시리얼·USB 장치 | Akan.js" : "Native: Serial & USB Devices | Akan.js";
    const description =
      lang === "ko"
        ? "바코드 리더기, 영수증 프린터, 저울을 앱에 연결하는 방법과 시리얼 포트를 여는 SerialPort."
        : "How to connect a barcode reader, a receipt printer or a scale, and SerialPort for a device on a serial port.";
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
    const inlineLink = "text-primary underline underline-offset-4 hover:no-underline";

    const deviceColumns = [
      { key: "device", label: l.trans({ en: "Device", ko: "장치" }) },
      { key: "where", label: l.trans({ en: "Where", ko: "되는 곳" }) },
      { key: "how", label: l.trans({ en: "How", ko: "방법" }) },
    ];
    const deviceRows = [
      {
        device: l.trans({ en: "Barcode reader", ko: "바코드 리더기" }),
        where: l.trans({ en: "Everywhere", ko: "모든 곳" }),
        how: l.trans({
          en: "It types like a keyboard. Keep a field focused.",
          ko: "키보드처럼 글자를 입력합니다. 입력 칸에 포커스를 두면 됩니다.",
        }),
      },
      {
        device: l.trans({ en: "Receipt printer", ko: "영수증 프린터" }),
        where: l.trans({ en: "Desktop app", ko: "데스크톱 앱" }),
        how: l.trans({
          en: (
            <span>
              The{" "}
              <Link className={inlineLink} href="/cheatsheet/mobile/setup#native-plugins">
                print
              </Link>{" "}
              plugin. Try it first: the system's driver already knows the printer. A browser can open the print dialog.
            </span>
          ),
          ko: (
            <span>
              <Link className={inlineLink} href="/cheatsheet/mobile/setup#native-plugins">
                print
              </Link>{" "}
              플러그인입니다. 시스템 드라이버가 프린터를 이미 알고 있으니 이것부터 써 보세요. 브라우저에서는 인쇄
              대화상자까지 됩니다.
            </span>
          ),
        }),
      },
      {
        device: l.trans({ en: "Receipt printer on the network", ko: "네트워크 영수증 프린터" }),
        where: l.trans({ en: "Desktop app's server", ko: "데스크톱 앱의 서버" }),
        how: l.trans({
          en: "`Bun.connect` to the printer's port 9100, then its own commands, usually ESC/POS.",
          ko: "`Bun.connect`로 프린터의 9100 포트에 연결해 프린터의 명령(보통 ESC/POS)을 보냅니다.",
        }),
      },
      {
        device: l.trans({ en: "Scale, reader or printer on a serial port", ko: "시리얼 포트의 저울·리더기·프린터" }),
        where: l.trans({ en: "Desktop app's server", ko: "데스크톱 앱의 서버" }),
        how: l.trans({
          en: "`SerialPort`, below. It also opens a USB device that the system shows as a serial port.",
          ko: "아래의 `SerialPort`입니다. 시스템이 시리얼 포트로 보여 주는 USB 장치도 엽니다.",
        }),
      },
      {
        device: l.trans({ en: "Any serial or USB device, on a web page", ko: "웹 페이지에서 쓰는 시리얼·USB 장치" }),
        where: l.trans({ en: "Browser on a computer", ko: "컴퓨터의 브라우저" }),
        how: l.trans({
          en: "Web Serial (Chrome, Edge, Firefox) or WebUSB (Chrome, Edge). The user picks the device after a click.",
          ko: "Web Serial(Chrome·Edge·Firefox)이나 WebUSB(Chrome·Edge)를 씁니다. 클릭한 뒤 사용자가 장치를 고릅니다.",
        }),
      },
      {
        device: l.trans({ en: "Card terminal", ko: "카드 단말기" }),
        where: l.trans({ en: "Where its maker supports it", ko: "제조사가 지원하는 곳" }),
        how: l.trans({
          en: "The maker's SDK in a plugin of your own, or its network protocol from the server.",
          ko: "제조사의 SDK를 직접 만든 플러그인에 넣거나, 서버에서 단말기의 네트워크 프로토콜로 연결합니다.",
        }),
      },
      {
        device: l.trans({ en: "Serial or USB device, on a phone", ko: "폰에 연결하는 시리얼·USB 장치" }),
        where: l.trans({ en: "Android; iPhone with MFi accessories", ko: "Android, iPhone은 MFi 액세서리만" }),
        how: l.trans({
          en: "A plugin of your own, with USB host mode on Android.",
          ko: "직접 만든 플러그인으로 연결합니다. Android에서는 USB host mode를 씁니다.",
        }),
      },
    ];

    const portNotes = [
      {
        lead: l.trans({ en: "Take the settings from the device's manual.", ko: "설정은 장치의 설명서대로 적습니다." }),
        text: l.trans({
          en: "`open` also takes `dataBits`, `parity`, `stopBits` and `flowControl`. Without them a port has 8 bits, no parity, 1 stop bit and no flow control.",
          ko: "`open`은 `dataBits`, `parity`, `stopBits`, `flowControl`도 받습니다. 적지 않으면 8비트, 패리티 없음, 정지 비트 1, 흐름 제어 없음입니다.",
        }),
      },
      {
        lead: l.trans({ en: 'A line ends at `"\\n"`.', ko: '한 줄은 `"\\n"`에서 끝납니다.' }),
        text: l.trans({
          en: 'Many barcode readers send `"\\r"` alone: `readLine({ end: "\\r" })`. For anything but text, read bytes with `for await (const bytes of port.readable)`.',
          ko: '바코드 리더기는 `"\\r"`만 보내는 것이 많으니 `readLine({ end: "\\r" })`로 읽습니다. 텍스트가 아니면 `for await (const bytes of port.readable)`로 바이트를 읽습니다.',
        }),
      },
      {
        lead: l.trans({
          en: "`write` ends when the bytes have left the computer.",
          ko: "`write`는 바이트가 컴퓨터를 떠나면 끝납니다.",
        }),
        text: l.trans({
          en: "With flow control, a printer without paper can hold it back for as long as it likes; `close()` ends the wait.",
          ko: "흐름 제어를 쓰면 용지가 떨어진 프린터가 계속 붙잡고 있을 수 있습니다. 이 기다림은 `close()`로 끝냅니다.",
        }),
      },
      {
        lead: l.trans({
          en: "On Linux, save the name under `/dev/serial/by-id/`.",
          ko: "Linux에서는 `/dev/serial/by-id/`의 이름을 저장하세요.",
        }),
        text: l.trans({
          en: "`/dev/ttyUSB0` can be another device after a restart.",
          ko: "`/dev/ttyUSB0`은 컴퓨터를 다시 켜면 다른 장치일 수 있습니다.",
        }),
      },
      {
        lead: l.trans({ en: "The account must be allowed to open it.", ko: "계정에 포트를 열 권한이 있어야 합니다." }),
        text: l.trans({
          en: "On Linux, run `sudo usermod -aG dialout <account>` (the group is `uucp` on Arch) and sign in again. A sandboxed Mac app needs `com.apple.security.device.serial` in `native.desktop.entitlements`.",
          ko: "Linux에서는 `sudo usermod -aG dialout <계정>`을 실행하고 다시 로그인합니다(Arch의 그룹은 `uucp`). 샌드박스에서 도는 Mac 앱은 `native.desktop.entitlements`에 `com.apple.security.device.serial`이 있어야 합니다.",
        }),
      },
    ];

    const errorItems = [
      {
        name: "serialPortNotFound",
        desc: l.trans({ en: "No serial port has this name.", ko: "이 이름의 시리얼 포트가 없습니다." }),
      },
      {
        name: "serialPortDenied",
        desc: l.trans({
          en: "This account may not open the port. See above.",
          ko: "이 계정에는 포트를 열 권한이 없습니다. 위의 설명을 보세요.",
        }),
      },
      {
        name: "serialPortInUse",
        desc: l.trans({
          en: "This server or another program has the port open.",
          ko: "이 서버나 다른 프로그램이 포트를 열어 두었습니다.",
        }),
      },
      {
        name: "serialPortSettingRefused",
        desc: l.trans({
          en: "The port cannot do these settings.",
          ko: "포트가 지원하지 않는 설정입니다.",
        }),
      },
      {
        name: "serialPortUnplugged",
        desc: l.trans({
          en: "The device is gone. Open the port again once `SerialPort.list()` names it.",
          ko: "장치가 빠졌습니다. `SerialPort.list()`에 다시 나오면 포트를 새로 엽니다.",
        }),
      },
      {
        name: "serialPortNoLine",
        desc: l.trans({
          en: "No whole line came within `timeout`, or 64 KB came without an end. The bytes stay for the next read.",
          ko: "`timeout` 안에 한 줄이 다 오지 않았거나, 줄 끝 없이 64 KB가 왔습니다. 온 바이트는 다음 읽기에 남습니다.",
        }),
      },
      {
        name: "serialPortClosed",
        desc: l.trans({
          en: "Your code closed the port while a call waited.",
          ko: "기다리는 호출이 있는데 앱의 코드가 포트를 닫았습니다.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="which-way" title={l.trans({ en: "Which Way For Which Device", ko: "장치별 연결 방법" })}>
          <Docs.Title>{l.trans({ en: "Which Way For Which Device", ko: "장치별 연결 방법" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Most devices at a till need no code of their own. Look yours up here first:",
                ko: "매장에서 쓰는 장치는 대부분 따로 코드를 쓰지 않아도 됩니다. 먼저 여기에서 찾아보세요:",
              })}
            </div>
            <Docs.Table columns={deviceColumns} rows={deviceRows} stacked />
            <div>
              {l.trans({
                en: "The browser's APIs are not in the window of a desktop or phone app. There, use the desktop app's server or a plugin.",
                ko: "브라우저의 API는 데스크톱 앱과 폰 앱의 창에는 없습니다. 앱에서는 데스크톱 앱의 서버나 플러그인을 씁니다.",
              })}
              <ExternalLink href="https://developer.mozilla.org/en-US/docs/Web/API/Web_Serial_API" label="Web Serial" />
              <ExternalLink href="https://developer.mozilla.org/en-US/docs/Web/API/WebUSB_API" label="WebUSB" />
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Scroll.Slide id="serial-port" title={l.trans({ en: "A Serial Port", ko: "시리얼 포트" })}>
          <Docs.Title>{l.trans({ en: "A Serial Port", ko: "시리얼 포트" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    The{" "}
                    <Link className={inlineLink} href="/cheatsheet/mobile/setup#desktop">
                      server a desktop app carries
                    </Link>{" "}
                    opens a port of its computer with <code>SerialPort</code>, on macOS, Windows and Linux. Do not
                    install the <code>serialport</code> package: under Bun it ends the whole server when it opens a
                    port.
                  </span>
                ),
                ko: (
                  <span>
                    <Link className={inlineLink} href="/cheatsheet/mobile/setup#desktop">
                      데스크톱 앱에 실린 서버
                    </Link>
                    는 자기 컴퓨터의 포트를 <code>SerialPort</code>로 엽니다. macOS, Windows, Linux에서 됩니다.{" "}
                    <code>serialport</code> 패키지는 설치하지 마세요. Bun에서는 포트를 여는 순간 서버 전체가 꺼집니다.
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/srvkit/scaleApi.ts"
              code={`import { SerialPort } from "akanjs/server";
import { adapt } from "akanjs/service";

export class ScaleApi extends adapt("scaleApi" as const, () => ({})) {
  async ports() {
    return await SerialPort.list(); // "/dev/cu.usbserial-10", "COM3", "/dev/ttyUSB0"
  }
  async weigh(path: string) {
    await using port = await SerialPort.open(path, { baudRate: 9600 });
    await port.write("W\\r\\n");
    return await port.readLine({ timeout: 1000 });
  }
}`}
            />
            <ul className={bulletList}>
              {portNotes.map((note, idx) => (
                <li key={idx}>
                  <strong>
                    <Docs.CodeText>{note.lead}</Docs.CodeText>
                  </strong>{" "}
                  <Docs.CodeText>{note.text}</Docs.CodeText>
                </li>
              ))}
            </ul>
            <Docs.SubSubTitle>{l.trans({ en: "When it fails", ko: "실패할 때" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    Every failure is a <code>SerialPortError</code> with one of these codes. Tell them apart with{" "}
                    <code>SerialPortError.is(error, "serialPortUnplugged")</code>:
                  </span>
                ),
                ko: (
                  <span>
                    실패는 모두 아래 code 중 하나를 가진 <code>SerialPortError</code>입니다.{" "}
                    <code>SerialPortError.is(error, "serialPortUnplugged")</code>로 구분합니다:
                  </span>
                ),
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Code", ko: "코드" })} items={errorItems} />
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>No real device has been tried yet.</strong> The tests use stand-in ports on macOS and Linux,
                    and the Windows code has run under Wine only. Try your device on its computer before you ship.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>아직 실제 장치로는 확인하지 못했습니다.</strong> macOS와 Linux에서는 가상 포트로 테스트했고,
                    Windows 코드는 Wine에서만 돌려 보았습니다. 배포하기 전에 쓰려는 장치와 컴퓨터로 확인하세요.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
