import { usePage } from "@apps/akan/client";
import { Code, Docs, DocsToc, ExternalLink, NativeMore } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";
import { Link } from "akanjs/ui";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "Native: NFC 태그 | Akan.js" : "Native: NFC Tags | Akan.js";
    const description =
      lang === "ko"
        ? "폰을 대어 NFC 태그를 읽고 쓰는 방법과, 태그로 앱을 여는 방법."
        : "Read and write an NFC tag by holding the phone to it, and open the app from a tag.";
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

    const systemRows = [
      {
        system: "iPhone",
        sees: l.trans({
          en: "The system's sheet with your `message`. It closes when the app leaves the screen",
          ko: "`message`가 적힌 시스템 시트. 앱이 화면을 떠나면 닫힙니다",
        }),
      },
      {
        system: "Android",
        sees: l.trans({
          en: "A dialog with your `message` and Cancel. Without a `message`, nothing",
          ko: "`message`와 취소 버튼이 있는 대화상자. `message`가 없으면 아무것도 보이지 않습니다",
        }),
      },
      {
        system: l.trans({ en: "Chrome on Android", ko: "Android의 Chrome" }),
        sees: l.trans({
          en: "The browser asks once, after a click. Nothing shows while it waits",
          ko: "클릭한 뒤 브라우저가 한 번 묻습니다. 기다리는 동안에는 아무것도 보이지 않습니다",
        }),
      },
      {
        system: l.trans({
          en: "iPad, simulators, desktop apps, other browsers",
          ko: "iPad, 시뮬레이터, 데스크톱 앱, 다른 브라우저",
        }),
        sees: l.trans({ en: "No NFC: the call fails with `UNSUPPORTED`", ko: "NFC 없음. `UNSUPPORTED`로 실패합니다" }),
      },
    ];

    const notes = [
      {
        lead: l.trans({
          en: "Ask `nfc.getState()` before you show a button.",
          ko: "버튼을 보이기 전에 `nfc.getState()`로 확인합니다.",
        }),
        text: l.trans({
          en: "It answers `on`, `off` or `unsupported` on every system, and asks the user nothing.",
          ko: "모든 시스템에서 `on`, `off`, `unsupported` 가운데 하나를 주고, 사용자에게 묻지 않습니다.",
        }),
      },
      {
        lead: l.trans({ en: "A tag holds what a stranger wrote.", ko: "태그의 내용은 남이 쓴 것입니다." }),
        text: l.trans({
          en: "Check an address before you open it, as in `useShelfTag` above.",
          ko: "위의 `useShelfTag`처럼 주소를 확인한 뒤에 여세요.",
        }),
      },
      {
        lead: l.trans({
          en: "A record is a `url`, a `text`, a `mime` or an `other`.",
          ko: "레코드는 `url`, `text`, `mime`, `other` 가운데 하나입니다.",
        }),
        text: l.trans({
          en: "`mime` and `other` carry bytes in `data`. An empty tag gives an empty list.",
          ko: "`mime`과 `other`는 `data`에 바이트를 담습니다. 빈 태그는 빈 목록을 줍니다.",
        }),
      },
      {
        lead: l.trans({ en: "Writing replaces the whole tag.", ko: "쓰면 태그 전체가 바뀝니다." }),
        text: l.trans({
          en: "To add a record, read the tag first and write all of them.",
          ko: "레코드를 더하려면 먼저 읽고, 모두 함께 쓰세요.",
        }),
      },
      {
        lead: l.trans({ en: "One tag at a time.", ko: "한 번에 태그 하나입니다." }),
        text: l.trans({
          en: "A second call while one waits fails with `CANCELLED`. A page that leaves ends its call.",
          ko: "기다리는 동안 또 부르면 `CANCELLED`로 실패합니다. 페이지를 떠나면 호출도 끝납니다.",
        }),
      },
      {
        lead: l.trans({
          en: "A tag that moves away too early is no error.",
          ko: "태그가 너무 일찍 떨어져도 오류가 아닙니다.",
        }),
        text: l.trans({
          en: "The app waits until it is held to the phone again, for 60 seconds in all.",
          ko: "다시 댈 때까지 기다리며, 모두 합쳐 60초입니다.",
        }),
      },
    ];

    const reasonRows = [
      {
        reason: "off",
        meaning: l.trans({
          en: "NFC is switched off in the Android settings.",
          ko: "Android 설정에서 NFC가 꺼져 있습니다.",
        }),
      },
      {
        reason: "notNdef",
        meaning: l.trans({
          en: "Not a tag for this: a transit card, a passport, or a tag with damaged data.",
          ko: "교통카드나 여권처럼 쓸 수 없는 태그이거나, 데이터가 깨진 태그입니다.",
        }),
      },
      {
        reason: "readOnly",
        meaning: l.trans({
          en: "The tag is locked. Chrome says the same when it is too small or moved away.",
          ko: "잠긴 태그입니다. Chrome은 용량이 모자라거나 태그가 떨어져도 똑같이 답합니다.",
        }),
      },
      {
        reason: "tooSmall",
        meaning: l.trans({
          en: "The records do not fit. The message says how many bytes do.",
          ko: "레코드가 태그에 다 들어가지 않습니다. 들어가는 바이트 수는 오류 메시지에 있습니다.",
        }),
      },
      {
        reason: "unfinished",
        meaning: l.trans({
          en: "Comes with `CANCELLED` or `TIMEOUT`: a write had begun, and the tag may be empty now. Write it again.",
          ko: "`CANCELLED`나 `TIMEOUT`과 함께 옵니다. 쓰기가 중간에 끊겨 태그가 비었을 수 있으니 다시 쓰세요.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="read-and-write" title={l.trans({ en: "Read And Write A Tag", ko: "태그 읽고 쓰기" })}>
          <Docs.Title>{l.trans({ en: "Read And Write A Tag", ko: "태그 읽고 쓰기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    The user holds the phone to an NFC tag, such as a sticker on a shelf, and the app reads or writes
                    it. Name the permission:
                  </span>
                ),
                ko: <span>사용자가 선반의 스티커 같은 NFC 태그에 폰을 대면 앱이 읽거나 씁니다. 권한을 적습니다:</span>,
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/akan.config.ts"
              code={`native: {
  permissions: ["nfc"],
},`}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    For an iPhone, open your App ID under Identifiers in Apple Developer, tick{" "}
                    <strong>NFC Tag Reading</strong>, and make a new provisioning profile. Without it the build for a
                    real iPhone stops and names what is missing. Android needs nothing more.
                  </span>
                ),
                ko: (
                  <span>
                    iPhone에서는 Apple Developer의 Identifiers에서 앱의 App ID를 열어 <strong>NFC Tag Reading</strong>을
                    켜고, 프로비저닝 프로파일을 새로 만드세요. 켜지 않으면 실제 iPhone용 빌드가 멈추고 무엇이 빠졌는지
                    알려 줍니다. Android는 더 할 일이 없습니다.
                  </span>
                ),
              })}
              <ExternalLink
                href="https://developer.apple.com/help/account/identifiers/enable-app-capabilities/"
                label={l.trans({ en: "Enable app capabilities", ko: "App ID에서 기능 켜기" })}
              />
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/useShelfTag.tsx"
              code={`"use client";
import { nfc } from "akanjs/client/native/nfc";

const SHELF = "https://shop.example.com/shelves/";

export const useShelfTag = () => ({
  read: async () => {
    const { records } = await nfc.readTag({ message: "Hold the phone to the shelf" });
    const address = records.find((record) => record.type === "url")?.url;
    return address?.startsWith(SHELF) ? address.slice(SHELF.length) : null;
  },
  write: async (shelfId: string) => {
    const records = [{ type: "url" as const, url: SHELF + shelfId }];
    await nfc.writeTag({ message: "Hold the phone to the new tag", records });
  },
});`}
            />
            <Docs.Table
              columns={[
                { key: "system", label: l.trans({ en: "System", ko: "시스템" }) },
                { key: "sees", label: l.trans({ en: "What the user sees", ko: "사용자에게 보이는 것" }) },
              ]}
              rows={systemRows}
            />
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>A preview: no real phone has tried it yet.</strong> The tests use a scripted tag. Try your
                    tags on an iPhone and an Android phone before you ship.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>미리 보기입니다. 아직 실제 폰으로는 확인하지 못했습니다.</strong> 테스트는 가상 태그로
                    했습니다. 배포하기 전에 쓰려는 태그를 iPhone과 Android 폰에서 확인하세요.
                  </span>
                ),
              })}
            </Docs.Alert>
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
          </Docs.Description>
        </Scroll.Slide>
        <Scroll.Slide id="when-it-fails" title={l.trans({ en: "When It Fails", ko: "실패할 때" })}>
          <Docs.Title>{l.trans({ en: "When It Fails", ko: "실패할 때" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    A closed sheet is <code>CANCELLED</code>, 60 seconds without a tag are <code>TIMEOUT</code>. When
                    the phone or the tag is the cause, the code is <code>NOT_FOUND</code> and{" "}
                    <code>error.data.reason</code> says why:
                  </span>
                ),
                ko: (
                  <span>
                    시트를 닫으면 <code>CANCELLED</code>, 태그 없이 60초가 지나면 <code>TIMEOUT</code>입니다. 폰이나
                    태그가 원인이면 <code>NOT_FOUND</code>이고, 이유는 <code>error.data.reason</code>에 있습니다:
                  </span>
                ),
              })}
            </div>
            <Docs.Table
              columns={[
                { key: "reason", label: "error.data.reason", code: true },
                { key: "meaning", label: l.trans({ en: "Meaning", ko: "뜻" }) },
              ]}
              rows={reasonRows}
            />
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/useTagText.tsx"
              code={`"use client";
import { isAkanNativeError } from "akanjs/client/native";
import { nfc, type NfcReason } from "akanjs/client/native/nfc";
import { useState } from "react";

export const useTagText = () => {
  const [reason, setReason] = useState<string | null>(null);
  const write = async (text: string) => {
    try {
      await nfc.writeTag({ message: "Hold the phone to the tag", records: [{ type: "text", text }] });
      setReason(null);
    } catch (error) {
      if (!isAkanNativeError(error)) throw error;
      const { reason } = (error.data ?? {}) as { reason?: NfcReason };
      setReason(reason ?? error.code);
    }
  };
  return { reason, write };
};`}
            />
            <Docs.SubSubTitle>{l.trans({ en: "In a browser", ko: "브라우저에서" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    Only Chrome on Android has NFC, on an <code>https</code> page and after a click. Draw the waiting
                    screen yourself, and end the wait with a <code>signal</code>:{" "}
                    <code>{"nfc.readTag({}, { signal: controller.signal })"}</code>.
                  </span>
                ),
                ko: (
                  <span>
                    Android의 Chrome에서만, <code>https</code> 페이지에서 클릭한 뒤에 됩니다. 기다리는 화면은 직접
                    그리고, <code>signal</code>로 끝냅니다:{" "}
                    <code>{"nfc.readTag({}, { signal: controller.signal })"}</code>.
                  </span>
                ),
              })}
              <ExternalLink href="https://developer.mozilla.org/en-US/docs/Web/API/Web_NFC_API" label="Web NFC" />
            </div>
            <NativeMore to="device#nfc" />
          </Docs.Description>
        </Scroll.Slide>
        <Scroll.Slide id="open-the-app" title={l.trans({ en: "Open The App From A Tag", ko: "태그로 앱 열기" })}>
          <Docs.Title>{l.trans({ en: "Open The App From A Tag", ko: "태그로 앱 열기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    This needs no NFC permission. Write one of the app's{" "}
                    <Link className={inlineLink} href="/cheatsheet/mobile/links#deep-link-setup">
                      domain links
                    </Link>{" "}
                    on the tag, and the phone opens that page of the app, or your site where the app is missing. An
                    iPhone (XS or later) and Android 17 first show a notification to tap. Before Android 16 the browser
                    may take the link.
                  </span>
                ),
                ko: (
                  <span>
                    NFC 권한이 없어도 됩니다. 앱의{" "}
                    <Link className={inlineLink} href="/cheatsheet/mobile/links#deep-link-setup">
                      도메인 링크
                    </Link>
                    를 태그에 쓰면 폰이 앱의 해당 페이지를 열고, 앱이 없으면 웹사이트를 엽니다. iPhone(XS 이상)과
                    Android 17은 먼저 알림을 보이고, 누르면 열립니다. Android 16보다 낮으면 브라우저가 링크를 열 수
                    있습니다.
                  </span>
                ),
              })}
            </div>
            <div>
              {l.trans({
                en: "The app cannot act as a card, send a smart card its commands, or read payment cards.",
                ko: "앱이 카드 역할을 하거나, 스마트카드에 명령을 보내거나, 결제 카드를 읽는 기능은 없습니다.",
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
