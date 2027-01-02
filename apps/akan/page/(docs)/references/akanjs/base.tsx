import { usePage } from "@apps/akan/client";
import { cardGridRecipe, Code, Divider, Docs, DocsToc, type MatrixGroup, panelRecipe } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";
import { Link } from "akanjs/ui";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "akanjs/base | Akan.js" : "akanjs/base | Akan.js";
    const description =
      lang === "ko"
        ? "모델과 signal을 만드는 값 타입과 런타임 helper."
        : "Value types and runtime helpers that models and signals are built from.";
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
    const card = panelRecipe({ radius: "lg", padding: "sm" }, "min-w-0");

    const exportRows = [
      {
        name: "ID",
        href: "#ID",
        desc: l.trans({
          en: "A document id: a 24-character hex string.",
          ko: "문서를 가리키는 id입니다. 24자리 16진수 문자열입니다.",
        }),
      },
      {
        name: ["Int", "Float"],
        href: ["#Int", "#Float"],
        desc: l.trans({
          en: "Whole numbers and decimals. Money is an `Int`, in cents. JavaScript `Number` is not a field type.",
          ko: "정수와 소수입니다. 금액은 센트 단위 `Int`입니다. JavaScript `Number`는 필드 타입으로 쓸 수 없습니다.",
        }),
      },
      {
        name: "Any",
        href: "#Any",
        desc: l.trans({
          en: "An open value Akan does not check. You name its shape with a type argument.",
          ko: "Akan이 검사하지 않는 열린 값입니다. 모양은 타입 인자로 알려 줍니다.",
        }),
      },
      {
        name: "Binary",
        href: "#Binary",
        desc: l.trans({
          en: "Raw bytes in a signal argument or return.",
          ko: "signal 인자나 반환값에 담는 바이트입니다.",
        }),
      },
      {
        name: "ByteStream",
        href: "#ByteStream",
        desc: l.trans({
          en: "A download a query or mutation streams instead of holding it in memory.",
          ko: "query나 mutation이 메모리에 올리지 않고 흘려보내는 다운로드입니다.",
        }),
      },
      {
        name: "ImageResult",
        href: "#ImageResult",
        desc: l.trans({
          en: "A picture a signal returns: JSON over HTTP, an image block over MCP.",
          ko: "signal이 반환하는 그림입니다. HTTP에서는 JSON으로, MCP에서는 image block으로 갑니다.",
        }),
      },
      {
        name: "Upload",
        href: "#Upload",
        desc: l.trans({
          en: "A file in the body of the upload mutation.",
          ko: "업로드 mutation의 body로 받는 파일입니다.",
        }),
      },
      {
        name: ["dayjs", "Dayjs"],
        desc: l.trans({
          en: "The date library and its type. Every `Date` field holds a `Dayjs`.",
          ko: "날짜 라이브러리와 그 타입입니다. `Date` 필드의 값은 모두 `Dayjs`입니다.",
        }),
      },
      {
        name: "TimeZone",
        href: "#TimeZone",
        desc: l.trans({
          en: "The days, weeks, months and years of a place, by its own clocks.",
          ko: "어떤 곳의 시계로 나눈 하루, 한 주, 한 달, 한 해입니다.",
        }),
      },
      {
        name: "enumOf",
        href: "#enumOf",
        desc: l.trans({
          en: "Turns a fixed list of values into an enum class.",
          ko: "정해진 값 목록으로 enum class를 만듭니다.",
        }),
      },
      {
        name: "getEnv",
        href: "#getEnv",
        desc: l.trans({
          en: "The running app's name, environment and server addresses.",
          ko: "실행 중인 앱의 이름, 환경, 서버 주소를 알려 줍니다.",
        }),
      },
      {
        name: ["getApiPrefix", "getWsPrefix"],
        desc: l.trans({
          en: "The paths that signals and the websocket are served under.",
          ko: "signal과 websocket이 붙는 경로를 알려 줍니다.",
        }),
      },
      {
        name: "DataList",
        href: "#DataList",
        desc: l.trans({
          en: "A list keyed by id. Every model list in a store is one.",
          ko: "id로 찾는 목록입니다. store에 있는 model 목록은 모두 DataList입니다.",
        }),
      },
    ];

    const placeColumns = [
      { key: "field", label: l.trans({ en: "Model field", ko: "model 필드" }), caption: "field()" },
      { key: "arg", label: l.trans({ en: "Signal argument", ko: "signal 인자" }), caption: ".body() .param()" },
      { key: "ret", label: l.trans({ en: "Signal return", ko: "signal 반환값" }), caption: "query() mutation()" },
    ];
    const everywhere = { field: true, arg: true, ret: true };
    const placeGroups: MatrixGroup[] = [
      {
        label: l.trans({ en: "Import from `akanjs/base`", ko: "`akanjs/base`에서 import" }),
        rows: [
          {
            name: "ID",
            desc: l.trans({ en: "Document ids.", ko: "문서 id입니다." }),
            marks: everywhere,
          },
          {
            name: "Int · Float",
            desc: l.trans({ en: "Counts and decimals.", ko: "개수와 소수입니다." }),
            marks: everywhere,
          },
          {
            name: "Any",
            desc: l.trans({ en: "Payloads whose shape stays open.", ko: "모양을 열어 두는 payload입니다." }),
            marks: everywhere,
          },
          {
            name: "Binary",
            desc: l.trans({ en: "Keep stored bytes in a `File` model.", ko: "저장할 바이트는 `File` model에 둡니다." }),
            marks: { arg: true, ret: true },
          },
          {
            name: "ByteStream",
            desc: l.trans({ en: "A large download, streamed.", ko: "스트리밍하는 큰 다운로드입니다." }),
            marks: { ret: true },
          },
          {
            name: "ImageResult",
            desc: l.trans({ en: "A picture for an agent to see.", ko: "에이전트에게 보여 줄 그림입니다." }),
            marks: { ret: true },
          },
          {
            name: "Upload",
            desc: l.trans({
              en: "Only in the body of a `fileUpload: true` mutation.",
              ko: "`fileUpload: true` mutation의 body에서만 씁니다.",
            }),
            marks: { arg: true },
          },
        ],
      },
      {
        label: l.trans({ en: "JavaScript globals, no import", ko: "import 없이 쓰는 JavaScript 전역" }),
        rows: [
          {
            name: "String",
            desc: l.trans({ en: "Plain text.", ko: "일반 문자열입니다." }),
            marks: everywhere,
          },
          {
            name: "Boolean",
            desc: l.trans({
              en: 'Text such as "true", "false", "1" and "0" is read as a boolean.',
              ko: '"true", "false", "1", "0" 같은 텍스트도 boolean으로 읽습니다.',
            }),
            marks: everywhere,
          },
          {
            name: "Date",
            desc: l.trans({
              en: "The value is a `Dayjs`, not a JavaScript `Date`.",
              ko: "값은 JavaScript `Date`가 아니라 `Dayjs`입니다.",
            }),
            marks: everywhere,
          },
        ],
      },
    ];

    const emptyColumns = [
      { key: "scalar", label: l.trans({ en: "Type", ko: "타입" }), code: true },
      { key: "value", label: l.trans({ en: "TypeScript value", ko: "TypeScript 값" }), code: true },
      { key: "empty", label: l.trans({ en: "Without a default", ko: "default가 없을 때" }), code: true },
    ];
    const emptyRows = [
      { scalar: "ID", value: "string", empty: '""' },
      { scalar: "Int · Float", value: "number", empty: "0" },
      { scalar: "Any", value: "T  —  field<T>(Any)", empty: "null" },
      { scalar: "String", value: "string", empty: '""' },
      { scalar: "Boolean", value: "boolean", empty: "false" },
      { scalar: "Date", value: "Dayjs", empty: "dayjs(new Date(-1))" },
    ];

    const enumRows = [
      {
        name: "values",
        desc: l.trans({ en: "The list exactly as declared.", ko: "선언한 그대로의 값 목록입니다." }),
        example: 'JobStatus.values; // ["ready", "running", "done"]',
      },
      {
        name: "has(value)",
        desc: l.trans({ en: "Whether the value is in the list.", ko: "값이 목록에 있는지 알려 줍니다." }),
        example: 'JobStatus.has("ready"); // true',
      },
      {
        name: "indexOf(value)",
        desc: l.trans({
          en: "The value's position. Throws when the value is not in the list.",
          ko: "값의 위치입니다. 목록에 없는 값이면 에러를 던집니다.",
        }),
      },
      {
        name: ["find(fn)", "findIndex(fn)"],
        desc: l.trans({
          en: "Like the Array methods, but throw when nothing matches.",
          ko: "배열 메서드와 같지만, 맞는 값이 없으면 에러를 던집니다.",
        }),
      },
      {
        name: ["filter(fn)", "map(fn)", "forEach(fn)"],
        desc: l.trans({ en: "Same as the Array methods.", ko: "배열 메서드와 똑같습니다." }),
        example: "JobStatus.map((value) => value.toUpperCase());",
      },
      {
        name: 'JobStatus["value"]',
        desc: l.trans({
          en: "The type of one value: the union of the list.",
          ko: "값 하나의 타입입니다. 목록의 union이 됩니다.",
        }),
        example:
          'const statusClass: { [key in JobStatus["value"]]: string } = { ready: "text-foreground/60", running: "text-primary", done: "text-success" };',
      },
    ];

    const envRows = [
      {
        key: "appName",
        type: "string",
        desc: l.trans({
          en: "From `AKAN_PUBLIC_APP_NAME`. Required.",
          ko: "`AKAN_PUBLIC_APP_NAME`에서 읽습니다. 필수입니다.",
        }),
      },
      {
        key: "repoName",
        type: "string",
        desc: l.trans({
          en: "From `AKAN_PUBLIC_REPO_NAME`. Required.",
          ko: "`AKAN_PUBLIC_REPO_NAME`에서 읽습니다. 필수입니다.",
        }),
      },
      {
        key: "serveDomain",
        type: "string",
        desc: l.trans({
          en: "From `AKAN_PUBLIC_SERVE_DOMAIN`. Required.",
          ko: "`AKAN_PUBLIC_SERVE_DOMAIN`에서 읽습니다. 필수입니다.",
        }),
      },
      {
        key: "environment",
        type: '"testing" | "debug" | "develop" | "main" | "local"',
        default: '"debug"',
        desc: l.trans({ en: "From `AKAN_PUBLIC_ENV`.", ko: "`AKAN_PUBLIC_ENV`에서 읽습니다." }),
      },
      {
        key: "operationMode",
        type: '"local" | "edge" | "cloud" | "module"',
        default: '"cloud"',
        desc: l.trans({
          en: 'From `AKAN_PUBLIC_OPERATION_MODE`. It is `"local"` when `environment` is `"local"`.',
          ko: '`AKAN_PUBLIC_OPERATION_MODE`에서 읽습니다. `environment`가 `"local"`이면 `"local"`입니다.',
        }),
      },
      {
        key: "databaseMode",
        type: '"single" | "multiple" | "cluster" | undefined',
        desc: l.trans({
          en: "From `AKAN_DATABASE_MODE`, else the mode the app declares. `undefined` in the browser.",
          ko: "`AKAN_DATABASE_MODE`에서 읽고, 없으면 앱이 선언한 모드입니다. 브라우저에서는 `undefined`입니다.",
        }),
      },
      {
        key: "side",
        type: '"server" | "client"',
        desc: l.trans({
          en: "Whether this code is running on the server or in the browser.",
          ko: "지금 코드가 서버에서 도는지 브라우저에서 도는지 알려 줍니다.",
        }),
      },
      {
        key: "renderMode",
        type: '"ssr" | "csr"',
        default: '"csr"',
        desc: l.trans({ en: "From `AKAN_PUBLIC_RENDER_ENV`.", ko: "`AKAN_PUBLIC_RENDER_ENV`에서 읽습니다." }),
      },
      {
        key: "apiPrefix",
        type: "string",
        default: '"/api"',
        desc: l.trans({ en: "The value `getApiPrefix()` returns.", ko: "`getApiPrefix()`가 돌려주는 값입니다." }),
      },
      {
        key: "wsPrefix",
        type: "string",
        default: '"/ws"',
        desc: l.trans({ en: "The value `getWsPrefix()` returns.", ko: "`getWsPrefix()`가 돌려주는 값입니다." }),
      },
      {
        key: "clientHttpUri",
        type: "string",
        desc: l.trans({
          en: "The web origin, such as `http://localhost:8282`. Also split into `clientHost` and `clientPort`.",
          ko: "`http://localhost:8282` 같은 웹 origin입니다. `clientHost`, `clientPort`로도 나뉘어 있습니다.",
        }),
      },
      {
        key: "serverHttpUri",
        type: "string",
        desc: l.trans({
          en: "The API base with the prefix, such as `http://localhost:8282/api`.",
          ko: "prefix까지 붙은 API 주소입니다. 예: `http://localhost:8282/api`",
        }),
      },
      {
        key: "serverWsUri",
        type: "string",
        desc: l.trans({
          en: "The websocket origin without a path, such as `ws://localhost:8282`.",
          ko: "경로가 없는 websocket origin입니다. 예: `ws://localhost:8282`",
        }),
      },
    ];

    const prefixColumns = [
      { key: "file", label: l.trans({ en: "Where", ko: "위치" }), code: true },
      { key: "setting", label: l.trans({ en: "Setting", ko: "설정" }), code: true },
      { key: "follows", label: l.trans({ en: "Who follows it", ko: "따르는 쪽" }) },
    ];
    const prefixRows = [
      {
        file: "main.ts",
        setting: "new AkanApp({ prefix, websocketPrefix })",
        follows: l.trans({
          en: "The server's routes, and every page the server renders.",
          ko: "서버의 route, 그리고 서버가 렌더링하는 모든 페이지입니다.",
        }),
      },
      {
        file: "akan.config.ts",
        setting: "api: { prefix, websocketPrefix }",
        follows: l.trans({
          en: "A prebuilt CSR shell and a native app bundle, which no server renders.",
          ko: "서버가 렌더링하지 않는 미리 빌드한 CSR 셸과 네이티브 앱 번들입니다.",
        }),
      },
      {
        file: l.trans({ en: "(nothing set)", ko: "(설정 없음)" }),
        setting: '"/api" · "/ws"',
        follows: l.trans({ en: "The defaults.", ko: "기본값입니다." }),
      },
    ];

    const timeZoneRows = [
      {
        name: "TimeZone.of(name)",
        desc: l.trans({
          en: 'The zone of an IANA name, as `"Asia/Seoul"`. A name nobody knows throws.',
          ko: '`"Asia/Seoul"` 같은 IANA 이름의 시간대입니다. 없는 이름이면 에러를 던집니다.',
        }),
      },
      {
        name: "range(unit, at)",
        desc: l.trans({
          en: "The day, week, month or year holding `at`. `to` is the first moment after it; weeks start on Monday.",
          ko: "`at`이 든 하루, 한 주, 한 달, 한 해입니다. `to`는 그다음 첫 순간이고, 한 주는 월요일에 시작합니다.",
        }),
        example: 'const { from, to } = zone.range("week", dayjs());',
      },
      {
        name: "dayOf(at)",
        desc: l.trans({
          en: "The day a moment falls on there.",
          ko: "어떤 순간이 그곳에서 며칠인지 알려 줍니다.",
        }),
        example: 'zone.dayOf(dayjs()); // "2026-03-08"',
      },
      {
        name: "at(day, time)",
        desc: l.trans({
          en: "The moment the clocks there show `time`. `day` is a text, or any moment of that day.",
          ko: "그곳의 시계가 `time`을 가리키는 순간입니다. `day`는 글자나 그날의 아무 순간으로 넘깁니다.",
        }),
        example: 'zone.at("2026-03-08", "09:00");',
      },
    ];

    const dataListRows = [
      {
        name: "new DataList(rows)",
        desc: l.trans({
          en: "Builds a list from an array. A repeated id keeps the last row.",
          ko: "배열로 목록을 만듭니다. id가 겹치면 마지막 행이 남습니다.",
        }),
        example: 'const users = new DataList([{ id: "a", nickname: "Akan" }]);',
      },
      {
        name: "set(row)",
        desc: l.trans({
          en: "Replaces the row with the same id, or appends it. Changes this list and returns it.",
          ko: "같은 id의 행을 바꾸거나, 없으면 뒤에 붙입니다. 이 목록을 직접 바꾸고 그대로 돌려줍니다.",
        }),
        example: 'users.set({ id: "b", nickname: "Akan" });',
      },
      {
        name: "delete(id)",
        desc: l.trans({
          en: "Removes the row with that id. Changes this list and returns it.",
          ko: "그 id의 행을 뺍니다. 이 목록을 직접 바꾸고 그대로 돌려줍니다.",
        }),
      },
      {
        name: "save()",
        desc: l.trans({
          en: "A new DataList with the same rows. Hand this to `this.set()`.",
          ko: "같은 행을 담은 새 DataList입니다. `this.set()`에는 이것을 넘깁니다.",
        }),
      },
      {
        name: ["get(id)", "pick(id)"],
        desc: l.trans({
          en: "The row with that id. `get` returns `undefined` when it is missing; `pick` throws.",
          ko: "그 id의 행입니다. 없으면 `get`은 `undefined`를 돌려주고 `pick`은 에러를 던집니다.",
        }),
        example: 'const user = users.pick("a");',
      },
      {
        name: ["has(id)", "indexOf(id)", "at(idx)", "pickAt(idx)"],
        desc: l.trans({
          en: "Look up by id or position. `indexOf` and `pickAt` throw when nothing is there.",
          ko: "id나 위치로 찾습니다. `indexOf`와 `pickAt`은 찾지 못하면 에러를 던집니다.",
        }),
      },
      {
        name: ["filter", "slice", "sort"],
        desc: l.trans({ en: "Return a new DataList.", ko: "새 DataList를 돌려줍니다." }),
      },
      {
        name: ["map", "forEach", "find", "some", "every", "reduce"],
        desc: l.trans({
          en: "Same as the Array methods. `for...of` works too.",
          ko: "배열 메서드와 똑같습니다. `for...of`도 됩니다.",
        }),
      },
      {
        name: ["values", "length"],
        desc: l.trans({
          en: "The rows as a plain array, and how many there are.",
          ko: "행을 담은 일반 배열과 행 개수입니다.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="akanjs-base" title="akanjs/base">
          <Docs.Title>akanjs/base</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`akanjs/base` holds the value types models and signals are built from, plus a few runtime helpers. It imports nothing else from Akan, so server files, client files and `common/` can all use it.",
                ko: "`akanjs/base`에는 model과 signal을 만드는 값 타입과 몇 가지 런타임 helper가 들어 있습니다. Akan의 다른 모듈을 가져오지 않으므로 서버 파일, 클라이언트 파일, `common/` 어디서나 import할 수 있습니다.",
              })}
            </div>
            <code className={chip}>{'import { dayjs, enumOf, ID, Int } from "akanjs/base";'}</code>
            <Docs.IntroTable type={l.trans({ en: "Export", ko: "export" })} items={exportRows} />
            <Docs.SubSubTitle>
              {l.trans({ en: "Where Each Type Goes", ko: "타입별로 쓸 수 있는 자리" })}
            </Docs.SubSubTitle>
            <Docs.Matrix
              type={l.trans({ en: "Type", ko: "타입" })}
              columns={placeColumns}
              groups={placeGroups}
              markLabel={l.trans({ en: "Can be used", ko: "쓸 수 있음" })}
              emptyLabel={l.trans({ en: "Not used here", ko: "쓰지 않음" })}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Arrays wrap the type.</strong> <code>field([Float])</code> is a list of decimals, and{" "}
                      <code>.body("files", [Upload])</code> takes several files.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>배열은 타입을 대괄호로 감쌉니다.</strong> <code>field([Float])</code>는 소수 목록이고,{" "}
                      <code>.body("files", [Upload])</code>는 파일 여러 개를 받습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The three globals need no import.</strong> Akan extends <code>String</code>,{" "}
                      <code>Boolean</code> and <code>Date</code> so they work as types as they are.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>세 전역은 import하지 않습니다.</strong> Akan이 <code>String</code>, <code>Boolean</code>,{" "}
                      <code>Date</code>를 확장해 두어서 그대로 타입으로 쓸 수 있습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.SubSubTitle>
              {l.trans({ en: "Values Without a Default", ko: "default가 없을 때의 값" })}
            </Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "A required field with no `default` starts at the value below. An `.optional()` field starts at `null`.",
                ko: "`default`가 없는 필수 필드는 아래 값에서 시작합니다. `.optional()` 필드는 `null`에서 시작합니다.",
              })}
            </div>
            <Docs.Table columns={emptyColumns} rows={emptyRows} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="ID" title="ID">
          <Docs.Title>ID</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`ID` is a document id: a 24-character hex string, not a UUID. Use it for an id a model keeps without a relation, and for id arguments of a signal.",
                ko: "`ID`는 문서 id입니다. UUID가 아니라 24자리 16진수 문자열입니다. relation 없이 id만 저장하는 필드와 signal의 id 인자에 씁니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "The file meta scalar keeps the id of a file it does not load:",
                ko: "파일을 불러오지 않고 id만 들고 있는 file meta scalar입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="libs/shared/lib/__scalar/fileMeta/fileMeta.constant.ts"
            language="typescript"
            code={`import { ID, Int } from "akanjs/base";
import { via } from "akanjs/constant";

export class FileMeta extends via((field) => ({
  fileId: field(ID).optional(),
  lastModifiedAt: field(Date),
  size: field(Int),
})) {}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A relation uses the model class.</strong> <code>field(File)</code> stores a relation to a
                      file; <code>field(ID)</code> stores only the id string.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>relation은 model class로 선언합니다.</strong> <code>field(File)</code>은 파일과의
                      relation을 저장하고, <code>field(ID)</code>는 id 문자열만 저장합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The format is checked.</strong> Anything but 24 hex characters is refused. The empty
                      string <code>""</code> passes as the placeholder for an id not set yet.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>형식을 검사합니다.</strong> 16진수 24자리가 아니면 거절합니다. 빈 문자열 <code>""</code>은
                      아직 정해지지 않은 id의 자리표시로 통과합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Name the owner with ref.</strong>{" "}
                      <code>{'field(ID, { ref: "org", cascade: "removeWith" })'}</code> removes this document when that
                      org is removed.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>주인 model은 ref로 적습니다.</strong>{" "}
                      <code>{'field(ID, { ref: "org", cascade: "removeWith" })'}</code>로 선언하면 그 org가 삭제될 때 이
                      문서도 함께 삭제됩니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="Int" title="Int">
          <Docs.Title>Int</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`Int` is a whole number: counters, quantities, page numbers, money in cents. A value that is not a safe integer is refused.",
                ko: "`Int`는 정수입니다. 카운터, 수량, 페이지 번호, 센트 단위 금액에 씁니다. 안전한 정수(safe integer)가 아닌 값은 거절합니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "The access stat scalar counts four things, each starting at zero:",
                ko: "네 가지를 0부터 세는 access stat scalar입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="libs/util/lib/__scalar/accessStat/accessStat.constant.ts"
            language="typescript"
            code={`import { Int } from "akanjs/base";
import { via } from "akanjs/constant";

export class AccessStat extends via((field) => ({
  request: field(Int, { default: 0 }),
  device: field(Int, { default: 0 }),
  ip: field(Int, { default: 0 }),
  country: field(Int, { default: 0 }),
})) {}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>Number</code> is not a type.
                      </strong>{" "}
                      <code>field(Number)</code> and <code>.body("x", Number)</code> fail to typecheck. Pick{" "}
                      <code>Int</code> or <code>Float</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>Number</code>는 타입이 아닙니다.
                      </strong>{" "}
                      <code>field(Number)</code>와 <code>.body("x", Number)</code>는 타입 검사에서 막힙니다.{" "}
                      <code>Int</code>나 <code>Float</code>을 고릅니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Text is converted.</strong> A query-string or form value such as <code>"3"</code> arrives
                      as the number <code>3</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>텍스트는 숫자로 바뀝니다.</strong> query string이나 form으로 온 <code>"3"</code>은 숫자{" "}
                      <code>3</code>으로 들어옵니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Round before you write.</strong> A fraction that server code writes into an{" "}
                      <code>Int</code> field is stored, and every request that returns the record then fails. Write{" "}
                      <code>Math.round(price * 1.1)</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>쓰기 전에 반올림합니다.</strong> 서버 코드가 <code>Int</code> 필드에 쓴 소수는 그대로
                      저장되고, 그 뒤로는 그 레코드를 돌려주는 요청이 모두 실패합니다.{" "}
                      <code>Math.round(price * 1.1)</code>처럼 씁니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="Float" title="Float">
          <Docs.Title>Float</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`Float` is any finite number: coordinates, rates, resource metrics. Use it when a fraction is valid data; `NaN` and `Infinity` are refused.",
                ko: "`Float`은 유한한 숫자입니다. 좌표, 비율, 리소스 측정값처럼 소수가 의미 있는 값에 씁니다. `NaN`과 `Infinity`는 거절합니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "The coordinate scalar keeps a longitude/latitude pair and an altitude:",
                ko: "경도·위도 쌍과 고도를 담는 coordinate scalar입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="libs/util/lib/__scalar/coordinate/coordinate.constant.ts"
            language="typescript"
            code={`import { enumOf, Float } from "akanjs/base";
import { via } from "akanjs/constant";

export class CoordinateType extends enumOf("coordinateType", ["Point"] as const) {}

export class Coordinate extends via((field) => ({
  type: field(CoordinateType, { default: "Point" }),
  coordinates: field([Float], { default: [0, 0], example: [127.114367, 37.497114] }),
  altitude: field(Float, { default: 0 }),
})) {}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Whole numbers stay Int.</strong> A count, a quantity or an index is <code>Int</code>, even
                      when it could be stored as a float.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>정수 값은 Int로 둡니다.</strong> 개수, 수량, 인덱스는 float으로 저장할 수 있더라도{" "}
                      <code>Int</code>로 선언합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Text is converted.</strong> <code>"1.5"</code> from a query string arrives as{" "}
                      <code>1.5</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>텍스트는 숫자로 바뀝니다.</strong> query string으로 온 <code>"1.5"</code>는{" "}
                      <code>1.5</code>로 들어옵니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="money" title={l.trans({ en: "Money", ko: "금액" })}>
          <Docs.Title>{l.trans({ en: "Money", ko: "금액" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Keep an amount in an `Int`, counted in the smallest unit of its currency: `1250` for $12.50, `12500` for ₩12,500. Whole numbers add up exactly. A `Float` does not: `0.1 + 0.2` is `0.30000000000000004`.",
                ko: "금액은 통화의 가장 작은 단위로 세어 `Int`에 둡니다. $12.50은 `1250`, ₩12,500은 `12500`입니다. 정수는 더해도 정확합니다. `Float`은 그렇지 않아서 `0.1 + 0.2`가 `0.30000000000000004`입니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "The person still types and reads 12.50. Turn cents into dollars only in the form and where the price is drawn:",
                ko: "사용자는 그대로 12.50을 입력하고 읽습니다. 센트와 달러는 폼과 가격을 그리는 곳에서만 바꿉니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/product/Product.Template.tsx"
            language="tsx"
            code={`"use client";
import { st, usePage } from "@apps/myapp/client";
import { Field } from "@libs/shared/ui";

interface PriceProps {
  className?: string;
}
export const Price = ({ className }: PriceProps) => {
  const { l } = usePage();
  const price = st.use.productForm().price;
  return (
    <Field.Number
      className={className}
      label={l("product.price")}
      unit="USD"
      min={0}
      value={price / 100}
      transform={(dollars) => Math.round(dollars * 100)}
      onChange={st.do.setPriceOnProduct}
    />
  );
};`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/product/Product.Unit.tsx"
            language="tsx"
            code={`import { type cnst, usePage } from "@apps/myapp/client";

interface PriceProps {
  className?: string;
  product: cnst.LightProduct;
}
export const Price = ({ className, product }: PriceProps) => {
  const { lang } = usePage();
  const dollars = product.price / 100;
  return <span className={className}>{dollars.toLocaleString(lang, { style: "currency", currency: "USD" })}</span>;
};`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Won and yen have no smaller unit.</strong> Store the amount as it is shown, and leave out
                      the 100.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>원과 엔에는 더 작은 단위가 없습니다.</strong> 보이는 금액을 그대로 저장하고, 100을
                      곱하거나 나누지 않습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>More than one currency?</strong> Keep the currency beside the amount, in a scalar such as{" "}
                      <Link href="/conventions/scalar/document#helper-example" className="text-primary">
                        Price
                      </Link>
                      .
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>통화가 여러 가지라면</strong>{" "}
                      <Link href="/conventions/scalar/document#helper-example" className="text-primary">
                        Price
                      </Link>{" "}
                      같은 스칼라에 금액과 통화를 함께 둡니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="Any" title="Any">
          <Docs.Title>Any</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`Any` is a value whose shape Akan does not check. Use it for integration payloads and loose metadata; when the shape is stable, declare real fields instead.",
                ko: "`Any`는 Akan이 모양을 검사하지 않는 값입니다. 외부 연동 payload나 형식이 자유로운 metadata에 씁니다. 모양이 정해져 있다면 실제 필드로 선언합니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "An event payload that keeps its body open but typed:",
                ko: "body 모양은 열어 두되 타입은 유지하는 event payload입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/__scalar/eventPayload/eventPayload.constant.ts"
            language="typescript"
            code={`import { Any } from "akanjs/base";
import { via } from "akanjs/constant";

export class EventPayload extends via((field) => ({
  body: field<Record<string, unknown>>(Any, { default: () => ({}) }),
})) {}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Name the shape.</strong> The type argument in{" "}
                      <code>{"field<Record<string, unknown>>"}</code> keeps the value typed in TypeScript, though
                      nothing checks it at runtime.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>모양은 타입 인자로 알려 줍니다.</strong> <code>{"field<Record<string, unknown>>"}</code>
                      처럼 쓰면 TypeScript 타입이 유지됩니다. 실행 중에 검사하지는 않습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Give an object default as a function.</strong> A literal <code>{"{}"}</code> is one object
                      shared by every instance; <code>{"() => ({})"}</code> gives each its own.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>객체 default는 함수로 줍니다.</strong> 리터럴 <code>{"{}"}</code>는 모든 인스턴스가 같은
                      객체 하나를 나눠 씁니다. <code>{"() => ({})"}</code>로 주면 인스턴스마다 새로 만듭니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Agents do not get it.</strong> A signal that returns <code>Any</code>, or takes a required{" "}
                      <code>Any</code> argument, is not published to MCP.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>에이전트에게는 공개되지 않습니다.</strong> <code>Any</code>를 반환하거나 필수 인자로{" "}
                      <code>Any</code>를 받는 signal은 MCP에 올라가지 않습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Turn a Map into an object first.</strong> JSON has no <code>Map</code>, so one inside{" "}
                      <code>Any</code> arrives as <code>{"{}"}</code>; pass <code>Object.fromEntries(map)</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>Map은 먼저 객체로 바꿉니다.</strong> JSON에는 <code>Map</code>이 없어서 <code>Any</code>{" "}
                      안에 넣으면 <code>{"{}"}</code>로 도착합니다. <code>Object.fromEntries(map)</code>을 넘깁니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>Never carry bytes in Any.</strong> A <code>Buffer</code> becomes{" "}
                    <code>{'{ type: "Buffer", data: [...] }'}</code> in JSON, about 3.6 times the size, and never turns
                    back into bytes. Declare <code>Binary</code>.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>Any에 바이트를 담지 마세요.</strong> <code>Buffer</code>는 JSON에서{" "}
                    <code>{'{ type: "Buffer", data: [...] }'}</code>가 되어 크기가 약 3.6배로 늘고, 다시 바이트로
                    돌아오지 않습니다. <code>Binary</code>로 선언합니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="Binary" title="Binary">
          <Docs.Title>Binary</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`Binary` carries raw bytes in a signal argument or return. It is a `Uint8Array` on both sides, and a Node `Buffer` is one, so you can pass it straight in.",
                ko: "`Binary`는 signal 인자나 반환값으로 바이트를 그대로 주고받습니다. 서버와 클라이언트 모두 `Uint8Array`이고, Node의 `Buffer`도 `Uint8Array`라서 그대로 넘길 수 있습니다.",
              })}
            </div>
            <div className={cardGridRecipe({ cols: "mdTwo" }, "my-4")}>
              <div className={card}>
                <div className="font-semibold text-primary">
                  {l.trans({ en: "Requests and Responses", ko: "요청과 응답" })}
                </div>
                <div className="text-sm text-foreground/70">
                  {l.trans({
                    en: "Sent as a base64 string in JSON. Either side accepts base64 or bytes.",
                    ko: "JSON 안에서 base64 문자열로 오갑니다. 양쪽 모두 base64와 바이트를 다 받습니다.",
                  })}
                </div>
              </div>
              <div className={card}>
                <div className="font-semibold text-primary">pubsub(Binary)</div>
                <div className="text-sm text-foreground/70">
                  {l.trans({
                    en: "Sent as a websocket binary frame, with no JSON and no base64. Only when the whole return is Binary.",
                    ko: "JSON도 base64도 없이 websocket binary frame으로 보냅니다. 반환 타입 전체가 Binary일 때만 해당합니다.",
                  })}
                </div>
              </div>
            </div>
            <div>
              {l.trans({
                en: "A stream endpoint with one lossy room and one room that must see every frame:",
                ko: "최신 프레임만 받으면 되는 room과, 모든 프레임을 받아야 하는 room을 둔 stream endpoint입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/_stream/stream.signal.ts"
            language="typescript"
            code={`import { Every } from "@libs/shared/srvkit";
import { Binary, ID } from "akanjs/base";
import { endpoint } from "akanjs/signal";

import * as srv from "../srv";

export class StreamEndpoint extends endpoint(srv.stream, ({ pubsub }) => ({
  chunkReceived: pubsub(Binary, { guards: [Every] })
    .room("channel", String),
  patchReceived: pubsub(Binary, { guards: [Every], backpressure: "queue" })
    .room("docId", ID),
})) {}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A slow subscriber gets the newest frame.</strong> By default a <code>pubsub(Binary)</code>{" "}
                      room keeps only the latest frame, which suits telemetry and video.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>느린 구독자는 최신 프레임만 받습니다.</strong> 기본적으로 <code>pubsub(Binary)</code>{" "}
                      room은 가장 최근 프레임만 남깁니다. 텔레메트리나 영상에 맞는 동작입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>{'backpressure: "queue"'}</code> keeps every frame.
                      </strong>{" "}
                      Use it for a sequence such as deltas; a subscriber further behind than{" "}
                      <code>AKAN_WS_BACKPRESSURE_LIMIT</code> (1 MiB) is disconnected.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>{'backpressure: "queue"'}</code>는 모든 프레임을 보냅니다.
                      </strong>{" "}
                      delta처럼 하나도 빠지면 안 되는 흐름에 씁니다. <code>AKAN_WS_BACKPRESSURE_LIMIT</code>(1 MiB)보다
                      뒤처진 구독자는 연결이 끊깁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Agents do not get it.</strong> A signal that returns <code>Binary</code> is not published
                      to MCP.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>에이전트에게는 공개되지 않습니다.</strong> <code>Binary</code>를 반환하는 signal은 MCP에
                      올라가지 않습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        <code>Binary.toBase64(bytes)</code> and <code>Binary.fromBase64(text)</code> are its wire codec.
                      </strong>{" "}
                      They use <code>Buffer</code> where the runtime has one and <code>btoa</code> / <code>atob</code>{" "}
                      in a browser, so code on either side that needs base64 calls them instead of keeping its own copy.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>Binary.toBase64(bytes)</code>와 <code>Binary.fromBase64(text)</code>가 그 wire 코덱입니다.
                      </strong>{" "}
                      런타임에 <code>Buffer</code>가 있으면 그것을, 브라우저에서는 <code>btoa</code> / <code>atob</code>
                      를 쓰므로, 어느 쪽에서든 base64가 필요하면 따로 구현하지 말고 이것을 부릅니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>Binary is never a model field.</strong> A model that declares <code>field(Binary)</code>{" "}
                    fails to load. Keep the bytes in a <code>File</code> model and store a relation to it.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>Binary는 model 필드가 될 수 없습니다.</strong> <code>field(Binary)</code>를 선언한 model은
                    로드되지 않습니다. 바이트는 <code>File</code> model에 두고 그 relation을 저장합니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="ByteStream" title="ByteStream">
          <Docs.Title>ByteStream</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`ByteStream` is a download too large to hold in memory. The handler of a `query` or `mutation` returns a `ReadableStream<Uint8Array>`, a `Blob` or `Bun.file(...)`, or a `Response`, and the caller gets a `Response` it reads at its own pace.",
                ko: "`ByteStream`은 메모리에 통째로 올리기에는 큰 다운로드입니다. `query`나 `mutation`의 핸들러가 `ReadableStream<Uint8Array>`, `Blob`이나 `Bun.file(...)`, 또는 `Response`를 반환하면, 호출한 쪽은 자기 속도로 읽는 `Response`를 받습니다.",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/_backup/backup.signal.ts"
            language="typescript"
            code={`import { Admin } from "@libs/shared/srvkit";
import { ByteStream, ID } from "akanjs/base";
import { endpoint } from "akanjs/signal";

import * as srv from "../srv";

export class BackupEndpoint extends endpoint(srv.backup, ({ query }) => ({
  downloadBackup: query(ByteStream, { guards: [Admin] })
    .param("backupId", ID)
    .exec(async function (backupId) {
      const { path, title } = await this.backupService.locate(backupId);
      return ByteStream.of(Bun.file(path), { contentType: "application/zip", fileName: \`\${title}.zip\` });
    }),
})) {}`}
          />
          <Code.Snippet
            className="w-full"
            title={l.trans({ en: "On the client", ko: "클라이언트에서" })}
            language="typescript"
            code={`const response = await fetch.downloadBackup(backupId, { signal });
const { contentType, fileName, size } = ByteStream.infoOf(response);
let received = 0;
for await (const chunk of response.body ?? []) received += chunk.byteLength;`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The reader sets the pace.</strong> A slow reader stops the source, and{" "}
                      <code>response.body.cancel()</code>, an aborted <code>signal</code> or a closed tab cancels it.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>읽는 쪽이 속도를 정합니다.</strong> 느리게 읽으면 소스도 멈추고,{" "}
                      <code>response.body.cancel()</code>, <code>signal</code> 중단, 탭 닫기는 소스를 취소합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Up to the first byte it is an ordinary call.</strong> Guards, rate limits and{" "}
                      <code>timeout</code> apply, and a failure is the usual <code>Err</code>. After that a failure
                      breaks the transfer, so the read rejects.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>첫 바이트까지는 보통 호출과 같습니다.</strong> guard, rate limit, <code>timeout</code>이
                      적용되고 실패는 평소의 <code>Err</code>입니다. 그 뒤의 실패는 전송을 끊어, 읽기가 reject됩니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>It is saved, not shown.</strong> The answer is an <code>attachment</code> unless{" "}
                      <code>ByteStream.of</code> takes <code>inline: true</code>; keep that for files your app made,
                      since an uploaded HTML page would run on your origin. A <code>Response</code> you return keeps its
                      own headers.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>열리지 않고 저장됩니다.</strong> <code>ByteStream.of</code>에 <code>inline: true</code>를
                      주지 않으면 <code>attachment</code>입니다. 업로드된 HTML은 앱의 origin에서 실행될 수 있으니{" "}
                      <code>inline</code>은 앱이 만든 파일에만 씁니다. 직접 반환한 <code>Response</code>는 자기 헤더를
                      그대로 씁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        Only <code>Bun.file(...)</code> answers a part of itself.
                      </strong>{" "}
                      A{" "}
                      <Link href="/cheatsheet/general/file#play" className="text-primary">
                        film or a voice note
                      </Link>{" "}
                      on a page needs that.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        부분 요청에 답하는 것은 <code>Bun.file(...)</code>뿐입니다.
                      </strong>{" "}
                      페이지에서 재생하는{" "}
                      <Link href="/cheatsheet/general/file#play" className="text-primary">
                        영상과 음성
                      </Link>
                      에는 이것이 필요합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>It is never replayed.</strong> <code>cache</code>, <code>nullable</code>,{" "}
                      <code>[ByteStream]</code> and an <code>idempotencyKey</code> are refused, and a mutation is sent
                      once. Agents do not get it.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>다시 재생되지 않습니다.</strong> <code>cache</code>, <code>nullable</code>,{" "}
                      <code>[ByteStream]</code>, <code>idempotencyKey</code>는 거부되고, mutation은 한 번만 보냅니다.
                      에이전트에게는 공개되지 않습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="ImageResult" title="ImageResult">
          <Docs.Title>ImageResult</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`ImageResult` is a picture an endpoint returns as `{ data, mimeType, caption? }`. `data` is padded base64 without a `data:` prefix, and `mimeType` is `image/png`, `image/jpeg`, `image/webp` or `image/gif`, the types Anthropic and OpenAI models take.",
                ko: "`ImageResult`는 endpoint가 `{ data, mimeType, caption? }`으로 반환하는 그림입니다. `data`는 `data:` 접두사가 없는 padding된 base64이고, `mimeType`은 Anthropic과 OpenAI 모델이 받는 `image/png`, `image/jpeg`, `image/webp`, `image/gif` 중 하나입니다.",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/_screen/screen.signal.ts"
            language="typescript"
            code={`import { Every } from "@libs/shared/srvkit";
import { ImageResult } from "akanjs/base";
import { endpoint } from "akanjs/signal";

import * as srv from "../srv";

export class ScreenEndpoint extends endpoint(srv.screen, ({ query }) => ({
  screenShot: query(ImageResult, { guards: [Every] }).exec(async function () {
    const png = await this.screenService.capture();
    return { data: png.toString("base64"), mimeType: "image/png", caption: "The current screen" };
  }),
})) {}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A model sees the picture.</strong> <code>tools/call</code> answers the caption as a text
                      block and the picture as an image block, one pair per picture for <code>[ImageResult]</code>, with
                      no <code>outputSchema</code>, <code>structuredContent</code> or JSON text block to repeat the
                      base64.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>모델은 그림을 봅니다.</strong> <code>tools/call</code>은 caption을 text block으로, 그림을
                      image block으로 답하고, <code>[ImageResult]</code>면 그림마다 한 쌍씩 보냅니다. base64를 반복하는{" "}
                      <code>outputSchema</code>, <code>structuredContent</code>, JSON text block은 없습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Everyone else reads JSON.</strong> Over HTTP, and in an MCP App view, the endpoint answers
                      the JSON object. A page prompt or the in-page agent reads only its <code>mimeType</code> and{" "}
                      <code>caption</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>나머지는 JSON을 읽습니다.</strong> HTTP와 MCP App view에서는 JSON 객체로 답합니다. page
                      prompt와 in-page agent는 <code>mimeType</code>과 <code>caption</code>만 읽습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A malformed value is not sent.</strong> A <code>data:</code> URL or an unlisted type
                      answers the generic failure, and the log names what an <code>ImageResult</code> needs.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>모양이 틀린 값은 보내지 않습니다.</strong> <code>data:</code> URL이나 목록에 없는 타입이면
                      일반 실패로 답하고, 로그에 <code>ImageResult</code>에 필요한 모양을 남깁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>It is not storable.</strong> Like <code>Binary</code>, <code>field(ImageResult)</code>{" "}
                      fails the class build; keep a stored picture in a <code>File</code> model.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>저장할 수 없습니다.</strong> <code>Binary</code>처럼 <code>field(ImageResult)</code>는
                      class build에서 실패합니다. 저장할 그림은 <code>File</code> model에 둡니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="Upload" title="Upload">
          <Docs.Title>Upload</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`Upload` is a file in the body of the upload mutation, and nowhere else. An app that mounts `libs/shared` already has that mutation:",
                ko: "`Upload`는 업로드 mutation의 body로 받는 파일이고, 다른 곳에는 쓰지 않습니다. `libs/shared`를 쓰는 앱에는 이 mutation이 이미 있습니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="libs/shared/lib/file/file.signal.ts"
            language="typescript"
            code={`import { Every, Self } from "@libs/shared/srvkit";
import { ID, Upload } from "akanjs/base";
import { endpoint } from "akanjs/signal";

import * as cnst from "../cnst";
import * as srv from "../srv";

export class FileEndpoint extends endpoint(srv.file, ({ mutation }) => ({
  addFiles: mutation([cnst.File], {
    guards: [Every],
    fileUpload: true,
    mcp: false,
    errors: { 400: ["file.error.fileStreamsAndMetasMismatch"], 413: ["file.error.fileTooLarge"] },
  })
    .body("files", [Upload])
    .body("metas", String)
    .body("type", String)
    .body("parentId", ID, { nullable: true })
    .with(Self, { nullable: true })
    .exec(async function (files, metas, type, parentId, self) {
      return await this.fileService.addFiles(files, this.fileService.metasOf(metas), type, parentId, self?.id);
    }),
})) {}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        Only with <code>fileUpload: true</code>.
                      </strong>{" "}
                      <code>Upload</code> is valid only in the body of a mutation flagged this way, and that mutation is
                      never published to MCP.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>fileUpload: true</code>가 있어야 합니다.
                      </strong>{" "}
                      <code>Upload</code>는 이 표시가 붙은 mutation의 body에서만 유효하고, 그 mutation은 MCP에 올라가지
                      않습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>One per app.</strong> The generated <code>{"fetch.uploadFiles(fileList, type)"}</code> and
                      store action <code>{"upload<Field>On<Model>(fileList)"}</code> both post to the mutation marked{" "}
                      <code>fileUpload: true</code>. With two, only the first is used.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>앱에 하나만 둡니다.</strong> 자동 생성되는{" "}
                      <code>{"fetch.uploadFiles(fileList, type)"}</code>와 store action{" "}
                      <code>{"upload<Field>On<Model>(fileList)"}</code>이 모두 <code>fileUpload: true</code>{" "}
                      mutation으로 보냅니다. 둘이면 첫 번째만 쓰입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The body is fixed.</strong> The client always sends <code>files</code>, <code>metas</code>
                      , <code>type</code> and <code>parentId</code>, and <code>fileList</code> may be a{" "}
                      <code>File[]</code> or the <code>FileList</code> from <code>input.files</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>body 구성은 정해져 있습니다.</strong> 클라이언트는 항상 <code>files</code>,{" "}
                      <code>metas</code>, <code>type</code>, <code>parentId</code>를 보냅니다. <code>fileList</code>에는{" "}
                      <code>File[]</code>나 <code>input.files</code>의 <code>FileList</code>를 넘깁니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        Models reference <code>File</code>.
                      </strong>{" "}
                      Declare <code>image: field(File).optional()</code> or <code>images: field([File])</code>, never{" "}
                      <code>field(Upload)</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        model은 <code>File</code>을 참조합니다.
                      </strong>{" "}
                      <code>field(Upload)</code>가 아니라 <code>image: field(File).optional()</code>이나{" "}
                      <code>images: field([File])</code>로 선언합니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="dayjs-Dayjs" title="dayjs / Dayjs">
          <Docs.Title>dayjs / Dayjs</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`akanjs/base` re-exports the `dayjs` function and its `Dayjs` type. Every `Date` field holds a `Dayjs`, so documents, stores, services and UI all use the same API.",
                ko: "`akanjs/base`는 `dayjs` 함수와 `Dayjs` 타입을 다시 내보냅니다. `Date` 필드의 값은 모두 `Dayjs`라서 document, store, service, UI가 같은 API를 씁니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "A date field whose default is the moment each record is made:",
                ko: "레코드가 만들어지는 순간을 default로 갖는 날짜 필드입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/lib/__scalar/visit/visit.constant.ts"
            language="typescript"
            code={`import { dayjs, Int } from "akanjs/base";
import { via } from "akanjs/constant";

export class Visit extends via((field) => ({
  minutes: field(Int, { default: 0 }),
  at: field(Date, { default: () => dayjs() }),
})) {}`}
          />
          <Docs.Description>
            <div>
              {l.trans({
                en: "Reading the value is ordinary dayjs; import the type the same way:",
                ko: "값을 읽을 때는 평범한 dayjs 코드입니다. 타입도 같은 곳에서 import합니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/common/dayLabel.ts"
            language="typescript"
            code={`import { type Dayjs, dayjs } from "akanjs/base";

export const dayLabel = (at: Dayjs) => (at.isSame(dayjs(), "day") ? at.format("HH:mm") : at.format("YYYY-MM-DD"));`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        Import it from <code>akanjs/base</code>.
                      </strong>{" "}
                      Pages and module files may not import a third-party package, so{" "}
                      <code>{'import dayjs from "dayjs"'}</code> fails lint there.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        <code>akanjs/base</code>에서 import합니다.
                      </strong>{" "}
                      page와 module 파일은 외부 패키지를 직접 import할 수 없어서, 거기서{" "}
                      <code>{'import dayjs from "dayjs"'}</code>는 lint에 걸립니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>"Now" is a function.</strong> <code>{"default: () => dayjs()"}</code> runs for each
                      record; <code>default: dayjs()</code> would freeze the time the module loaded.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>"지금"은 함수로 줍니다.</strong> <code>{"default: () => dayjs()"}</code>는 레코드마다
                      실행되지만, <code>default: dayjs()</code>는 모듈을 불러온 시각에 고정됩니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A page writes dates in its own language, but in the server's time zone.</strong> Show a
                      time with{" "}
                      <Link href="/references/ui/display#Time" className="text-primary">
                        Time
                      </Link>{" "}
                      or <code>RecentTime</code>, which move to the visitor's, or give the whole app one zone with{" "}
                      <Link href="/conventions/applib/config#i18n" className="text-primary">
                        i18n.timeZone
                      </Link>
                      .
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>페이지는 날짜를 자기 언어로 쓰지만, 시간대는 서버의 것입니다.</strong> 방문자의 시간대로
                      바꿔 보여 주는{" "}
                      <Link href="/references/ui/display#Time" className="text-primary">
                        Time
                      </Link>
                      이나 <code>RecentTime</code>을 쓰거나,{" "}
                      <Link href="/conventions/applib/config#i18n" className="text-primary">
                        i18n.timeZone
                      </Link>
                      으로 앱 전체의 시간대를 하나로 정하세요.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="TimeZone" title="TimeZone">
          <Docs.Title>TimeZone</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`dayjs` cuts days at the server's midnight. `TimeZone` cuts them at the midnight of the place you name, also on the days its clocks move, for a monthly summary or a daily limit.",
                ko: "`dayjs`는 서버의 자정에 날짜를 나눕니다. `TimeZone`은 지정한 곳의 자정에 나누며, 서머타임으로 시계가 바뀌는 날도 맞습니다. 월별 요약이나 하루 한도에 씁니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "One month of expenses, day by day:",
                ko: "한 달 지출을 날짜별로 셉니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/expense/expense.document.ts"
            language="typescript"
            code={`import { TimeZone } from "akanjs/base";
import { documentQueryHelper as q, into } from "akanjs/document";

export class ExpenseModel extends into(Expense, ExpenseFilter, cnst.expense, () => ({})) {
  async tallyMonth(month: string, timeZone: string) {
    const { from, to } = TimeZone.of(timeZone).range("month", month); // "2026-03"
    return await this.Expense.group(q.all({ spentAt: q.gte(from) }, { spentAt: q.lt(to) }), {
      day: { of: "spentAt", timeZone },
      sum: ["amount"],
    });
    // → [{ day: "2026-03-08", count: 3, sum: { amount: 120 }, … }, …]
  }
}`}
          />
          <Docs.Description>
            <div>
              {l.trans({
                en: 'A text names the date by the calendar there: `"2026-03-08"`, `"2026-03"` or `"2026"`. A day whose midnight the clocks skip starts at its first real moment.',
                ko: '글자로 넘긴 날짜는 그곳의 달력으로 읽습니다: `"2026-03-08"`, `"2026-03"`, `"2026"`. 시계가 자정을 건너뛰는 날은 실제로 있는 첫 순간에 시작합니다.',
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Member", ko: "멤버" })} items={timeZoneRows} />
            <div>
              {l.trans({
                en: "On the days the clocks move, `at` answers as JavaScript's `Date` and Temporal's `\"compatible\"` do. A time they skip moves on by the gap, so 02:30 becomes 03:30. Of a time they show twice, it is the first.",
                ko: '시계가 바뀌는 날에 `at`은 JavaScript의 `Date`, Temporal의 `"compatible"`과 같은 답을 냅니다. 건너뛴 시각은 그만큼 뒤로 밀려 02:30이 03:30이 되고, 두 번 오는 시각은 첫 번째입니다.',
              })}
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="enumOf" title="enumOf">
          <Docs.Title>enumOf</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`enumOf(name, values)` turns a fixed list of values into an enum class. Use the class as a field or argument type; its static helpers read the list.",
                ko: "`enumOf(name, values)`는 정해진 값 목록으로 enum class를 만듭니다. 이 class를 필드나 인자 타입으로 쓰고, static helper로 목록을 읽습니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "A job status declared once and used as a field:",
                ko: "한 번 선언하고 필드 타입으로 쓰는 job 상태입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/job/job.constant.ts"
            language="typescript"
            code={`import { enumOf } from "akanjs/base";
import { via } from "akanjs/constant";

export class JobStatus extends enumOf("jobStatus", ["ready", "running", "done"] as const) {}

export class JobInput extends via((field) => ({
  status: field(JobStatus, { default: "ready" }),
})) {}`}
          />
          <Docs.Description>
            <Docs.SubSubTitle>{l.trans({ en: "Static Helpers", ko: "static helper" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Member", ko: "멤버" })} items={enumRows} />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        camelCase name, <code>as const</code> list.
                      </strong>{" "}
                      The first argument names the enum; without <code>as const</code> the values widen to{" "}
                      <code>string</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        이름은 camelCase, 목록에는 <code>as const</code>를 붙입니다.
                      </strong>{" "}
                      첫 인자가 enum의 이름입니다. <code>as const</code>가 없으면 값 타입이 <code>string</code>으로
                      넓어집니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The list decides the type.</strong> Strings make a <code>String</code> enum, whole numbers
                      an <code>Int</code> enum, other numbers a <code>Float</code> enum. An empty list throws.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>값 목록이 타입을 정합니다.</strong> 문자열이면 <code>String</code>, 정수면{" "}
                      <code>Int</code>, 그 밖의 숫자면 <code>Float</code> enum이 됩니다. 빈 목록은 에러를 던집니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Signal arguments are checked.</strong> An argument typed with an enum refuses any value
                      outside the list.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>signal 인자는 검사됩니다.</strong> enum 타입 인자는 목록에 없는 값을 거절합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Labels live in the dictionary.</strong> Translate each value in the module dictionary's{" "}
                      <code>.enum()</code> stage.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>표시 이름은 dictionary에 둡니다.</strong> 각 값의 번역은 module dictionary의{" "}
                      <code>.enum()</code> 단계에 적습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="getEnv" title="getEnv">
          <Docs.Title>getEnv</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`getEnv()` tells running code about its app: the name, the environment, and where the web and API servers are. The first call reads the environment variables; later calls return the same cached object.",
                ko: "`getEnv()`는 실행 중인 코드에 앱 정보를 알려 줍니다. 앱 이름, 환경, 웹 서버와 API 서버의 주소입니다. 첫 호출 때 환경 변수를 읽고, 그 뒤에는 캐시한 같은 객체를 돌려줍니다.",
              })}
            </div>
            <Docs.OptionTable items={envRows} />
            <div>
              {l.trans({
                en: "A helper that builds the app's public host from the env:",
                ko: "env로 앱의 공개 호스트를 만드는 helper입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/srvkit/publicHost.ts"
            language="typescript"
            code={`import { getEnv } from "akanjs/base";

export const publicHost = () => {
  const { operationMode, appName, environment, serveDomain } = getEnv();
  if (operationMode === "local") return "localhost";
  return \`\${appName}-\${environment}.\${serveDomain}\`;
};`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Runs on both sides.</strong> <code>side</code> says whether the code is on the server or
                      in the browser.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>서버와 브라우저 양쪽에서 동작합니다.</strong> 어느 쪽인지는 <code>side</code>로 알 수
                      있습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The types are exported too.</strong> <code>ClientEnv</code> is what <code>getEnv()</code>{" "}
                      returns, <code>Environment</code> is the union of environment names, and <code>BackendEnv</code>{" "}
                      types the server options.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>타입도 함께 export됩니다.</strong> <code>ClientEnv</code>는 <code>getEnv()</code>의 반환
                      타입, <code>Environment</code>는 환경 이름의 union, <code>BackendEnv</code>는 서버 옵션의
                      타입입니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>Call getEnv() inside a function, never at module scope.</strong> <code>akan build</code>{" "}
                    loads modules without the three required variables, and <code>getEnv()</code> throws there. Use a
                    method body, a default thunk, or <code>{"env(() => getEnv())"}</code> in an <code>adapt()</code>{" "}
                    class.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>getEnv()는 함수 안에서 부르고, 모듈 최상위에서는 부르지 마세요.</strong>{" "}
                    <code>akan build</code>는 필수 환경 변수 세 개 없이 모듈을 불러오므로 그 자리에서{" "}
                    <code>getEnv()</code>가 에러를 던집니다. 메서드 본문, default thunk, 또는 <code>adapt()</code>{" "}
                    class의 <code>{"env(() => getEnv())"}</code> 안에서 부릅니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="getApiPrefix-getWsPrefix" title="getApiPrefix / getWsPrefix">
          <Docs.Title>getApiPrefix / getWsPrefix</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`getApiPrefix()` returns the path signals are served under, and `getWsPrefix()` the websocket's path under it. Build URLs with them instead of writing `/api` or `/ws`, because an app can move both.",
                ko: "`getApiPrefix()`는 signal이 붙는 경로를, `getWsPrefix()`는 그 아래 websocket 경로를 돌려줍니다. 앱이 두 경로를 옮길 수 있으므로 `/api`나 `/ws`를 직접 쓰지 말고 이 함수로 URL을 만듭니다.",
              })}
            </div>
            <Docs.Table columns={prefixColumns} rows={prefixRows} stacked />
            <div>
              {l.trans({
                en: "The OAuth consent page, trimmed, posts to a signal endpoint under the prefix:",
                ko: "prefix 아래의 signal endpoint로 form을 보내는 OAuth 동의 페이지를 줄인 것입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="libs/shared/page/oauth/consent/_index.tsx"
            language="tsx"
            code={`import { usePage } from "@libs/shared/client";
import { getApiPrefix } from "akanjs/base";
import { page } from "akanjs/client";
import { buttonRecipe } from "akanjs/ui";

export default page()
  .search("request", String, { desc: "The request of this screen." })
  .render(({ request: requestId }) => {
    const { l } = usePage();
    const decisionAction = (decision: "approveOAuthConsent" | "denyOAuthConsent") =>
      \`\${getApiPrefix()}/\${decision}/\${requestId ?? ""}\`;
    return (
      <form method="post" action={decisionAction("approveOAuthConsent")}>
        <button type="submit" className={buttonRecipe({ variant: "primary" })}>
          {l("oauth.approve")}
        </button>
      </form>
    );
  });`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A leading slash, never a trailing one.</strong> Appending <code>"/path"</code> is always
                      safe. A blank value or a bare <code>/</code> counts as not set.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>앞에는 슬래시가 있고 뒤에는 없습니다.</strong> 뒤에 <code>"/path"</code>를 붙이면 됩니다.
                      빈 값이나 <code>/</code> 하나는 설정하지 않은 것으로 봅니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>The websocket sits under the API prefix.</strong> The client connects to{" "}
                      <code>serverHttpUri</code> plus <code>getWsPrefix()</code>, which is{" "}
                      <code>ws://localhost:8282/api/ws</code> by default.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>websocket은 API prefix 아래에 있습니다.</strong> 클라이언트는 <code>serverHttpUri</code>{" "}
                      뒤에 <code>getWsPrefix()</code>를 붙인 곳에 연결하며, 기본값은{" "}
                      <code>ws://localhost:8282/api/ws</code>입니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Call it where you build the URL.</strong> A moved prefix reaches the browser too, so there
                      is no need to pass it down as a prop.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>URL을 만드는 자리에서 부릅니다.</strong> 옮긴 prefix는 브라우저까지 전달되므로 prop으로
                      내려줄 필요가 없습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="DataList" title="DataList">
          <Docs.Title>DataList</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`DataList` is a list of light models that also finds rows by `id`. Every list a slice puts in a store is one: `<model>List`, `<model>InitList` and `<model>Selection`.",
                ko: "`DataList`는 light model을 담고 `id`로도 행을 찾는 목록입니다. slice가 store에 두는 목록인 `<model>List`, `<model>InitList`, `<model>Selection`이 모두 DataList입니다.",
              })}
            </div>
            <div>
              {l.trans({
                en: "A store action that puts an updated admin back into its list:",
                ko: "수정된 admin을 목록에 다시 넣는 store action입니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="libs/shared/lib/admin/admin.store.ts"
            language="typescript"
            code={`import { store } from "akanjs/store";

import * as cnst from "../cnst";
import { fetch, sig } from "../useClient";

export class AdminStore extends store(sig.admin, () => ({
  me: new cnst.Admin(),
})) {
  async addAdminRole(adminId: string, role: cnst.AdminRole["value"]) {
    const admin = await fetch.addAdminRole(adminId, role);
    const { adminList } = this.get();
    this.set({ adminList: adminList.set(admin).save() });
  }
}`}
          />
          <Docs.Description>
            <Docs.Alert type="info">
              {l.trans({
                en: (
                  <span>
                    <strong>
                      Finish with <code>.save()</code>.
                    </strong>{" "}
                    <code>set</code> and <code>delete</code> change the list in place, so the store would still hold the
                    same object. <code>.save()</code> hands it a new one it can tell has changed.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>
                      마지막에 <code>.save()</code>를 붙입니다.
                    </strong>{" "}
                    <code>set</code>과 <code>delete</code>는 목록을 직접 바꾸므로, 그대로 넣으면 store 입장에서는 같은
                    객체입니다. <code>.save()</code>가 바뀐 것을 알아챌 수 있는 새 목록을 만들어 줍니다.
                  </span>
                ),
              })}
            </Docs.Alert>
            <Docs.SubSubTitle>{l.trans({ en: "Methods", ko: "메서드" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Member", ko: "멤버" })} items={dataListRows} />
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
