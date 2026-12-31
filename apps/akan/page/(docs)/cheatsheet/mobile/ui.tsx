import { usePage } from "@apps/akan/client";
import { cardGridRecipe, Code, Divider, Docs, DocsToc, NativeMore, panelRecipe } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "Native: UI & Keyboard | Akan.js" : "Native: UI & Keyboard | Akan.js";
    const description =
      lang === "ko"
        ? "페이지 전환과 뒤로 가기 제스처, frame 설정, 키보드 inset."
        : "Page transitions, the back gesture, the frame config and the keyboard inset.";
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
    const stepList = "my-4 list-decimal space-y-2 pl-5";

    const termRows = [
      {
        name: <span className="font-sans">{l.trans({ en: "Route depth", ko: "경로 깊이" })}</span>,
        desc: l.trans({
          en: "Path segments after the language and basePath: `/chat` is 1, `/chat/[chatId]` is 2.",
          ko: "언어와 basePath를 뺀 경로 조각 수로, `/chat`은 1, `/chat/[chatId]`는 2입니다.",
        }),
      },
      {
        name: <span className="font-sans">{l.trans({ en: "Safe area", ko: "safe area" })}</span>,
        desc: l.trans({
          en: "Space the device itself covers, such as the notch, the status bar and the home indicator.",
          ko: "노치, 상태 표시줄, 홈 인디케이터처럼 기기 자체가 가리는 영역입니다.",
        }),
      },
      {
        name: <span className="font-sans">{l.trans({ en: "Inset", ko: "inset" })}</span>,
        desc: l.trans({
          en: "Space the app reserves for its own bars, such as a navbar on top or a composer below.",
          ko: "위쪽 내비게이션 바나 아래쪽 입력창처럼 앱이 자기 바를 위해 비워 두는 공간입니다.",
        }),
      },
      {
        name: <span className="font-sans">keyboard accessory layer</span>,
        desc: l.trans({
          en: "A layer that rides on top of the software keyboard and moves with it.",
          ko: "소프트웨어 키보드 바로 위에 붙어 키보드와 함께 움직이는 레이어입니다.",
        }),
      },
    ];

    const transitionCards = [
      {
        title: "stack",
        src: l.trans({ en: "/csr/stack_en.mp4", ko: "/csr/stack_ko.mp4" }),
        desc: l.trans({
          en: "Pushes a page over the current one. Use it for drill-down screens such as detail, edit or settings.",
          ko: "현재 페이지 위로 새 페이지를 쌓습니다. 상세, 편집, 설정처럼 한 단계 깊이 들어가는 화면에 씁니다.",
        }),
      },
      {
        title: "bottomUp",
        src: l.trans({ en: "/csr/bottomup_en.mp4", ko: "/csr/bottomup_ko.mp4" }),
        desc: l.trans({
          en: "Opens a focused screen from the bottom that drags down to close. Use it for modal-like flows such as compose, picker or camera.",
          ko: "아래에서 집중 화면을 올리고, 끌어내리면 닫힙니다. 작성, 선택, 카메라처럼 모달 같은 흐름에 씁니다.",
        }),
      },
      {
        title: "fade",
        src: l.trans({ en: "/csr/fade_en.mp4", ko: "/csr/fade_ko.mp4" }),
        desc: l.trans({
          en: "Switches context without suggesting a deeper level.",
          ko: "더 깊이 들어간다는 느낌 없이 맥락만 바꿉니다.",
        }),
      },
      {
        title: "scaleOut",
        src: l.trans({ en: "/csr/scale_en.mp4", ko: "/csr/scale_ko.mp4" }),
        desc: l.trans({
          en: "A small scale motion. It is the Android default for deeper routes.",
          ko: "살짝 커지며 나타나는 전환입니다. Android에서 깊은 경로의 기본값입니다.",
        }),
      },
    ];

    const defaultColumns = [
      { key: "ios", label: "iOS", caption: "depth ≥ 2" },
      { key: "android", label: "Android", caption: "depth ≥ 2" },
      { key: "base", label: l.trans({ en: "Web · Root", ko: "웹 · 루트" }) },
    ];

    const transitionGroups = [
      {
        label: l.trans({ en: "Drag to go back", ko: "드래그로 돌아가는 전환" }),
        rows: [
          {
            name: "stack",
            desc: l.trans({ en: "Slides in from the right.", ko: "오른쪽에서 밀려 들어옵니다." }),
            marks: { ios: true, android: false, base: false },
          },
          {
            name: "bottomUp",
            desc: l.trans({ en: "Rises from the bottom.", ko: "아래에서 올라옵니다." }),
            marks: { ios: false, android: false, base: false },
          },
        ],
      },
      {
        label: l.trans({ en: "No drag", ko: "드래그가 없는 전환" }),
        rows: [
          {
            name: "scaleOut",
            desc: l.trans({ en: "Scales up slightly into place.", ko: "살짝 커지며 자리를 잡습니다." }),
            marks: { ios: false, android: true, base: false },
          },
          {
            name: "fade",
            desc: l.trans({ en: "Cross-fades between pages.", ko: "두 페이지가 겹쳐지며 바뀝니다." }),
            marks: { ios: false, android: false, base: false },
          },
          {
            name: "none",
            desc: l.trans({ en: "Swaps instantly with no animation.", ko: "애니메이션 없이 바로 바뀝니다." }),
            marks: { ios: false, android: false, base: true },
          },
        ],
      },
    ];

    const gestureCards = [
      {
        title: "stack",
        notes: [
          l.trans({
            en: "Drag to the right, starting anywhere on the page.",
            ko: "페이지 어디서든 오른쪽으로 끕니다.",
          }),
          l.trans({
            en: "Goes back past a third of the screen width, or on a quick flick even if it travelled less.",
            ko: "화면 너비의 3분의 1을 넘기면 돌아갑니다. 덜 끌었어도 빠르게 튕기면 인정됩니다.",
          }),
          l.trans({
            en: "Hides the keyboard only once the touch is read as a drag.",
            ko: "터치가 드래그로 판정된 뒤에만 키보드를 내립니다.",
          }),
        ],
      },
      {
        title: "bottomUp",
        notes: [
          l.trans({
            en: "Drag down, starting near the top of the screen.",
            ko: "화면 위쪽에서 시작해 아래로 끌어내립니다.",
          }),
          l.trans({
            en: "Closes past half the screen width; a shorter drag snaps back.",
            ko: "화면 너비의 절반보다 더 내리면 닫히고, 덜 내리면 제자리로 돌아옵니다.",
          }),
          l.trans({
            en: "Hides the keyboard as soon as the drag starts.",
            ko: "드래그가 시작되자마자 키보드를 내립니다.",
          }),
        ],
      },
    ];

    const cssVarRows = [
      {
        name: "--akan-top-safe-area",
        desc: l.trans({
          en: "Top safe area the page reserved, in px.",
          ko: "페이지가 비워 둔 상단 safe area(px)입니다.",
        }),
      },
      {
        name: "--akan-bottom-safe-area",
        desc: l.trans({
          en: "Bottom safe area the page reserved, in px.",
          ko: "페이지가 비워 둔 하단 safe area(px)입니다.",
        }),
      },
      {
        name: "--akan-top-inset",
        desc: l.trans({
          en: "The `topInset` in force at this width, in px.",
          ko: "지금 화면 너비에서 적용되는 `topInset` 값(px)입니다.",
        }),
      },
      {
        name: "--akan-bottom-inset",
        desc: l.trans({
          en: "The `bottomInset` in force at this width, in px.",
          ko: "지금 화면 너비에서 적용되는 `bottomInset` 값(px)입니다.",
        }),
      },
      {
        name: "--akan-page-padding-top",
        desc: l.trans({
          en: "Top safe area plus top inset: the top padding a page body needs; 0 under `overlay`.",
          ko: "상단 safe area와 상단 inset을 더한, 페이지 본문에 필요한 위쪽 여백입니다. `overlay`에서는 0입니다.",
        }),
      },
      {
        name: "--akan-page-padding-bottom",
        desc: l.trans({
          en: "Bottom safe area plus bottom inset: the bottom padding a page body needs; 0 under `overlay`.",
          ko: "하단 safe area와 하단 inset을 더한, 페이지 본문에 필요한 아래쪽 여백입니다. `overlay`에서는 0입니다.",
        }),
      },
      {
        name: "--akan-overlay-top",
        desc: l.trans({
          en: "Under `overlay`, the top chrome the page runs beneath, for its scroller to pad by; 0 otherwise.",
          ko: "`overlay`에서 페이지가 밑으로 깔리는 상단 chrome 높이로, 스크롤 영역의 여백입니다. 그 밖에는 0입니다.",
        }),
      },
      {
        name: "--akan-overlay-bottom",
        desc: l.trans({
          en: "Under `overlay`, the bottom chrome the page runs beneath, for its scroller to pad by; 0 otherwise.",
          ko: "`overlay`에서 페이지가 밑으로 깔리는 하단 chrome 높이로, 스크롤 영역의 여백입니다. 그 밖에는 0입니다.",
        }),
      },
      {
        name: "--akan-content-height",
        desc: l.trans({
          en: "The usable height between the page's top and bottom chrome; on the web it follows the keyboard.",
          ko: "페이지 위아래 chrome 사이에서 쓸 수 있는 높이이며, 웹에서는 키보드를 따라 줄어듭니다.",
        }),
      },
      {
        name: "--akan-keyboard-inset",
        desc: l.trans({
          en: "Web only: the on-screen keyboard's height over the page bottom, in px.",
          ko: "웹 전용입니다. 화면 키보드가 페이지 아래를 덮는 높이(px)입니다.",
        }),
      },
    ];

    const sourceRows = [
      {
        name: "native",
        desc: l.trans({
          en: "The native runtime's keyboard plugin reported the exact height as the keyboard began to open.",
          ko: "네이티브 런타임의 keyboard 플러그인이 키보드가 열리기 시작할 때 정확한 높이를 알려 준 경우입니다.",
        }),
      },
      {
        name: "visualViewport",
        desc: l.trans({
          en: "How much the visible viewport shrank; Android prefers it, elsewhere it fills in for the plugin.",
          ko: "보이는 viewport가 줄어든 만큼이며, Android는 이것을 먼저 쓰고 다른 곳에선 플러그인이 답하지 않을 때 씁니다.",
        }),
      },
      {
        name: "fallback",
        desc: l.trans({
          en: "Neither reported a height, so it is 0: the keyboard is closed or could not be measured.",
          ko: "둘 다 높이를 알려 주지 않아 0이며, 키보드가 닫혀 있거나 잴 수 없는 경우입니다.",
        }),
      },
    ];

    const keyboardStateRows = [
      {
        name: "sticky",
        desc: l.trans({
          en: "The route has at least one `keyboardSticky` slot; when `false`, the keyboard layer is hidden.",
          ko: "이 경로에 `keyboardSticky` 슬롯이 하나 이상 있다는 뜻이며, `false`면 키보드 레이어가 숨겨집니다.",
        }),
      },
      {
        name: "frozen",
        desc: l.trans({
          en: "A page transition is running, so the offset is held at 0 to keep out of its way.",
          ko: "페이지 전환이 진행 중이라, 전환과 부딪히지 않도록 offset을 0으로 붙잡아 둡니다.",
        }),
      },
      {
        name: "visible",
        desc: l.trans({
          en: "A height is present and `frozen` is not set; branch on this, not on the height alone.",
          ko: "높이가 있고 `frozen`도 아니라는 뜻이며, 컴포넌트는 높이만이 아니라 이 값으로 분기해야 합니다.",
        }),
      },
    ];

    const rideRows = [
      {
        name: "data-akan-keyboard-ride",
        desc: l.trans({
          en: "A rider: the element travels to its new place as a transform while the keys move. Mark the bar holding the field.",
          ko: "rider입니다. 키보드가 움직이는 동안 요소가 transform으로 새 자리까지 이동합니다. 입력 필드가 든 바에 붙입니다.",
        }),
      },
      {
        name: 'data-akan-keyboard-ride="inset"',
        desc: l.trans({
          en: "A list's content: it takes the rise as bottom padding, so a list at its end stays there and still scrolls to its top.",
          ko: "리스트의 내용물입니다. 올라간 만큼을 아래 padding으로 받아, 끝에 머물던 리스트는 끝에 남고 맨 위까지도 스크롤됩니다.",
        }),
      },
      {
        name: "data-akan-keyboard-overlay",
        desc: l.trans({
          en: "Around the focused field: the page keeps the whole screen and only the riders move, as a native chat screen does.",
          ko: "포커스된 필드를 감쌉니다. 페이지는 화면 전체를 그대로 쓰고 rider만 움직입니다. 네이티브 채팅 화면과 같은 방식입니다.",
        }),
      },
      {
        name: "--akan-keyboard-cover",
        desc: l.trans({
          en: "On `<html>`: the px the keys cover. Without an overlay field the page box ends there, so size a fixed panel by it.",
          ko: "`<html>`에 붙습니다. 키보드가 가리는 px이며, overlay 필드가 없으면 페이지 박스가 거기서 끝납니다. fixed 패널의 높이에 씁니다.",
        }),
      },
      {
        name: "nativeKeyboardEasing()",
        desc: l.trans({
          en: "From `akanjs/client`: the keys' curve as a CSS `cubic-bezier(…)`, per platform, for a transition that must keep pace.",
          ko: "`akanjs/client`에 있습니다. 플랫폼별 키보드 곡선을 CSS `cubic-bezier(…)`로 돌려줍니다. 키보드와 속도를 맞춰야 하는 transition에 씁니다.",
        }),
      },
    ];
    const rideNotes = [
      {
        lead: l.trans({ en: "CSS can read the state.", ko: "CSS에서 상태를 읽을 수 있습니다." }),
        body: l.trans({
          en: "While the keys are up `<html>` carries `data-akan-keyboard`, and `--akan-keyboard-duration` and `--akan-keyboard-easing` hold the ride's timing.",
          ko: "키보드가 올라와 있는 동안 `<html>`에 `data-akan-keyboard`가 붙고, `--akan-keyboard-duration`과 `--akan-keyboard-easing`에 ride의 타이밍이 담깁니다.",
        }),
      },
      {
        lead: l.trans({ en: "Yield while the list glides.", ko: "리스트가 따라가는 동안에는 양보합니다." }),
        body: l.trans({
          en: "The scroller carries `data-akan-keyboard-glide` while it follows the keys. Skip your own scroll-to-end code while it is set.",
          ko: "스크롤러가 키보드를 따라가는 동안 `data-akan-keyboard-glide`가 붙습니다. 그동안에는 직접 만든 맨 아래 스크롤 코드를 건너뜁니다.",
        }),
      },
      {
        lead: l.trans({ en: "The web ignores the markers.", ko: "웹에서는 표시를 무시합니다." }),
        body: l.trans({
          en: "In a browser nothing reads them and `--akan-keyboard-cover` is unset, so give it a `0px` fallback.",
          ko: "브라우저에서는 아무것도 이 표시를 읽지 않고 `--akan-keyboard-cover`도 없습니다. `0px` fallback을 적어 둡니다.",
        }),
      },
    ];
    const focusNotes = [
      {
        lead: l.trans({ en: "Two names reach a field.", ko: "필드는 두 이름으로 찾습니다." }),
        body: l.trans({
          en: "`data-akan-focus` on your own field, or a model field's setter name (`setTitleOnPost`), which `Field.*` already carries. A hidden, inert or disabled match is passed over.",
          ko: "직접 만든 필드에는 `data-akan-focus`를 붙이고, 모델 필드는 `Field.*`가 이미 가진 setter 이름(`setTitleOnPost`)으로 찾습니다. 숨겨졌거나 inert이거나 disabled인 것은 건너뜁니다.",
        }),
      },
      {
        lead: l.trans({
          en: "A field drawn by the tap still gets the keys.",
          ko: "탭이 그리는 필드도 키보드를 받습니다.",
        }),
        body: l.trans({
          en: "When none is on screen yet, a hidden stand-in takes the focus during the tap and hands it over once the field appears, within `within` ms (1000). It returns `true` only when the field took the focus at once.",
          ko: "아직 화면에 없으면 숨은 대역 필드가 탭 안에서 focus를 받고, 필드가 나타나면 넘겨줍니다. 기다리는 시간은 `within` ms(1000)입니다. 필드가 바로 focus를 받았을 때만 `true`를 돌려줍니다.",
        }),
      },
      {
        lead: l.trans({ en: "The caret goes to the end.", ko: "커서는 끝에 둡니다." }),
        body: l.trans({
          en: 'Pass `caret: "start"`, `"all"` or `"keep"` to change it, and `preventScroll: true` to keep the page still.',
          ko: '`caret: "start"`, `"all"`, `"keep"`으로 바꾸고, `preventScroll: true`로 페이지를 움직이지 않게 합니다.',
        }),
      },
    ];
    const elsewhereRows = [
      {
        name: "navbarMotion",
        href: "/references/akanjs/client#PageConfig",
        desc: l.trans({
          en: "A `.config()` key: `page` moves the navbar with its page on every transition; the default `crossfade` keeps one bar.",
          ko: "`.config()` 키입니다. `page`는 전환마다 navbar를 페이지와 함께 움직이고, 기본값 `crossfade`는 바 하나를 유지합니다.",
        }),
      },
      {
        name: "stackOn",
        href: "/references/akanjs/client#PageConfig",
        desc: l.trans({
          en: "A `.config()` key: the screen a deep link lays under the page, so Back has somewhere to go.",
          ko: "`.config()` 키입니다. 딥 링크로 열린 페이지 아래에 깔아 둘 화면으로, 뒤로 가기가 갈 곳을 만듭니다.",
        }),
      },
      {
        name: "native.ios.hideFormAccessoryBar",
        href: "/docs/core/config#native",
        desc: l.trans({
          en: "In `akan.config.ts`: leaves out the bar WebKit shows above the keyboard for a focused field.",
          ko: "`akan.config.ts`에 적습니다. 포커스된 필드에서 WebKit이 키보드 위에 보여 주는 바를 없앱니다.",
        }),
      },
    ];
    const keyboardDemos = [
      {
        title: "Android",
        src: "/android_keyboard_sticky.mp4",
        desc: l.trans({
          en: "The WebView frame stays still while Akan applies the keyboard offset, so the composer rides the keyboard instead of jumping above it.",
          ko: "WebView 프레임은 그대로 두고 Akan이 키보드 offset을 적용합니다. 그래서 입력창이 키보드 위로 튀지 않고 키보드에 붙어 움직입니다.",
        }),
      },
      {
        title: "iOS",
        src: "/ios_keyboard_sticky.mp4",
        desc: l.trans({
          en: (
            <span>
              The <code>BottomInset</code> follows the native keyboard animation, and the messages keep their distance
              from the composer.
            </span>
          ),
          ko: (
            <span>
              <code>BottomInset</code>이 네이티브 키보드 애니메이션을 따라가고, 메시지는 입력창과의 거리를 그대로
              유지합니다.
            </span>
          ),
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="page-transitions" title={l.trans({ en: "Page Transitions", ko: "페이지 전환" })}>
          <Docs.Title>{l.trans({ en: "Page Transitions", ko: "페이지 전환" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Your app runs inside a native shell, yet every screen change lands like a web page swap. The user cannot tell whether they went deeper or sideways, and the back button is the only way out.",
                ko: "앱은 네이티브 셸 안에서 돌아가는데, 화면이 바뀔 때마다 웹 페이지가 교체되듯 툭 바뀝니다. 사용자는 더 깊이 들어간 건지 옆으로 간 건지 알 수 없고, 빠져나오는 길은 뒤로 가기 버튼뿐입니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: (
                  <span>
                    Give the page a <code>transition</code> in <code>.config()</code>. The mobile app shell then
                    animates the change the way a native app does.
                  </span>
                ),
                ko: (
                  <span>
                    페이지의 <code>.config()</code>에 <code>transition</code>을 적으세요. 그러면 모바일 앱 셸이 네이티브
                    앱처럼 화면 전환을 애니메이션으로 보여 줍니다.
                  </span>
                ),
              })}
            </div>
            <Docs.SubSubTitle>
              {l.trans({ en: "Words used on this page", ko: "이 페이지에서 쓰는 말" })}
            </Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Term", ko: "용어" })} items={termRows} />

            <Docs.SubSubTitle>{l.trans({ en: "Set the transition", ko: "전환 지정하기" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "A detail page that slides in over its list:",
                ko: "목록 위로 밀려 들어오는 상세 페이지입니다:",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/page/article/[articleId].tsx"
              code={`import { Article, fetch } from "@apps/myapp/client";
import { ID } from "akanjs/base";
import { page } from "akanjs/client";

export default page()
  .param("articleId", ID)
  .config({ transition: "stack" })
  .render(({ articleId }) => {
    const { articleView } = fetch.viewArticle(articleId);
    return <Article.Zone.View view={articleView} />;
  });`}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Five values.</strong> <code>stack</code>, <code>bottomUp</code>, <code>fade</code>,{" "}
                      <code>scaleOut</code> and <code>none</code>.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>값은 다섯 가지입니다.</strong> <code>stack</code>, <code>bottomUp</code>,{" "}
                      <code>fade</code>, <code>scaleOut</code>, <code>none</code>.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>The value also picks the drag.</strong> Only <code>stack</code> and <code>bottomUp</code>{" "}
                      come with a real back gesture.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>값이 드래그 동작도 정합니다.</strong> 실제 뒤로 가기 제스처가 달린 것은 <code>stack</code>
                      과 <code>bottomUp</code> 둘뿐입니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>It can follow the width.</strong> <code>{'{ base: "stack", lg: "none" }'}</code> slides on
                      a phone and switches in place on a wide window. The width as the page moves decides: one that slid
                      in leaves in place once the window is wide. Under a <code>keep</code> layout, a page switched in
                      place also leaves in place.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>화면 너비를 따를 수 있습니다.</strong> <code>{'{ base: "stack", lg: "none" }'}</code>는
                      폰에서는 밀려 들어오고 넓은 창에서는 제자리에서 바뀝니다. 움직이는 순간의 너비로 정해지므로, 밀려
                      들어온 페이지도 창이 넓어졌다면 제자리에서 나갑니다. <code>keep</code> layout 아래에서 제자리에서
                      바뀐 페이지는 나갈 때도 제자리에서 나갑니다.
                    </>
                  ),
                })}
              </li>
            </ul>

            <Docs.SubSubTitle>
              {l.trans({ en: "Stay mounted between two addresses", ko: "주소가 바뀌어도 마운트된 채로 두기" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    Going from one chat room to the next mounts the page anew. Where the two draw nearly the same
                    screen, <code>remount: false</code> keeps the one instance, and turns it to the next room once that
                    room is ready:
                  </span>
                ),
                ko: (
                  <span>
                    채팅방에서 다른 채팅방으로 옮기면 페이지가 새로 마운트됩니다. 두 화면이 거의 같다면{" "}
                    <code>remount: false</code>로 인스턴스 하나를 그대로 두고, 다음 방이 준비되면 그 방으로 바꿉니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/page/room/[roomId].tsx"
              code={`import { page } from "akanjs/client";
import { Composer, RoomView } from "@apps/myapp/ui";

export default page()
  .param("roomId", String)
  .config({ transition: "none", remount: false, previousPageStays: "untilDrawn" })
  .render(async ({ roomId }) => (
    <main>
      <RoomView roomId={roomId} />
      <Composer key={roomId} roomId={roomId} />
    </main>
  ));`}
            />
            <ul className="ml-5 list-disc space-y-2">
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Component state outlives the move.</strong> What belongs to one address takes a{" "}
                      <code>key</code> that names it: typed text, a scroll place of its own, an open sheet, a timer.{" "}
                      <code>Load.Units</code> and <code>Load.Edit</code> follow by themselves, and those of a layout
                      that does not read the address stay as they are.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>컴포넌트 상태가 이동 뒤에도 남습니다.</strong> 입력 중인 글, 따로 가진 스크롤 위치, 열린
                      시트, 타이머처럼 주소 하나에만 속하는 것에는 그 주소를 가리키는 <code>key</code>를 주세요.{" "}
                      <code>Load.Units</code>와 <code>Load.Edit</code>는 알아서 따라가고, 주소를 읽지 않는 레이아웃에
                      있는 것은 그대로 남습니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Back reads the address again.</strong> The room being left stays on screen meanwhile, for
                      two seconds at most, and the scroll goes back as the other one is drawn. A page number or a filter
                      chosen inside a room is not in its address, so Back loses it.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>뒤로 가면 그 주소를 다시 읽습니다.</strong> 그동안 떠나는 방이 최대 2초까지 화면에 남고,
                      돌아간 방이 그려질 때 스크롤도 제자리로 돌아갑니다. 방 안에서 고른 쪽 번호나 필터는 주소에
                      없으므로 뒤로 가면 풀립니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Back needs the server.</strong> With it out of reach, Back shows a notice; without the
                      option, the room comes back from memory.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>뒤로 가려면 서버에 닿아야 합니다.</strong> 닿지 않으면 뒤로 갔을 때 안내 화면이 나옵니다.
                      이 옵션이 없으면 방이 메모리에서 그대로 돌아옵니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>It counts where the page turns in place.</strong> A room that slides in, or is opened from
                      another page, is mounted on its own, and in an app <code>cache: true</code> overrides the option.
                      On the web a page stays mounted anyway, but for one with a <code>.loading()</code>, which this
                      keeps as well.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>제자리에서 바뀌는 페이지에만 적용됩니다.</strong> 밀려 들어오거나 다른 페이지에서 연 방은
                      따로 마운트되고, 앱에서 <code>cache: true</code>를 함께 주면 이 옵션은 쓰이지 않습니다. 웹에서는
                      페이지가 원래 마운트된 채로 남고, <code>.loading()</code>이 있어 새로 마운트되던 페이지도 이
                      옵션을 주면 남습니다.
                    </>
                  ),
                })}
              </li>
            </ul>

            <Docs.SubSubTitle>{l.trans({ en: "What each one looks like", ko: "전환별 모습" })}</Docs.SubSubTitle>
            <div className="my-4 grid gap-5 md:grid-cols-2 xl:grid-cols-4">
              {transitionCards.map((item) => (
                <div key={item.title} className="min-w-0">
                  <div className="font-mono text-sm font-bold text-primary">{item.title}</div>
                  <div className="mt-2 min-h-14 text-xs leading-5 text-foreground/70">{item.desc}</div>
                  <video
                    src={item.src}
                    autoPlay
                    muted
                    loop
                    playsInline
                    className="mt-4 aspect-9/16 max-h-[420px] w-full rounded-xl bg-foreground/5 object-contain shadow-lg shadow-foreground/10"
                  />
                </div>
              ))}
            </div>

            <Docs.SubSubTitle>{l.trans({ en: "Platform defaults", ko: "플랫폼별 기본값" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    Leave <code>transition</code> out and the platform and route depth pick one for you:
                  </span>
                ),
                ko: (
                  <span>
                    <code>transition</code>을 적지 않으면 플랫폼과 경로 깊이에 따라 알아서 정해집니다:
                  </span>
                ),
              })}
            </div>
            <Docs.Matrix
              type={l.trans({ en: "Transition", ko: "전환" })}
              columns={defaultColumns}
              groups={transitionGroups}
              markLabel={l.trans({ en: "Default here", ko: "여기서 기본값" })}
              emptyLabel={l.trans({ en: "Only when written", ko: "직접 적을 때만" })}
            />
            <div>
              {l.trans({
                en: "The iOS and Android columns are routes at depth 2 or more. The last column covers the web at any depth and every platform at depth 1 or less.",
                ko: "iOS와 Android 열은 깊이 2 이상의 경로입니다. 마지막 열은 깊이와 상관없는 웹, 그리고 깊이 1 이하인 모든 플랫폼입니다.",
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="gesture-back" title={l.trans({ en: "The Back Gesture", ko: "뒤로 가기 제스처" })}>
          <Docs.Title>{l.trans({ en: "The Back Gesture", ko: "뒤로 가기 제스처" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    Leave <code>gesture</code> to the platform default unless the page has a reason not to. iOS turns it
                    on below the root; Android and the web leave it off, as their users expect.
                  </span>
                ),
                ko: (
                  <span>
                    특별한 이유가 없다면 <code>gesture</code>는 플랫폼 기본값에 맡기세요. iOS는 루트 아래 페이지에서
                    켜고, Android와 웹은 끕니다. 각 플랫폼 사용자가 이미 기대하는 동작입니다.
                  </span>
                ),
              })}
            </div>

            <Docs.SubSubTitle>{l.trans({ en: "How the value is decided", ko: "값이 정해지는 순서" })}</Docs.SubSubTitle>
            <ol className={stepList}>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Written wins.</strong> A <code>gesture</code> written anywhere in the layout chain is used
                      as-is.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>직접 적은 값이 우선입니다.</strong> layout 체인 어디에든 <code>gesture</code>를 적었다면
                      그 값을 그대로 씁니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>No animation, no drag.</strong> Left unwritten, a page whose <code>transition</code> is{" "}
                      <code>none</code> gets <code>false</code>, because there is nothing for the drag to move. By
                      width, the drag is on only where the page slides.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>애니메이션이 없으면 드래그도 없습니다.</strong> 적지 않았고 <code>transition</code>이{" "}
                      <code>none</code>
                      이면 <code>false</code>입니다. 드래그로 움직일 애니메이션이 없기 때문입니다. 너비마다 다르게
                      적었다면 밀려 들어오는 너비에서만 드래그가 됩니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Otherwise the platform decides.</strong> <code>true</code> on iOS at route depth 2 or
                      more, <code>false</code> everywhere else.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>그 밖에는 플랫폼이 정합니다.</strong> iOS에서 경로 깊이가 2 이상이면 <code>true</code>,
                      나머지는 모두 <code>false</code>입니다.
                    </>
                  ),
                })}
              </li>
            </ol>

            <Docs.SubSubTitle>{l.trans({ en: "The two drags", ko: "두 가지 드래그" })}</Docs.SubSubTitle>
            <div className={cardGridRecipe({ cols: "mdTwo" }, "my-4")}>
              {gestureCards.map((card) => (
                <div key={card.title} className={panelRecipe({ radius: "lg", padding: "sm" }, "min-w-0")}>
                  <div className="font-mono font-semibold text-primary">{card.title}</div>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-foreground/70">
                    {card.notes.map((note, idx) => (
                      <li key={idx}>{note}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Intent before movement.</strong> A <code>stack</code> touch stays pending until it travels
                      8px, then locks to drag or scroll by whichever axis moved clearly more (1.25×).
                    </>
                  ),
                  ko: (
                    <>
                      <strong>움직이기 전에 의도부터 봅니다.</strong> <code>stack</code>의 터치는 8px을 움직일 때까지
                      보류되고, 그다음 확실히 더 많이 움직인 축(1.25배)에 따라 드래그나 스크롤로 고정됩니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Scrolling costs nothing.</strong> While the touch is pending, nothing closes and the
                      keyboard stays up.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>평범한 스크롤은 방해받지 않습니다.</strong> 보류 중에는 아무것도 닫히지 않고 키보드도
                      그대로 있습니다.
                    </>
                  ),
                })}
              </li>
            </ul>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>
                      <code>gesture: true</code> does nothing on a <code>fade</code>, <code>scaleOut</code> or{" "}
                      <code>none</code> page.
                    </strong>{" "}
                    Those transitions attach no drag handler at all.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>
                      <code>fade</code>, <code>scaleOut</code>, <code>none</code> 페이지에서는{" "}
                      <code>gesture: true</code>가 아무 일도 하지 않습니다.
                    </strong>{" "}
                    이 전환들은 드래그 핸들러를 아예 붙이지 않습니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="frame-config" title={l.trans({ en: "The Frame Config", ko: "프레임 설정" })}>
          <Docs.Title>{l.trans({ en: "The Frame Config", ko: "프레임 설정" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    One <code>.config()</code> object sets the whole page frame: animation, gesture, reserved space and
                    caching. Write it on a layout and every route under it inherits it.
                  </span>
                ),
                ko: (
                  <span>
                    <code>.config()</code> 객체 하나가 페이지 프레임 전체를 정합니다. 애니메이션, 제스처, 비워 둘 공간,
                    캐시까지입니다. layout에 적으면 그 아래 모든 라우트가 물려받습니다.
                  </span>
                ),
              })}
            </div>
            <Docs.OptionTable
              items={[
                {
                  key: "transition",
                  type: '"none" | "fade" | "bottomUp" | "stack" | "scaleOut" | { base, sm?, md?, lg?, xl?, "2xl"? }',
                  default: l.trans({
                    en: "iOS stack · Android scaleOut · none on web and at depth ≤ 1",
                    ko: "iOS stack · Android scaleOut · 웹과 깊이 ≤ 1은 none",
                  }),
                  desc: l.trans({
                    en: "The animation this route comes in and leaves by, or one per breakpoint from its width up.",
                    ko: "이 라우트가 들어오고 나갈 때의 애니메이션 하나, 또는 breakpoint마다 그 너비부터 쓸 애니메이션입니다.",
                  }),
                },
                {
                  key: "previousPageStays",
                  type: 'number | "untilDrawn"',
                  default: "2000",
                  desc: l.trans({
                    en: "With `none`: ms the page before stays usable while this one is drawn, then its loading view. `untilDrawn`: no limit.",
                    ko: "`none`일 때, 이 페이지를 그리는 동안 이전 페이지를 쓸 수 있게 두는 시간(ms)입니다. 지나면 로딩 화면이 나오며, `untilDrawn`은 제한이 없습니다.",
                  }),
                },
                {
                  key: "remount",
                  type: "boolean",
                  default: "true",
                  desc: l.trans({
                    en: "With `none`: `false` keeps the page mounted from one of its addresses to the next, component state included.",
                    ko: "`none`일 때, `false`면 같은 페이지의 다른 주소로 옮겨도 컴포넌트 상태까지 마운트된 채로 둡니다.",
                  }),
                },
                {
                  key: "gesture",
                  type: "boolean",
                  default: l.trans({
                    en: "true on iOS at depth ≥ 2, else false",
                    ko: "iOS 깊이 ≥ 2면 true, 그 외 false",
                  }),
                  desc: l.trans({
                    en: "Drag to go back, attached only by the `stack` and `bottomUp` transitions.",
                    ko: "드래그로 뒤로 가는 동작이며, `stack`과 `bottomUp` 전환에만 붙습니다.",
                  }),
                },
                {
                  key: "topInset",
                  type: 'number | boolean | { base, sm?, md?, lg?, xl?, "2xl"? }',
                  default: l.trans({
                    en: "the chrome's height in the app · 0 on web",
                    ko: "앱은 chrome 높이 · 웹은 0",
                  }),
                  desc: l.trans({
                    en: "Space reserved for a top bar: px, or px per breakpoint from its width up; `true` means 48px.",
                    ko: "위쪽 바를 위해 비워 둘 공간입니다. px 하나, 또는 breakpoint마다 그 너비부터 쓸 px이며 `true`는 48px입니다.",
                  }),
                },
                {
                  key: "bottomInset",
                  type: 'number | boolean | { base, sm?, md?, lg?, xl?, "2xl"? }',
                  default: l.trans({
                    en: "the chrome's height in the app · 0 on web",
                    ko: "앱은 chrome 높이 · 웹은 0",
                  }),
                  desc: l.trans({
                    en: "Space reserved for a bottom bar, in the same forms and with the same 48px meaning for `true`.",
                    ko: "아래쪽 바를 위해 비워 둘 공간이며, 형식이 같고 `true`도 똑같이 48px입니다.",
                  }),
                },
                {
                  key: "overlay",
                  type: 'boolean | "top" | "bottom"',
                  default: "false",
                  desc: l.trans({
                    en: "Runs the page under that side's safe area and inset, so a translucent bar shows what scrolls beneath it.",
                    ko: "그쪽 safe area와 inset 밑으로 페이지를 깔아, 반투명한 바 뒤로 스크롤되는 내용이 비치게 합니다.",
                  }),
                },
                {
                  key: "safeArea",
                  type: 'boolean | "top" | "bottom" | { top?, bottom?, android? }',
                  default: l.trans({
                    en: 'iOS true · Android { android: "auto" } · web false',
                    ko: 'iOS true · Android { android: "auto" } · 웹 false',
                  }),
                  desc: l.trans({
                    en: 'Device insets to reserve; `"top"` or `"bottom"` keeps one side. The web needs `fitCover`.',
                    ko: '비워 둘 기기 safe area이며, `"top"`이나 `"bottom"`은 한쪽만 비웁니다. 웹은 `fitCover`가 필요합니다.',
                  }),
                },
                {
                  key: "safeArea.android",
                  type: '"auto" | "edge-to-edge" | "none"',
                  default: '"auto"',
                  desc: l.trans({
                    en: "How Android measures the safe area; `none` reserves nothing.",
                    ko: "Android에서 safe area를 재는 방식이며, `none`이면 아무것도 비우지 않습니다.",
                  }),
                },
                {
                  key: "cache",
                  type: "boolean",
                  default: l.trans({ en: "true at depth ≤ 1, else false", ko: "깊이 ≤ 1이면 true, 그 외 false" }),
                  desc: l.trans({
                    en: "Keeps one page for the route, mounted in a hidden cache layer after you navigate away; its effects stop until it is shown again.",
                    ko: "라우트에 페이지 하나를 두고, 다른 화면으로 나가도 숨은 캐시 레이어에 마운트된 채로 둡니다. 다시 보일 때까지 effect는 멈춥니다.",
                  }),
                },
                {
                  key: "topSafeAreaColor",
                  type: "string",
                  default: l.trans({ en: "the background color", ko: "배경색" }),
                  desc: l.trans({
                    en: "CSS color painted behind the top safe-area strip.",
                    ko: "위쪽 safe area 띠에 칠할 CSS 색입니다.",
                  }),
                },
                {
                  key: "bottomSafeAreaColor",
                  type: "string",
                  default: l.trans({ en: "the background color", ko: "배경색" }),
                  desc: l.trans({
                    en: "CSS color painted behind the bottom safe-area strip.",
                    ko: "아래쪽 safe area 띠에 칠할 CSS 색입니다.",
                  }),
                },
              ]}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>The closest config wins.</strong> A page's value overrides its layouts', while a{" "}
                      <code>safeArea</code> object merges key by key.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>가장 가까운 설정이 이깁니다.</strong> 페이지 값이 layout 값을 덮어쓰고,{" "}
                      <code>safeArea</code> 객체만 키 단위로 합쳐집니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>An inset can follow the width.</strong>{" "}
                      <code>{".config({ topInset: { base: 48, md: 0 } })"}</code> reserves a phone-only bar, each key
                      from its own width up. In the app, an inset the route leaves out takes the height of the chrome it
                      renders. On the web, <code>safeArea</code> pads with the browser's safe area once the root layout
                      sets <code>{".viewport({ fitCover: true })"}</code>.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>inset은 화면 너비를 따를 수 있습니다.</strong>{" "}
                      <code>{".config({ topInset: { base: 48, md: 0 } })"}</code>는 폰에서만 보이는 바의 자리를 비우며,
                      키마다 그 너비부터 적용됩니다. 앱에서는 route가 적지 않은 inset이 그 route가 그리는 chrome 높이를
                      따릅니다. 웹에서는 root layout이 <code>{".viewport({ fitCover: true })"}</code>를 두어야{" "}
                      <code>safeArea</code>가 브라우저의 safe area만큼 여백을 줍니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Top-level routes stay still.</strong> At depth 1 or less every platform defaults to{" "}
                      <code>none</code>, no gesture and <code>cache: true</code>, so tabs switch instantly.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>최상위 라우트는 움직이지 않습니다.</strong> 깊이 1 이하에서는 모든 플랫폼이{" "}
                      <code>none</code>, 제스처 없음, <code>cache: true</code>가 기본이라 탭이 즉시 바뀝니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>A page nobody sees runs no effects.</strong> A cached page, or one left without a
                      transition, keeps its state and DOM but stops its effects until shown again. The page under a{" "}
                      <code>stack</code> transition stays live for a swipe back, so bind a camera, a poll or a key
                      handler with <code>usePageFocusEffect</code> from <code>akanjs/webkit</code>.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>아무도 보지 않는 페이지는 effect를 돌리지 않습니다.</strong> 캐시된 페이지나 전환 없이
                      떠난 페이지는 state와 DOM을 그대로 두고, 다시 보일 때까지 effect를 멈춥니다. <code>stack</code>{" "}
                      전환 아래 페이지는 스와이프 뒤로가기를 위해 살아 있으므로, 카메라·폴링·키 입력은{" "}
                      <code>akanjs/webkit</code>의 <code>usePageFocusEffect</code>로 묶으세요.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Every history entry is a page of its own.</strong> A push to the route you are on mounts a
                      new page over the old one, which waits under it with its state; a replace updates the page in
                      place. A <code>cache</code> route stays one page for the whole session. When the account changes (
                      <code>setAuth</code>, <code>resetAuth</code>), the pages kept for the previous one are drawn again
                      before they are shown, and the page on screen stays as it is until you leave it.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>히스토리 항목마다 페이지가 따로 있습니다.</strong> 지금 라우트로 push하면 새 페이지가 기존
                      페이지 위에 마운트되고, 기존 페이지는 state를 그대로 가진 채 아래에서 기다립니다. replace는
                      페이지를 그 자리에서 갱신합니다. <code>cache</code> 라우트는 세션 내내 페이지 하나로 유지됩니다.
                      계정이 바뀌면(<code>setAuth</code>, <code>resetAuth</code>) 이전 계정으로 남겨 둔 페이지는 다시
                      보이기 전에 새로 그리고, 화면에 떠 있던 페이지는 떠날 때까지 그대로 둡니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>A newer move takes the place of one under way.</strong> Until the next page shows, back
                      cancels it, and a guard that refuses it redirects before it ever appears. A move made while a page
                      slides runs once it has settled. A tab bar marks the move at once, and so does a <code>Link</code>{" "}
                      with <code>pendingClassName</code>.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>더 새로운 이동이 진행 중인 이동을 대신합니다.</strong> 다음 페이지가 보이기 전이라면
                      뒤로가기는 그 이동을 취소하고, guard가 거절하면 페이지는 한 번도 보이지 않은 채 redirect됩니다.
                      슬라이드 도중에 한 이동은 전환이 끝난 뒤 실행됩니다. 탭 바와 <code>pendingClassName</code>을 준{" "}
                      <code>Link</code>는 이동을 바로 표시합니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>The stack outlives a reload.</strong> After a reload, or a WebView crash, back walks the
                      same stack as before.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>스택은 리로드 뒤에도 남습니다.</strong> 리로드하거나 WebView가 죽었다 살아나도 뒤로가기는
                      전과 같은 스택을 따라갑니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>On Android, back is the page's only while it has somewhere to go.</strong> At the index
                      with nothing under it, the system takes back, and the app stays warm instead of quitting.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>Android에서 뒤로가기는 갈 곳이 있을 때만 페이지의 것입니다.</strong> 아래에 아무것도 없는
                      인덱스에서는 시스템이 뒤로가기를 가져가고, 앱은 종료되지 않고 살아 있습니다.
                    </>
                  ),
                })}
              </li>
            </ul>

            <Docs.SubSubTitle>{l.trans({ en: "The frame as CSS variables", ko: "CSS 변수로 쓰기" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "The resolved numbers are published as CSS custom properties, so a component can reserve the same space as the page without any JavaScript:",
                ko: "계산된 값은 CSS 커스텀 속성으로 공개됩니다. 그래서 컴포넌트는 JavaScript 없이도 페이지와 같은 공간을 비울 수 있습니다:",
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Variable", ko: "변수" })} items={cssVarRows} />
            <div>
              {l.trans({
                en: (
                  <span>
                    Tailwind reads them directly: <code>h-(--akan-bottom-inset)</code> sizes a bar to the space the page
                    reserved, and under <code>overlay</code> a scroller with <code>pb-(--akan-overlay-bottom)</code>{" "}
                    scrolls its last row clear of the bar. The overlaid side's safe area is transparent unless the page
                    colors it.
                  </span>
                ),
                ko: (
                  <span>
                    Tailwind에서 바로 읽을 수 있습니다. <code>h-(--akan-bottom-inset)</code>은 바의 높이를 페이지가 비워
                    둔 공간에 맞추고, <code>overlay</code>에서는 스크롤 영역에 <code>pb-(--akan-overlay-bottom)</code>을
                    주면 마지막 줄이 바 위까지 올라옵니다. 깔리는 쪽 safe area는 페이지가 색을 정하지 않으면 투명합니다.
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="keyboard-inset" title={l.trans({ en: "The Keyboard Inset", ko: "키보드 따라 움직이기" })}>
          <Docs.Title>{l.trans({ en: "The Keyboard Inset", ko: "키보드 따라 움직이기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A chat input, a comment box, a support composer: anything pinned to the bottom must move with the software keyboard. Every platform reports the keyboard differently.",
                ko: "채팅 입력창, 댓글 입력창, 상담 입력창처럼 아래에 고정된 것은 소프트웨어 키보드를 따라 움직여야 합니다. 그런데 키보드 정보를 알려 주는 방식은 플랫폼마다 다릅니다.",
              })}
            </div>
            <ol className={stepList}>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Reserve the bar's space</strong> with <code>bottomInset</code> in <code>.config()</code>.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>바가 들어갈 공간을 비웁니다.</strong> <code>.config()</code>에 <code>bottomInset</code>을
                      적습니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Wrap the composer</strong> in <code>Layout.BottomInset</code> marked{" "}
                      <code>keyboardSticky</code>. Akan moves it into the keyboard accessory layer for you.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>입력창을 감쌉니다.</strong> <code>keyboardSticky</code>를 붙인{" "}
                      <code>Layout.BottomInset</code>으로 감싸면 Akan이 keyboard accessory layer로 옮겨 줍니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Keep the messages in place</strong> with <code>contentAnchor="bottom"</code>, covered in
                      the next section.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>메시지 위치를 지킵니다.</strong> <code>contentAnchor="bottom"</code>을 붙입니다. 다음
                      절에서 다룹니다.
                    </>
                  ),
                })}
              </li>
            </ol>
            <div>
              {l.trans({
                en: "A chat page with all three steps:",
                ko: "세 단계를 모두 적용한 채팅 페이지입니다:",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/page/chat/_index.tsx"
              code={`import { ChatMessage } from "@apps/myapp/client";
import { page } from "akanjs/client";
import { Layout } from "akanjs/ui";

export default page()
  .config({
    topInset: true,
    bottomInset: 72,
    safeArea: true,
    transition: "stack",
  })
  .render(() => (
    <div>
      <div>{/* scrollable content */}</div>
      <Layout.BottomInset
        className="h-(--akan-bottom-inset)"
        keyboardSticky
        contentAnchor="bottom"
      >
        <ChatMessage.Zone.Composer />
      </Layout.BottomInset>
    </div>
  ));`}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>The declared height wins.</strong> With <code>bottomInset</code> in <code>.config()</code>
                      , <code>BottomInset</code> uses that height; without it, it measures its own content.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>적어 둔 높이가 우선입니다.</strong> <code>.config()</code>에 <code>bottomInset</code>이
                      있으면 <code>BottomInset</code>은 그 높이를 쓰고, 없으면 자기 내용의 높이를 잽니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Match the bar to the reservation</strong> with <code>h-(--akan-bottom-inset)</code>, so
                      the bar and the reserved space never disagree.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>바 높이를 예약한 공간에 맞춥니다.</strong> <code>h-(--akan-bottom-inset)</code>을 쓰면
                      바와 비워 둔 공간이 어긋나지 않습니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>The web gets it too.</strong> On a server-rendered page the sticky bar rides above the
                      keyboard as well. For a layout of your own, <code>useVisualViewportFrame()</code> from{" "}
                      <code>akanjs/webkit</code> returns <code>{"{ keyboardHeight, height, offsetTop }"}</code> of the
                      part left visible.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>웹에서도 똑같습니다.</strong> 서버 렌더링 페이지에서도 sticky 바가 키보드 위에 붙습니다.
                      직접 배치할 때는 <code>akanjs/webkit</code>의 <code>useVisualViewportFrame()</code>이 보이는
                      영역의 <code>{"{ keyboardHeight, height, offsetTop }"}</code>을 돌려줍니다.
                    </>
                  ),
                })}
              </li>
            </ul>

            <Docs.SubSubTitle>
              {l.trans({ en: "Where the keyboard height comes from", ko: "키보드 높이를 얻는 곳" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "Akan reads the height from one of three sources, and the source decides how accurate the offset is:",
                ko: "Akan은 세 곳 중 하나에서 높이를 얻고, 어디서 얻었는지가 offset의 정확도를 좌우합니다:",
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Source", ko: "출처" })} items={sourceRows} />

            <Docs.SubSubTitle>{l.trans({ en: "Keyboard state", ko: "키보드 상태 값" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    In the mobile app shell, <code>useCsr().frameLayout.keyboard</code> carries three flags next to the
                    height:
                  </span>
                ),
                ko: (
                  <span>
                    모바일 앱 셸에서는 <code>useCsr().frameLayout.keyboard</code>가 높이와 함께 세 가지 값을 담고
                    있습니다:
                  </span>
                ),
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Field", ko: "필드" })} items={keyboardStateRows} />
            <NativeMore to="app#keyboard" />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide
          id="keyboard-ride"
          title={l.trans({ en: "Riding The Keys Yourself", ko: "직접 키보드 따라가기" })}
        >
          <Docs.Title>{l.trans({ en: "Riding The Keys Yourself", ko: "직접 키보드 따라가기" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "A full-screen panel of your own, such as a chat drawn over the page, sits outside `Layout.BottomInset`. In a native app, Akan's keyboard ride (`KeyboardRide`, which the app shell runs for you) moves whatever you mark, in step with the keys. There is nothing to import or switch on: the markers are plain attributes.",
                  ko: "페이지 위에 그리는 채팅처럼 직접 만든 전체 화면 패널은 `Layout.BottomInset` 밖에 있습니다. 네이티브 앱에서는 Akan의 키보드 ride(`KeyboardRide`, 앱 셸이 알아서 실행합니다)가 표시해 둔 요소를 키보드와 같은 속도로 움직입니다. import하거나 켤 것은 없고, 표시는 평범한 attribute입니다.",
                })}
              </Docs.CodeText>
            </div>
            <Docs.IntroTable type={l.trans({ en: "Marker", ko: "표시" })} items={rideRows} />
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/ui/ChatPanel.tsx"
            code={`import type { ReactNode } from "react";

interface ChatPanelProps {
  messages: ReactNode;
  composer: ReactNode;
}
export const ChatPanel = ({ messages, composer }: ChatPanelProps) => {
  return (
    <div className="fixed inset-x-0 top-0 flex h-[calc(100dvh-var(--akan-keyboard-cover,0px))] flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div data-akan-keyboard-ride="inset">{messages}</div> // [!code highlight]
      </div>
      <div className="shrink-0" data-akan-keyboard-overlay="" data-akan-keyboard-ride=""> // [!code highlight]
        {composer}
      </div>
    </div>
  );
};`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              {rideNotes.map((note, idx) => (
                <li key={idx}>
                  <strong>{note.lead}</strong> <Docs.CodeText>{note.body}</Docs.CodeText>
                </li>
              ))}
            </ul>
            <Docs.SubSubTitle>
              {l.trans({ en: "Settings documented elsewhere", ko: "다른 페이지에 있는 설정" })}
            </Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Setting", ko: "설정" })} items={elsewhereRows} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide
          id="keyboard-focus"
          title={l.trans({ en: "Opening The Keys From A Tap", ko: "탭으로 키보드 열기" })}
        >
          <Docs.Title>{l.trans({ en: "Opening The Keys From A Tap", ko: "탭으로 키보드 열기" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "iOS opens the keys only for a focus made while the tap is handled, in Safari and in the app alike. A tap that sets store state for an effect to focus the field later can leave them down. Call `st.focus(name)` in the handler, or `focusField(name)` from `akanjs/client` in a store action, before its first `await`.",
                  ko: "iOS는 탭을 처리하는 동안 준 focus에만 키보드를 엽니다. Safari와 앱 모두 같습니다. 탭이 store 상태만 바꾸고 effect가 나중에 focus하면 키보드가 안 올라올 수 있습니다. 핸들러에서는 `st.focus(name)`을, store action에서는 `akanjs/client`의 `focusField(name)`을 첫 `await` 전에 부릅니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/channel/channel.store.ts"
            code={`import { focusField } from "akanjs/client";
import { store } from "akanjs/store";

//? The composer's field carries data-akan-focus={\`composer:\${composerKey}\`}.
export class ChannelStore extends store("channel" as const, () => ({
  replyModeOf: {} as { [composerKey: string]: "other" | null },
})) {
  answerOther(composerKey: string) {
    focusField(\`composer:\${composerKey}\`); // [!code highlight]
    this.set({ replyModeOf: { ...this.get().replyModeOf, [composerKey]: "other" } });
  }
}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              {focusNotes.map((note, idx) => (
                <li key={idx}>
                  <strong>{note.lead}</strong> <Docs.CodeText>{note.body}</Docs.CodeText>
                </li>
              ))}
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="content-anchor" title={l.trans({ en: "Anchoring The Content", ko: "메시지 위치 지키기" })}>
          <Docs.Title>{l.trans({ en: "Anchoring The Content", ko: "메시지 위치 지키기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    Moving the composer is half the job; the messages above it must stay where they were. That is{" "}
                    <code>contentAnchor="bottom"</code>: it keeps the scroll position's distance from the bottom while
                    the viewport resizes, the way a messenger does.
                  </span>
                ),
                ko: (
                  <span>
                    입력창을 옮기는 건 절반이고, 그 위의 메시지도 있던 자리에 남아야 합니다.{" "}
                    <code>contentAnchor="bottom"</code>은 화면 크기가 바뀌는 동안 스크롤 위치의 하단 기준 거리를 지켜,
                    메신저처럼 자연스럽게 다시 배치합니다.
                  </span>
                ),
              })}
            </div>
            <div className={cardGridRecipe({ cols: "mdTwo" }, "my-4")}>
              {keyboardDemos.map((item) => (
                <div key={item.title} className={panelRecipe({ padding: "none" }, "min-w-0 overflow-hidden")}>
                  <div className="border-b border-border px-4 py-3">
                    <div className="font-mono text-sm font-semibold text-primary">{item.title}</div>
                    <div className="mt-1 text-xs leading-5 text-foreground/70">{item.desc}</div>
                  </div>
                  <div className="bg-foreground/5 p-3">
                    <video
                      src={item.src}
                      autoPlay
                      muted
                      loop
                      playsInline
                      controls
                      className="mx-auto aspect-9/16 max-h-[520px] w-full rounded-xl object-contain"
                    />
                  </div>
                </div>
              ))}
            </div>
            <div>
              {l.trans({
                en: (
                  <span>
                    The composer inside the <code>BottomInset</code> is an ordinary Zone with a store-driven field:
                  </span>
                ),
                ko: (
                  <span>
                    <code>BottomInset</code> 안의 입력창은 store에 연결된 필드 하나를 가진 평범한 Zone입니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/lib/chatMessage/ChatMessage.Zone.tsx"
              code={`"use client";
import { st, usePage } from "@apps/myapp/client";
import { Field } from "akanjs/ui";

interface ComposerProps {
  className?: string;
}
export const Composer = ({ className }: ComposerProps) => {
  const { l } = usePage();
  const chatMessageForm = st.use.chatMessageForm();
  return (
    <Field.Text
      className={className}
      label={l("chatMessage.content")}
      value={chatMessageForm.content}
      onChange={st.do.setContentOnChatMessage}
    />
  );
};`}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>
                        <code>keyboardSticky</code>
                      </strong>{" "}
                      moves the <code>BottomInset</code> into the keyboard accessory layer so it follows the keyboard.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>
                        <code>keyboardSticky</code>
                      </strong>
                      는 <code>BottomInset</code>을 keyboard accessory layer로 옮겨 키보드를 따라 움직이게 합니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>
                        <code>contentAnchor="bottom"</code>
                      </strong>{" "}
                      keeps the bottom distance while the viewport resizes. <code>bottom</code> is the only value, and
                      it works only together with <code>keyboardSticky</code>.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>
                        <code>contentAnchor="bottom"</code>
                      </strong>
                      은 화면 크기가 바뀌는 동안 하단 기준 거리를 지킵니다. 값은 <code>bottom</code> 하나뿐이고,{" "}
                      <code>keyboardSticky</code>와 함께일 때만 동작합니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>The page stays a server component.</strong> To start the chat scrolled to the bottom, add
                      a tiny client helper inside the page or Zone that targets the Akan page content container.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>페이지는 서버 컴포넌트로 둡니다.</strong> 처음부터 맨 아래로 스크롤된 채 열려야 한다면,
                      page나 Zone 안에 작은 클라이언트 헬퍼를 넣어 Akan 페이지 콘텐츠 컨테이너를 스크롤합니다.
                    </>
                  ),
                })}
              </li>
            </ul>
            <div>
              {l.trans({
                en: "A helper that scrolls the page it sits in to the bottom once:",
                ko: "자기가 들어 있는 페이지를 한 번 맨 아래로 스크롤하는 헬퍼입니다:",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/ui/Chat/ScrollToBottomOnMount.tsx"
              code={`"use client";
import { useLayoutEffect, useRef } from "react";

export const ScrollToBottomOnMount = () => {
  const markerRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const pageContent = markerRef.current?.closest(".akan-page-content");
    pageContent?.scrollTo({ top: pageContent.scrollHeight });
  }, []);
  return <span ref={markerRef} hidden />;
};`}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Search upward, not across the document.</strong> During a transition several pages stay
                      mounted, each with <code>.akan-page-content</code>, so <code>document.querySelector</code> can
                      pick the wrong one; <code>closest()</code> finds this page's.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>문서 전체가 아니라 위로 찾아 올라갑니다.</strong> 전환 중에는 여러 페이지가 마운트되어
                      있고 모두 <code>.akan-page-content</code>를 가집니다. <code>document.querySelector</code>는 다른
                      페이지를 집을 수 있지만, <code>closest()</code>는 이 페이지의 것을 찾습니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Drop it anywhere in the page.</strong> <code>{"<ScrollToBottomOnMount />"}</code> renders
                      a hidden marker and nothing else.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>페이지 안 아무 곳에나 넣으면 됩니다.</strong> <code>{"<ScrollToBottomOnMount />"}</code>는
                      숨은 표식 하나만 그립니다.
                    </>
                  ),
                })}
              </li>
            </ul>
            <Docs.Alert type="info">
              {l.trans({
                en: (
                  <span>
                    <strong>
                      <code>contentAnchor</code> is a <code>BottomInset</code> option, not a <code>.config()</code>{" "}
                      option.
                    </strong>{" "}
                    Ordinary forms keep the default keyboard behaviour; only messenger-style screens opt in, locally.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>
                      <code>contentAnchor</code>는 <code>.config()</code>가 아니라 <code>BottomInset</code>의
                      옵션입니다.
                    </strong>{" "}
                    일반 폼은 기본 키보드 동작을 그대로 쓰고, 메신저형 화면만 그 자리에서 켭니다.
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
