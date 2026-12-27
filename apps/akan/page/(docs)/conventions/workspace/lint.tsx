/* eslint-disable akan/no-raw-palette-class, akan/no-arbitrary-color, akan/no-daisyui-color-slot -- this page quotes
   every banned class, import and marker on purpose: the diagnostics it would otherwise raise are its subject. */
import { usePage } from "@apps/akan/client";
import { cardGridRecipe, Code, Divider, Docs, DocsToc, panelRecipe } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";
import { Link } from "akanjs/ui";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "워크스페이스: 포맷 & 린트 | Akan.js" : "Workspace: Format & Lint | Akan.js";
    const description =
      lang === "ko"
        ? "빌드를 막는 lint 규칙과, 이유를 붙여 억제하는 방법."
        : "The lint rules that break the build, and how to suppress one with a reason.";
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
    const chip = "mt-2 block overflow-x-auto whitespace-nowrap rounded-md bg-muted/60 px-2.5 py-1.5 font-mono text-xs";

    const silentCards = [
      {
        title: l.trans({ en: "A Class With No CSS", ko: "CSS가 없는 class" }),
        code: 'className="bg-blue-500"',
        desc: l.trans({
          en: "The raw palette is stripped from the stylesheet, so the badge renders with no colour.",
          ko: "Tailwind 기본 팔레트는 스타일시트에서 빠져 있어서, badge가 색 없이 그려집니다.",
        }),
      },
      {
        title: l.trans({ en: "A Field No Agent Can Reach", ko: "에이전트가 닿지 못하는 필드" }),
        code: "onChange={(v) => st.do.setTitleOnTicket(v)}",
        desc: l.trans({
          en: "An arrow around the setter hides it, so the field publishes no agent tool.",
          ko: "setter를 화살표 함수로 감싸면 가려져서, 그 필드는 에이전트 툴로 공개되지 않습니다.",
        }),
      },
      {
        title: l.trans({ en: "A Return Value Nobody Gets", ko: "아무도 받지 못하는 반환값" }),
        code: "return ticket;",
        desc: l.trans({
          en: "Store actions are dispatched as `void`, so the caller never sees the value.",
          ko: "store 액션은 `void`로 호출되므로, 호출한 쪽은 그 값을 받지 못합니다.",
        }),
      },
      {
        title: l.trans({ en: "A Note Every Visitor Downloads", ko: "모든 방문자가 내려받는 메모" }),
        code: "//! remove before launch",
        desc: l.trans({
          en: "A bang comment survives minification and ships in the browser bundle.",
          ko: "느낌표 주석은 minify를 거쳐도 남아서 브라우저 번들에 그대로 실립니다.",
        }),
      },
    ];

    const termRows = [
      {
        name: "bun fmt",
        desc: l.trans({
          en: "The formatter built into Bun: layout, import order and Tailwind class order. `akan lint` runs it with the `[fmt]` table in `bunfig.toml`.",
          ko: "Bun에 내장된 포매터입니다. 줄 모양, import 순서, Tailwind class 순서를 맞춥니다. `akan lint`가 `bunfig.toml`의 `[fmt]` 테이블로 실행합니다.",
        }),
      },
      {
        name: "bun lint",
        desc: l.trans({
          en: "The linter built into Bun. `akan lint` runs it with the rules `oxlint.config.ts` names.",
          ko: "Bun에 내장된 린터입니다. `akan lint`가 `oxlint.config.ts`에 적힌 규칙으로 실행합니다.",
        }),
      },
      {
        name: l.trans({ en: "`akan/*` rule", ko: "`akan/*` 규칙" }),
        desc: l.trans({
          en: "A lint rule written for Akan, shipped in `@akanjs/devkit/lint`. There are 35.",
          ko: "Akan을 위해 쓴 린트 규칙이며 `@akanjs/devkit/lint`에 들어 있습니다. 모두 35개입니다.",
        }),
      },
      {
        name: l.trans({ en: "diagnostic", ko: "진단" }),
        desc: l.trans({
          en: "One finding the linter prints: the file, the line, the rule name and a message.",
          ko: "린터가 출력하는 검사 결과 한 건입니다. 파일, 줄, 규칙 이름, 메시지가 들어 있습니다.",
        }),
      },
      {
        name: l.trans({ en: "fix", ko: "수정" }),
        desc: l.trans({
          en: "What `akan lint` writes for you: formatting, import order and class order. Any other finding is yours to fix.",
          ko: "`akan lint`가 대신 써 주는 것입니다. 포맷, import 순서, class 순서까지이고, 나머지 진단은 직접 고칩니다.",
        }),
      },
      {
        name: l.trans({ en: "colour vocabulary", ko: "색 어휘" }),
        desc: l.trans({
          en: "The closed set of semantic colour tokens. The raw Tailwind palette is not in it.",
          ko: "시맨틱 색 토큰만 모은 닫힌 집합입니다. Tailwind 기본 팔레트는 여기에 없습니다.",
        }),
      },
      {
        name: l.trans({ en: "scope", ko: "적용 범위" }),
        desc: l.trans({
          en: "The paths a rule looks at. A file outside a rule's scope never trips it.",
          ko: "규칙이 들여다보는 경로입니다. 범위 밖의 파일은 그 규칙에 걸리지 않습니다.",
        }),
      },
    ];

    const whyLabel = l.trans({ en: "Why:", ko: "이유:" });
    const fixLabel = l.trans({ en: "Fix:", ko: "고치는 법:" });

    const fixes = [
      {
        id: "raw-palette",
        rule: "no-raw-palette-class",
        title: l.trans({ en: "A Colour Outside The Vocabulary", ko: "색 어휘에 없는 색" }),
        why: l.trans({
          en: "The raw Tailwind palette is stripped from the compiled stylesheet, so `bg-blue-500` has no CSS behind it. The badge renders unstyled while the DOM still shows the class.",
          ko: "컴파일된 스타일시트에서 Tailwind 기본 팔레트가 빠지므로 `bg-blue-500` 뒤에는 CSS가 없습니다. DOM에는 class가 그대로 보이는데 badge는 스타일 없이 그려집니다.",
        }),
        fix: l.trans({
          en: "Use a semantic token such as `bg-primary`. The hex colour in `style` goes too (`no-inline-color`).",
          ko: "`bg-primary` 같은 시맨틱 토큰을 씁니다. `style` 안의 hex 색도 함께 없앱니다(`no-inline-color`).",
        }),
        snippets: [
          {
            title: "apps/myapp/ui/StatusBadge.tsx",
            code: `export const StatusBadge = ({ label }: StatusBadgeProps) => {
  return (
    <span
      className="rounded bg-blue-500 px-2 text-white" // [!code --]
      style={{ borderColor: "#e5e7eb" }} // [!code --]
      className="rounded border border-border bg-primary px-2 text-primary-foreground" // [!code ++]
    >
      {label}
    </span>
  );
};`,
          },
        ],
      },
      {
        id: "throw-raw-error",
        rule: "no-throw-raw-error",
        title: l.trans({ en: "A Raw Error", ko: "그냥 던진 Error" }),
        why: l.trans({
          en: "A bare `Error` reaches the caller as `Internal Server Error`, with no message and no translation.",
          ko: "그냥 던진 `Error`는 메시지도 번역도 없이 `Internal Server Error`로 호출자에게 도착합니다.",
        }),
        fix: l.trans({
          en: "Throw an `Err` that names a key, and register that key in the module dictionary as an `[en, ko]` pair.",
          ko: "key를 지정한 `Err`를 던지고, 그 key를 모듈 dictionary에 `[en, ko]` 쌍으로 등록합니다.",
        }),
        snippets: [
          {
            title: "apps/myapp/lib/ticket/ticket.service.ts",
            code: `import { Err } from "../dict"; // [!code ++]

async openTicket(ticketId: string) {
  const ticket = await this.getTicket(ticketId);
  if (ticket.status !== "active") throw new Error("ticket is not active"); // [!code --]
  if (ticket.status !== "active") throw new Err("ticket.error.notActive"); // [!code ++]
  return await ticket.open().save({ refuseOverwrite: true });
}`,
          },
          {
            lead: l.trans({
              en: "Then register the key in the same module's dictionary:",
              ko: "그리고 같은 모듈의 dictionary에 key를 등록합니다.",
            }),
            title: "apps/myapp/lib/ticket/ticket.dictionary.ts",
            code: `  .error({
    notActive: ["The ticket is not active", "티켓이 활성 상태가 아니다."], // [!code ++]
  })`,
          },
        ],
      },
      {
        id: "form-setter",
        rule: "no-unpublished-form-setter",
        title: l.trans({ en: "A Setter Wrapped In An Arrow", ko: "화살표 함수로 감싼 setter" }),
        why: l.trans({
          en: "Both lines run the same code, but the arrow is an anonymous closure. The control then emits no `data-akan-action` and publishes no agent tool for the field.",
          ko: "두 줄은 똑같이 실행되지만, 화살표 함수는 이름 없는 closure입니다. 그러면 control에 `data-akan-action`이 붙지 않고, 필드도 에이전트 툴로 공개되지 않습니다.",
        }),
        fix: l.trans({
          en: "Pass the setter by reference. Normalize a value with the control's `transform` prop; do several writes in a `_postSet<Field>` store method.",
          ko: "setter를 참조로 넘깁니다. 값을 다듬으려면 control의 `transform` prop을, 여러 값을 함께 쓰려면 store의 `_postSet<Field>` 메서드를 씁니다.",
        }),
        snippets: [
          {
            title: "apps/myapp/lib/ticket/Ticket.Template.tsx",
            code: `<Field.Text
  label={l("ticket.title")}
  value={ticketForm.title}
  onChange={(v) => st.do.setTitleOnTicket(v)} // [!code --]
  onChange={st.do.setTitleOnTicket} // [!code ++]
/>`,
          },
        ],
      },
      {
        id: "store-return",
        rule: "no-return-in-store-action",
        title: l.trans({ en: "A Value Returned From A Store Action", ko: "store 액션이 돌려주는 값" }),
        why: l.trans({
          en: "Every store method is dispatched through `st.do.<action>()`, which is typed `void`. The returned value reaches no call site.",
          ko: "store의 모든 메서드는 `st.do.<action>()`으로 호출되고, 이 호출은 `void`입니다. 돌려준 값은 어느 호출 지점에도 닿지 않습니다.",
        }),
        fix: l.trans({
          en: "Write the value into state with `this.set({ ... })`. A bare `return;` guard stays legal.",
          ko: "값은 `this.set({ ... })`으로 state에 씁니다. 조건 탈출용 `return;`은 그대로 써도 됩니다.",
        }),
        snippets: [
          {
            title: "apps/myapp/lib/ticket/ticket.store.ts",
            code: `async openTicket(ticketId: string) {
  const ticket = await fetch.openTicket(ticketId);
  return ticket; // [!code --]
  this.set({ ticket }); // [!code ++]
}`,
          },
        ],
      },
      {
        id: "init-fetch",
        rule: "no-init-fetch-in-client",
        title: l.trans({ en: "A Hydration Call Made From The Client", ko: "클라이언트에서 부른 hydration 호출" }),
        why: l.trans({
          en: "`fetch.init<Model><Suffix>` builds the snapshot `Load.Units` seeds the store from. Called after hydration, it costs two extra round trips for a shell the browser already painted.",
          ko: "`fetch.init<Model><Suffix>`는 `Load.Units`가 store를 채울 스냅샷을 만듭니다. hydration 뒤에 부르면, 브라우저가 이미 그린 화면을 위해 왕복을 두 번 더 합니다.",
        }),
        fix: l.trans({
          en: "Start it in the route, where it resolves before the first byte, and hand the promise to the Zone as `init`. To reload from the client, call `st.do.init<Model><Suffix>()`.",
          ko: "첫 바이트 전에 끝나도록 라우트에서 시작하고, 그 promise를 Zone의 `init`으로 넘깁니다. 클라이언트에서 다시 불러올 때는 `st.do.init<Model><Suffix>()`를 부릅니다.",
        }),
        snippets: [
          {
            lead: l.trans({
              en: "Before, the Zone loads the list on mount:",
              ko: "고치기 전에는 Zone이 마운트될 때 목록을 불러옵니다.",
            }),
            title: "apps/myapp/lib/ticket/Ticket.Zone.tsx",
            code: `"use client";

export const Card = ({ projectId }: CardProps) => {
  const [init, setInit] = useState<ClientInit<"ticket", cnst.LightTicket>>();
  useEffect(() => {
    void fetch.initTicketInProject(projectId).then(setInit); // [!code highlight]
  }, []);
  return init ? (
    <Load.Units
      init={init}
      renderItem={(ticket) => <Ticket.Unit.Card ticket={ticket} />}
    />
  ) : null;
};`,
          },
          {
            lead: l.trans({
              en: "After, the route starts the load and hands the promise down:",
              ko: "고친 뒤에는 라우트가 불러오기를 시작하고 그 promise를 넘깁니다.",
            }),
            title: "apps/myapp/page/project/[projectId]/_index.tsx",
            code: `export default page()
  .param("projectId", ID)
  .render(({ projectId }) => {
    const { ticketInitInProject } = fetch.initTicketInProject(projectId);
    return <Ticket.Zone.Card init={ticketInitInProject} />;
  });`,
          },
          {
            lead: l.trans({
              en: "The Zone only renders what it is handed:",
              ko: "Zone은 받은 것을 그리기만 합니다.",
            }),
            title: "apps/myapp/lib/ticket/Ticket.Zone.tsx",
            code: `"use client";

export const Card = ({ init }: CardProps) => {
  return (
    <Load.Units
      init={init}
      renderItem={(ticket) => <Ticket.Unit.Card ticket={ticket} />}
    />
  );
};`,
          },
        ],
      },
      {
        id: "private-methods",
        rule: "no-js-private-class-method",
        title: l.trans({ en: "#private In One Of Four Suffixes", ko: "네 가지 파일에서 쓴 #private" }),
        why: l.trans({
          en: "The framework merges `constant`, `document`, `service` and `store` classes by copying methods onto another class. A copied method that calls a `#` member throws.",
          ko: "프레임워크는 `constant`, `document`, `service`, `store` 클래스의 메서드를 다른 클래스로 복사해 합칩니다. 복사된 메서드가 `#` 멤버를 부르면 에러가 납니다.",
        }),
        fix: l.trans({
          en: "Use a TypeScript `private` method without an underscore, since a service runs `_preCreate`-style names as hooks. `akan verify` renames each `#method` and its calls. Everywhere else, `srvkit/` included, `#private` stays the house style.",
          ko: "밑줄 없는 TypeScript `private` 메서드를 씁니다. 서비스는 `_preCreate` 같은 이름을 hook으로 실행하기 때문입니다. `akan verify`가 `#메서드`와 그 호출을 바꿔 줍니다. `srvkit/`를 포함한 나머지 파일에서는 `#private`이 그대로 기본 스타일입니다.",
        }),
        snippets: [
          {
            title: "apps/myapp/lib/ticket/ticket.service.ts",
            code: `async #syncStock() { // [!code --]
private async syncStock() { // [!code ++]
  return await this.ticketModel.syncStock();
}
async refreshStock() {
  return await this.#syncStock(); // [!code --]
  return await this.syncStock(); // [!code ++]
}`,
          },
        ],
      },
    ];

    const paletteRows = [
      {
        name: "no-raw-palette-class",
        desc: l.trans({
          en: "Raw palette classes such as `bg-blue-500` compile to no CSS. Use a token such as `bg-primary`.",
          ko: "`bg-blue-500` 같은 Tailwind 기본 팔레트 class는 CSS가 생기지 않습니다. `bg-primary` 같은 토큰을 씁니다.",
        }),
      },
      {
        name: "no-arbitrary-color",
        desc: l.trans({
          en: "Colour values such as `bg-[#3b82f6]` ignore `data-theme`. A `var()` reference is fine.",
          ko: "`bg-[#3b82f6]` 같은 색 값은 `data-theme`을 무시합니다. `var()` 참조는 괜찮습니다.",
        }),
      },
      {
        name: "no-daisyui-color-slot",
        desc: l.trans({
          en: "daisyUI colour slots such as `bg-base-100` render unstyled.",
          ko: "`bg-base-100` 같은 daisyUI 색 slot은 스타일 없이 그려집니다.",
        }),
      },
      {
        name: "no-daisyui-legacy-class",
        desc: l.trans({
          en: "A daisyUI component class such as `card-body`. A warning, which `akan verify` drops once your CSS defines the class.",
          ko: "`card-body` 같은 daisyUI 컴포넌트 class입니다. 경고이며, 앱 CSS가 그 class를 정의하면 `akan verify`가 지웁니다.",
        }),
      },
      {
        name: "no-inline-color",
        desc: l.trans({
          en: "A colour literal in `style={{ ... }}` or a `<style>` body skips tokens and theme switching.",
          ko: "`style={{ ... }}`이나 `<style>` 본문의 색 리터럴은 토큰과 테마 전환을 건너뜁니다.",
        }),
      },
      {
        name: "no-attribute-color",
        desc: l.trans({
          en: "The same literal in an SVG colour attribute (`fill`, `stroke`, `stopColor`, …) or an `el.style` write. A warning.",
          ko: "SVG 색 속성(`fill`, `stroke`, `stopColor` 등)이나 `el.style` 대입에 쓴 같은 리터럴입니다. 경고입니다.",
        }),
      },
      {
        name: "no-interpolated-arbitrary-class",
        desc: l.trans({
          en: `A runtime-built arbitrary value like \`min-h-[\${n}px]\` has no CSS. Use \`style\` or literal classes.`,
          ko: `\`min-h-[\${n}px]\`처럼 런타임에 만든 arbitrary 값은 CSS가 생기지 않습니다. \`style\`이나 고정된 class를 씁니다.`,
        }),
      },
    ];

    const daisyRows = [
      { name: "base-100", desc: "`background`" },
      { name: "base-200", desc: "`muted`" },
      { name: "base-300", desc: "`border`" },
      { name: "base-content", desc: "`foreground`" },
      { name: "<colour>-content", desc: "`<colour>-foreground`" },
      { name: "error", desc: "`destructive`" },
    ];

    const ruleType = l.trans({ en: "Rule", ko: "규칙" });
    const scopeLabel = l.trans({ en: "Scope:", ko: "적용 범위:" });
    const levelLabel = l.trans({ en: "Level:", ko: "수준:" });
    const withNote = (desc: string, label: string, note: string) => (
      <>
        <Docs.CodeText>{desc}</Docs.CodeText>
        <span className="mt-1 block text-xs text-foreground/60">
          {label} <Docs.CodeText>{note}</Docs.CodeText>
        </span>
      </>
    );
    const scopedItems = (rows: { rule: string; scope: string; desc: string }[]) =>
      rows.map(({ rule, scope, desc }) => ({ name: rule, desc: withNote(desc, scopeLabel, scope) }));
    const appsLibs = "`apps/**` `libs/**`";
    const serverComponentScope = "`page/**` `*.Unit.tsx` `*.View.tsx`";
    const moduleScope = l.trans({ en: "module files, `page/**`, barrels", ko: "모듈 파일, `page/**`, barrel" });

    const codeRows = [
      {
        rule: "no-throw-raw-error",
        scope: l.trans({
          en: "`apps/**` `libs/**`, except tests, `*.constant.ts`, `common/**`, `env/**`, a root `native/`, `script/migration/**`",
          ko: "`apps/**` `libs/**` (테스트, `*.constant.ts`, `common/**`, `env/**`, 루트 `native/`, `script/migration/**` 제외)",
        }),
        desc: l.trans({
          en: 'A thrown `Error`. Throw `new Err("<module>.error.<key>")` and register the key.',
          ko: '던진 `Error`입니다. `new Err("<module>.error.<key>")`를 던지고 key를 등록합니다.',
        }),
      },
      {
        rule: "no-construct-raw-error",
        scope: l.trans({
          en: "the same files as `no-throw-raw-error` — a warning",
          ko: "`no-throw-raw-error`와 같은 파일 — 경고",
        }),
        desc: l.trans({
          en: "An `Error` built to reject, return or store loses the key and status the same way.",
          ko: "reject, return, 보관하려고 만든 `Error`도 똑같이 key와 status를 잃습니다.",
        }),
      },
      {
        rule: "no-deprecated-log-level",
        scope: appsLibs,
        desc: l.trans({
          en: "`logger.log()`, a level `Logger` does not have. Write `.info()`.",
          ko: "`Logger`에 없는 레벨인 `logger.log()`입니다. `.info()`를 씁니다.",
        }),
      },
      {
        rule: "no-bang-comment-in-client",
        scope: l.trans({
          en: "`ui/` `webkit/` `common/` `page/`, `*.constant.ts` `*.store.ts`, module components",
          ko: "`ui/` `webkit/` `common/` `page/`, `*.constant.ts` `*.store.ts`, 모듈 컴포넌트",
        }),
        desc: l.trans({
          en: "A `//!` or `/*!` comment survives minification and ships. Use `// FIXME:` instead.",
          ko: "`//!`나 `/*!` 주석은 minify 뒤에도 남아 배포됩니다. 대신 `// FIXME:`를 씁니다.",
        }),
      },
      {
        rule: "no-document-cookie",
        scope: l.trans({ en: "`apps/**` `libs/**`, except tests", ko: "`apps/**` `libs/**` (테스트 제외)" }),
        desc: l.trans({
          en: "An `app://` page on iOS, macOS and Linux keeps no cookies, so `document.cookie` reads empty in the app. Use `getCookie` / `setCookie` / `removeCookie` from `akanjs/client`.",
          ko: "iOS·macOS·Linux의 `app://` 페이지는 쿠키를 보관하지 않아 앱에서 `document.cookie`가 비어 있습니다. `akanjs/client`의 `getCookie` / `setCookie` / `removeCookie`를 씁니다.",
        }),
      },
      {
        rule: "no-web-storage",
        scope: l.trans({ en: "`apps/**` `libs/**`, except tests", ko: "`apps/**` `libs/**` (테스트 제외)" }),
        desc: l.trans({
          en: "`localStorage` / `sessionStorage` bypass the store akanjs picks per platform and throw during SSR. Use `storage` from `akanjs/client`, or `secretStorage` for credentials.",
          ko: "`localStorage` / `sessionStorage`는 akanjs가 플랫폼별로 고르는 저장소를 우회하고 SSR에서 예외가 납니다. `akanjs/client`의 `storage`를, 자격 증명은 `secretStorage`를 씁니다.",
        }),
      },
      {
        rule: "no-web-only-api-outside-webkit",
        scope: l.trans({
          en: "`apps/**` `libs/**` outside `webkit/`, except tests — a warning",
          ko: "`webkit/` 밖의 `apps/**` `libs/**` (테스트 제외) — 경고",
        }),
        desc: l.trans({
          en: "`navigator.share`, `navigator.serviceWorker`, `Notification.*`, `navigator.geolocation` and `navigator.vibrate` are missing in some app WebViews. Keep them in a `webkit/` hook that branches on `isNativeApp()`.",
          ko: "`navigator.share`, `navigator.serviceWorker`, `Notification.*`, `navigator.geolocation`, `navigator.vibrate`는 일부 앱 WebView에 없습니다. `isNativeApp()`으로 분기하는 `webkit/` 훅 안에 둡니다.",
        }),
      },
    ];

    const storeRows = [
      {
        rule: "no-return-in-store-action",
        scope: "`*.store.ts`",
        desc: l.trans({
          en: "`st.do.<action>()` is typed `void`. Write the value into state with `this.set({ ... })`.",
          ko: "`st.do.<action>()`은 `void`입니다. 값은 `this.set({ ... })`으로 state에 씁니다.",
        }),
      },
      {
        rule: "no-clock-in-store-state",
        scope: l.trans({ en: "`*.store.ts` — a warning", ko: "`*.store.ts` — 경고" }),
        desc: l.trans({
          en: "A clock or random value in the first state, which a server makes once. Start at `null` and read it in an action.",
          ko: "첫 state에서 읽은 시각이나 임의의 값입니다. 서버는 첫 state를 한 번만 만듭니다. `null`로 시작하고 액션에서 읽습니다.",
        }),
      },
      {
        rule: "no-unpublished-form-setter",
        scope: l.trans({ en: "every `.tsx` in `apps/` `libs/`", ko: "`apps/` `libs/`의 모든 `.tsx`" }),
        desc: l.trans({
          en: "An arrow that only forwards to a form setter. Pass `st.do.setXOnY` by reference.",
          ko: "form setter로 값만 넘기는 화살표 함수입니다. `st.do.setXOnY`를 참조로 넘깁니다.",
        }),
      },
      {
        rule: "no-conditional-st-hook",
        scope: l.trans({ en: "every `.tsx` in `apps/` `libs/`", ko: "`apps/` `libs/`의 모든 `.tsx`" }),
        desc: l.trans({
          en: "An `st` hook that a render can skip. Read each into its own `const` at the top of the component, then combine.",
          ko: "렌더에 따라 건너뛸 수 있는 `st` 훅입니다. 각각 컴포넌트 맨 위에서 `const`에 읽은 뒤 합칩니다.",
        }),
      },
      {
        rule: "no-init-fetch-in-client",
        scope: l.trans({ en: '`"use client"` files and `*.store.ts`', ko: '`"use client"` 파일과 `*.store.ts`' }),
        desc: l.trans({
          en: "`fetch.init<Model><Suffix>` or `fetch.get<Model>Init<Suffix>` on the client. Load it in the route.",
          ko: "클라이언트에서 부른 `fetch.init<Model><Suffix>`나 `fetch.get<Model>Init<Suffix>`입니다. 라우트에서 불러옵니다.",
        }),
      },
      {
        rule: "no-oversized-list-limit",
        scope: l.trans({ en: "`apps/` `libs/`, tests aside", ko: "`apps/` `libs/`, 테스트 제외" }),
        desc: l.trans({
          en: "A list limit above 500, such as `fetch.xListInY(0, 10000)`; the server silently stops at 500. Page or aggregate.",
          ko: "`fetch.xListInY(0, 10000)`처럼 500을 넘는 목록 limit입니다. 서버는 500개에서 조용히 멈춥니다. 나눠 받거나 집계합니다.",
        }),
      },
      {
        rule: "no-model-type-in-util-zone",
        scope: "`*.Util.tsx` `*.Zone.tsx`",
        desc: l.trans({
          en: "A `cnst` model as a prop type of an always-client file. Take an id instead.",
          ko: "항상 클라이언트인 파일의 prop 타입에 쓴 `cnst` 모델입니다. 대신 id를 받습니다.",
        }),
      },
      {
        rule: "no-redeclare-predefined-endpoint",
        scope: "`*.signal.ts`",
        desc: l.trans({
          en: "An endpoint that reuses a generated CRUD name, such as `create<Model>` or `view<Model>`.",
          ko: "`create<Model>`, `view<Model>`처럼 생성된 CRUD 이름을 다시 쓴 엔드포인트입니다.",
        }),
      },
      {
        rule: "no-unguarded-endpoint",
        scope: l.trans({ en: "`*.signal.ts` — a warning", ko: "`*.signal.ts` — 경고" }),
        desc: l.trans({
          en: "An endpoint or slice `init()` with no `guards` or `guards: []`, which refuses every caller, and a slice with no `guards` or no `root`, which leaves its root list unmounted. Write `guards: [Public]` when anonymous access is the intent.",
          ko: "`guards`가 없거나 `guards: []`인 엔드포인트와 slice의 `init()`은 모든 호출자를 거절하고, `guards`나 `root`가 없는 slice는 루트 목록을 마운트하지 않습니다. 익명 접근이 의도라면 `guards: [Public]`을 씁니다.",
        }),
      },
      {
        rule: "no-double-brace-placeholder",
        scope: "`*.dictionary.ts`",
        desc: l.trans({
          en: "`{{name}}` in an `.error()` or `.translate()` entry is never filled in and shows as typed. Write `{name}`.",
          ko: "`.error()`·`.translate()` 항목의 `{{name}}`은 값이 채워지지 않고 적힌 그대로 보입니다. `{name}`으로 씁니다.",
        }),
      },
      {
        rule: "no-js-private-class-method",
        scope: "`*.constant.ts` `*.document.ts` `*.service.ts` `*.store.ts`",
        desc: l.trans({
          en: "A `#private` method. Use a TypeScript `private method()`; `akan verify` renames it.",
          ko: "`#private` 메서드입니다. 대신 TypeScript `private method()`를 씁니다. `akan verify`가 바꿔 줍니다.",
        }),
      },
      {
        rule: "no-static-in-object-light-model",
        scope: "`*.constant.ts`",
        desc: l.trans({
          en: "A `static` on `XObject` or `LightX`, which never reaches the full model. Declare it on `XInput`, `X` or `XInsight`.",
          ko: "`XObject`나 `LightX`에 쓴 `static`이며, 전체 모델에 닿지 않습니다. `XInput`, `X`, `XInsight`에 선언합니다.",
        }),
      },
    ];

    const serverRows = [
      {
        rule: "no-import-client-functions",
        scope: serverComponentScope,
        desc: l.trans({
          en: "A React hook or `st` imported into a server component. Move the interaction out.",
          ko: "서버 컴포넌트에 import한 React hook이나 `st`입니다. 상호작용 부분을 떼어냅니다.",
        }),
      },
      {
        rule: "no-use-client-in-server",
        scope: serverComponentScope,
        desc: l.trans({
          en: '`"use client"` on a file that is always a server component. Split the interaction out.',
          ko: '항상 서버 컴포넌트인 파일에 붙은 `"use client"`입니다. 상호작용 부분만 떼어냅니다.',
        }),
      },
      {
        rule: "non-scalar-props-restricted",
        scope: serverComponentScope,
        desc: l.trans({
          en: "A function passed as a prop from a server component. Only `loader`, `render` and `of` take one.",
          ko: "서버 컴포넌트에서 prop으로 넘긴 함수입니다. `loader`, `render`, `of`만 함수를 받습니다.",
        }),
      },
      {
        rule: "no-async-component-in-ui",
        scope: "`ui/**/*.tsx`",
        desc: l.trans({
          en: "An async `ui/` component breaks under a client parent. Await in the page instead.",
          ko: "async `ui/` 컴포넌트는 클라이언트 부모 아래에서 깨집니다. page에서 await합니다.",
        }),
      },
    ];

    const importRows = [
      {
        rule: "no-deep-internal-import",
        scope: moduleScope,
        desc: l.trans({
          en: "An `@apps`/`@libs` path past `<name>/<entry>`, `../../` in a module file, or `../` in its `.tsx`.",
          ko: "`<name>/<entry>`보다 깊은 `@apps`·`@libs` 경로, 모듈 파일의 `../../`, 모듈 `.tsx`의 `../`입니다.",
        }),
      },
      {
        rule: "no-import-external-library",
        scope: moduleScope,
        desc: l.trans({
          en: "A third-party package. Re-export it through a lib's `common/`, `webkit/` or `ui/` first.",
          ko: "서드파티 패키지입니다. 먼저 lib의 `common/`, `webkit/`, `ui/`에서 re-export합니다.",
        }),
      },
      {
        rule: "no-import-external-library-in-test",
        scope: "`*.signal.test.ts` `*.service.test.ts`",
        desc: l.trans({
          en: "A third-party package, as in a module file, but `node:*` and `bun:*` pass.",
          ko: "모듈 파일과 마찬가지로 서드파티 패키지입니다. 단 `node:*`, `bun:*`는 통과합니다.",
        }),
      },
      {
        rule: "no-import-common-err",
        scope: l.trans({ en: "`apps/**` `libs/**`, except tests", ko: "`apps/**` `libs/**` (테스트 제외)" }),
        desc: l.trans({
          en: "A value import of `Err` from `akanjs/common`, whose keys are unchecked. Import it from `dict` or a client entry.",
          ko: "key를 검사하지 않는 `akanjs/common`의 `Err`를 값으로 import합니다. `dict`나 client 엔트리에서 import합니다.",
        }),
      },
      {
        rule: "no-import-server-in-client",
        scope: l.trans({
          en: "`ui/` `webkit/` `page/` `common/`, `*.store.ts` `*.constant.ts`, every `.tsx`",
          ko: "`ui/` `webkit/` `page/` `common/`, `*.store.ts` `*.constant.ts`, 모든 `.tsx`",
        }),
        desc: l.trans({
          en: "A `*.document`/`*.dictionary`/`*.service`/`*.signal` file, `srvkit/` or a server entry, re-exports included.",
          ko: "`*.document`·`*.dictionary`·`*.service`·`*.signal` 파일, `srvkit/`, server 엔트리의 import와 재-export입니다.",
        }),
      },
      {
        rule: "no-import-client-in-server",
        scope: "`*.document` `*.dictionary` `*.service` `*.signal` `srvkit/` `common/` `*.constant`",
        desc: l.trans({
          en: "Imports or re-exports a `*.store`, a module component, `ui/`, `webkit/`, a client entry or a client barrel.",
          ko: "`*.store`, 모듈 컴포넌트, `ui/`, `webkit/`, client 엔트리, client barrel을 import하거나 재-export합니다.",
        }),
      },
    ];

    const gateColumns = [
      { key: "code", label: l.trans({ en: "Code", ko: "코드" }), code: true },
      { key: "refuses", label: l.trans({ en: "What it refuses", ko: "거절하는 것" }) },
      { key: "write", label: l.trans({ en: "Write instead", ko: "대신 쓸 것" }) },
    ];
    const gateRows = [
      {
        code: "akan.write.placement",
        refuses: l.trans({
          en: "`onClick={() => fetch.approveTask(id)}`, or a writing `st.do.*` in `ui/` or `webkit/`.",
          ko: "`onClick={() => fetch.approveTask(id)}`나, `ui/`·`webkit/`에서 쓰기를 하는 `st.do.*`.",
        }),
        write: l.trans({
          en: "`st.do.approveTask(id)` in a module component. `ui/` takes the write as an `onX` prop.",
          ko: "module 컴포넌트에서 `st.do.approveTask(id)`. `ui/`는 쓰기를 `onX` prop으로 받습니다.",
        }),
      },
      {
        code: "akan.store.multi-write",
        refuses: l.trans({
          en: "`await fetch.saveTask(…); await fetch.notifyTeam(…)` in one action, or a write for each item.",
          ko: "액션 하나에서 `await fetch.saveTask(…); await fetch.notifyTeam(…)`, 또는 항목마다 쓰기 한 번.",
        }),
        write: l.trans({
          en: "One endpoint. Its service method does both in `this.transaction(fn)`, or takes the list.",
          ko: "endpoint 하나. service method가 `this.transaction(fn)` 안에서 모두 하거나 목록을 받습니다.",
        }),
      },
      {
        code: "akan.store.root-write-chain",
        refuses: l.trans({
          en: "An action whose second write is another store's, called through `RootStore`.",
          ko: "두 번째 쓰기를 `RootStore`로 다른 store에 시키는 액션.",
        }),
        write: l.trans({
          en: "The same: one endpoint that does the whole of it.",
          ko: "마찬가지로, 전부를 하는 endpoint 하나.",
        }),
      },
      {
        code: "akan.component.write-chain",
        refuses: l.trans({
          en: "`await st.do.saveTask(); await st.do.notifyTeam();` in one handler.",
          ko: "핸들러 하나에서 `await st.do.saveTask(); await st.do.notifyTeam();`.",
        }),
        write: l.trans({
          en: "One action, which calls one endpoint.",
          ko: "endpoint 하나를 부르는 액션 하나.",
        }),
      },
      {
        code: "akan.component.store-access",
        refuses: l.trans({
          en: "A component or hook that reaches `st` more than 16 times, form setters aside.",
          ko: "폼 setter를 빼고 `st`에 16번 넘게 닿는 컴포넌트나 hook.",
        }),
        write: l.trans({
          en: "A component for each part of the screen, reading only its own keys.",
          ko: "화면의 부분마다 컴포넌트를 두고, 각자 자기 key만 읽습니다.",
        }),
      },
      {
        code: "akan.service.call-in-loop",
        refuses: l.trans({
          en: "`for (const id of ids) await this.loadTask(id)` in a method an endpoint or slice reaches.",
          ko: "endpoint나 slice가 닿는 method의 `for (const id of ids) await this.loadTask(id)`.",
        }),
        write: l.trans({
          en: "`await this.loadTaskMany(ids)`, one filter query, or `createTaskMany(…)`.",
          ko: "`await this.loadTaskMany(ids)`, filter 쿼리 하나, 또는 `createTaskMany(…)`.",
        }),
      },
      {
        code: "akan.size.file",
        refuses: l.trans({
          en: "Over 400 lines: a component file, a store, a file of `ui/` or `webkit/`. Over 2,000: a service or document.",
          ko: "400줄이 넘는 컴포넌트 파일, store, `ui/`·`webkit/` 파일. 2,000줄이 넘는 service, document.",
        }),
        write: l.trans({
          en: "A file or a module of its own for each part.",
          ko: "부분마다 자기 파일이나 module.",
        }),
      },
      {
        code: "akan.size.component",
        refuses: l.trans({
          en: "A component or hook over 250 lines.",
          ko: "250줄이 넘는 컴포넌트나 hook.",
        }),
        write: l.trans({
          en: "Smaller components; what only draws goes to the server side.",
          ko: "더 작은 컴포넌트들. 그리기만 하는 부분은 서버 쪽으로 옮깁니다.",
        }),
      },
      {
        code: "akan.size.function · akan.size.class",
        refuses: l.trans({
          en: "In a package of `pkgs/`: a function over 150 lines, a class over 60 members, a file over 800 lines.",
          ko: "`pkgs/` 패키지에서 150줄이 넘는 함수, 멤버가 60개를 넘는 class, 800줄이 넘는 파일.",
        }),
        write: l.trans({
          en: "Parts named after what each does.",
          ko: "하는 일로 이름 붙인 부분들.",
        }),
      },
      {
        code: "akan.baseline.growth",
        refuses: l.trans({
          en: "A new or raised entry in `akan.baseline.json`, the list of what was over a limit when the limit came.",
          ko: "제한이 생길 때 이미 넘어 있던 것을 적은 `akan.baseline.json`에 항목을 더하거나 올림.",
        }),
        write: l.trans({
          en: "Fix what the entry would excuse. The file only shrinks.",
          ko: "그 항목이 봐줄 코드를 고칩니다. 이 파일은 줄어들기만 합니다.",
        }),
      },
      {
        code: "akan.server.start",
        refuses: l.trans({
          en: "A server that would not start: two indexes of one name, a cycle of services, a module no one mounts.",
          ko: "시작하지 못할 서버: 이름이 같은 index 둘, 서로를 부르는 service, 마운트되지 않은 module.",
        }),
        write: l.trans({
          en: "The change its message asks for, in the file it names.",
          ko: "메시지가 가리키는 파일에서, 메시지가 말하는 변경.",
        }),
      },
      {
        code: "akan.server.long-index",
        refuses: l.trans({
          en: "A warning, in an app with `cluster` mode: an indexed `String` that nothing keeps short enough for Postgres.",
          ko: "`cluster` 모드가 있는 앱의 경고: Postgres 인덱스에 들어갈 만큼 짧다는 보장이 없는 `String`.",
        }),
        write: l.trans({
          en: "The `maxlength` its message names.",
          ko: "메시지가 말하는 `maxlength`.",
        }),
      },
      {
        code: "akan.database.driver",
        refuses: l.trans({
          en: "A warning: `bullmq`, `ioredis` or `postgres` of a newer major than Akan.js works with.",
          ko: "경고: Akan.js가 지원하는 것보다 새 메이저 버전인 `bullmq`, `ioredis`, `postgres`.",
        }),
        write: l.trans({
          en: "The `bun add` its message ends with.",
          ko: "메시지 끝에 나오는 `bun add` 명령.",
        }),
      },
    ];

    const builtinRows = [
      {
        rule: "sortTailwindcss",
        level: l.trans({ en: "`bun fmt`, applied as a fix", ko: "`bun fmt`, 수정으로 적용" }),
        desc: l.trans({
          en: "Sorts Tailwind classes, `cn()` string arguments too. Never hand-order or undo its output.",
          ko: "`cn()`의 문자열 인자까지 Tailwind class를 정렬합니다. 손으로 정렬하거나 결과를 되돌리지 않습니다.",
        }),
      },
      {
        rule: "eslint/no-console",
        level: "`error`",
        desc: l.trans({
          en: "`console.log` and `console.debug`. Only `assert`, `error`, `info` and `warn` are allowed.",
          ko: "`console.log`와 `console.debug`입니다. `assert`, `error`, `info`, `warn`만 허용됩니다.",
        }),
      },
      {
        rule: "eslint/no-unused-vars",
        level: "`error`",
        desc: l.trans({
          en: "An unused import or variable. Delete it yourself; a name starting with `_` is spared.",
          ko: "안 쓰는 import나 변수입니다. 직접 지웁니다. `_`로 시작하는 이름은 봐줍니다.",
        }),
      },
      {
        rule: "typescript/no-misused-promises",
        level: l.trans({ en: "`error`, in `akan verify` only", ko: "`error`, `akan verify`에서만" }),
        desc: l.trans({
          en: "A promise used as a condition or spread. It reads types, so `akan lint` and the commit hook skip it.",
          ko: "조건이나 spread 자리에 쓴 promise입니다. 타입을 읽는 규칙이라 `akan lint`와 커밋 훅은 건너뜁니다.",
        }),
      },
      {
        rule: "react/no-array-index-key",
        level: "`off`",
        desc: l.trans({
          en: "Off on purpose: `key={idx}` for an embedded scalar with no id of its own is intended.",
          ko: "일부러 껐습니다. 자기 id가 없는 embedded scalar의 `key={idx}`는 의도된 것입니다.",
        }),
      },
      {
        rule: "react-hooks/exhaustive-deps",
        level: "`off`",
        desc: l.trans({
          en: "Off on purpose: the short dependency arrays in this workspace are deliberate.",
          ko: "일부러 껐습니다. 이 워크스페이스의 짧은 dependency 배열은 의도된 것입니다.",
        }),
      },
    ];

    const importNotes = [
      l.trans({
        en: (
          <>
            <strong>
              <code>import type</code> is always allowed.
            </strong>{" "}
            It is erased before bundling. A mixed value-and-type import is not exempt.
          </>
        ),
        ko: (
          <>
            <strong>
              <code>import type</code>은 언제나 허용됩니다.
            </strong>{" "}
            번들 전에 지워지기 때문입니다. 값과 타입을 섞은 import는 예외가 아닙니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>
              <code>common/</code> and <code>*.constant.ts</code> obey both directions,
            </strong>{" "}
            so shared code reaches neither side.
          </>
        ),
        ko: (
          <>
            <strong>
              <code>common/</code>과 <code>*.constant.ts</code>는 두 방향을 모두 지킵니다.
            </strong>{" "}
            그래서 공유 코드는 어느 쪽에도 닿지 않습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Barrels count too.</strong> A client file may not import <code>db</code>, <code>srv</code>,{" "}
            <code>sig</code>, <code>dict</code>, <code>option</code> or <code>useServer</code>; a server file may not
            import <code>st</code>, <code>store</code> or <code>useClient</code>.
          </>
        ),
        ko: (
          <>
            <strong>barrel도 마찬가지입니다.</strong> 클라이언트 파일은 <code>db</code>, <code>srv</code>,{" "}
            <code>sig</code>, <code>dict</code>, <code>option</code>, <code>useServer</code>를, 서버 파일은{" "}
            <code>st</code>, <code>store</code>, <code>useClient</code>를 import할 수 없습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Akan&apos;s own packages pass.</strong> Relative paths, <code>akanjs</code>, <code>@akanjs/*</code>,{" "}
            <code>@apps/*</code>, <code>@libs/*</code>, <code>@pkgs/*</code>, <code>react*</code>,{" "}
            <code>@playwright/*</code> and <code>bun:test</code> are not third-party imports; in a module test, neither
            are <code>bun:*</code> and <code>node:*</code>.
          </>
        ),
        ko: (
          <>
            <strong>Akan 자체 패키지는 통과합니다.</strong> 상대 경로, <code>akanjs</code>, <code>@akanjs/*</code>,{" "}
            <code>@apps/*</code>, <code>@libs/*</code>, <code>@pkgs/*</code>, <code>react*</code>,{" "}
            <code>@playwright/*</code>, <code>bun:test</code>는 서드파티 import로 보지 않고, 모듈 테스트에서는{" "}
            <code>bun:*</code>, <code>node:*</code>도 마찬가지입니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Cross-module constants are the exception.</strong> A <code>.ts</code> module file may import{" "}
            <code>../map/map.constant</code>.
          </>
        ),
        ko: (
          <>
            <strong>모듈 사이의 constant 참조는 예외입니다.</strong> <code>.ts</code> 모듈 파일은{" "}
            <code>../map/map.constant</code>를 import할 수 있습니다.
          </>
        ),
      }),
    ];

    const codeNotes = [
      l.trans({
        en: (
          <>
            <strong>
              <code>{"//!"}</code> stays legal on the server.
            </strong>{" "}
            Server files, <code>srvkit/</code> and CLI code never reach a browser.
          </>
        ),
        ko: (
          <>
            <strong>
              서버에서는 <code>{"//!"}</code>를 써도 됩니다.
            </strong>{" "}
            서버 파일, <code>srvkit/</code>, CLI 코드는 브라우저에 가지 않습니다.
          </>
        ),
      }),
    ];

    const suppressionForms = [
      {
        name: "// eslint-disable-next-line akan/<rule> -- <reason>",
        desc: l.trans({
          en: "Turns the named rule off for the next line. Name it as the diagnostic prints it.",
          ko: "다음 줄에서 그 규칙을 끕니다. 진단에 찍힌 이름을 그대로 적습니다.",
        }),
      },
      {
        name: "{/* eslint-disable-next-line akan/<rule> -- <reason> */}",
        desc: l.trans({
          en: "The same inside JSX, placed above one element.",
          ko: "JSX 안에서 같은 일을 합니다. 요소 하나 바로 위에 둡니다.",
        }),
      },
      {
        name: "/* eslint-disable akan/<rule> -- <reason> */",
        desc: l.trans({
          en: "At the top of a file, turns the rule off for the whole file.",
          ko: "파일 맨 위에 두면 파일 전체에서 그 규칙을 끕니다.",
        }),
      },
      {
        name: "// eslint-disable-next-line eslint/no-console -- <reason>",
        desc: l.trans({
          en: "A built-in rule is named with the prefix it prints, not `akan/`.",
          ko: "기본 규칙은 `akan/`이 아니라 진단에 찍힌 접두사로 지정합니다.",
        }),
      },
      {
        name: "// prettier-ignore",
        desc: l.trans({
          en: "The formatter leaves the statement or JSX element below as written. The comment holds these words only, so the reason goes on the line above.",
          ko: "포매터가 바로 아래 문장이나 JSX 요소를 그대로 둡니다. 주석에는 이 말만 적어야 하므로 이유는 윗줄에 씁니다.",
        }),
      },
    ];

    const extraChecks = [
      {
        name: "page/styles.css",
        desc: l.trans({
          en: "Each theme's text and background token pair must meet WCAG contrast.",
          ko: "테마마다 글자와 배경 토큰 쌍이 WCAG 대비 기준을 넘어야 합니다.",
        }),
      },
      {
        name: "ui/Recipe/*",
        desc: l.trans({
          en: "A recipe with no variant to choose fails. Make it a component or a class constant.",
          ko: "고를 variant가 없는 recipe는 실패합니다. 컴포넌트나 class 상수로 바꿉니다.",
        }),
      },
      {
        name: "AGENTS.md",
        desc: l.trans({
          en: "A stale `## Recipes In Scope` block fails. Run `akan sync <name>` to regenerate it.",
          ko: "`## Recipes In Scope` 블록이 오래되면 실패합니다. `akan sync <name>`으로 다시 만듭니다.",
        }),
      },
    ];

    const configFiles = [
      {
        name: "oxlint.config.ts",
        desc: l.trans({
          en: "Sits at the workspace root and composes the preset. Add a layer after `akan.typeAware` to change a rule.",
          ko: "워크스페이스 루트에 있고 프리셋을 조합합니다. 규칙을 바꾸려면 `akan.typeAware` 뒤에 레이어를 덧붙입니다.",
        }),
      },
      {
        name: "@akanjs/devkit/lint",
        desc: l.trans({
          en: "The preset: every rule's level, and the paths each `akan/*` rule applies to.",
          ko: "프리셋입니다. 모든 규칙의 수준과, `akan/*` 규칙마다 적용되는 경로를 정합니다.",
        }),
      },
      {
        name: "bunfig.toml",
        desc: l.trans({
          en: "Its `[fmt]` table holds the formatter settings: 120 columns, and `ignorePatterns` for the files left as written.",
          ko: "`[fmt]` 테이블에 포매터 설정이 있습니다. 120칸 너비와, 그대로 둘 파일을 적는 `ignorePatterns`입니다.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide
          id="silent-failures"
          title={l.trans({ en: "Lint Is Not About Style", ko: "린트는 스타일 검사가 아닙니다" })}
        >
          <Docs.Title>{l.trans({ en: "Lint Is Not About Style", ko: "린트는 스타일 검사가 아닙니다" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Most rules here catch code that compiles, runs and looks right, yet quietly does nothing. Only the linter notices.",
                ko: "여기 있는 규칙 대부분은 컴파일되고, 실행되고, 멀쩡해 보이는데 조용히 아무 일도 하지 않는 코드를 잡습니다. 이런 코드는 린터만 알아챕니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: (
                  <span>
                    Say you write <code>bg-blue-500</code> on a badge. The page renders and the class is in the DOM, but
                    the badge has no colour, and neither the build nor the browser complains.
                  </span>
                ),
                ko: (
                  <span>
                    badge에 <code>bg-blue-500</code>을 적었다고 해 봅시다. 페이지는 그려지고 class도 DOM에 있지만
                    badge에는 색이 없고, 빌드도 브라우저도 아무 말이 없습니다.
                  </span>
                ),
              })}
            </div>
            <div className={cardGridRecipe({ cols: "mdTwo" }, "my-4")}>
              {silentCards.map(({ title, code, desc }) => (
                <div key={code} className={panelRecipe({ radius: "lg", padding: "sm" }, "min-w-0")}>
                  <div className="font-semibold text-primary">{title}</div>
                  <div className="mt-1 text-sm text-foreground/70">
                    <Docs.CodeText>{desc}</Docs.CodeText>
                  </div>
                  <code className={chip}>{code}</code>
                </div>
              ))}
            </div>
            <Docs.SubSubTitle>
              {l.trans({ en: "Words used on this page", ko: "이 페이지에서 쓰는 말" })}
            </Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Term", ko: "용어" })} items={termRows} />
            <Docs.Alert type="error">
              {l.trans({
                en: (
                  <span>
                    <strong>
                      <code>akan lint</code> rewrites files.
                    </strong>{" "}
                    <code>--fix</code> is on by default, so run it only on the app or lib you touched (
                    <code>akan lint myapp</code>). A repo-wide run in a dirty tree edits work nobody asked it to; use{" "}
                    <code>akan lint myapp --fix false</code> when you only want a report.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>
                      <code>akan lint</code>는 파일을 고쳐 씁니다.
                    </strong>{" "}
                    <code>--fix</code>가 기본으로 켜져 있으니 수정한 app이나 lib에만 돌리세요(
                    <code>akan lint myapp</code>
                    ). 작업 중인 트리에서 저장소 전체에 돌리면 아무도 시키지 않은 파일까지 고칩니다. 보고만 받고 싶다면{" "}
                    <code>akan lint myapp --fix false</code>를 씁니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide
          id="fix-errors"
          title={l.trans({ en: "Six You Will Meet First", ko: "가장 먼저 만날 여섯 가지" })}
        >
          <Docs.Title>{l.trans({ en: "Six You Will Meet First", ko: "가장 먼저 만날 여섯 가지" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Each diagnostic prints the name of the rule that fired. Find that name below; the fix is mechanical once you know it.",
                ko: "진단에는 걸린 규칙의 이름이 찍힙니다. 아래에서 그 이름을 찾으면 고치는 방법은 정해져 있습니다.",
              })}
            </div>
          </Docs.Description>
          <div className="my-4 space-y-4">
            {fixes.map(({ id, rule, title, why, fix, snippets }) => (
              <div key={id} className={panelRecipe({ radius: "lg", padding: "sm" }, "min-w-0")}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <div className="font-semibold text-primary">{title}</div>
                  <code className="text-xs">{rule}</code>
                </div>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-foreground/80">
                  <li>
                    <strong>{whyLabel}</strong> <Docs.CodeText>{why}</Docs.CodeText>
                  </li>
                  <li>
                    <strong>{fixLabel}</strong> <Docs.CodeText>{fix}</Docs.CodeText>
                  </li>
                </ul>
                {snippets.map(({ lead, title: snippetTitle, code }, idx) => (
                  <div key={idx} className="min-w-0">
                    {lead ? <div className="mt-3 text-sm text-foreground/70">{lead}</div> : null}
                    <Code.Snippet className="w-full" title={snippetTitle} code={code} />
                  </div>
                ))}
              </div>
            ))}
          </div>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide
          id="every-rule"
          title={l.trans({ en: "Every Rule That Breaks The Build", ko: "빌드를 깨는 규칙 전체" })}
        >
          <Docs.Title>{l.trans({ en: "Every Rule That Breaks The Build", ko: "빌드를 깨는 규칙 전체" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    Thirty-six are <code>akan/*</code> rules written for Akan, each an error unless its row names a
                    warning, which prints without failing the build. The rest come with <code>bun lint</code>. Each Akan
                    rule looks only at its scope, so a plain package under <code>pkgs/</code> never trips the module
                    rules.
                  </span>
                ),
                ko: (
                  <span>
                    서른여섯 개는 Akan을 위해 쓴 <code>akan/*</code> 규칙이고, 표에 경고라고 적힌 것 말고는 모두
                    error입니다. 경고는 출력되지만 빌드를 깨지 않습니다. 나머지는 <code>bun lint</code>의 기본
                    규칙입니다. Akan 규칙은 자기 적용 범위만 보므로, <code>pkgs/</code> 아래의 평범한 패키지는 모듈
                    규칙에 걸리지 않습니다.
                  </span>
                ),
              })}
            </div>

            <Docs.SubSubTitle>{l.trans({ en: "Colour vocabulary", ko: "색 어휘" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    All seven look at every <code>.ts</code> and <code>.tsx</code> file in <code>apps/</code> and{" "}
                    <code>libs/</code>, except tests.
                  </span>
                ),
                ko: (
                  <span>
                    일곱 규칙 모두 테스트를 뺀 <code>apps/</code>, <code>libs/</code>의 <code>.ts</code>,{" "}
                    <code>.tsx</code> 파일 전체를 봅니다.
                  </span>
                ),
              })}
            </div>
            <Docs.IntroTable type={ruleType} items={paletteRows} />
            <div>
              {l.trans({
                en: (
                  <span>
                    daisyUI&apos;s dropped colour slots map onto tokens like this. <code>black</code> and{" "}
                    <code>white</code> stay in the vocabulary.
                  </span>
                ),
                ko: (
                  <span>
                    daisyUI에서 빠진 색 슬롯은 아래 토큰으로 옮깁니다. <code>black</code>과 <code>white</code>는 어휘에
                    그대로 남아 있습니다.
                  </span>
                ),
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "daisyUI slot", ko: "daisyUI 슬롯" })}
              descLabel={l.trans({ en: "Token to use", ko: "대신 쓸 토큰" })}
              items={daisyRows}
            />

            <Docs.SubSubTitle>{l.trans({ en: "Errors, logs and comments", ko: "에러, 로그, 주석" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={ruleType} items={scopedItems(codeRows)} />
            <ul className={bulletList}>
              {codeNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>

            <Docs.SubSubTitle>
              {l.trans({ en: "Stores, forms and module files", ko: "store, form, 모듈 파일" })}
            </Docs.SubSubTitle>
            <Docs.IntroTable type={ruleType} items={scopedItems(storeRows)} />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Two rules check hooks.</strong> <code>react-hooks/rules-of-hooks</code> checks plain hooks
                      like <code>useState</code> and <code>useEffect</code> on the same files, after an early{" "}
                      <code>return</code> too. It cannot see the <code>st</code> hooks, whose names do not start with{" "}
                      <code>use</code>, so <code>no-conditional-st-hook</code> checks those: <code>st.use.*</code>,{" "}
                      <code>{"st.slice.<x>.use.*"}</code>, <code>st.sel</code>, <code>st.ref</code>,{" "}
                      <code>st.tool(…).exec()</code> / <code>.card()</code>, <code>st.useState(…).init()</code> and{" "}
                      <code>st.expose(…).value()</code>.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>훅은 두 규칙이 검사합니다.</strong> <code>react-hooks/rules-of-hooks</code>는 같은
                      파일에서 <code>useState</code>, <code>useEffect</code> 같은 일반 훅을 early <code>return</code>{" "}
                      뒤까지 검사합니다. 이름이 <code>use</code>로 시작하지 않는 <code>st</code> 훅은 보지 못하므로{" "}
                      <code>no-conditional-st-hook</code>이 <code>st.use.*</code>, <code>{"st.slice.<x>.use.*"}</code>,{" "}
                      <code>st.sel</code>, <code>st.ref</code>, <code>st.tool(…).exec()</code> / <code>.card()</code>,{" "}
                      <code>st.useState(…).init()</code>, <code>st.expose(…).value()</code>를 검사합니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>
                        Where an <code>st</code> hook is reported.
                      </strong>{" "}
                      On the right of <code>{"||"}</code>, <code>{"&&"}</code>, <code>??</code>, <code>{"||="}</code>,{" "}
                      <code>{"&&="}</code> or <code>??=</code>, in a ternary branch, an <code>if</code> body, a{" "}
                      <code>switch</code> case, a loop, a <code>catch</code>, a default value, an optional call&apos;s
                      arguments, or a callback passed to a call or JSX prop. An early <code>return</code> before an{" "}
                      <code>st</code> hook, and a helper the component calls, are not checked.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>
                        <code>st</code> 훅을 보고하는 자리입니다.
                      </strong>{" "}
                      <code>{"||"}</code>, <code>{"&&"}</code>, <code>??</code>, <code>{"||="}</code>,{" "}
                      <code>{"&&="}</code>, <code>??=</code>의 오른쪽, 삼항 분기, <code>if</code> 본문,{" "}
                      <code>switch</code> case, 반복문, <code>catch</code>, 기본값, <code>{"f?.(…)"}</code>의 인자,
                      그리고 컴포넌트가 호출이나 JSX prop에 넘기는 콜백입니다. early <code>return</code> 뒤의{" "}
                      <code>st</code> 훅과 컴포넌트가 부르는 helper 안의 훅은 검사하지 않습니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Generated CRUD names are taken.</strong> <code>{"<model>"}</code>,{" "}
                      <code>{"light<Model>"}</code>, <code>{"create<Model>"}</code>, <code>{"update<Model>"}</code>,{" "}
                      <code>{"remove<Model>"}</code>, <code>{"view<Model>"}</code>, <code>{"edit<Model>"}</code> and{" "}
                      <code>{"merge<Model>"}</code> already exist, so give a custom endpoint another name.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>생성된 CRUD 이름은 이미 쓰이고 있습니다.</strong> <code>{"<model>"}</code>,{" "}
                      <code>{"light<Model>"}</code>, <code>{"create<Model>"}</code>, <code>{"update<Model>"}</code>,{" "}
                      <code>{"remove<Model>"}</code>, <code>{"view<Model>"}</code>, <code>{"edit<Model>"}</code>,{" "}
                      <code>{"merge<Model>"}</code>가 이미 있으니, 직접 만드는 엔드포인트에는 다른 이름을 붙입니다.
                    </>
                  ),
                })}
              </li>
            </ul>

            <Docs.SubSubTitle>{l.trans({ en: "Server components", ko: "서버 컴포넌트" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    Pages, <code>Unit</code> and <code>View</code> are always server components. These rules keep client
                    code out of them.
                  </span>
                ),
                ko: (
                  <span>
                    page, <code>Unit</code>, <code>View</code>는 언제나 서버 컴포넌트입니다. 이 규칙들이 그 안에
                    클라이언트 코드가 들어오지 않게 막습니다.
                  </span>
                ),
              })}
            </div>
            <Docs.IntroTable type={ruleType} items={scopedItems(serverRows)} />

            <Docs.SubSubTitle>{l.trans({ en: "Imports", ko: "import" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={ruleType} items={scopedItems(importRows)} />
            <ul className={bulletList}>
              {importNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>

            <Docs.SubSubTitle>{l.trans({ en: "Built-in rules", ko: "기본 규칙" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "These apply to every file. The two that are off are off on purpose.",
                ko: "이 규칙들은 모든 파일에 적용됩니다. 꺼 둔 두 규칙은 일부러 끈 것입니다.",
              })}
            </div>
            <Docs.IntroTable
              type={ruleType}
              items={builtinRows.map(({ rule, level, desc }) => ({
                name: rule,
                desc: withNote(desc, levelLabel, level),
              }))}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide
          id="verify-gates"
          title={l.trans({ en: "What akan verify Refuses", ko: "akan verify가 거절하는 것" })}
        >
          <Docs.Title>{l.trans({ en: "What akan verify Refuses", ko: "akan verify가 거절하는 것" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    Beside the lint rules, a scan reads the code of each app and library for how long a file is and
                    where its writes start. These fail <code>akan verify</code>, most of them <code>akan lint</code>{" "}
                    too, and no comment turns them off. Each message names the <code>akan workflow plan</code> that
                    makes the split, where there is one.
                  </span>
                ),
                ko: (
                  <span>
                    lint 규칙과 별도로, 스캔이 앱과 라이브러리의 파일 길이와 쓰기가 시작되는 곳을 읽습니다. 아래 코드는{" "}
                    <code>akan verify</code>를, 대부분은 <code>akan lint</code>도 실패시키고, 주석으로 끌 수 없습니다.
                    나눠 주는 workflow가 있으면 메시지가 그 <code>akan workflow plan</code>을 알려 줍니다.
                  </span>
                ),
              })}
            </div>
            <Docs.Table columns={gateColumns} rows={gateRows} stacked />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="suppression" title={l.trans({ en: "Suppressing A Rule", ko: "규칙 하나 끄기" })}>
          <Docs.Title>{l.trans({ en: "Suppressing A Rule", ko: "규칙 하나 끄기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Sometimes a fixed colour is right: an OS-chrome mockup, a data-visualization scale, a vendor's brand. Suppress that one spot, and always write the reason.",
                ko: "고정된 색이 맞을 때도 있습니다. OS 창 목업, 데이터 시각화 색 척도, 벤더의 브랜드 색 같은 경우입니다. 그 자리만 규칙을 끄고, 이유는 반드시 적습니다.",
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Form", ko: "형태" })} items={suppressionForms} />
            <div>
              {l.trans({
                en: "The JSX form looks like this in a real component:",
                ko: "JSX 형태는 실제 컴포넌트에서 이렇게 씁니다.",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="apps/myapp/ui/BrowserChrome.tsx"
              code={`export const TrafficLights = () => {
  return (
    <div className="flex gap-2">
      {/* eslint-disable-next-line akan/no-arbitrary-color -- macOS traffic-light colour, not a theme token */}
      <div className="size-3 rounded-full bg-[#ff5f57]" />
    </div>
  );
};`}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Every suppression carries a reason.</strong> There is no bare disable block anywhere in
                      this workspace.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>모든 예외에는 이유가 붙습니다.</strong> 이 워크스페이스에는 이유 없는 disable 블록이
                      하나도 없습니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Keep the scope small.</strong> Use the file-level form only when every hit in the file has
                      the same reason, like a data-viz palette file.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>범위는 좁게 둡니다.</strong> 파일 단위 형태는 데이터 시각화 팔레트 파일처럼 파일 안의 모든
                      위반이 같은 이유일 때만 씁니다.
                    </>
                  ),
                })}
              </li>
            </ul>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>The comment covers exactly one line.</strong> Put it right above the line the diagnostic
                    names, not above the statement that line belongs to. An id without its <code>akan/</code> prefix is
                    accepted and does <strong>nothing</strong>: the rule still fires.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>주석은 딱 한 줄만 덮습니다.</strong> 그 줄이 속한 문장 위가 아니라, 진단이 가리키는 줄 바로
                    위에 둡니다. <code>akan/</code> 접두사 없이 적은 이름은 오류 없이 받아들여지지만{" "}
                    <strong>아무 효과가 없습니다</strong>. 규칙은 그대로 걸립니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="commands" title={l.trans({ en: "Commands And Configuration", ko: "명령어와 설정" })}>
          <Docs.Title>{l.trans({ en: "Commands And Configuration", ko: "명령어와 설정" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    <code>akan lint</code> formats and lints one app, lib or package. <code>bun lint</code> only
                    reports:
                  </span>
                ),
                ko: (
                  <span>
                    <code>akan lint</code>는 app, lib, package 하나를 포맷하고 린트합니다. <code>bun lint</code>는
                    보고만 합니다.
                  </span>
                ),
              })}
            </div>
            <Code.Snippet
              className="w-full"
              title="Terminal"
              language="bash"
              code={l.trans({
                en: `akan lint myapp                              # format and lint one target
akan lint myapp --fix false                  # report, write nothing
akan lint myapp --max-diagnostics 0          # print every diagnostic
akan lint-all                                # every app, lib, and package
bun lint --no-script apps/myapp/lib/order    # the linter alone, on one folder
bun fmt apps/myapp/lib/order                 # the formatter alone, on one folder`,
                ko: `akan lint myapp                              # 대상 하나를 포맷하고 린트
akan lint myapp --fix false                  # 보고만 하고 파일은 그대로
akan lint myapp --max-diagnostics 0          # 진단을 전부 출력
akan lint-all                                # 모든 app, lib, package
bun lint --no-script apps/myapp/lib/order    # 린터만, 폴더 하나에 실행
bun fmt apps/myapp/lib/order                 # 포매터만, 폴더 하나에 실행`,
              })}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Up to 200 diagnostics are printed,</strong> errors first, and the line after them counts
                      the ones left out.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>진단은 200개까지 출력합니다.</strong> error가 먼저 나오고, 빠진 진단의 개수는 마지막 줄에
                      찍힙니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>
                        <code>--fix false</code> still runs every <code>akan lint</code> check.
                      </strong>{" "}
                      It only keeps the formatter from writing, and reports what it would have changed.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>
                        <code>--fix false</code>로 돌려도 <code>akan lint</code>의 검사는 모두 거칩니다.
                      </strong>{" "}
                      포매터가 파일을 쓰지 않게 할 뿐이고, 바뀌었을 내용은 보고합니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>
                        <code>--no-script</code> is needed with <code>bun lint</code>.
                      </strong>{" "}
                      Without it Bun runs the <code>lint</code> script in <code>package.json</code>, which is{" "}
                      <code>akan lint</code>.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>
                        <code>bun lint</code>에는 <code>--no-script</code>가 필요합니다.
                      </strong>{" "}
                      빼면 Bun이 <code>package.json</code>의 <code>lint</code> 스크립트, 곧 <code>akan lint</code>를
                      실행합니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>In VS Code the Akan.js extension formats on save</strong> and shows what{" "}
                      <code>bun lint</code> finds in the file you open or save. The rules that read types still wait for{" "}
                      <code>akan verify</code>.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>VS Code에서는 Akan.js 확장이 저장할 때 포맷합니다.</strong> 열거나 저장한 파일에서{" "}
                      <code>bun lint</code>가 찾은 것도 보여 줍니다. 타입을 읽는 규칙은 <code>akan verify</code>에서
                      확인합니다.
                    </>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <>
                      <strong>Three settings steer it.</strong> <code>akan.format.enabled</code> and{" "}
                      <code>akan.lint.enabled</code> are on by default. <code>akan.bunPath</code> names the Bun to run;
                      left empty, the extension takes the first Bun 1.5 it finds in the workspace's{" "}
                      <code>node_modules/.bin</code>, <code>~/.bun/bin</code> and the <code>PATH</code>.
                    </>
                  ),
                  ko: (
                    <>
                      <strong>설정 세 개로 조정합니다.</strong> <code>akan.format.enabled</code>와{" "}
                      <code>akan.lint.enabled</code>는 기본으로 켜져 있습니다. <code>akan.bunPath</code>는 실행할 Bun의
                      경로입니다. 비워 두면 워크스페이스의 <code>node_modules/.bin</code>, <code>~/.bun/bin</code>,{" "}
                      <code>PATH</code> 순서로 처음 찾은 Bun 1.5를 씁니다.
                    </>
                  ),
                })}
              </li>
            </ul>

            <Docs.SubSubTitle>
              {l.trans({ en: "What akan lint checks after the linter", ko: "akan lint가 린터 다음에 확인하는 것" })}
            </Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "File", ko: "파일" })} items={extraChecks} />

            <Docs.SubSubTitle>
              {l.trans({ en: "Where the configuration lives", ko: "설정이 있는 곳" })}
            </Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "File", ko: "파일" })} items={configFiles} />
            <Docs.Alert type="info">
              {l.trans({
                en: (
                  <span>
                    <strong>A workspace from before 4.0 ran Biome.</strong> After <code>akan update</code>, run{" "}
                    <code>akan repair lint</code> once, then <code>bun fmt --no-script</code>.{" "}
                    <Link href="/docs/intro/upgrade" className="text-primary">
                      Upgrade from 3.5 to 4.0
                    </Link>{" "}
                    has each step and what to check by hand.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>4.0 이전의 워크스페이스는 Biome을 썼습니다.</strong> <code>akan update</code> 뒤에{" "}
                    <code>akan repair lint</code>를 한 번, 이어서 <code>bun fmt --no-script</code>를 실행합니다. 각
                    단계와 직접 확인할 것은{" "}
                    <Link href="/docs/intro/upgrade" className="text-primary">
                      3.5에서 4.0으로 업그레이드
                    </Link>
                    에 있습니다.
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
