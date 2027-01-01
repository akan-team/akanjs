import { usePage } from "@apps/akan/client";
import { Code, Divider, Docs, DocsToc } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = "akanjs/store | Akan.js";
    const description =
      lang === "ko"
        ? "store 선언과 상태 빌더, st 객체, 입력 컨트롤과 agent용 훅, 에러."
        : "Declaring a store, the st object, hooks for input controls and the agent, and errors.";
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
    const exportLabel = l.trans({ en: "Export", ko: "export" });
    const memberLabel = l.trans({ en: "Member", ko: "멤버" });

    const exportRows = [
      {
        name: "store",
        href: "#store",
        desc: l.trans({
          en: "Declares a module's client state and the actions that change it.",
          ko: "모듈의 클라이언트 상태와, 그 상태를 바꾸는 액션을 선언합니다.",
        }),
      },
      {
        name: "st",
        href: "#st",
        desc: l.trans({
          en: "The merged store a component reads and calls. Import the app's own, from `@apps/<app>/client`.",
          ko: "컴포넌트가 읽고 부르는 통합 store입니다. `@apps/<app>/client`에서 앱의 것을 가져오세요.",
        }),
      },
      {
        name: ["useFieldTool", "useFileFieldTool", "formUploadOf", "actionTagOf"],
        href: ["#controls", "#controls", "#controls", "#controls"],
        desc: l.trans({
          en: "For writing an input control of your own.",
          ko: "입력 컨트롤을 직접 만들 때 씁니다.",
        }),
      },
      {
        name: ["AgentConfirm", "AgentNavigate", "useAgentReference", "ToolReturn", "AgentProgress", "AgentAbort"],
        href: ["#agent", "#agent", "#agent", "#agent", "#agent", "#agent"],
        desc: l.trans({
          en: "Settings and helpers for the tools a screen gives the in-page agent.",
          ko: "화면이 페이지 agent에게 주는 도구의 설정과 헬퍼입니다.",
        }),
      },
      {
        name: "PageLeave",
        href: "#PageLeave",
        desc: l.trans({
          en: "Runs a last write when the page is left or the app goes to the background.",
          ko: "페이지를 떠나거나 앱이 백그라운드로 갈 때 마지막 쓰기를 실행합니다.",
        }),
      },
      {
        name: ["StoreRegistry", "RootStore"],
        href: ["#registry", "#registry"],
        desc: l.trans({
          en: "How the generated `lib/st.ts` merges every store into one.",
          ko: "자동 생성되는 `lib/st.ts`가 모든 store를 하나로 합치는 방법입니다.",
        }),
      },
      {
        name: ["StoreDeclarationError", "StoreStateError", "AgentToolError", "AgentSurfaceError"],
        href: ["#errors", "#errors", "#errors", "#errors"],
        desc: l.trans({ en: "The errors this entry throws.", ko: "이 엔트리가 던지는 에러입니다." }),
      },
    ];

    const relatedLinks = [
      {
        href: "/conventions/module/store",
        title: l.trans({ en: "The Store File", ko: "store 파일" }),
        desc: l.trans({
          en: "Every generated state key and action, by model and by slice.",
          ko: "모델과 slice마다 생기는 상태와 액션 전체입니다.",
        }),
      },
      {
        href: "/docs/arch/agentic#agent-surface",
        title: l.trans({ en: "The Declared Surface", ko: "선언한 표면" }),
        desc: l.trans({
          en: "What a screen publishes to the agent, and when a call asks first.",
          ko: "화면이 agent에게 공개하는 것과, 호출 전에 묻는 조건입니다.",
        }),
      },
      {
        href: "/references/ui/forms",
        title: l.trans({ en: "Forms", ko: "폼" }),
        desc: l.trans({
          en: "The `Field.*` controls, which publish their setters for you.",
          ko: "setter를 알아서 공개하는 `Field.*` 컨트롤입니다.",
        }),
      },
      {
        href: "/references/akanjs/fetch",
        title: "akanjs/fetch",
        desc: l.trans({
          en: "What an action calls to reach the server.",
          ko: "액션이 서버를 부를 때 쓰는 엔트리입니다.",
        }),
      },
    ];

    const storeArgItems = [
      {
        key: 'sig.<model> | "<name>" as const',
        desc: l.trans({
          en: "A model's signal, which brings its generated state and actions, or a service's name.",
          ko: "모델의 signal이면 상태와 액션이 자동으로 생깁니다. 서비스라면 이름을 적습니다.",
        }),
      },
      {
        key: "({ persist, session }) => ({ … })",
        desc: l.trans({
          en: "Writable state. A plain value stays in memory; the two builders keep it in browser storage.",
          ko: "쓸 수 있는 상태입니다. 일반 값은 메모리에, 두 빌더의 값은 브라우저 저장소에 남습니다.",
        }),
      },
      {
        key: "({ search, computed }) => ({ … })",
        desc: l.trans({
          en: "Optional. Read-only state, from the URL or from writable keys.",
          ko: "선택입니다. URL이나 쓸 수 있는 상태에서 나오는 읽기 전용 상태입니다.",
        }),
      },
      {
        key: "...libStores",
        desc: l.trans({
          en: "Stores of a library this one extends, as in `...user.stores`.",
          ko: "`...user.stores`처럼 확장할 라이브러리의 store입니다.",
        }),
      },
    ];

    const builderColumns = [
      { key: "builder", label: l.trans({ en: "Builder", ko: "빌더" }) },
      { key: "options", label: l.trans({ en: "Options", ko: "옵션" }) },
      { key: "desc", label: l.trans({ en: "What it declares", ko: "선언하는 것" }) },
    ];
    const builderRows = [
      {
        builder: "`persist(Type, option?)`",
        options: "`default`, `nullable`, `key`",
        desc: l.trans({
          en: "Kept in `localStorage`, for the next visit.",
          ko: "`localStorage`에 남아 다음 방문에도 있습니다.",
        }),
      },
      {
        builder: "`session(Type, option?)`",
        options: "`default`, `nullable`, `key`",
        desc: l.trans({
          en: "Kept in `sessionStorage`, for this tab.",
          ko: "`sessionStorage`에 남아 이 탭에서만 유지됩니다.",
        }),
      },
      {
        builder: "`search(paramKey, Type, option?)`",
        options: "`default`, `nullable`",
        desc: l.trans({
          en: "Parsed from a query parameter of the URL.",
          ko: "URL의 쿼리 파라미터를 파싱한 값입니다.",
        }),
      },
      {
        builder: "`computed(deps, selector, option?)`",
        options: "`equals`",
        desc: l.trans({
          en: "Worked out again when a writable key in `deps` changes.",
          ko: "`deps`에 적은 쓸 수 있는 key가 바뀌면 다시 계산합니다.",
        }),
      },
    ];

    const classMemberRows = [
      {
        name: "this.get()",
        desc: l.trans({ en: "The whole current state.", ko: "현재 상태 전체입니다." }),
      },
      {
        name: "this.pick(...keys)",
        desc: l.trans({
          en: "Only these keys, typed as present. Throws when one is still empty.",
          ko: "적은 key만 읽고, 값이 있는 타입으로 돌려줍니다. 비어 있으면 던집니다.",
        }),
      },
      {
        name: "this.set(patch | fn)",
        desc: l.trans({
          en: "Merges an object, or lets a function change a draft in place.",
          ko: "객체를 병합하거나, 함수가 초안을 직접 바꾸게 합니다.",
        }),
      },
      {
        name: "_postSet<Field>(value)",
        desc: l.trans({
          en: "A method of this name runs after every write of that form field.",
          ko: "이 이름의 메서드는 해당 폼 필드가 쓰일 때마다 뒤이어 실행됩니다.",
        }),
      },
      {
        name: "static silent",
        desc: l.trans({
          en: "Names actions whose failure shows no toast.",
          ko: "실패해도 toast를 띄우지 않을 액션의 이름을 적습니다.",
        }),
        example: 'static silent = ["refreshToken"] satisfies (keyof UserStore)[];',
      },
    ];

    const stRows = [
      {
        name: "st.use.<key>(option?)",
        desc: l.trans({
          en: "Hook. Reads one key and renders again when it changes. `{ agent: false }` hides the read from the agent.",
          ko: "훅입니다. key 하나를 읽고, 바뀌면 다시 렌더합니다. `{ agent: false }`면 agent에게 보이지 않습니다.",
        }),
      },
      {
        name: "st.sel(selector, equals?)",
        desc: l.trans({
          en: "Hook. Reads anything worked out from the state; `equals` decides whether it changed.",
          ko: "훅입니다. 상태에서 계산한 값을 읽습니다. 바뀌었는지는 `equals`가 정합니다.",
        }),
      },
      {
        name: "st.ref(selector)",
        desc: l.trans({
          en: "Hook. The same in a ref that stays current without rendering.",
          ko: "훅입니다. 같은 값을 ref로 받아, 렌더 없이 최신 값을 유지합니다.",
        }),
      },
      {
        name: "st.do.<action>(…)",
        desc: l.trans({
          en: "Calls an action. Await it to wait for its end; the result is in the state.",
          ko: "액션을 부릅니다. 끝을 기다리려면 await하고, 결과는 상태에서 읽습니다.",
        }),
      },
      {
        name: "st.do.set<Key>(value)",
        desc: l.trans({ en: "Writes one plain state key.", ko: "일반 상태 key 하나를 씁니다." }),
      },
      {
        name: ["st.get()", "st.set(patch | fn)"],
        desc: l.trans({
          en: "Reads and writes outside rendering, as in an event handler.",
          ko: "이벤트 핸들러처럼 렌더 밖에서 읽고 씁니다.",
        }),
      },
      {
        name: "st.sub(selector?, listener, option?)",
        desc: l.trans({
          en: "Calls `listener` on every change. The answer stops it.",
          ko: "바뀔 때마다 `listener`를 부릅니다. 돌려받은 함수로 멈춥니다.",
        }),
      },
      {
        name: "st.slice[sliceName]",
        desc: l.trans({
          en: "One slice's `use`, `do` and `get`, for a component that takes any slice of a model.",
          ko: "slice 하나의 `use`, `do`, `get`입니다. 모델의 어떤 slice든 받는 컴포넌트에 씁니다.",
        }),
      },
      {
        name: ["st.tool", "st.expose", "st.useState", "st.focus"],
        href: ["#agent", "#agent", "#agent", "#agent"],
        desc: l.trans({ en: "What this screen offers the agent.", ko: "이 화면이 agent에게 주는 것입니다." }),
      },
    ];

    const shellRows = [
      {
        name: ["path", "pathname"],
        desc: l.trans({
          en: "The current path without and with the locale.",
          ko: "locale을 뺀 현재 경로와, 포함한 경로입니다.",
        }),
      },
      {
        name: ["params", "searchParams"],
        desc: l.trans({
          en: "The route's parameters and the query string's.",
          ko: "라우트 파라미터와 쿼리 문자열의 파라미터입니다.",
        }),
      },
      {
        name: ["innerWidth", "innerHeight", "responsive"],
        desc: l.trans({
          en: "The window's size, and the breakpoint it falls in.",
          ko: "창 크기와, 그에 해당하는 breakpoint입니다.",
        }),
      },
      {
        name: ["theme", "keyboardHeight"],
        desc: l.trans({
          en: "The chosen theme, and the height the on-screen keyboard covers.",
          ko: "선택한 테마와, 화면 키보드가 가린 높이입니다.",
        }),
      },
    ];

    const controlRows = [
      {
        name: "useFieldTool(onChange, option?)",
        desc: l.trans({
          en: "Hook. Publishes the control's setter as an agent tool. `option` is `{ transform, disabled, sortable }`.",
          ko: "훅입니다. 컨트롤의 setter를 agent 도구로 공개합니다. `option`은 `{ transform, disabled, sortable }`입니다.",
        }),
      },
      {
        name: "useFileFieldTool(onChange, source)",
        desc: l.trans({
          en: "Hook. Offers the files `source.read()` lists, and sets the field by file id.",
          ko: "훅입니다. `source.read()`가 준 파일 목록에서 id로 골라 필드에 넣게 합니다.",
        }),
      },
      {
        name: "formUploadOf(onChange)",
        desc: l.trans({
          en: "The `upload` and `refresh` pair of a generated `File` setter, or `null` for any other function.",
          ko: "자동 생성된 `File` setter의 `upload`와 `refresh`입니다. 다른 함수면 `null`입니다.",
        }),
      },
      {
        name: "actionTagOf(fn)",
        desc: l.trans({
          en: "Which action a function is, and the state path it writes: `{ action, state? }`.",
          ko: "함수가 어떤 액션이고 어느 상태를 쓰는지 알려 줍니다. `{ action, state? }`입니다.",
        }),
      },
    ];

    const surfaceRows = [
      {
        name: "st.tool(name, meta?)",
        desc: l.trans({
          en: "A tool: `.desc()`, `.arg()` or `.opt()`, then `.exec(fn)`, or `.card(render)` for a form.",
          ko: "도구입니다. `.desc()`, `.arg()`나 `.opt()` 다음에 `.exec(fn)`으로, 폼이면 `.card(render)`로 끝냅니다.",
        }),
      },
      {
        name: "st.expose(name, Type)",
        desc: l.trans({
          en: "A value the agent may read: `.desc()`, then `.value(current)`.",
          ko: "agent가 읽을 수 있는 값입니다. `.desc()` 다음에 `.value(current)`를 씁니다.",
        }),
      },
      {
        name: "st.useState(name, Type, { set? })",
        desc: l.trans({
          en: "Local state the agent may read, and write with `set: true`: `.desc()`, then `.init(value)`.",
          ko: "agent가 읽는 로컬 상태입니다. `set: true`면 쓸 수도 있습니다. `.desc()` 다음에 `.init(value)`를 씁니다.",
        }),
      },
      {
        name: "st.focus(name)",
        desc: l.trans({
          en: "Focuses the field marked `data-akan-focus`, or a form setter's field, inside a tap.",
          ko: "탭 핸들러 안에서 `data-akan-focus`로 표시한 필드나 폼 setter의 필드에 포커스를 줍니다.",
        }),
      },
    ];

    const agentRows = [
      {
        name: "AgentConfirm.set({ byName?, afterScreenRead? })",
        desc: l.trans({
          en: "Which tools ask before they run, unless a tool says so itself.",
          ko: "실행 전에 물어볼 도구를 정합니다. 도구에 직접 적은 설정이 우선합니다.",
        }),
      },
      {
        name: "AgentNavigate.set({ description?, settle? })",
        desc: l.trans({
          en: "What the model reads about `navigate`, and how a navigation is waited for.",
          ko: "모델이 읽는 `navigate` 설명과, 이동을 기다리는 방법입니다.",
        }),
      },
      {
        name: "useAgentReference()",
        desc: l.trans({
          en: "Hook. Answers a function that puts a value on screen into the chat's draft as a reference.",
          ko: "훅입니다. 화면의 값을 채팅 초안에 참조로 넣는 함수를 돌려줍니다.",
        }),
      },
      {
        name: "ToolReturn.attach(result, files)",
        desc: l.trans({
          en: "Returned by a tool to show the model files beside its answer.",
          ko: "도구가 답과 함께 파일을 모델에게 보여 줄 때 돌려주는 값입니다.",
        }),
      },
      {
        name: "AgentProgress.report(message, { done?, total? })",
        desc: l.trans({
          en: "Draws a line of progress for the running tool. Does nothing outside a call.",
          ko: "실행 중인 도구의 진행 상황을 한 줄로 보여 줍니다. 호출 밖에서는 아무 일도 하지 않습니다.",
        }),
      },
      {
        name: "AgentAbort.current",
        desc: l.trans({
          en: "The running call's `AbortSignal`, aborted by Stop; `null` outside a call.",
          ko: "실행 중인 호출의 `AbortSignal`입니다. 중지하면 abort되고, 호출 밖에서는 `null`입니다.",
        }),
      },
    ];

    const registryRows = [
      {
        name: "StoreRegistry.register(XStore)",
        desc: l.trans({ en: "Adds a store and answers it.", ko: "store를 등록하고 그대로 돌려줍니다." }),
      },
      {
        name: "StoreRegistry.merge(name, ...stores)",
        desc: l.trans({ en: "One root class out of several stores.", ko: "여러 store를 root class 하나로 합칩니다." }),
      },
      {
        name: "StoreRegistry.build(RootStore)",
        desc: l.trans({ en: "The app's `st` object.", ko: "앱의 `st` 객체를 만듭니다." }),
      },
      {
        name: ["StoreRegistry.get(refName)", "StoreRegistry.stores"],
        desc: l.trans({
          en: "A registered store class, and all of them.",
          ko: "등록된 store class 하나와 전체입니다.",
        }),
      },
    ];

    const typeRows = [
      {
        name: "CreateOption<Full>",
        desc: l.trans({
          en: "What `create`, `update` and `submit` take: `onSuccess`, `onError`, `modal`, `sliceName`, `path`, `refuseOverwrite`.",
          ko: "`create`, `update`, `submit`이 받는 옵션입니다: `onSuccess`, `onError`, `modal`, `sliceName`, `path`, `refuseOverwrite`.",
        }),
      },
      {
        name: "Submit",
        desc: "`{ disabled, loading, times }`",
      },
      {
        name: ["FormUploading", "DraftState"],
        desc: l.trans({
          en: "The uploads in flight per `File` field, and the unsaved draft of an open form. Both go with the person who typed.",
          ko: "`File` 필드마다 진행 중인 업로드와, 열린 폼의 저장하지 않은 초안입니다. 둘 다 입력하던 사람이 바뀌면 비워집니다.",
        }),
      },
      {
        name: "AgentFieldType",
        desc: l.trans({
          en: "A type the agent can read: a primitive, an enum, a model, or a list of one.",
          ko: "agent가 읽을 수 있는 타입입니다. 원시 타입, enum, 모델, 또는 그 목록입니다.",
        }),
      },
    ];

    const errorColumns = [
      { key: "error", label: l.trans({ en: "Error", ko: "에러" }) },
      { key: "when", label: l.trans({ en: "Thrown when", ko: "발생 조건" }) },
    ];
    const errorRows = [
      {
        error: "`StoreDeclarationError`",
        when: l.trans({
          en: "A store is declared wrong: a repeated key, a `computed` over a key that is not writable.",
          ko: "store 선언이 잘못됐을 때입니다. 겹치는 key나, 쓸 수 없는 key를 읽는 `computed` 등입니다.",
        }),
      },
      {
        error: "`StoreStateError`",
        when: l.trans({
          en: "`pick` met an empty key, or something wrote a `search` or `computed` one.",
          ko: "`pick`한 key가 비어 있거나, `search`나 `computed` key에 썼을 때입니다.",
        }),
      },
      {
        error: "`AgentToolError`",
        when: l.trans({
          en: "The agent called a tool with a missing or wrong argument. The model reads it and tries again.",
          ko: "agent가 인자를 빠뜨리거나 잘못 넘겼을 때입니다. 모델이 읽고 다시 시도합니다.",
        }),
      },
      {
        error: "`AgentSurfaceError`",
        when: l.trans({
          en: "The agent asked for something the screen does not show, such as an unread key or a missing picture.",
          ko: "agent가 화면에 없는 것을 요청했을 때입니다. 화면이 읽지 않는 key나 없는 그림 등입니다.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="akanjs-store" title="akanjs/store">
          <Docs.Title>akanjs/store</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`akanjs/store` holds client state. A module declares its store with `store`; Akan merges them all into one `st`, which components read and call. It is client code: only a component marked `use client` may use it.",
                ko: "`akanjs/store`는 클라이언트 상태를 담습니다. 모듈은 `store`로 store를 선언하고, Akan이 이를 모두 `st` 하나로 합쳐 컴포넌트가 읽고 부릅니다. 클라이언트 코드이므로 `use client`가 붙은 컴포넌트에서만 씁니다.",
              })}
            </div>
            <Docs.SubSubTitle>{l.trans({ en: "What It Exports", ko: "내보내는 것" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={exportLabel} items={exportRows} />
            <Docs.LinkGrid items={relatedLinks} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="store" title="store">
          <Docs.Title>store</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`store` returns the class a module's store extends. Its arguments, in order:",
                ko: "`store`는 모듈의 store가 상속할 class를 돌려줍니다. 인자는 순서대로 다음과 같습니다:",
              })}
            </div>
            <Docs.OptionTable items={storeArgItems} />
            <Docs.SubSubTitle>{l.trans({ en: "State Builders", ko: "상태 빌더" })}</Docs.SubSubTitle>
            <Docs.Table columns={builderColumns} rows={builderRows} stacked />
            <Docs.SubSubTitle>{l.trans({ en: "Inside The Class", ko: "class 안에서" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={memberLabel} items={classMemberRows} />
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/lib/ticket/ticket.store.ts"
            language="typescript"
            code={`import { store } from "akanjs/store";

import { fetch, sig } from "../useClient";

export class TicketStore extends store(
  sig.ticket,
  ({ persist }) => ({
    viewMode: persist(String, { default: "board" }),
  }),
  ({ computed }) => ({
    isBoard: computed(["viewMode"], (viewMode) => viewMode === "board"),
  }),
) {
  async closeTicket(id: string) {
    this.setTicket(await fetch.closeTicket(id));
    this.set({ ticketModal: null });
  }
}`}
          />
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="st" title="st">
          <Docs.Title>st</Docs.Title>
          <Docs.Description>
            <Docs.IntroTable type={memberLabel} items={stRows} />
            <Docs.SubSubTitle>{l.trans({ en: "Keys Every App Has", ko: "모든 앱에 있는 key" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "Next to the modules' state, `st.use` has the page's own:",
                ko: "`st.use`에는 모듈의 상태 말고도 페이지 자체의 상태가 있습니다:",
              })}
            </div>
            <Docs.IntroTable type="Key" items={shellRows} />
            <Docs.SubSubTitle>{l.trans({ en: "Types", ko: "타입" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Type", ko: "타입" })} items={typeRows} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="controls" title={l.trans({ en: "Input Controls", ko: "입력 컨트롤" })}>
          <Docs.Title>{l.trans({ en: "Input Controls", ko: "입력 컨트롤" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "The `Field.*` controls do all of this. Call these in a control of your own that takes a generated setter by reference, as in `onChange={st.do.setTitleOnTicket}`:",
                ko: "`Field.*` 컨트롤에는 모두 들어 있습니다. `onChange={st.do.setTitleOnTicket}`처럼 자동 생성된 setter를 그대로 받는 컨트롤을 직접 만들 때 부르세요:",
              })}
            </div>
            <Docs.IntroTable type={exportLabel} items={controlRows} />
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/ui/RatingInput.tsx"
            language="tsx"
            code={`"use client";
import { useFieldTool } from "akanjs/store";
import { Button } from "akanjs/ui";

interface RatingInputProps {
  className?: string;
  value: number;
  onChange: (value: number) => void;
}
export const RatingInput = ({ className, value, onChange }: RatingInputProps) => {
  useFieldTool(onChange);
  return (
    <div className={className}>
      {[1, 2, 3, 4, 5].map((rating) => (
        <Button key={rating} aria-pressed={rating === value} onClick={() => onChange(rating)}>
          {rating}
        </Button>
      ))}
    </div>
  );
};`}
          />
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="agent" title={l.trans({ en: "Agent Surface", ko: "agent 표면" })}>
          <Docs.Title>{l.trans({ en: "Agent Surface", ko: "agent 표면" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "The first three are hooks that publish while the component is mounted. A `null` name keeps the hook and publishes nothing:",
                ko: "앞의 세 가지는 컴포넌트가 마운트된 동안 공개하는 훅입니다. 이름에 `null`을 넘기면 훅은 그대로 두고 공개만 하지 않습니다:",
              })}
            </div>
            <Docs.IntroTable type={memberLabel} items={surfaceRows} />
            <Docs.SubSubTitle>{l.trans({ en: "Settings And Helpers", ko: "설정과 헬퍼" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={exportLabel} items={agentRows} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="PageLeave" title="PageLeave">
          <Docs.Title>PageLeave</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`PageLeave.on(write)` calls `write` when the page is hidden or left, and when a native app goes to the background. The answer takes it back out.",
                ko: "`PageLeave.on(write)`는 페이지가 가려지거나 떠날 때, 네이티브 앱이 백그라운드로 갈 때 `write`를 부릅니다. 돌려받은 함수로 해제합니다.",
              })}
            </div>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: "Nothing waits for `write`, so it may neither await nor set a timer.",
                  ko: "`write`를 기다려 주는 것이 없으므로, await도 타이머도 쓸 수 없습니다.",
                })}
              </li>
              <li>
                {l.trans({
                  en: "`persist` and `session` state and form drafts are already written this way.",
                  ko: "`persist`와 `session` 상태, 폼 초안은 이미 이렇게 저장됩니다.",
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="registry" title="StoreRegistry">
          <Docs.Title>StoreRegistry</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "The generated `lib/st.ts` calls these; an app does not. A store that needs another store's action types itself as that file's `RootStore`: `(this as unknown as RootStore).refreshInventory()`.",
                ko: "자동 생성되는 `lib/st.ts`가 부르며, 앱이 직접 부를 일은 없습니다. 다른 store의 액션이 필요하면 그 파일의 `RootStore`로 타입을 바꿔 `(this as unknown as RootStore).refreshInventory()`처럼 부릅니다.",
              })}
            </div>
            <Docs.IntroTable type={memberLabel} items={registryRows} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="errors" title={l.trans({ en: "Errors", ko: "에러" })}>
          <Docs.Title>{l.trans({ en: "Errors", ko: "에러" })}</Docs.Title>
          <Docs.Description>
            <Docs.Table columns={errorColumns} rows={errorRows} stacked />
            <div>
              {l.trans({
                en: "An action that calls the server fails with the module's `Err` instead, which `st.do` shows as a toast.",
                ko: "서버를 부른 액션은 모듈의 `Err`로 실패하고, `st.do`가 이를 toast로 보여 줍니다.",
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
