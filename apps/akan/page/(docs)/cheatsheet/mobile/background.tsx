import { usePage } from "@apps/akan/client";
import { Code, Docs, DocsToc, NativeMore } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";
import { Link } from "akanjs/ui";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "Native: 백그라운드 | Akan.js" : "Native: Background | Akan.js";
    const description =
      lang === "ko"
        ? "앱이 화면에서 사라진 뒤에도 이어지는 소리와 파일 전송, 창 없이 하는 일."
        : "Sound that plays on, files that travel on and work done without a window after the app leaves the screen.";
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
    return (
      <Scroll>
        <Scroll.Slide id="background-sound" title={l.trans({ en: "Sound", ko: "소리" })}>
          <Docs.Title>{l.trans({ en: "Sound", ko: "소리" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    A phone stops an app soon after it leaves the screen. With <code>"audio"</code> in{" "}
                    <code>native.background</code>, a sound the user started plays on. The desktops need no setting.
                  </span>
                ),
                ko: (
                  <span>
                    휴대폰은 화면에서 사라진 앱을 곧 멈춥니다. <code>native.background</code>에 <code>"audio"</code>를
                    적으면 사용자가 켠 소리가 이어집니다. 데스크톱은 설정이 필요 없습니다.
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/akan.config.ts"
              code={`native: {
  background: ["audio"],
},`}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    Play an <code>&lt;audio&gt;</code> and fill in <code>navigator.mediaSession</code>, as in a browser.
                    It draws the lock screen's controls, and a handler hears their buttons:
                  </span>
                ),
                ko: (
                  <span>
                    브라우저에서처럼 <code>&lt;audio&gt;</code>를 재생하고 <code>navigator.mediaSession</code>을
                    채웁니다. 잠금 화면의 제어가 그대로 그려지고, 버튼은 핸들러가 받습니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/useEpisode.tsx"
              code={`"use client";

interface Episode {
  title: string;
  show: string;
  cover: string;
  url: string;
}

const audio = typeof Audio === "undefined" ? null : new Audio();

export const useEpisode = () => ({
  play: async (episode: Episode, onNext: () => void) => {
    if (!audio) return;
    audio.src = episode.url;
    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: episode.title,
        artist: episode.show,
        artwork: [{ src: episode.cover, sizes: "512x512" }],
      });
      navigator.mediaSession.setActionHandler("nexttrack", onNext);
    }
    audio.onended = onNext;
    await audio.play();
  },
});`}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Start it while the app is open.</strong> Android refuses to start one from the background.
                      The next track of a list may follow by itself.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>앱이 열려 있을 때 시작합니다.</strong> Android는 백그라운드에서 새로 켜는 소리를 막습니다.
                      목록의 다음 곡은 스스로 이어집니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Fetch the next track while this one plays.</strong> An iPhone keeps the app awake only
                      while it sounds, so it may fall asleep over a slow network between two tracks. Android waits a
                      minute.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>다음 곡은 앞 곡이 나오는 동안 받아 둡니다.</strong> iPhone은 소리가 나는 동안에만 앱을
                      깨워 두므로, 곡 사이에 느린 네트워크를 기다리면 앱이 잠들 수 있습니다. Android는 1분을 기다립니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Play and pause need no handler.</strong> Without one they act on the element that played
                      last, and so does the seek bar. A call pauses the sound and gives it back.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>재생과 일시정지는 핸들러가 없어도 됩니다.</strong> 마지막에 재생한 요소가 움직이며, 탐색
                      막대도 같습니다. 전화가 오면 소리가 멈췄다가 돌아옵니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Ten minutes after a pause Android lets the app go.</strong> Its controls leave the lock
                      screen, and the user opens the app to play on.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>Android는 일시정지 10분 뒤에 앱을 놓습니다.</strong> 잠금 화면의 제어가 사라지고, 다시
                      들으려면 앱을 엽니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        Use <code>&lt;audio&gt;</code> on iOS.
                      </strong>{" "}
                      It stops a <code>&lt;video&gt;</code> and Web Audio when the app leaves the screen.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        iOS에서는 <code>&lt;audio&gt;</code>를 씁니다.
                      </strong>{" "}
                      앱이 화면에서 사라지면 <code>&lt;video&gt;</code>와 Web Audio는 멈춥니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The stores ask about it.</strong> A release build prints what to write to App Review and
                      in the Play Console.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>스토어가 이유를 묻습니다.</strong> 릴리스 빌드가 App Review와 Play Console에 적을 내용을
                      출력합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Tried on an iPhone 13 mini with iOS 27:</strong> off the screen the sound played on, and
                      pause, play and next worked from the lock screen, while a track that ends there and goes on to the
                      next, and a call in between, were seen on a simulator and an emulator only. On Android it ran on
                      an emulator.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>iOS 27의 iPhone 13 mini에서 시험했습니다.</strong> 화면을 벗어나도 소리가 이어졌고 잠금
                      화면의 일시정지, 재생, 다음이 동작했으며, 잠긴 채 곡이 끝나 다음 곡으로 넘어가는 것과 도중에 온
                      전화는 시뮬레이터와 에뮬레이터에서만 확인했습니다. Android는 에뮬레이터에서 실행했습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Scroll.Slide id="background-transfers" title={l.trans({ en: "Files", ko: "파일" })}>
          <Docs.Title>{l.trans({ en: "Files", ko: "파일" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    With <code>"transfers"</code> a download or an upload goes on behind another app, after a lost
                    network and after a restart. It reaches the servers the page may fetch from (<code>native.csp</code>
                    ).
                  </span>
                ),
                ko: (
                  <span>
                    <code>"transfers"</code>를 적으면 다른 앱 뒤에서도, 네트워크가 끊겼다 돌아와도, 앱을 다시 켜도
                    내려받기와 올리기가 이어집니다. 페이지가 요청할 수 있는 서버(<code>native.csp</code>)에만 닿습니다.
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/useMaps.tsx"
              code={`"use client";

import { usePluginEvent } from "akanjs/client/native";
import { type TransferEnd, transfers } from "akanjs/client/native/transfers";

export const useMaps = (onEnd: (end: TransferEnd) => void) => {
  usePluginEvent(transfers, "end", onEnd);
  return {
    save: async (city: string, url: string) =>
      await transfers.download({
        url,
        to: { base: "data", path: \`maps/\${city}.zip\` },
        network: "unmetered",
        title: \`Map of \${city}\`,
      }),
  };
};`}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        The file is there when <code>end</code> says <code>done</code>.
                      </strong>{" "}
                      The event waits on the device until a page on the screen listens, and comes once.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>end</code>가 <code>done</code>이면 파일이 있습니다.
                      </strong>{" "}
                      이 이벤트는 화면에 있는 페이지가 들을 때까지 기기에 남아 있다가 한 번만 옵니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        Give a <code>title</code> to what the user asked for, and only to that.
                      </strong>{" "}
                      Android 14 shows it in a notification with a cancel button and sets no time limit. Without one the
                      system runs the transfer when it sees fit, ten minutes at a time.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>title</code>은 사용자가 시킨 전송에만 적습니다.
                      </strong>{" "}
                      Android 14부터 취소 버튼이 있는 알림으로 보이고 시간 제한이 없습니다. 적지 않으면 시스템이 알맞은
                      때에 한 번에 10분씩 옮깁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>transfers.upload</code> sends a file of the app
                      </strong>{" "}
                      as the body, or as a field of a form with <code>form</code>. It starts over when the line breaks;
                      a video goes in parts, see{" "}
                      <Link href="/cheatsheet/general/file#large-files" className="text-primary">
                        Large Files
                      </Link>
                      .
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>transfers.upload</code>는 앱의 파일을 보냅니다.
                      </strong>{" "}
                      본문 그대로, 또는 <code>form</code>으로 폼의 한 칸에 담습니다. 연결이 끊기면 처음부터 다시 하므로,
                      영상은{" "}
                      <Link href="/cheatsheet/general/file#large-files" className="text-primary">
                        큰 파일
                      </Link>
                      처럼 조각으로 보냅니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Send no key to a server that may redirect elsewhere.</strong> Android and a desktop refuse
                      a redirect out of <code>native.csp</code>. iOS follows it first and refuses it after.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>다른 곳으로 리다이렉트할 수 있는 서버에는 키를 보내지 않습니다.</strong> Android와
                      데스크톱은 <code>native.csp</code> 밖으로 가는 리다이렉트를 거절합니다. iOS는 먼저 따라간 다음에
                      거절합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Swiping the app away stops a transfer on iOS</strong>, and the battery saver one on
                      Android. It goes on when the app is opened again. <code>list()</code>, <code>pause()</code>,{" "}
                      <code>resume()</code> and <code>cancel()</code> are there for a screen of your own.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>iOS에서 앱을 밀어서 끄면 전송이 멈추고</strong>, Android에서는 배터리 절약 모드가
                      멈춥니다. 앱을 다시 열면 이어집니다. 전송 화면은 <code>list()</code>, <code>pause()</code>,{" "}
                      <code>resume()</code>, <code>cancel()</code>로 만듭니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A desktop app moves files while it runs.</strong> A browser cannot:{" "}
                      <code>transfers.isSupported("download")</code> is false there.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>데스크톱 앱은 켜져 있는 동안 옮깁니다.</strong> 브라우저에서는 할 수 없어{" "}
                      <code>transfers.isSupported("download")</code>가 false입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Tried on an iPhone 13 mini with iOS 27</strong> and on an Android emulator, not on a real
                      Android phone.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>iOS 27의 iPhone 13 mini에서 시험했습니다.</strong> Android는 에뮬레이터에서만
                      확인했습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <NativeMore to="files#transfers" />
          </Docs.Description>
        </Scroll.Slide>
        <Scroll.Slide id="background-page" title={l.trans({ en: "Work Without a Window", ko: "창 없이 하는 일" })}>
          <Docs.Title>{l.trans({ en: "Work Without a Window", ko: "창 없이 하는 일" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    <code>background.ts</code> beside <code>akan.config.ts</code> says what the app does while nobody
                    looks at it. Its code runs in a page the user never sees, on the phones and the desktops:
                  </span>
                ),
                ko: (
                  <span>
                    <code>akan.config.ts</code> 옆의 <code>background.ts</code>에 아무도 보지 않는 동안 앱이 할 일을
                    적습니다. 휴대폰과 데스크톱 모두 사용자에게 보이지 않는 페이지에서 실행합니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/background.ts"
              code={`import { fetch } from "@apps/myapp/client";
import { refreshSession } from "@libs/shared/webkit";
import { background } from "akanjs/client";
import { badge } from "akanjs/client/native/badge";

export default background({
  push: async ({ data }) => {
    if (data.kind !== "chat") return false;
    await refreshSession("user", fetch.refreshJwt);
    if (badge.isSupported("set")) await badge.set({ count: await fetch.countUnreadChats() });
  },
  transfer: async (end) => {
    if (end.result === "done") await fetch.markMapSaved(end.id);
  },
});`}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    <code>push</code> needs <code>permissions: ["push"]</code>, and <code>transfer</code> needs{" "}
                    <code>background: ["transfers"]</code>. The server wakes the app without showing anything:
                  </span>
                ),
                ko: (
                  <span>
                    <code>push</code>는 <code>permissions: ["push"]</code>, <code>transfer</code>는{" "}
                    <code>background: ["transfers"]</code>가 있어야 합니다. 서버는 화면에 아무것도 띄우지 않고 앱을
                    깨웁니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/lib/chat/chat.service.ts"
              code={`await this.pushNotificationServer.sendSilent(user.notiInfo.deviceTokens, {
  data: { kind: "chat" },
  tag: "chat",
});`}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>It is help, not a promise.</strong> A phone delivers a silent push when it sees fit, a few
                      an hour at most, and an iPhone none after the user swiped the app away. Browsers and desktop apps
                      are skipped. Read the server again when the app opens.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>도움이지 약속이 아닙니다.</strong> 휴대폰은 조용한 푸시를 알맞은 때에 한 시간에 몇 번만
                      전하고, iPhone은 사용자가 앱을 밀어서 끄면 전하지 않습니다. 브라우저와 데스크톱 앱은 건너뜁니다.
                      앱이 열리면 서버를 다시 읽습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A page in front comes first.</strong> If it listens for the push plugin's{" "}
                      <code>received</code> or the transfer's <code>end</code>, it gets the event and the handler does
                      not run.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>화면에 있는 페이지가 먼저입니다.</strong> 푸시 플러그인의 <code>received</code>나 전송의{" "}
                      <code>end</code>를 듣고 있으면 그 페이지가 받고 핸들러는 실행되지 않습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A Bluetooth device has a handler too:</strong> <code>device</code> gets what{" "}
                      <Link href="/cheatsheet/mobile/bluetooth#keep-a-device" className="text-primary">
                        a kept device
                      </Link>{" "}
                      sends.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>블루투스 장치의 핸들러도 있습니다.</strong>{" "}
                      <Link href="/cheatsheet/mobile/bluetooth#keep-a-device" className="text-primary">
                        지켜 둔 장치
                      </Link>
                      가 보낸 값은 <code>device</code>가 받습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>One event at a time, 25 seconds each.</strong> The second argument's <code>signal</code>{" "}
                      aborts at 20. An event whose handler fails goes to the next page that listens, a push with{" "}
                      <code>late: true</code>. One may come twice, when the phone ends the app in the middle.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>한 번에 하나씩, 25초까지입니다.</strong> 두 번째 인자의 <code>signal</code>이 20초에
                      중단을 알립니다. 핸들러가 실패한 이벤트는 다음에 듣는 페이지로 가며, 푸시에는{" "}
                      <code>late: true</code>가 붙습니다. 처리하는 도중에 휴대폰이 앱을 끝내면 같은 이벤트가 두 번 올 수
                      있습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>No component and no store.</strong> The build refuses them and names the import. Plugins
                      that need no window work: <code>badge</code>, <code>filesystem</code>, <code>http</code>,{" "}
                      <code>local-notifications</code>, <code>preferences</code>, <code>secure-storage</code>,{" "}
                      <code>sqlite</code>, <code>widget</code>. <code>secureStorage.getLocked</code> is{" "}
                      <code>UNSUPPORTED</code> there, since nobody is there to confirm.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>컴포넌트와 스토어는 없습니다.</strong> 빌드가 거부하고 import 경로를 알려 줍니다. 창이
                      필요 없는 플러그인은 동작합니다: <code>badge</code>, <code>filesystem</code>, <code>http</code>,{" "}
                      <code>local-notifications</code>, <code>preferences</code>, <code>secure-storage</code>,{" "}
                      <code>sqlite</code>, <code>widget</code>. 확인해 줄 사람이 없으므로{" "}
                      <code>secureStorage.getLocked</code>는 <code>UNSUPPORTED</code>입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Try it in a debug build.</strong>{" "}
                      <code>await background.run("push", {'{ data: { kind: "chat" } }'})</code> runs the handler and
                      answers with its outcome and time. A dev server has no such page: build the app first.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>디버그 빌드에서 시험합니다.</strong>{" "}
                      <code>await background.run("push", {'{ data: { kind: "chat" } }'})</code>가 핸들러를 실행하고
                      결과와 걸린 시간을 답합니다. 개발 서버에는 이 페이지가 없으니 먼저 앱을 빌드합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Nobody has tried it on a real phone yet.</strong> It ran on the iPhone simulator and an
                      Android emulator.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>실제 휴대폰에서는 아직 시험하지 않았습니다.</strong> iPhone 시뮬레이터와 Android
                      에뮬레이터에서 실행했습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <NativeMore to="notifications#background" />
          </Docs.Description>
        </Scroll.Slide>
        <Scroll.Slide id="background-schedule" title={l.trans({ en: "On a Schedule", ko: "정해진 간격으로" })}>
          <Docs.Title>{l.trans({ en: "On a Schedule", ko: "정해진 간격으로" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    With <code>"schedule"</code> in <code>native.background</code>, the <code>schedule</code> handlers
                    of <code>background.ts</code> run again and again, each under a name of its own:
                  </span>
                ),
                ko: (
                  <span>
                    <code>native.background</code>에 <code>"schedule"</code>을 적으면 <code>background.ts</code>의{" "}
                    <code>schedule</code> 핸들러가 저마다의 이름으로 되풀이해서 실행됩니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/background.ts"
              code={`export default background({
  schedule: {
    readAhead: {
      every: "6h",
      run: async ({ signal }) => await saveNews(await fetch.latestNews(), signal),
    },
    tidy: { every: "1d", charging: true, run: async () => await dropOldFiles() },
  },
});`}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>every</code> is the least time between two runs, 15 minutes or more.
                      </strong>{" "}
                      The phone picks the moment. iOS goes by how often the app is used, and an app nobody opens may
                      wait for days. For an exact time, use a local notification or a push.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>every</code>는 두 실행 사이의 최소 간격이며, 15분 이상입니다.
                      </strong>{" "}
                      실행할 순간은 휴대폰이 고릅니다. iOS는 앱을 얼마나 자주 쓰는지를 보며, 열지 않는 앱은 며칠을
                      기다릴 수도 있습니다. 정확한 시각이 필요하면 로컬 알림이나 푸시를 씁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>charging: true</code> waits for a charger
                      </strong>{" "}
                      on a phone, usually at night, and gets five minutes instead of 25 seconds. A network is there on
                      Android, and on iOS for these.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>charging: true</code>는 휴대폰이 충전 중일 때
                      </strong>{" "}
                      실행됩니다. 대개 밤이며, 25초 대신 5분을 씁니다. Android에서는 네트워크가 있을 때 실행되고,
                      iOS에서는 이 핸들러만 그렇습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A desktop app keeps time while it runs.</strong> What it missed runs once after the next
                      start. With <code>desktop: {"{ quitOnLastWindowClosed: false }"}</code> it goes on after its
                      window is closed; give Windows and Linux a tray icon to bring it back with.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>데스크톱 앱은 켜져 있는 동안 시간을 지킵니다.</strong> 놓친 것은 다음에 켤 때 한 번
                      실행합니다. <code>desktop: {"{ quitOnLastWindowClosed: false }"}</code>이면 창을 닫아도 계속 돌며,
                      Windows와 Linux에는 다시 여는 트레이 아이콘을 둡니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The build reads the names and times as they are written,</strong> so write them out. An
                      update over the air may change them. <code>background.run("schedule", "readAhead")</code> of{" "}
                      <code>akanjs/client</code> tries one in a debug build, and <code>schedule.list()</code> of{" "}
                      <code>akanjs/client/native/schedule</code> says when each ran last.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>빌드가 이름과 간격을 적힌 그대로 읽습니다.</strong> 변수로 넘기지 말고 직접 적습니다. OTA
                      업데이트로 바꿀 수 있습니다. 디버그 빌드에서는 <code>akanjs/client</code>의{" "}
                      <code>background.run("schedule", "readAhead")</code>로 시험하고, 마지막으로 실행된 때는{" "}
                      <code>akanjs/client/native/schedule</code>의 <code>schedule.list()</code>가 알려 줍니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Nobody has tried it on a real phone yet.</strong> The system's own timing ran on an
                      Android emulator. The iPhone simulator has none, so there the handler ran by hand.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>실제 휴대폰에서는 아직 시험하지 않았습니다.</strong> 시스템이 정한 때의 실행은 Android
                      에뮬레이터에서 확인했습니다. iPhone 시뮬레이터에는 그 기능이 없어 핸들러를 직접 실행했습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <NativeMore to="notifications#schedule" />
          </Docs.Description>
        </Scroll.Slide>
        <Scroll.Slide id="background-track" title={l.trans({ en: "Record the Way", ko: "이동 경로 기록" })}>
          <Docs.Title>{l.trans({ en: "Record the Way", ko: "이동 경로 기록" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    A run or a delivery goes on in the pocket. Write <code>permissions: ["location"]</code> and{" "}
                    <code>background: ["location"]</code>, and start a track where the user can see it:
                  </span>
                ),
                ko: (
                  <span>
                    달리기나 배달은 휴대폰을 주머니에 넣어도 이어집니다. <code>permissions: ["location"]</code>과{" "}
                    <code>background: ["location"]</code>을 적고, 사용자가 보는 화면에서 기록을 시작합니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/useRun.tsx"
              code={`import { track } from "akanjs/client/native/track";

await track.start({ title: "Recording your run", distance: 20 });
const stopDrawing = track.listen("point", (point) => drawPoint(point));

const { points } = await track.points({ after: lastDrawnAt });
await track.stop();`}
            />
            <Code.Snippet
              className="w-full"
              title="apps/myapp/background.ts"
              code={`export default background({
  positions: async ({ points }) => await fetch.addRunPoints(points),
});`}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The points are in a file</strong> until the next track starts or the user signs out.{" "}
                      <code>point</code> draws the way on the screen, and <code>points()</code> brings what came while
                      the page slept. <code>append: true</code> goes on with the last track.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>지점은 파일에 남습니다.</strong> 다음 기록을 시작하거나 로그아웃할 때까지 있습니다.
                      화면에서는 <code>point</code>로 그리고, 페이지가 잠든 동안의 지점은 <code>points()</code>로
                      읽습니다. <code>append: true</code>는 지난 기록에 이어서 씁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>positions</code> gets the new points
                      </strong>{" "}
                      about once a minute while the phone moves, 500 at most, and the rest at <code>stop()</code>. What
                      it fails to send comes again with the next ones.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>positions</code>가 새 지점을 받습니다.
                      </strong>{" "}
                      움직이는 동안 1분에 한 번쯤, 한 번에 500개까지이며 나머지는 <code>stop()</code> 때 옵니다. 보내지
                      못한 지점은 다음 것과 함께 다시 옵니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The user sees it all the time:</strong> the location mark on an iPhone, a notification
                      with your title on Android. "While in use" is permission enough.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>기록 중임이 늘 보입니다.</strong> iPhone은 위치 표시, Android는 적은 제목의 알림을
                      띄웁니다. 권한은 "앱을 사용하는 동안"이면 충분합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Swiping the app away ends the track on an iPhone</strong> and not on Android. When the app
                      starts again, <code>getState()</code> tells whether it still records.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>앱을 밀어서 끄면 iPhone에서는 기록이 끝나고</strong> Android에서는 이어집니다. 앱을 다시
                      켜면 <code>getState()</code>로 아직 기록 중인지 확인합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Nobody has tried it on a real phone yet.</strong> It ran on the iPhone simulator and an
                      Android emulator, with a made-up route.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>실제 휴대폰에서는 아직 시험하지 않았습니다.</strong> iPhone 시뮬레이터와 Android
                      에뮬레이터가 만든 경로로 실행했습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <NativeMore to="device#track" />
          </Docs.Description>
        </Scroll.Slide>
        <Scroll.Slide id="background-places" title={l.trans({ en: "At a Place", ko: "장소에 닿으면" })}>
          <Docs.Title>{l.trans({ en: "At a Place", ko: "장소에 닿으면" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    The phone wakes the app where it comes to a place or leaves it. This asks for the location at all
                    times, so write your own reason for it; the build stops without one:
                  </span>
                ),
                ko: (
                  <span>
                    휴대폰이 어떤 장소에 닿거나 떠날 때 앱을 깨웁니다. 위치를 항상 허용받아야 하므로 이유를 직접
                    적습니다. 없으면 빌드가 멈춥니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/akan.config.ts"
              code={`native: {
  permissions: ["location"],
  background: ["places"],
  ios: {
    infoPlist: {
      NSLocationAlwaysAndWhenInUseUsageDescription: "Tells you when your order is ready near the shop.",
    },
  },
},`}
            />
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/useShopPlaces.tsx"
              code={`import { places } from "akanjs/client/native/places";

let permission = await places.requestPermission();
if (permission.location === "granted") permission = await places.requestPermission();
if (permission.always === "granted")
  await places.set({ places: [{ id: shop.id, latitude: 37.5665, longitude: 126.978, radius: 150 }] });`}
            />
            <Code.Snippet
              className="w-full"
              title="apps/myapp/background.ts"
              code={`export default background({
  place: async ({ id, event }) => {
    if (event !== "enter") return false;
    await localNotifications.schedule({ notifications: [{ id: 1, title: "Your order is ready", body: id }] });
  },
});`}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The permission takes two steps:</strong> "while in use", then "always". Say why on your
                      own screen before the second. iOS asks it once, and Android opens the app's page in the settings.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>권한은 두 단계입니다.</strong> "앱을 사용하는 동안" 다음에 "항상"을 묻습니다. 두 번째를
                      묻기 전에 앱 화면에서 이유를 설명합니다. iOS는 한 번만 묻고, Android는 설정의 앱 화면을 엽니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>At most 20 places, 100 meters or wider.</strong> <code>set()</code> takes the place of the
                      last list. An iPhone notices within minutes. Android looks every half hour, and never with the
                      battery saver on, so a short visit may pass unseen there.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>20곳까지, 반지름은 100미터 이상입니다.</strong> <code>set()</code>은 앞의 목록을
                      대신합니다. iPhone은 몇 분 안에 알아차립니다. Android는 30분마다 확인하고 배터리 절약 모드에서는
                      확인하지 않으므로 잠깐 들른 것은 놓칠 수 있습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>An iPhone watches them longer than the app does.</strong> Before you drop{" "}
                      <code>places</code> from an app, ship a version that calls{" "}
                      <code>{"places.set({ places: [] })"}</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>iPhone은 앱이 그만둔 뒤에도 지켜봅니다.</strong> 앱에서 <code>places</code>를 빼기 전에{" "}
                      <code>{"places.set({ places: [] })"}</code>를 부르는 버전을 먼저 냅니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Both stores ask about it.</strong> Google wants a form, a video, a notice in the app and a
                      privacy policy, and refuses an app that works without it. A release build prints what to prepare.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>두 스토어 모두 이유를 묻습니다.</strong> Google은 양식, 영상, 앱 안의 안내,
                      개인정보처리방침을 요구하고, 없어도 되는 앱이면 거절합니다. 준비할 것은 릴리스 빌드가 알려 줍니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Nobody has tried it on a real phone yet.</strong> It ran on the iPhone simulator and an
                      Android emulator, with made-up positions.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>실제 휴대폰에서는 아직 시험하지 않았습니다.</strong> iPhone 시뮬레이터와 Android
                      에뮬레이터가 만든 위치로 실행했습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <NativeMore to="device#places" />
          </Docs.Description>
        </Scroll.Slide>
        <Scroll.Slide id="background-recording" title={l.trans({ en: "Record Sound", ko: "소리 녹음" })}>
          <Docs.Title>{l.trans({ en: "Record Sound", ko: "소리 녹음" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    With <code>permissions: ["microphone"]</code> and <code>background: ["recording"]</code>, a
                    recording the user starts goes on when the phone is locked. Record as in a browser, and write each
                    piece to a file:
                  </span>
                ),
                ko: (
                  <span>
                    <code>permissions: ["microphone"]</code>과 <code>background: ["recording"]</code>을 적으면 사용자가
                    시작한 녹음이 화면을 잠가도 이어집니다. 브라우저에서처럼 녹음하고, 조각마다 파일에 씁니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/useInterview.tsx"
              code={`const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
const recorder = new MediaRecorder(stream);
const path = recorder.mimeType.includes("mp4") ? "interview.m4a" : "interview.webm";
let written = Promise.resolve();
recorder.ondataavailable = ({ data }) => {
  const url = URL.createObjectURL(data);
  written = written
    .then(() => filesystem.writeFile({ base: "data", path, url, append: true }))
    .finally(() => URL.revokeObjectURL(url));
};
recorder.start(5_000);

recorder.stop();
for (const track of stream.getTracks()) track.stop();`}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Start it on the screen.</strong> Android shows a notification with the page's title until
                      the last track is stopped, and an iPhone its orange dot. Neither lets an app begin to record
                      behind another one.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>화면에서 시작합니다.</strong> 마지막 트랙을 멈출 때까지 Android는 페이지 제목으로 알림을,
                      iPhone은 주황색 점을 보여 줍니다. 다른 앱 뒤에서 녹음을 시작하는 것은 둘 다 막습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A file outlives the page.</strong> Swiping the app away ends the page and the recording,
                      and what was only in memory is gone.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>파일은 페이지보다 오래 남습니다.</strong> 앱을 밀어서 끄면 페이지와 녹음이 끝나고,
                      메모리에만 있던 것은 사라집니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Only the microphone goes on.</strong> The camera stops when the app leaves the screen, and
                      so does Web Audio on an iPhone: give the recorder the stream itself. A phone call interrupts both.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>이어지는 것은 마이크뿐입니다.</strong> 카메라는 앱이 화면을 떠나면 멈추고, iPhone에서는
                      Web Audio도 멈춥니다. 녹음기에는 스트림을 그대로 줍니다. 전화가 오면 끊깁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Nobody has tried it on a real phone yet.</strong> It ran on an Android emulator. The
                      iPhone simulator has no microphone, so on an iPhone it has not run at all.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>실제 휴대폰에서는 아직 시험하지 않았습니다.</strong> Android 에뮬레이터에서 실행했습니다.
                      시뮬레이터에는 마이크가 없어 iPhone에서는 실행해 본 적이 없습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Scroll.Slide id="background-sign-out" title={l.trans({ en: "Signing Out", ko: "로그아웃" })}>
          <Docs.Title>{l.trans({ en: "Signing Out", ko: "로그아웃" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    What waits on the device belongs to the person who was signed in when it came. It is given to nobody
                    else, and goes when they sign out or somebody else signs in.
                  </span>
                ),
                ko: (
                  <span>
                    기기에서 기다리는 것은 들어올 때 로그인해 있던 사람의 것입니다. 다른 사람에게는 가지 않으며, 그
                    사람이 로그아웃하거나 다른 사람이 로그인하면 지워집니다.
                  </span>
                ),
              })}
            </div>
            <Docs.Table
              stacked
              columns={[
                { key: "what", label: l.trans({ en: "What waits", ko: "기다리는 것" }) },
                { key: "whose", label: l.trans({ en: "Whose", ko: "누구 것" }) },
                { key: "goes", label: l.trans({ en: "At a sign-out", ko: "로그아웃하면" }) },
                { key: "app", label: l.trans({ en: "What the app does before", ko: "그 전에 앱이 할 일" }) },
              ]}
              rows={[
                {
                  what: l.trans({ en: "An event no handler took", ko: "핸들러가 받지 못한 이벤트" }),
                  whose: l.trans({ en: "The person's", ko: "그 사람" }),
                  goes: l.trans({ en: "Goes", ko: "지워집니다" }),
                  app: l.trans({ en: "Nothing.", ko: "없습니다." }),
                },
                {
                  what: l.trans({ en: "A download or an upload", ko: "내려받기와 올리기" }),
                  whose: l.trans({ en: "The person's", ko: "그 사람" }),
                  goes: l.trans({ en: "Cancelled, no end told", ko: "취소되고 end가 오지 않습니다" }),
                  app: l.trans({ en: "Asks whether to wait for it.", ko: "끝날 때까지 기다릴지 묻습니다." }),
                },
                {
                  what: l.trans({ en: "A track and its points", ko: "경로 기록과 그 지점" }),
                  whose: l.trans({ en: "The person's", ko: "그 사람" }),
                  goes: l.trans({ en: "Ends and goes", ko: "기록이 끝나고 지워집니다" }),
                  app: l.trans({
                    en: "Calls stop(), then background.left(), which hands over the rest.",
                    ko: "stop()을 부르고, 남은 지점을 넘기는 background.left()를 부릅니다.",
                  }),
                },
                {
                  what: l.trans({ en: "The places to watch", ko: "지켜보는 장소" }),
                  whose: l.trans({ en: "The person's", ko: "그 사람" }),
                  goes: l.trans({ en: "No longer watched", ko: "더 지켜보지 않습니다" }),
                  app: l.trans({
                    en: "Nothing. It sets them again after a sign-in.",
                    ko: "없습니다. 로그인한 뒤에 다시 정합니다.",
                  }),
                },
                {
                  what: l.trans({ en: "A kept Bluetooth device and its values", ko: "지켜 둔 블루투스 장치와 그 값" }),
                  whose: l.trans({ en: "The person's", ko: "그 사람" }),
                  goes: l.trans({ en: "Let go, values deleted", ko: "연결을 놓고 값을 지웁니다" }),
                  app: l.trans({
                    en: "Calls background.left(), which hands over the rest, and keeps it again after a sign-in.",
                    ko: "남은 값을 넘기는 background.left()를 부르고, 로그인한 뒤에 다시 지켜 둡니다.",
                  }),
                },
                {
                  what: l.trans({ en: "A schedule", ko: "정해진 간격으로 하는 일" }),
                  whose: l.trans({ en: "The app's", ko: "앱" }),
                  goes: l.trans({ en: "Stays", ko: "남습니다" }),
                  app: l.trans({
                    en: "Nothing. The handler asks who is signed in.",
                    ko: "없습니다. 핸들러가 누가 로그인했는지 확인합니다.",
                  }),
                },
                {
                  what: l.trans({
                    en: "Files, recordings, preferences, set notifications",
                    ko: "파일, 녹음, 설정값, 예약한 알림",
                  }),
                  whose: l.trans({ en: "The app's", ko: "앱" }),
                  goes: l.trans({ en: "Stays", ko: "남습니다" }),
                  app: l.trans({ en: "Deletes the person's own.", ko: "그 사람의 것을 지웁니다." }),
                },
              ]}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    Ask what is left before you sign somebody out, by the names of the handlers. It is empty in a
                    browser:
                  </span>
                ),
                ko: (
                  <span>로그아웃하기 전에 무엇이 남았는지 핸들러 이름으로 묻습니다. 브라우저에서는 비어 있습니다:</span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/ui/SignOut.tsx"
              code={`const left = await background.left(); // { positions: 140, transfer: 2 }
if (left.positions || left.transfer) return setIsAsking(true); // "2 files are not sent yet"
await st.do.signoutUser();`}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A session that ends by itself deletes nothing.</strong> The same person finds it all when
                      they sign in again. On a phone people share it waits, and goes on, until somebody signs in: sign
                      each person out.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>세션이 저절로 끝나면 아무것도 지우지 않습니다.</strong> 같은 사람이 다시 로그인하면 모두
                      그대로입니다. 여럿이 쓰는 휴대폰에서는 누군가 로그인할 때까지 남아 이어지므로, 쓰던 사람을
                      로그아웃시킵니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The token says who somebody is:</strong> its claims with an <code>id</code>,{" "}
                      <code>sub</code> and <code>userId</code>, or <code>self</code> alone. Another plan is the same
                      person. Another workspace <code>id</code> is not, and neither is another account on a server the
                      app moves to: what waited goes.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>누구인지는 토큰으로 압니다.</strong> <code>id</code>가 있는 클레임과 <code>sub</code>,{" "}
                      <code>userId</code>를 보고, <code>self</code>가 있으면 그것만 봅니다. 요금제가 바뀌어도 같은
                      사람입니다. 워크스페이스 <code>id</code>가 바뀌거나 다른 서버로 옮겨 계정이 달라지면 다른 사람으로
                      보고, 기다리던 것을 지웁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>What came while nobody was signed in</strong> goes to whoever signs in next.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>아무도 로그인하지 않은 동안 들어온 것은</strong> 다음에 로그인하는 사람에게 갑니다.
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
