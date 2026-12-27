import { usePage } from "@apps/akan/client";
import { Code, Divider, Docs, DocsToc, NativeMore } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "Native: Widgets | Akan.js" : "Native: Widgets | Akan.js";
    const description =
      lang === "ko"
        ? "TypeScript 뷰 트리로 그리는 홈·잠금 화면 위젯, Live Activity, 위젯 버튼, 제어 센터 컨트롤."
        : "Home and lock screen widgets, Live Activities, widget buttons and Control Center controls from a TypeScript view tree.";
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
      { key: "ios", label: "iOS" },
      { key: "android", label: "Android" },
    ];
    const featureGroups = [
      {
        label: l.trans({ en: "Declared in widgets", ko: "widgets에 선언" }),
        rows: [
          {
            name: "kinds",
            desc: l.trans({ en: "Home screen and lock screen widgets.", ko: "홈 화면·잠금 화면 위젯입니다." }),
            marks: { ios: true, android: true },
          },
          {
            name: "liveActivities",
            desc: l.trans({
              en: "Lock screen and Dynamic Island; an ongoing notification on Android.",
              ko: "잠금 화면과 Dynamic Island입니다. Android에서는 진행 중 알림입니다.",
            }),
            marks: { ios: true, android: true },
          },
          {
            name: "controls",
            desc: l.trans({
              en: "Control Center, lock screen and Action button controls (iOS 18).",
              ko: "제어 센터·잠금 화면·동작 버튼 컨트롤입니다(iOS 18).",
            }),
            marks: { ios: true },
          },
        ],
      },
    ];

    const nodeItems = [
      {
        name: ["vstack", "hstack", "zstack"],
        desc: l.trans({
          en: "Stack children; `spacing` sets the gap.",
          ko: "자식을 쌓습니다. `spacing`이 간격입니다.",
        }),
      },
      {
        name: ["text", "symbol"],
        desc: l.trans({
          en: "Text with `{{path}}` filled from the data, and an SF Symbol (iOS only).",
          ko: "데이터로 `{{path}}`를 채운 텍스트와 SF Symbol입니다(Symbol은 iOS만).",
        }),
      },
      {
        name: "image",
        desc: l.trans({
          en: "A PNG named in `widgets.images`, which the widget extension carries: it fills its `frame` (iOS only).",
          ko: "`widgets.images`에 적은 PNG입니다. 위젯 확장이 그림을 담아 가며, `frame`을 채웁니다(iOS만).",
        }),
      },
      {
        name: ["progress", "gauge"],
        desc: l.trans({
          en: "A bar or a gauge from a number or a data path.",
          ko: "숫자나 데이터 경로로 그리는 막대와 게이지입니다.",
        }),
      },
      {
        name: ["timer", "date"],
        desc: l.trans({
          en: "A live countdown and a formatted date, from epoch milliseconds.",
          ko: "epoch 밀리초로 그리는 실시간 카운트다운과 날짜입니다.",
        }),
      },
      {
        name: "button",
        desc: l.trans({
          en: "A tap target the app hears; see the last section.",
          ko: "앱이 듣는 탭 영역입니다. 마지막 절을 보세요.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="widgets-setup" title={l.trans({ en: "Widget Setup", ko: "위젯 설정" })}>
          <Docs.Title>{l.trans({ en: "Widget Setup", ko: "위젯 설정" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    A widget cannot host a web page, so the page describes it as a view tree in TypeScript and the app
                    draws it natively: SwiftUI on iOS, RemoteViews on Android. The tree and its data are stored on the
                    device, so the widget keeps showing while the app is closed, and a new layout ships with the page.
                  </span>
                ),
                ko: (
                  <span>
                    위젯은 웹 페이지를 띄울 수 없어서, 페이지가 TypeScript로 뷰 트리를 적고 앱이 이를 네이티브로
                    그립니다. iOS는 SwiftUI, Android는 RemoteViews입니다. 트리와 데이터는 기기에 저장되므로 앱이 꺼져도
                    위젯이 보이고, 새 레이아웃은 페이지와 함께 배포됩니다.
                  </span>
                ),
              })}
            </div>
            <Docs.Matrix
              type={l.trans({ en: "Field", ko: "필드" })}
              columns={platformColumns}
              groups={featureGroups}
              markLabel={l.trans({ en: "Supported", ko: "지원" })}
              emptyLabel={l.trans({ en: "Not available", ko: "없음" })}
            />
            <Code.Snippet
              className="w-full"
              title="apps/myapp/akan.config.ts"
              code={`native: {
  widgets: {
    kinds: [{ id: "order", name: "Order", families: ["small", "medium", "rectangular"] }],
    liveActivities: { kinds: ["delivery"] },
    controls: [{ id: "light", name: "Porch light", symbol: "lightbulb", toggle: true }],
    images: { logo: "public/widget-logo.png" },
  },
},`}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Ten per app on iOS.</strong> Kinds, controls and the Live Activity share the ten places
                      one widget extension holds.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>iOS는 앱당 열 개입니다.</strong> kind, 컨트롤, Live Activity가 위젯 확장 하나의 열 자리를
                      나눠 씁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A device build needs an App Group.</strong> Add <code>group.&lt;bundle id&gt;</code> (or{" "}
                      <code>native.appGroup</code>) to the App IDs of the app and of{" "}
                      <code>&lt;bundle id&gt;.widgets</code>, with a profile for each.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>기기 빌드에는 App Group이 필요합니다.</strong> 앱과 <code>&lt;bundle id&gt;.widgets</code>{" "}
                      App ID에 <code>group.&lt;bundle id&gt;</code>(또는 <code>native.appGroup</code>)를 추가하고 각각
                      프로파일을 만듭니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="widget-templates" title={l.trans({ en: "Templates And Data", ko: "템플릿과 데이터" })}>
          <Docs.Title>{l.trans({ en: "Templates And Data", ko: "템플릿과 데이터" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Store a kind's template once, then send only data. Native calls belong in a webkit hook:",
                ko: "kind의 템플릿은 한 번 저장하고, 이후에는 데이터만 보냅니다. 네이티브 호출은 webkit 훅에 둡니다:",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/useOrderWidget.tsx"
              code={`"use client";
import { w, widget } from "akanjs/client/native/widget";

const template = {
  default: w.vstack(
    [
      w.text("{{title}}", { font: "headline" }),
      w.progress("progress", { color: "accent" }),
      w.timer("eta", { font: "title2", weight: "bold" }),
    ],
    { align: "leading", spacing: 6 },
  ),
  url: "myapp://orders/{{id}}",
};

export const useOrderWidget = () => ({
  show: async (order: { id: string; title: string; progress: number; eta: number }) => {
    await widget.setTemplate({ kind: "order", template });
    await widget.setData({ kind: "order", data: order });
  },
});`}
            />
            <Docs.IntroTable
              type={l.trans({ en: "Node", ko: "노드" })}
              descLabel={l.trans({ en: "What it draws", ko: "그리는 것" })}
              items={nodeItems}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>One tree per size.</strong> <code>default</code> is required; <code>small</code>,{" "}
                      <code>medium</code>, <code>large</code> and the lock screen sizes override it.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>크기마다 트리 하나입니다.</strong> <code>default</code>는 필수이고 <code>small</code>,{" "}
                      <code>medium</code>, <code>large</code>와 잠금 화면 크기가 이를 덮어씁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Android can place one for the user.</strong> <code>widget.requestPin()</code> asks the
                      launcher to add it; iOS answers <code>UNSUPPORTED</code>, since users add widgets from the
                      gallery.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>Android는 앱이 위젯 배치를 요청할 수 있습니다.</strong> <code>widget.requestPin()</code>이
                      런처에 추가를 요청합니다. iOS는 사용자가 위젯 갤러리에서 추가하므로 <code>UNSUPPORTED</code>를
                      돌려줍니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="live-activities" title="Live Activities">
          <Docs.Title>Live Activities</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    A Live Activity follows one event, such as a delivery, until it ends. Its template names the lock
                    screen view and the Dynamic Island regions, plus an <code>android</code> section for the
                    notification:
                  </span>
                ),
                ko: (
                  <span>
                    Live Activity는 배달처럼 끝이 있는 일 하나를 따라갑니다. 템플릿에는 잠금 화면 뷰와 Dynamic Island
                    영역, 그리고 알림용 <code>android</code> 섹션을 적습니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/useDelivery.tsx"
              code={`"use client";
import { liveActivity } from "akanjs/client/native/live-activity";
import { w } from "akanjs/client/native/widget";

const template = {
  lockScreen: w.hstack([w.symbol("bicycle"), w.text("{{status}}"), w.spacer(), w.timer("eta")]),
  compactLeading: w.symbol("bicycle"),
  compactTrailing: w.timer("eta"),
  minimal: w.symbol("bicycle"),
  android: { title: "{{status}}", progress: "progress", timer: "eta", chip: "{{minutes}}m" },
};

export const useDelivery = () => ({
  start: async (data: { status: string; progress: number; eta: number; minutes: number }) => {
    await liveActivity.setTemplate({ kind: "delivery", template });
    return await liveActivity.start({ kind: "delivery", data, push: true });
  },
  update: async (id: string, data: Record<string, unknown>) => await liveActivity.update({ id, data }),
  end: async (id: string) => await liveActivity.end({ id, dismissal: "default" }),
});`}
            />
            <div>
              {l.trans({
                en: (
                  <span>
                    With <code>push: true</code>, the <code>pushToken</code> event gives a token the server updates the
                    activity with while the app sleeps:
                  </span>
                ),
                ko: (
                  <span>
                    <code>push: true</code>면 <code>pushToken</code> 이벤트가 토큰을 주고, 서버는 앱이 잠든 동안에도 이
                    토큰으로 Activity를 갱신합니다:
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/srvkit/deliveryPush.ts"
              code={`import { ApnsClient } from "@libs/util/srvkit";

const apns = new ApnsClient({ teamId, keyId, privateKey, bundleId });
await apns.sendLiveActivity(pushToken, {
  event: "update",
  data: { status: "Arriving", progress: 0.9, eta, minutes: 2 },
});`}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Data is the whole state, under 4 KB.</strong> An update or a push replaces it, so send
                      every field the template reads; keep long text in the app.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>데이터는 상태 전체이며 4KB 이하입니다.</strong> update와 푸시는 데이터를 통째로 바꾸므로
                      템플릿이 읽는 필드를 모두 보냅니다. 긴 텍스트는 앱에 둡니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Android has no activity push.</strong> It shows an ongoing notification, promoted to a
                      Live Update on Android 16 devices that have them; the page updates it.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>Android에는 Activity 푸시가 없습니다.</strong> 진행 중 알림으로 보이고, Live Update를
                      지원하는 Android 16 기기에서는 승격됩니다. 갱신은 페이지가 합니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <NativeMore to="notifications#live-activity" />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="widget-actions" title={l.trans({ en: "Buttons And Controls", ko: "버튼과 컨트롤" })}>
          <Docs.Title>{l.trans({ en: "Buttons And Controls", ko: "버튼과 컨트롤" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    A <code>button</code> node and a control both arrive as the widget plugin's <code>action</code>{" "}
                    event, even when the app was closed: taps wait until a page listens. A <code>toggle</code> path
                    flips at once, so the widget redraws before the app hears of it.
                  </span>
                ),
                ko: (
                  <span>
                    <code>button</code> 노드와 컨트롤은 모두 위젯 플러그인의 <code>action</code> 이벤트로 도착합니다.
                    앱이 꺼져 있었어도 탭은 페이지가 들을 때까지 기다립니다. <code>toggle</code> 경로는 바로 뒤집혀,
                    앱이 알기 전에 위젯이 다시 그려집니다.
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/webkit/useOrderActions.tsx"
              code={`"use client";
import { w, widget } from "akanjs/client/native/widget";

export const confirmButton = w.button("confirm", [w.symbol("checkmark"), w.text("Confirm")], {
  toggle: "confirmed",
});

export const useOrderActions = (onConfirm: () => Promise<void>) => ({
  listen: () =>
    widget.listen("action", (e) => {
      if (e.kind === "order" && e.action === "confirm") void onConfirm();
    }),
  setLight: async (on: boolean) => await widget.setControl({ id: "light", on }),
});`}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A control is a button, a toggle or a link.</strong> A button arrives as{" "}
                      <code>"press"</code>, a toggle as <code>"toggle"</code> with <code>on</code>, and <code>url</code>{" "}
                      opens the app there.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>컨트롤은 버튼, 토글, 링크 중 하나입니다.</strong> 버튼은 <code>"press"</code>, 토글은{" "}
                      <code>on</code>과 함께 <code>"toggle"</code>로 도착하고, <code>url</code>은 앱의 그 화면을 엽니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A button acts only in a widget.</strong> In a Live Activity it draws its label and does
                      nothing.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>버튼은 위젯에서만 동작합니다.</strong> Live Activity에서는 라벨만 그립니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <NativeMore to="notifications#widget" />
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
