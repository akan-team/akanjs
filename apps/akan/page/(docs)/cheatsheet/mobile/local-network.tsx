import { usePage } from "@apps/akan/client";
import { Code, Docs, DocsToc, ExternalLink } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "Native: 로컬 네트워크 | Akan.js" : "Native: Local Network | Akan.js";
    const description =
      lang === "ko"
        ? "매장이나 사무실 안의 서버, 프린터, 기기에 연결하는 앱이 로컬 네트워크 권한을 묻는 방법."
        : "Ask for the local network in an app that connects to a server, a printer or a device in the same building.";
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
        system: l.trans({ en: "Android 17, at `targetSdk: 37`", ko: "Android 17 (`targetSdk: 37`)" }),
        asks: l.trans({
          en: "When you call `requestPermission`. Until then no local address answers, not even to the page's own `fetch`",
          ko: "`requestPermission`을 부를 때 묻습니다. 그 전에는 페이지의 `fetch`까지 로컬 주소에서 답을 받지 못합니다",
        }),
        state: "`prompt`, `granted`, `denied`",
      },
      {
        system: l.trans({ en: "Android otherwise", ko: "그 밖의 Android" }),
        asks: l.trans({ en: "Never", ko: "묻지 않습니다" }),
        state: "`granted`",
      },
      {
        system: "iOS, macOS 15",
        asks: l.trans({
          en: "By itself, at the first connection of a plugin or the app's server. The page's own requests need no answer",
          ko: "플러그인이나 앱의 서버가 처음 연결할 때 시스템이 스스로 묻습니다. 페이지의 요청은 묻지 않고 됩니다",
        }),
        state: "`unknown`",
      },
      {
        system: "Windows, Linux",
        asks: l.trans({ en: "Never", ko: "묻지 않습니다" }),
        state: "`granted`",
      },
      {
        system: l.trans({ en: "Browser", ko: "브라우저" }),
        asks: l.trans({
          en: "Chrome by itself, at the page's first request to a local address",
          ko: "Chrome은 페이지가 로컬 주소에 처음 요청할 때 스스로 묻습니다",
        }),
        state: l.trans({ en: "Chrome's own, else `unknown`", ko: "Chrome의 상태, 그 밖에는 `unknown`" }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide
          id="ask-for-the-local-network"
          title={l.trans({ en: "Ask For The Local Network", ko: "로컬 네트워크 권한" })}
        >
          <Docs.Title>{l.trans({ en: "Ask For The Local Network", ko: "로컬 네트워크 권한" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    An app that talks to a server in the shop, a printer or a camera on the same Wi-Fi needs the user's
                    yes on iOS, macOS and Android 17. An app that only calls a server on the internet needs none of
                    this. Say so in the config:
                  </span>
                ),
                ko: (
                  <span>
                    매장의 서버, 같은 Wi-Fi의 프린터나 카메라와 통신하는 앱은 iOS, macOS, Android 17에서 사용자의 허락이
                    필요합니다. 인터넷의 서버만 부르는 앱에는 필요 없습니다. 설정에 이렇게 적습니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/akan.config.ts"
              code={`native: {
  localNetwork: { access: true },
  android: { targetSdk: 37 },
},`}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    This adds the text iOS and macOS show with their question, the permission of Android 17 and the{" "}
                    <code>local-network</code> plugin. Ask before the first connection:
                  </span>
                ),
                ko: (
                  <span>
                    그러면 iOS와 macOS가 물을 때 보이는 문구, Android 17의 권한, <code>local-network</code> 플러그인이
                    들어갑니다. 처음 연결하기 전에 묻습니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/useLocalNetwork.tsx"
              code={`"use client";
import { localNetwork } from "akanjs/client/native/local-network";

export const useLocalNetwork = () => ({
  ask: async () => {
    const { access } = await localNetwork.requestPermission();
    return access === "granted" || access === "unknown";
  },
});`}
            />
            <Docs.Table
              columns={[
                { key: "system", label: l.trans({ en: "System", ko: "시스템" }) },
                { key: "asks", label: l.trans({ en: "When it asks", ko: "묻는 때" }) },
                { key: "state", label: l.trans({ en: "What you get", ko: "받는 값" }) },
              ]}
              rows={systemRows}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A refused connection looks like a server that is off.</strong> On Android 17 it waits
                      until it times out. After two refusals <code>access</code> stays <code>denied</code>, and only the
                      system's settings change it.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>거부된 연결은 꺼진 서버처럼 보입니다.</strong> Android 17에서는 시간이 초과될 때까지
                      기다립니다. 두 번 거부하면 <code>access</code>는 계속 <code>denied</code>이고, 시스템 설정에서만
                      바꿀 수 있습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Say why before you ask.</strong> Android's question speaks of "nearby devices", not of
                      your server, and an app cannot change its text.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>묻기 전에 이유를 알려 주세요.</strong> Android의 질문은 앱의 서버가 아니라 "주변 기기"를
                      말하고, 앱이 그 문구를 바꿀 수 없습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>iOS and macOS never tell the answer.</strong> The first connection can fail while the
                      question is still open, so offer to try again.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>iOS와 macOS는 사용자의 답을 알려 주지 않습니다.</strong> 질문이 떠 있는 동안 첫 연결이
                      실패할 수 있으니, 다시 시도하는 버튼을 두세요.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Write your own text for iOS</strong> in <code>ios.infoPlist</code>, under{" "}
                      <code>NSLocalNetworkUsageDescription</code>, and for macOS in <code>desktop.infoPlist</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>iOS에 보일 문구를 직접 쓰려면</strong> <code>ios.infoPlist</code>의{" "}
                      <code>NSLocalNetworkUsageDescription</code>에, macOS는 <code>desktop.infoPlist</code>에 적습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Google Play asks for a reason.</strong> From August 25, 2027 an app that targets Android
                      17 or later must declare why it needs the permission.
                      <ExternalLink
                        href="https://support.google.com/googleplay/android-developer/answer/16935362"
                        label="Google Play: Local Network policy"
                      />
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>Google Play는 이유를 묻습니다.</strong> 2027년 8월 25일부터 Android 17 이상을 target으로
                      하는 앱은 이 권한이 필요한 이유를 신고해야 합니다.
                      <ExternalLink
                        href="https://support.google.com/googleplay/android-developer/answer/16935362"
                        label="Google Play: Local Network policy"
                      />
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
