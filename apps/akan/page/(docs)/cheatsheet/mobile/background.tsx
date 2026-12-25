import { usePage } from "@apps/akan/client";
import { Code, Docs, DocsToc } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "Native: 백그라운드 | Akan.js" : "Native: Background | Akan.js";
    const description =
      lang === "ko"
        ? "앱이 화면에서 사라진 뒤에도 이어지는 소리와 잠금 화면 제어."
        : "Sound that plays on after the app leaves the screen, with the controls of the lock screen.";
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
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
