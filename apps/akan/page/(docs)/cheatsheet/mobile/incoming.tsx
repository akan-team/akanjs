import { usePage } from "@apps/akan/client";
import { Code, Divider, Docs, DocsToc, NativeMore } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "Native: 공유와 파일 받기 | Akan.js" : "Native: Shares And Files | Akan.js";
    const description =
      lang === "ko"
        ? "다른 앱이 공유한 항목과 앱으로 연 파일을 받기."
        : "Take what other apps share with your app, and the files people open with it.";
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

    const platformColumns = [
      { key: "ios", label: "iPhone" },
      { key: "android", label: "Android" },
      { key: "macos", label: "Mac" },
      { key: "web", label: l.trans({ en: "Installed web app", ko: "설치한 웹 앱" }) },
    ];
    const shareGroups = [
      {
        label: "share",
        rows: [
          {
            name: "text",
            desc: l.trans({ en: "Plain text.", ko: "일반 텍스트입니다." }),
            marks: { ios: true, android: true, macos: true, web: true },
          },
          {
            name: "links",
            desc: l.trans({
              en: "A web address, told apart from the words before it.",
              ko: "웹 주소이며, 앞에 붙은 글과 나눠 줍니다.",
            }),
            marks: { ios: true, android: true, macos: true, web: true },
          },
          {
            name: "files",
            desc: l.trans({
              en: "MIME types, up to `maxFiles` (10) at once.",
              ko: "MIME 타입입니다. 한 번에 `maxFiles`(10)개까지 받습니다.",
            }),
            marks: { ios: true, android: true, macos: true, web: true },
          },
        ],
      },
    ];

    const openColumns = [
      { key: "phone", label: l.trans({ en: "iPhone, Android", ko: "iPhone, Android" }) },
      { key: "desktop", label: l.trans({ en: "Desktop app", ko: "데스크톱 앱" }) },
      { key: "web", label: l.trans({ en: "Web app in Chrome, Edge", ko: "Chrome, Edge 웹 앱" }) },
    ];
    const openGroups = [
      {
        label: "documents",
        rows: [
          {
            name: "name, mime",
            desc: l.trans({
              en: "What the system calls the file, and its MIME type. `image/*` names a family.",
              ko: "시스템이 보여 줄 파일 이름과 MIME 타입입니다. `image/*`처럼 묶어 적을 수 있습니다.",
            }),
            marks: { phone: true, desktop: true, web: true },
          },
          {
            name: "extensions",
            desc: l.trans({
              en: "Without the dot. A common type brings its own.",
              ko: "점 없이 적습니다. 흔한 타입은 적지 않아도 됩니다.",
            }),
            marks: { phone: true, desktop: true, web: true },
          },
          {
            name: 'role: "owner"',
            desc: l.trans({
              en: "A type your app makes, so the system learns it from the app.",
              ko: "이 앱이 만드는 타입입니다. 시스템이 앱에서 그 타입을 알게 됩니다.",
            }),
            marks: { phone: true, desktop: true },
          },
          {
            name: "uti",
            desc: l.trans({
              en: "Apple's identifier of a type another app defines, such as `com.google.earth.kml`.",
              ko: "다른 앱이 정한 타입의 Apple 식별자입니다. 예: `com.google.earth.kml`.",
            }),
            marks: { phone: true, desktop: true },
          },
        ],
      },
    ];

    const itemRows = [
      {
        key: "id",
        type: "string",
        desc: l.trans({
          en: "The same until `done`, after a restart too.",
          ko: "`done`할 때까지 같고, 다시 실행해도 바뀌지 않습니다.",
        }),
      },
      {
        key: "kind",
        type: '"share" | "open"',
        desc: l.trans({
          en: "Shared by another app, or a file opened with yours.",
          ko: "다른 앱이 공유한 항목인지, 이 앱으로 연 파일인지입니다.",
        }),
      },
      {
        key: "title, text, url",
        type: "string?",
        desc: l.trans({
          en: "What the other app sent. Each may be missing.",
          ko: "다른 앱이 보낸 값입니다. 저마다 없을 수 있습니다.",
        }),
      },
      {
        key: "target",
        type: "string?",
        desc: l.trans({
          en: "The `id` of the chat or person it was shared to, on Android.",
          ko: "Android에서 공유한 대화나 사람의 `id`입니다.",
        }),
      },
      {
        key: "files",
        type: "{ url, name, mime, size, document? }[]",
        desc: l.trans({
          en: "On the device. `url` works in an `<img>` as it is, and `document` saves into an opened file.",
          ko: "기기에 있는 파일입니다. `url`은 `<img>`에 바로 쓰고, 앱으로 연 파일은 `document`로 저장합니다.",
        }),
      },
      {
        key: "skipped",
        type: "{ name, reason }[]",
        desc: l.trans({
          en: "What was left out: `type`, `size`, `count` or `unreadable`.",
          ko: "받지 못한 것입니다. 이유는 `type`, `size`, `count`, `unreadable`입니다.",
        }),
      },
    ];

    const againColumns = [
      { key: "ios", label: "iPhone" },
      { key: "android", label: "Android" },
      { key: "desktop", label: l.trans({ en: "Desktop app", ko: "데스크톱 앱" }) },
      { key: "web", label: l.trans({ en: "Chrome, Edge on a computer", ko: "컴퓨터의 Chrome, Edge" }) },
    ];
    const againGroups = [
      {
        label: "recent",
        rows: [
          {
            name: l.trans({ en: "Picked with keep", ko: "keep으로 고른 파일" }),
            desc: l.trans({ en: "Found again after a restart.", ko: "앱을 다시 켜도 찾습니다." }),
            marks: { ios: true, android: true, desktop: true, web: true },
          },
          {
            name: l.trans({ en: "Opened with the app", ko: "앱으로 연 파일" }),
            desc: l.trans({
              en: "Without a mark `lasting` is false: it can be saved until the app is closed.",
              ko: "표시가 없으면 `lasting`이 false입니다. 앱을 닫을 때까지 저장할 수 있습니다.",
            }),
            marks: { ios: true, desktop: true, web: true },
          },
          {
            name: l.trans({ en: "Moved or renamed", ko: "옮기거나 이름을 바꾼 파일" }),
            desc: l.trans({
              en: "Without a mark the answer is `gone`, and the person picks it again.",
              ko: "표시가 없으면 답이 `gone`이고, 사용자가 다시 고릅니다.",
            }),
            marks: { ios: true },
          },
        ],
      },
    ];

    const reasonRows = [
      {
        key: "changed",
        type: "reason",
        desc: l.trans({
          en: "Another app saved it since your page read it. Ask, then save with `overwrite: true` or open it again.",
          ko: "페이지가 읽은 뒤 다른 앱이 저장했습니다. 사용자에게 묻고 `overwrite: true`로 저장하거나 다시 엽니다.",
        }),
      },
      {
        key: "gone",
        type: "reason",
        desc: l.trans({
          en: "Deleted, moved, or no longer the app's to open.",
          ko: "지워졌거나, 옮겨졌거나, 앱이 더는 열 수 없는 파일입니다.",
        }),
      },
      {
        key: "refused",
        type: "reason",
        desc: l.trans({
          en: "It is there, but the system or the person does not let the app write it.",
          ko: "파일은 있지만 시스템이나 사용자가 쓰기를 허용하지 않습니다.",
        }),
      },
      {
        key: "size",
        type: "reason",
        desc: l.trans({ en: "No room left for it.", ko: "저장할 공간이 없습니다." }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="share-setup" title={l.trans({ en: "Join The Share Sheet", ko: "공유 목록에 넣기" })}>
          <Docs.Title>{l.trans({ en: "Join The Share Sheet", ko: "공유 목록에 넣기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    Name what your app takes in <code>native.incoming</code>, and it appears in the share sheet for it.
                    What arrives is kept on the device, and <code>page</code> shows it when the app opens.
                  </span>
                ),
                ko: (
                  <span>
                    앱이 받을 것을 <code>native.incoming</code>에 적으면 그 공유 목록에 앱이 나타납니다. 받은 항목은
                    기기에 보관되고, 앱이 열리면 <code>page</code>가 보여 줍니다.
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/akan.config.ts"
              code={`native: {
  incoming: {
    page: "/incoming",
    share: { text: true, links: true, files: ["image/*", "application/pdf"] },
  },
},`}
            />
            <Docs.Matrix
              type={l.trans({ en: "Field", ko: "필드" })}
              columns={platformColumns}
              groups={shareGroups}
              markLabel={l.trans({ en: "Supported", ko: "지원" })}
              emptyLabel={l.trans({ en: "Not available", ko: "없음" })}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Android opens the app, an iPhone and a Mac only save.</strong> Their share sheet shows
                      that the item is saved, and the page shows it the next time the app opens, at once in a Mac app
                      that runs. On an iPhone with notifications allowed, one brings the person there.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>Android는 앱을 열고, iPhone과 Mac은 저장만 합니다.</strong> 공유 목록이 저장했다고 알려 준
                      뒤, 다음에 앱을 열 때 페이지가 보여 줍니다. 실행 중인 Mac 앱은 바로 보여 줍니다. iPhone에서 알림을
                      허용했다면 알림을 눌러 바로 갈 수 있습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>An iPhone build needs an App Group.</strong> Add <code>group.&lt;bundle id&gt;</code> (or{" "}
                      <code>native.appGroup</code>) to the App IDs of the app and of{" "}
                      <code>&lt;bundle id&gt;.share</code>, with a profile for each.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>iPhone 빌드에는 App Group이 필요합니다.</strong> 앱과 <code>&lt;bundle id&gt;.share</code>{" "}
                      App ID에 <code>group.&lt;bundle id&gt;</code>(또는 <code>native.appGroup</code>)를 추가하고 각각
                      프로파일을 만듭니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A Mac build needs an Apple certificate.</strong> Sign it with <code>--sign</code>; it
                      needs no App Group on the developer site and no profile. Another build stays out of the share
                      sheet and says so.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>Mac 빌드에는 Apple 인증서가 필요합니다.</strong> <code>--sign</code>으로 서명합니다.
                      개발자 사이트의 App Group이나 프로파일은 필요 없습니다. 인증서 없는 빌드는 공유 목록에 나타나지
                      않으며, 빌드가 그렇게 알려 줍니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Tried on an iPhone 13 mini with iOS 27</strong> and on an Android emulator, not on a real
                      Android phone. On a Mac its parts were tested, not yet the share sheet itself.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>iOS 27의 iPhone 13 mini에서 시험했습니다.</strong> Android는 에뮬레이터에서만 확인했고,
                      Mac은 부분별로만 시험했으며 공유 목록에서는 아직 해 보지 않았습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <div>
              {l.trans({
                en: (
                  <span>
                    A web app names the same page in its manifest. Chrome and Edge offer it once the app is installed,
                    and shared files stay in the browser: your server never gets them. Leave <code>files</code> out for
                    text and links alone.
                  </span>
                ),
                ko: (
                  <span>
                    웹 앱은 같은 페이지를 매니페스트에 적습니다. 앱을 설치하면 Chrome과 Edge의 공유 목록에 나타나고,
                    공유한 파일은 서버로 가지 않고 브라우저에 남습니다. 텍스트와 링크만 받으려면 <code>files</code>를
                    뺍니다.
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/page/_layout.tsx"
              code={`import { rootLayout, shareTarget } from "akanjs/client";

export default rootLayout()
  .manifest({
    name: "My App",
    startUrl: "/",
    display: "standalone",
    shareTarget: shareTarget("/incoming", { files: ["image/*"], maxFiles: 5 }),
  })
  .render(({ children }) => <>{children}</>);`}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide
          id="share-targets"
          title={l.trans({ en: "Share Straight To A Chat", ko: "대화로 바로 공유하기" })}
        >
          <Docs.Title>{l.trans({ en: "Share Straight To A Chat", ko: "대화로 바로 공유하기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    Android's share sheet can show chats or people of your app above the apps. Name them with{" "}
                    <code>setTargets</code>; the one tapped comes back as the item's <code>target</code>:
                  </span>
                ),
                ko: (
                  <span>
                    Android 공유 목록은 앱보다 위에 이 앱의 대화나 사람을 보여 줄 수 있습니다. <code>setTargets</code>로
                    알려 주면, 누른 것이 항목의 <code>target</code>으로 돌아옵니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/useShareTargets.tsx"
              code={`import { incoming } from "akanjs/client/native/incoming";

if (incoming.isSupported("setTargets"))
  await incoming.setTargets({
    targets: chats.map(({ id, name, photo }) => ({ id, title: name, icon: photo })),
  });`}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Call it again when the chats change.</strong> Each call replaces the list, the most
                      important first; the system shows a few of them. <code>icon</code> is an <code>https:</code>{" "}
                      address, a <code>data:</code> URL or a file's <code>url</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>대화가 바뀌면 다시 부릅니다.</strong> 부를 때마다 목록 전체가 바뀝니다. 중요한 것부터
                      적으면 시스템이 그중 몇 개를 보여 줍니다. <code>icon</code>은 <code>https:</code> 주소,{" "}
                      <code>data:</code> URL, 파일의 <code>url</code> 가운데 하나입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Check the target on the server.</strong> The person may have left that chat since.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>서버에서 target을 확인합니다.</strong> 그 사이 대화에서 나갔을 수 있습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Signing out takes the targets away,</strong> with their names and pictures. They also show
                      in the menu of the app's icon, after your shortcuts.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>로그아웃하면 이름과 사진까지 모두 사라집니다.</strong> 앱 아이콘 메뉴에도 바로가기 뒤에
                      나타납니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="open-files" title={l.trans({ en: "Open Files", ko: "파일 열기" })}>
          <Docs.Title>{l.trans({ en: "Open Files", ko: "파일 열기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    With <code>native.incoming.documents</code>, people open files with your app: from{" "}
                    <em>Open with</em>, by a double click, or from another app. A file opens the same <code>page</code>.
                  </span>
                ),
                ko: (
                  <span>
                    <code>native.incoming.documents</code>에 적은 파일은 <em>다음으로 열기</em>, 더블 클릭, 다른 앱에서
                    이 앱으로 열 수 있습니다. 파일을 열면 같은 <code>page</code>가 열립니다.
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/akan.config.ts"
              code={`native: {
  incoming: {
    page: "/incoming",
    documents: [
      { name: "Board", mime: "application/vnd.myapp.board", extensions: ["board"], role: "owner" },
      { name: "PDF", mime: "application/pdf" },
    ],
  },
},`}
            />
            <Docs.Matrix
              type={l.trans({ en: "Field", ko: "필드" })}
              columns={openColumns}
              groups={openGroups}
              markLabel={l.trans({ en: "Supported", ko: "지원" })}
              emptyLabel={l.trans({ en: "Not available", ko: "없음" })}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A desktop app gets the file itself.</strong> Phones, browsers and a share get a copy.{" "}
                      <code>done</code> removes the copy and never the person's file; a file moved since is in{" "}
                      <code>skipped</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>데스크톱 앱은 원본 파일을 받습니다.</strong> 폰과 브라우저, 공유로 받은 파일은
                      복사본입니다. <code>done</code>은 복사본만 지우고 원본은 지우지 않습니다. 그 사이 옮긴 파일은{" "}
                      <code>skipped</code>에 들어갑니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The person picks the default app.</strong> Yours joins the <em>Open with</em> list. On a
                      Mac it may open a type by default that no other app names exactly, until the person chooses.
                      Windows and Linux list it once it has been started, a <code>.deb</code> as soon as it is
                      installed.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>기본 앱은 사용자가 고릅니다.</strong> 이 앱은 <em>다음으로 열기</em> 목록에 들어갑니다.
                      Mac에서는 그 타입을 정확히 적은 다른 앱이 없으면, 사용자가 고르기 전까지 이 앱이 기본으로 열 수
                      있습니다. Windows와 Linux에서는 앱을 한 번 실행한 뒤부터, <code>.deb</code>는 설치하자마자
                      보입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Android may miss your own type.</strong> A file app that gives neither the MIME type nor
                      the file name does not offer your app. Take the file through <code>share</code> there.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>Android는 직접 만든 타입을 놓칠 수 있습니다.</strong> MIME 타입도 파일 이름도 알려 주지
                      않는 파일 앱에는 이 앱이 나타나지 않습니다. 그때는 <code>share</code>로 받습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Nobody has tried it on a real phone yet.</strong> It ran on the iPhone simulator, an
                      Android emulator, a Mac and a Linux without a screen. On Windows only its parts were tested.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>실제 휴대폰에서는 아직 시험하지 않았습니다.</strong> iPhone 시뮬레이터, Android
                      에뮬레이터, Mac, 화면 없는 Linux에서 실행했습니다. Windows는 부분별 테스트만 했습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <div>
              {l.trans({
                en: (
                  <span>
                    An installed web app lists the files in its manifest. There, tell your own type by the file's name:
                  </span>
                ),
                ko: (
                  <span>설치한 웹 앱은 매니페스트에 파일을 적습니다. 직접 만든 타입은 파일 이름으로 구분합니다:</span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/page/_layout.tsx"
              code={`.manifest({
  name: "My App",
  startUrl: "/",
  display: "standalone",
  fileHandlers: [{ action: "/incoming", accept: { "application/vnd.myapp.board": [".board"] } }],
})`}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="incoming-page" title={l.trans({ en: "Show And Save", ko: "보여 주고 저장하기" })}>
          <Docs.Title>{l.trans({ en: "Show And Save", ko: "보여 주고 저장하기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    <code>useIncoming</code> lists what arrived for the signed-in account. Show it, save it when the
                    person says so, then call <code>done</code>:
                  </span>
                ),
                ko: (
                  <span>
                    <code>useIncoming</code>은 로그인한 계정에 온 항목을 돌려줍니다. 화면에 보여 주고, 사용자가 저장을
                    누르면 저장한 뒤 <code>done</code>을 부릅니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/ui/SharedNotes.tsx"
              code={`"use client";
import { st, usePage } from "@apps/myapp/client";
import { useIncoming } from "akanjs/webkit";

export const SharedNotes = () => {
  const { l } = usePage();
  const { items, receiving, done } = useIncoming();
  return (
    <>
      {items.map((item) => (
        <article key={item.id}>
          <p>{item.text ?? item.title}</p>
          <p>{item.url}</p>
          {item.files.map((file) => (
            <img key={file.url} src={file.url} alt={file.name} />
          ))}
          <button
            onClick={async () => {
              await st.do.saveSharedNote(item);
              await done(item.id);
            }}
          >
            {l("note.signal.save")}
          </button>
        </article>
      ))}
      {receiving > 0 ? <p>{l("note.receiving")}</p> : null}
    </>
  );
};`}
            />
            <Docs.OptionTable items={itemRows} />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Never save without a press.</strong> Any app, link or web page can send an item, so treat
                      it as you would treat text typed by a stranger. A file comes from a stranger too: show an SVG with{" "}
                      <code>{"<img>"}</code> only, never in a frame.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>누르기 전에는 저장하지 않습니다.</strong> 어떤 앱, 링크, 웹 페이지든 항목을 보낼 수
                      있으니, 모르는 사람이 입력한 글처럼 다룹니다. 파일도 모르는 사람이 보낸 것이니, SVG는{" "}
                      <code>{"<img>"}</code>
                      로만 보여 주고 프레임에는 넣지 않습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Send the id along.</strong> A save that reached the server but lost its answer is tried
                      again; the item's <code>id</code> lets the server see it twice and store it once.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>id를 함께 보냅니다.</strong> 서버에 닿았지만 응답을 놓친 저장은 다시 시도됩니다. 항목의{" "}
                      <code>id</code>가 있으면 서버가 같은 저장을 알아보고 한 번만 남깁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Upload a file as a File.</strong>{" "}
                      <code>{"new File([await fileBlob(file)], file.name, { type: file.mime })"}</code>, with{" "}
                      <code>fileBlob</code> from <code>akanjs/client/native</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>파일은 File로 만들어 올립니다.</strong>{" "}
                      <code>{"new File([await fileBlob(file)], file.name, { type: file.mime })"}</code>이며,{" "}
                      <code>fileBlob</code>은 <code>akanjs/client/native</code>에서 가져옵니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>An item belongs to one account.</strong> It goes to whoever is signed in when it arrives,
                      or to the next to sign in, and leaves the inbox after seven days. The inbox holds 500 MB.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>항목은 한 계정의 것입니다.</strong> 도착할 때 로그인한 사람에게, 아무도 없었으면 다음에
                      로그인하는 사람에게 갑니다. 7일이 지나면 보관함에서 빠지며, 보관함은 500MB까지입니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <NativeMore to="files#incoming" />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="save-in-place" title={l.trans({ en: "Save In Place", ko: "원본에 저장하기" })}>
          <Docs.Title>{l.trans({ en: "Save In Place", ko: "원본에 저장하기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    A file opened with your app, or picked with <code>keep</code>, carries a <code>document</code>.{" "}
                    <code>documents</code> saves into that same file and lists the last 100. Name{" "}
                    <code>file-picker</code> and <code>documents</code> in <code>native.plugins</code>;{" "}
                    <code>incoming.documents</code> brings the second by itself.
                  </span>
                ),
                ko: (
                  <span>
                    앱으로 연 파일과 <code>keep</code>으로 고른 파일에는 <code>document</code>가 있습니다.{" "}
                    <code>documents</code>는 바로 그 파일에 저장하고, 최근 100개를 돌려줍니다.{" "}
                    <code>native.plugins</code>에 <code>file-picker</code>와 <code>documents</code>를 적습니다.{" "}
                    <code>incoming.documents</code>를 쓰면 <code>documents</code>는 저절로 들어옵니다.
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/boardFile.ts"
              language="typescript"
              code={`import { fileBlob } from "akanjs/client/native";
import { documents, type ReadDocument } from "akanjs/client/native/documents";
import { filePicker } from "akanjs/client/native/file-picker";

export const pickBoard = async () => {
  const { files } = await filePicker.pickFiles({ types: ["board"], keep: true });
  const file = files.at(0);
  return file ? { text: await (await fileBlob(file)).text(), document: file.document } : null;
};

// The next save takes the document that this one answers.
export const saveBoard = (document: ReadDocument, text: string) => documents.save({ document, data: text });

export const recentBoards = async () =>
  documents.isSupported("recent") ? (await documents.recent()).documents : [];

export const openBoard = (id: string) => documents.open({ id });`}
            />
            <div>
              {l.trans({
                en: "A save that does not go through leaves the file as it was, and its answer has a reason:",
                ko: "저장하지 못하면 파일은 이전 내용 그대로이고, 답에 이유가 있습니다:",
              })}
            </div>
            <Docs.OptionTable items={reasonRows} />
            <Docs.Matrix
              type={l.trans({ en: "File", ko: "파일" })}
              columns={againColumns}
              groups={againGroups}
              markLabel={l.trans({ en: "Found again", ko: "다시 찾음" })}
              emptyLabel={l.trans({ en: "Not found again", ko: "찾지 못함" })}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        Ask <code>isSupported("save")</code> first.
                      </strong>{" "}
                      It is false in Safari, in Firefox, in a phone's browser and in an app installed before you added
                      this. A picked file is a copy without a <code>document</code> there, so offer{" "}
                      <code>filePicker.saveFile</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        먼저 <code>isSupported("save")</code>를 묻습니다.
                      </strong>{" "}
                      Safari, Firefox, 폰의 브라우저, 이 기능을 넣기 전에 설치한 앱에서는 false입니다. 그때 고른 파일은{" "}
                      <code>document</code> 없는 복사본이니 <code>filePicker.saveFile</code>로 저장하게 합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A document belongs to one account.</strong> Another person on the device does not see it,
                      and signing out forgets the list. The files themselves stay. The page never learns a path.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>문서는 한 계정의 것입니다.</strong> 같은 기기의 다른 사람에게는 보이지 않고, 로그아웃하면
                      목록이 지워집니다. 파일은 그대로 남습니다. 페이지는 경로를 알 수 없습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Call it from a click or a key.</strong> On a later visit a browser asks the person again
                      before it opens or saves a file.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>클릭이나 키 입력에서 부릅니다.</strong> 브라우저는 다음 방문에 파일을 열거나 저장하기 전에
                      사용자에게 다시 묻습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Nobody has tried it on a real phone yet,</strong> nor with files in iCloud or Google
                      Drive. It ran on the iPhone simulator, an Android emulator and a Mac.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>실제 휴대폰과 iCloud, Google Drive의 파일로는 아직 시험하지 않았습니다.</strong> iPhone
                      시뮬레이터, Android 에뮬레이터, Mac에서 실행했습니다.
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
