import { usePage } from "@apps/akan/client";
import { Code, Divider, Docs, DocsToc } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = "akanjs/document | Akan.js";
    const description =
      lang === "ko"
        ? "도큐먼트, 필터, 모델 class와 쿼리·쓰기 옵션, 로더, 인덱스, 에러."
        : "Document, filter and model classes, with query and write options, loaders, indexes and errors.";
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
    const methodLabel = l.trans({ en: "Method", ko: "메서드" });

    const exportRows = [
      {
        name: "by",
        href: "#by",
        desc: l.trans({
          en: "Declares the class of one loaded record, where its state changes live.",
          ko: "불러온 record 하나의 class를 선언합니다. 상태 변경 메서드를 여기에 둡니다.",
        }),
      },
      {
        name: ["from", "filter"],
        href: ["#from"],
        desc: l.trans({
          en: "Declares a model's named queries and sorts. `filter()` starts one query.",
          ko: "모델의 이름 있는 쿼리와 정렬을 선언합니다. `filter()`가 쿼리 하나를 시작합니다.",
        }),
      },
      {
        name: "into",
        href: "#into",
        desc: l.trans({
          en: "Declares the model class: the table, its loaders, its cache and the generated methods.",
          ko: "모델 class를 선언합니다. 테이블, 로더, 캐시, 자동 생성 메서드가 들어 있습니다.",
        }),
      },
      {
        name: ["DataLoader", "CacheDatabase"],
        href: ["#loaders-and-cache", "#loaders-and-cache"],
        desc: l.trans({
          en: "What a declared loader and `this.<model>Cache` are.",
          ko: "선언한 로더와 `this.<model>Cache`의 타입입니다.",
        }),
      },
      {
        name: ["DocumentSchema", "SchemaOf"],
        href: ["#DocumentSchema", "#DocumentSchema"],
        desc: l.trans({
          en: "What `_onSchema(schema)` receives, for indexes and write hooks.",
          ko: "`_onSchema(schema)`가 받는 값입니다. 인덱스와 쓰기 훅을 선언합니다.",
        }),
      },
      {
        name: ["documentQueryHelper", "createDocumentId"],
        href: ["#helpers", "#helpers"],
        desc: l.trans({
          en: "The `q` helpers outside a filter, and a new document id.",
          ko: "필터 밖에서 쓰는 `q` 헬퍼와, 새 도큐먼트 id를 만드는 함수입니다.",
        }),
      },
      {
        name: "DatabaseRegistry",
        href: "#helpers",
        desc: l.trans({
          en: "Finds a module's document, model and filter classes by refName at runtime.",
          ko: "런타임에 refName으로 모듈의 도큐먼트, 모델, 필터 class를 찾습니다.",
        }),
      },
      {
        name: ["NoDocumentError", "FilterQueryError", "DocumentQueryError", "DocumentDeclarationError"],
        href: ["#errors", "#errors", "#errors", "#errors"],
        desc: l.trans({ en: "The errors this entry throws.", ko: "이 엔트리가 던지는 에러입니다." }),
      },
    ];

    const relatedLinks = [
      {
        href: "/conventions/module/document",
        title: l.trans({ en: "The Document File", ko: "document 파일" }),
        desc: l.trans({
          en: "How the three classes are laid out, and the methods each query generates.",
          ko: "세 class를 배치하는 방법과, 쿼리마다 생기는 메서드입니다.",
        }),
      },
      {
        href: "/cheatsheet/performance/query",
        title: l.trans({ en: "Querying", ko: "쿼리하기" }),
        desc: l.trans({
          en: "Filters, totals per group, raw SQL and reading in batches, by example.",
          ko: "필터, 그룹별 합계, raw SQL, 나눠 읽기를 예제로 설명합니다.",
        }),
      },
      {
        href: "/cheatsheet/performance/mutation",
        title: l.trans({ en: "Writing", ko: "쓰기" }),
        desc: l.trans({
          en: "Which write runs hooks, and which goes straight to the database.",
          ko: "훅을 실행하는 쓰기와 데이터베이스로 바로 가는 쓰기를 구분합니다.",
        }),
      },
      {
        href: "/cheatsheet/general/search",
        title: l.trans({ en: "Text Search", ko: "텍스트 검색" }),
        desc: l.trans({
          en: "`q.search` from the field role to the tuned query.",
          ko: "필드 역할 선언부터 쿼리 조정까지 `q.search`를 다룹니다.",
        }),
      },
    ];

    const documentMethodItems = [
      {
        key: "set(data)",
        type: "(data: Partial<Doc>) => this",
        desc: l.trans({
          en: "Changes several fields in memory. Nothing is written until `save()`.",
          ko: "여러 필드를 메모리에서 바꿉니다. `save()` 전까지는 저장되지 않습니다.",
        }),
      },
      {
        key: "save(options?)",
        type: "(options?: DocumentSaveOptions) => Promise<this>",
        desc: l.trans({
          en: "Validates, writes the changed fields and runs the `save` hooks. A new document is inserted.",
          ko: "값을 검증하고, 바뀐 필드를 쓰고, `save` 훅을 실행합니다. 새 도큐먼트는 삽입합니다.",
        }),
      },
      {
        key: "refresh()",
        type: "() => Promise<this>",
        desc: l.trans({
          en: "Reads the stored values again into this document.",
          ko: "저장된 값을 이 도큐먼트에 다시 읽어 옵니다.",
        }),
      },
      {
        key: "isModified(field?)",
        type: "(field?: string) => boolean",
        desc: l.trans({
          en: "Whether the field, or any field, changed. For hooks: a document from a plain read throws.",
          ko: "필드가 바뀌었는지 알려 줍니다. 훅 안에서 쓰며, 읽기로 얻은 도큐먼트에서는 에러를 던집니다.",
        }),
      },
      {
        key: "toObject()",
        type: "() => DocumentModel<Doc>",
        desc: l.trans({
          en: "A plain copy of the stored shape, with no methods on it. `toJSON()` is the same.",
          ko: "메서드가 없는, 저장된 모양 그대로의 사본입니다. `toJSON()`도 같습니다.",
        }),
      },
    ];

    const saveOptionItems = [
      {
        key: "refuseOverwrite",
        type: "boolean | Field[]",
        default: "false",
        desc: l.trans({
          en: "Throws `base.error.changedMeanwhile` (409) when a field being saved, or one named here, was changed by someone else.",
          ko: "저장하려는 필드나 여기에 적은 필드를 그사이 다른 쪽이 바꿨으면 `base.error.changedMeanwhile`(409)을 던집니다.",
        }),
      },
      {
        key: "touch",
        type: "boolean",
        default: "true",
        desc: l.trans({
          en: "`false` leaves `updatedAt` as stored, for bookkeeping that is no edit.",
          ko: "`false`면 `updatedAt`을 그대로 둡니다. 수정이라고 볼 수 없는 기록용 쓰기에 씁니다.",
        }),
      },
    ];

    const filterItems = [
      {
        key: ".arg(name, type, option?)",
        desc: l.trans({
          en: "Adds a required argument. `type` is a primitive, an enum, a scalar, or a list of one.",
          ko: "필수 인자를 추가합니다. `type`은 원시 타입, enum, 스칼라, 또는 그 목록입니다.",
        }),
      },
      {
        key: ".opt(name, type, option?)",
        desc: l.trans({
          en: "Adds an optional argument. Only another optional argument may follow it.",
          ko: "선택 인자를 추가합니다. 그 뒤에는 선택 인자만 올 수 있습니다.",
        }),
      },
      {
        key: ".query((...args, q) => query)",
        desc: l.trans({
          en: "Ends the chain with the condition. An omitted optional argument is `undefined` or `null` here.",
          ko: "조건을 돌려주는 함수로 체인을 마칩니다. 생략한 선택 인자는 `undefined`나 `null`로 들어옵니다.",
        }),
      },
      {
        key: "option.ref",
        type: "string",
        desc: l.trans({
          en: "The refName an `ID` argument points at, so the admin panel shows a picker.",
          ko: "`ID` 인자가 가리키는 refName입니다. 관리자 화면이 선택 도구를 보여 줍니다.",
        }),
      },
      {
        key: "option.default",
        desc: l.trans({
          en: "Shown by the dev tools. It does not fill an argument the caller leaves out.",
          ko: "개발 도구가 보여 주는 값입니다. 호출자가 생략한 인자를 채우지는 않습니다.",
        }),
      },
      {
        key: "option.maxItems",
        type: "number",
        default: "1000",
        desc: l.trans({
          en: "The most items a request may send in a list argument.",
          ko: "요청이 목록 인자에 담을 수 있는 최대 개수입니다.",
        }),
      },
    ];

    const readOptionColumns = [
      { key: "option", label: l.trans({ en: "Option", ko: "옵션" }) },
      { key: "list", label: "list · listIds" },
      { key: "find", label: "find · pick" },
      { key: "desc", label: l.trans({ en: "What it does", ko: "하는 일" }) },
    ];
    const readOptionRows = [
      {
        option: "`sort`",
        list: "`string`",
        find: "`string`",
        desc: l.trans({
          en: "A sort key of the filter. An undeclared one is refused.",
          ko: "필터의 정렬 key입니다. 선언하지 않은 key는 거절됩니다.",
        }),
      },
      {
        option: "`skip`",
        list: "`number`",
        find: "`number`",
        desc: l.trans({ en: "How many matches to pass over first.", ko: "앞에서 건너뛸 개수입니다." }),
      },
      {
        option: "`limit`",
        list: "`number`",
        find: "—",
        desc: l.trans({ en: "The most rows to read.", ko: "읽을 최대 행 수입니다." }),
      },
      {
        option: "`sample`",
        list: "`number`",
        find: "`boolean`",
        desc: l.trans({
          en: "Random matches instead of a sort: that many, or one.",
          ko: "정렬 대신 무작위로 고릅니다. 목록은 그 개수만큼, 하나는 한 건입니다.",
        }),
      },
      {
        option: "`select`",
        list: "`{ field: true }`",
        find: "`{ field: true }`",
        desc: l.trans({
          en: "Reads only the named fields; the only way to a `field.secret`.",
          ko: "적은 필드만 읽습니다. `field.secret`을 읽는 유일한 방법입니다.",
        }),
      },
    ];

    const intoArgItems = [
      {
        key: "Ticket",
        desc: l.trans({ en: "The document class from `by`.", ko: "`by`로 만든 도큐먼트 class입니다." }),
      },
      {
        key: "TicketFilter",
        desc: l.trans({ en: "The filter class from `from`.", ko: "`from`으로 만든 필터 class입니다." }),
      },
      {
        key: "cnst.ticket",
        desc: l.trans({
          en: "The module's registered constant model, in camelCase, not the class.",
          ko: "class가 아니라 camelCase로 등록된 모듈의 constant 모델입니다.",
        }),
      },
      {
        key: "({ byField, byArrayField, byQuery }) => ({ … })",
        desc: l.trans({
          en: "The loaders. Write `() => ({})` when there are none.",
          ko: "로더입니다. 없으면 `() => ({})`로 적습니다.",
        }),
      },
      {
        key: "...libModels",
        desc: l.trans({
          en: "Model classes of a library this one extends: their methods, loaders and indexes come along.",
          ko: "확장할 라이브러리 모델 class입니다. 메서드, 로더, 인덱스를 함께 물려받습니다.",
        }),
      },
    ];

    const readFacadeRows = [
      {
        name: ["pickById(id, select?)", "pickOne(query, select?)"],
        desc: l.trans({
          en: "One document, or `NoDocumentError`.",
          ko: "한 건을 읽고, 없으면 `NoDocumentError`입니다.",
        }),
      },
      {
        name: ["findById", "findOne", "find"],
        desc: l.trans({
          en: "The same, answering `null` or `[]`. `find` and `findOne` chain `.sort()`, `.skip()`, `.select()`.",
          ko: "던지지 않고 `null`이나 `[]`를 줍니다. `find`와 `findOne`에는 `.sort()`, `.skip()`, `.select()`를 이어 씁니다.",
        }),
      },
      {
        name: "find(query).batches(size?)",
        desc: l.trans({
          en: "An async generator over every match, 500 at a time by default. Other requests run in between.",
          ko: "일치하는 모든 행을 기본 500개씩 주는 async generator입니다. 사이사이 다른 요청에 응답합니다.",
        }),
      },
      {
        name: ["count(query)", "exists(query)"],
        desc: l.trans({
          en: "How many match, or the id of one that does (`null` when none).",
          ko: "일치하는 개수, 또는 일치하는 한 건의 id입니다. 없으면 `null`입니다.",
        }),
      },
      {
        name: "group(query, { by, day, sum, min, max })",
        desc: l.trans({
          en: "One `{ key, day, count, sum, min, max }` per group, in one statement.",
          ko: "그룹마다 `{ key, day, count, sum, min, max }`를 쿼리 하나로 구합니다.",
        }),
      },
      {
        name: "latestPer(query, { by, at? })",
        desc: l.trans({
          en: "The newest match for each value of a field. `at` defaults to `createdAt`.",
          ko: "필드 값마다 가장 최신인 한 건씩 읽습니다. `at`의 기본값은 `createdAt`입니다.",
        }),
      },
      {
        name: ["sample(query, size?)", "sampleOne(query)"],
        desc: l.trans({ en: "Random matches.", ko: "무작위로 고른 결과입니다." }),
      },
    ];
    const writeFacadeRows = [
      {
        name: "new this.Ticket(data)",
        desc: l.trans({
          en: "An unsaved document; its `save()` inserts it. Hooks run.",
          ko: "저장 전 도큐먼트입니다. `save()`가 삽입하며 훅이 실행됩니다.",
        }),
      },
      {
        name: ["pickAndWrite(id, data)", "pickOneAndWrite(query, data)"],
        desc: l.trans({
          en: "Loads, sets and saves one document. Hooks run.",
          ko: "한 건을 읽어 바꾸고 저장합니다. 훅이 실행됩니다.",
        }),
      },
      {
        name: ["updateOne", "updateMany", "updateById"],
        desc: l.trans({
          en: "One UPDATE statement, answering an `UpdateResult`. No hook.",
          ko: "UPDATE 한 문장으로 쓰고 `UpdateResult`를 줍니다. 훅은 없습니다.",
        }),
      },
      {
        name: ["removeOne", "removeMany", "removeById"],
        desc: l.trans({
          en: "Stamps `removedAt`. No hook, no cascade.",
          ko: "`removedAt`을 찍습니다. 훅도 cascade도 없습니다.",
        }),
      },
      {
        name: "purgeMany(query, { limit? })",
        desc: l.trans({
          en: "Deletes matches for good, removed rows too, and answers how many. An empty query is refused.",
          ko: "제거된 행까지 완전히 지우고 개수를 줍니다. 빈 쿼리는 거절됩니다.",
        }),
      },
      {
        name: "upsertById(data, { where?, withRemoved?, preserveTimestamps? })",
        desc: l.trans({
          en: "Writes a whole row under its own id, for a sync or a backfill. `UpdateResult` with `where`.",
          ko: "행 전체를 자기 id로 씁니다. 동기화나 백필에 쓰며, `where`가 있으면 `UpdateResult`를 줍니다.",
        }),
      },
      {
        name: "bulkWrite([{ updateOne: { filter, update, upsert? } }])",
        desc: l.trans({ en: "Several updates in one call.", ko: "여러 업데이트를 한 번에 보냅니다." }),
      },
      {
        name: ["listenPre(event, fn)", "listenPost(event, fn)"],
        desc: l.trans({
          en: "Adds a write hook from outside the schema. The answer removes it.",
          ko: "스키마 밖에서 쓰기 훅을 더합니다. 돌려받은 함수로 제거합니다.",
        }),
      },
    ];

    const writeOptionItems = [
      {
        key: "touch",
        type: "boolean",
        default: "true",
        tags: ["save", "update", "pickAndWrite"],
        desc: l.trans({ en: "`false` leaves `updatedAt` alone.", ko: "`false`면 `updatedAt`을 그대로 둡니다." }),
      },
      {
        key: "withRemoved",
        type: "boolean",
        default: "false",
        tags: ["find", "count", "exists", "update"],
        desc: l.trans({
          en: "Reaches removed rows too. No request can set it.",
          ko: "제거된 행까지 봅니다. 요청으로는 설정할 수 없습니다.",
        }),
      },
      {
        key: "upsert",
        type: "boolean",
        default: "false",
        tags: ["updateOne", "updateById"],
        desc: l.trans({
          en: "Inserts a row when none matches. Not together with `withRemoved`.",
          ko: "일치하는 행이 없으면 삽입합니다. `withRemoved`와 함께 쓸 수 없습니다.",
        }),
      },
    ];

    const updateHelperRows = [
      {
        name: ["set", "unset"],
        desc: l.trans({ en: "Writes a value, or clears the field.", ko: "값을 쓰거나 필드를 비웁니다." }),
      },
      {
        name: ["inc", "mul", "min", "max"],
        desc: l.trans({
          en: "Numbers: add (1 by default), multiply, or keep the smaller or larger.",
          ko: "숫자를 더하거나(기본 1), 곱하거나, 더 작은 값이나 큰 값을 남깁니다.",
        }),
      },
      {
        name: ["push", "pull", "addToSet"],
        desc: l.trans({
          en: "Lists: append, take out, or append only when absent.",
          ko: "목록에 추가하거나, 빼거나, 없을 때만 추가합니다.",
        }),
      },
      {
        name: "setOnInsert",
        desc: l.trans({
          en: "Written only when `upsert` inserts the row.",
          ko: "`upsert`가 행을 삽입할 때만 씁니다.",
        }),
      },
    ];

    const loaderMethodRows = [
      {
        name: "load(key)",
        desc: l.trans({
          en: "One document or `null`. The calls of one tick share a query.",
          ko: "도큐먼트 하나 또는 `null`입니다. 같은 틱의 호출은 쿼리 하나를 나눠 씁니다.",
        }),
      },
      {
        name: "loadMany(keys)",
        desc: l.trans({
          en: "One answer per key, in the keys' order. A failed key is an `Error` in the list.",
          ko: "key 순서대로 하나씩 돌려줍니다. 실패한 key 자리에는 `Error`가 들어갑니다.",
        }),
      },
      {
        name: ["clear(key)", "clearAll()", "prime(key, value)"],
        desc: l.trans({
          en: "Drop a kept key, drop them all, or put one in. Only for a loader with `cache`.",
          ko: "저장된 key 하나를 버리거나, 모두 버리거나, 직접 넣습니다. `cache`를 켠 로더에만 의미가 있습니다.",
        }),
      },
    ];

    const cacheMethodRows = [
      {
        name: ["get(topic, key)", "set(topic, key, value, { expireAt? })", "delete(topic, key)"],
        desc: l.trans({ en: "One value under a topic and a key.", ko: "topic과 key 아래의 값 하나를 다룹니다." }),
      },
      {
        name: ["getDel", "setIfAbsent", "incr(topic, key, by?, { expireAt? })"],
        desc: l.trans({
          en: "Atomic steps: take once, first writer wins, count.",
          ko: "원자적 연산입니다. 한 번만 꺼내기, 먼저 쓴 쪽이 이기기, 세기입니다.",
        }),
      },
      {
        name: ["hget", "hset", "hdelete", "hgetDel", "hsetIfAbsent", "hincr"],
        desc: l.trans({
          en: "The same on one entry of a map: `(topic, key, subKey, …)`.",
          ko: "맵의 항목 하나에 같은 일을 합니다. `(topic, key, subKey, …)`로 부릅니다.",
        }),
      },
      {
        name: ["hkeys", "hentries", "hclear"],
        desc: l.trans({
          en: "The whole map: its keys, its entries, or empty it.",
          ko: "맵 전체의 key, 항목, 비우기입니다.",
        }),
      },
    ];

    const schemaRows = [
      {
        name: "index(fields, { unique?, where?, name? })",
        desc: l.trans({
          en: "Declares an index. `fields` maps each path to `1` or `-1`.",
          ko: "인덱스를 선언합니다. `fields`는 경로마다 `1`이나 `-1`을 적습니다.",
        }),
      },
      {
        name: "createIndex(name)",
        desc: l.trans({
          en: "The same as a chain: `.path(field, order?)`, `.unique()`, `.where(query)`, `.done()`.",
          ko: "같은 일을 체인으로 합니다. `.path(field, order?)`, `.unique()`, `.where(query)`, `.done()`입니다.",
        }),
      },
      {
        name: ["pre(event, fn)", "post(event, fn)"],
        desc: l.trans({
          en: '`"save"`, `"create"`, `"update"` or `"remove"`. `fn(next, type, previous)` has the document as `this`.',
          ko: '`"save"`, `"create"`, `"update"`, `"remove"` 중 하나입니다. `fn(next, type, previous)`의 `this`가 도큐먼트입니다.',
        }),
      },
      {
        name: ["removePre(event, fn)", "removePost(event, fn)"],
        desc: l.trans({ en: "Takes that hook back out.", ko: "그 훅을 다시 뺍니다." }),
      },
    ];

    const helperRows = [
      {
        name: "documentQueryHelper",
        desc: l.trans({
          en: "The object a filter receives as `q`, for a query written in a model method.",
          ko: "필터가 `q`로 받는 객체입니다. 모델 메서드 안에서 쿼리를 쓸 때 사용합니다.",
        }),
        example: 'import { documentQueryHelper as q } from "akanjs/document";',
      },
      {
        name: "createDocumentId(now?)",
        desc: l.trans({
          en: "A new 24-character id that sorts by time, for a record whose id you need before it is saved.",
          ko: "시간순으로 정렬되는 24자 id입니다. 저장하기 전에 id가 필요할 때 씁니다.",
        }),
      },
      {
        name: "DatabaseRegistry.getDatabase(refName)",
        desc: l.trans({
          en: "A module's `doc`, `model` and `filter` classes. Throws unless `{ allowEmpty: true }`.",
          ko: "모듈의 `doc`, `model`, `filter` class입니다. `{ allowEmpty: true }`가 없으면 못 찾을 때 던집니다.",
        }),
      },
    ];

    const typeRows = [
      {
        name: "DataInputOf<Input, Doc>",
        desc: l.trans({
          en: "What `create<Model>` and `_preCreate` take.",
          ko: "`create<Model>`과 `_preCreate`가 받는 데이터입니다.",
        }),
      },
      {
        name: ["Doc<T>", "Mdl<Doc, Raw>"],
        desc: l.trans({
          en: "A loaded document of model `T`, and the table facade.",
          ko: "모델 `T`를 불러온 도큐먼트와, 테이블 객체입니다.",
        }),
      },
      {
        name: ["ListQueryOption", "FindQueryOption"],
        desc: l.trans({ en: "The read options above.", ko: "위의 읽기 옵션입니다." }),
      },
      {
        name: "UpdateResult",
        desc: "`{ acknowledged, matchedCount, modifiedCount, upsertedId? }`",
      },
      {
        name: "UpdateChain<Doc>",
        desc: l.trans({
          en: "What `update<Filter>(…)` returns: call `.set(patch, { touch? })` on it.",
          ko: "`update<Filter>(…)`의 결과입니다. `.set(patch, { touch? })`를 이어 부릅니다.",
        }),
      },
      {
        name: ["FilterCls", "FilterInstance", "ExtractQuery", "ExtractSort"],
        desc: l.trans({
          en: "The types of a filter class, its declaration, its queries and its sort keys.",
          ko: "필터 class, 선언, 쿼리, 정렬 key의 타입입니다.",
        }),
      },
    ];

    const errorColumns = [
      { key: "error", label: l.trans({ en: "Error", ko: "에러" }) },
      { key: "status", label: l.trans({ en: "Status", ko: "상태" }) },
      { key: "when", label: l.trans({ en: "Thrown when", ko: "발생 조건" }) },
    ];
    const errorRows = [
      {
        error: "`NoDocumentError`",
        status: "404",
        when: l.trans({
          en: "A `get` or `pick` found nothing. After a by-id read, `error.lookup` holds the refName and id.",
          ko: "`get`이나 `pick`이 아무것도 찾지 못했을 때입니다. id로 읽었다면 `error.lookup`에 refName과 id가 있습니다.",
        }),
      },
      {
        error: "`FilterQueryError`",
        status: "400",
        when: l.trans({
          en: "A caller named a query the filter does not declare, or gave an argument it cannot take.",
          ko: "호출자가 선언되지 않은 쿼리를 지정했거나, 받을 수 없는 인자를 넘겼을 때입니다.",
        }),
      },
      {
        error: "`DocumentQueryError`",
        status: "500",
        when: l.trans({
          en: "A query node is malformed, or cannot be checked in memory for a live slice.",
          ko: "쿼리 노드가 잘못됐거나, live slice가 메모리에서 판정할 수 없는 쿼리일 때입니다.",
        }),
      },
      {
        error: "`DocumentDeclarationError`",
        status: l.trans({ en: "at boot", ko: "부팅 시" }),
        when: l.trans({
          en: "A filter, model or registry entry is declared wrong. The message names it.",
          ko: "필터, 모델, 등록 항목의 선언이 잘못됐을 때입니다. 메시지에 이름이 나옵니다.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="akanjs-document" title="akanjs/document">
          <Docs.Title>akanjs/document</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`akanjs/document` is the database side of a module. Every `*.document.ts` declares three classes with it, always in this order: the document with `by`, the filter with `from`, and the model with `into`. It is server code; the browser reaches data through signals.",
                ko: "`akanjs/document`는 모듈의 데이터베이스 쪽입니다. 모든 `*.document.ts`는 `by`로 도큐먼트, `from`으로 필터, `into`로 모델을 이 순서대로 선언합니다. 서버 코드이며, 브라우저는 signal을 통해 데이터에 접근합니다.",
              })}
            </div>
            <Docs.SubSubTitle>{l.trans({ en: "What It Exports", ko: "내보내는 것" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Export", ko: "export" })} items={exportRows} />
            <Docs.LinkGrid items={relatedLinks} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="by" title="by">
          <Docs.Title>by</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`by(cnst.Ticket)` builds the document class from the full constant class. An app that extends a library's model passes the library's document after it, `by(cnst.User, ...user.docs)`, and keeps its methods. A scalar takes the same call with its one class.",
                ko: "`by(cnst.Ticket)`은 full constant class로 도큐먼트 class를 만듭니다. 라이브러리 모델을 확장하는 앱은 `by(cnst.User, ...user.docs)`처럼 라이브러리 도큐먼트를 뒤에 넘겨 메서드를 이어받습니다. 스칼라도 자기 class 하나로 똑같이 선언합니다.",
              })}
            </div>
            <Docs.SubSubTitle>
              {l.trans({ en: "On Every Document", ko: "모든 도큐먼트에 있는 메서드" })}
            </Docs.SubSubTitle>
            <Docs.OptionTable items={documentMethodItems} />
            <Docs.SubSubTitle>{l.trans({ en: "save() Options", ko: "save() 옵션" })}</Docs.SubSubTitle>
            <Docs.OptionTable items={saveOptionItems} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="from" title="from">
          <Docs.Title>from</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`from(cnst.Ticket, (filter) => ({ query, sort }))` declares the filter class. Each entry of `query` starts with `filter()` and ends with `.query()`. A library's filter class goes last, and its queries and sorts are added.",
                ko: "`from(cnst.Ticket, (filter) => ({ query, sort }))`는 필터 class를 선언합니다. `query`의 항목은 `filter()`로 시작해 `.query()`로 끝납니다. 라이브러리의 필터 class를 마지막에 넘기면 그 쿼리와 정렬이 더해집니다.",
              })}
            </div>
            <Docs.OptionTable items={filterItems} />
            <Docs.SubSubTitle>{l.trans({ en: "Read Options", ko: "읽기 옵션" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "The methods a query generates take these as the last argument:",
                ko: "쿼리가 만들어 내는 메서드는 마지막 인자로 다음 옵션을 받습니다:",
              })}
            </div>
            <Docs.Table columns={readOptionColumns} rows={readOptionRows} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="into" title="into">
          <Docs.Title>into</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`into` ties the two classes to the table. Its arguments, in order:",
                ko: "`into`는 두 class를 테이블에 묶습니다. 인자는 순서대로 다음과 같습니다:",
              })}
            </div>
            <Docs.OptionTable items={intoArgItems} />
            <div>
              {l.trans({
                en: "Inside the class, `this.Ticket` is the table, `this.ticketLoader` the id loader and `this.ticketCache` a cache of the module's own. A query argument is a plain object or what `query<Filter>` returns.",
                ko: "class 안에서 `this.Ticket`은 테이블, `this.ticketLoader`는 id 로더, `this.ticketCache`는 모듈 전용 캐시입니다. query 인자에는 일반 객체나 `query<Filter>`의 결과를 넘깁니다.",
              })}
            </div>
            <Docs.SubSubTitle>{l.trans({ en: "Reading The Table", ko: "테이블 읽기" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={methodLabel} items={readFacadeRows} />
            <Docs.SubSubTitle>{l.trans({ en: "Writing The Table", ko: "테이블 쓰기" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={methodLabel} items={writeFacadeRows} />
            <Docs.SubSubTitle>{l.trans({ en: "Options", ko: "옵션" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "The tags name the methods that take each one:",
                ko: "태그는 그 옵션을 받는 메서드입니다:",
              })}
            </div>
            <Docs.OptionTable items={writeOptionItems} />
            <Docs.SubSubTitle>{l.trans({ en: "Update Helpers", ko: "업데이트 헬퍼" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "An update is a plain patch, or a function that receives these helpers:",
                ko: "업데이트에는 일반 patch를 넘기거나, 다음 헬퍼를 받는 함수를 넘깁니다:",
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Helper", ko: "헬퍼" })} items={updateHelperRows} />
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/koyo/lib/story/story.document.ts"
            language="typescript"
            code={`import { ID } from "akanjs/base";
import { by, from, into } from "akanjs/document";

import * as cnst from "../cnst";

export class Story extends by(cnst.Story) {}

export class StoryFilter extends from(cnst.Story, (filter) => ({
  query: {
    byAuthor: filter()
      .arg("author", ID, { ref: "user" })
      .query((author) => ({ author })),
  },
  sort: { popular: { viewCount: -1 } },
})) {}

export class StoryModel extends into(Story, StoryFilter, cnst.story, ({ byField }) => ({
  storySlugLoader: byField("slug"),
})) {
  async addView(storyId: string) {
    const { modifiedCount } = await this.Story.updateById(storyId, ({ inc }) => ({ viewCount: inc() }), {
      touch: false,
    });
    return !!modifiedCount;
  }
  async countByStatus(author: string) {
    return await this.Story.group(this.queryByAuthor(author), { by: ["status"] });
  }
}`}
          />
          <Docs.Description>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>A write by query runs no hook and no cascade.</strong> On a model whose removal also deletes
                    a file or closes a child, use the service's <code>remove&lt;Model&gt;</code> or{" "}
                    <code>remove&lt;Model&gt;Many</code>.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>쿼리로 쓰면 훅도 cascade도 실행되지 않습니다.</strong> 제거할 때 파일을 지우거나 하위 항목을
                    닫아야 하는 모델이라면 서비스의 <code>remove&lt;Model&gt;</code>나{" "}
                    <code>remove&lt;Model&gt;Many</code>로 제거하세요.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="loaders-and-cache" title={l.trans({ en: "Loaders And Cache", ko: "로더와 캐시" })}>
          <Docs.Title>{l.trans({ en: "Loaders And Cache", ko: "로더와 캐시" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Each builder takes the field, a default query and `{ cache }`: `byField(field, query?, option?)`. The result is a `DataLoader`, which groups lookups into one query for every 500 keys:",
                ko: "빌더는 필드, 기본 쿼리, `{ cache }`를 받습니다. `byField(field, query?, option?)`처럼 씁니다. 결과는 `DataLoader`이며, key 500개마다 쿼리 하나로 묶어 조회합니다:",
              })}
            </div>
            <Docs.IntroTable type="DataLoader" items={loaderMethodRows} />
            <div>
              {l.trans({
                en: "`cache` is `false` by default, a number of milliseconds, or `true` for as long as the process runs. Every instance keeps its own keys, so leave it off for a lookup that decides access.",
                ko: "`cache`의 기본값은 `false`이고, 밀리초나 프로세스가 끝날 때까지를 뜻하는 `true`를 줄 수 있습니다. 인스턴스마다 key를 따로 저장하므로, 접근을 판정하는 조회에는 켜지 마세요.",
              })}
            </div>
            <Docs.SubSubTitle>CacheDatabase</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "`this.<model>Cache` keeps values in the app's cache adaptor, shared by every instance and apart from other modules:",
                ko: "`this.<model>Cache`는 앱의 캐시 adaptor에 값을 저장합니다. 모든 인스턴스가 함께 쓰고, 다른 모듈과는 섞이지 않습니다:",
              })}
            </div>
            <Docs.IntroTable type={methodLabel} items={cacheMethodRows} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="DocumentSchema" title="DocumentSchema">
          <Docs.Title>DocumentSchema</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "`static override _onSchema(schema: SchemaOf<TicketModel, Ticket>)` receives it once, when the model is set up:",
                ko: "`static override _onSchema(schema: SchemaOf<TicketModel, Ticket>)`가 모델을 준비할 때 한 번 받습니다:",
              })}
            </div>
            <Docs.IntroTable type={methodLabel} items={schemaRows} />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: "`pre` hooks may still change the document. `post` hooks run after the write commits.",
                  ko: "`pre` 훅은 도큐먼트를 바꿀 수 있습니다. `post` 훅은 쓰기가 커밋된 뒤 실행됩니다.",
                })}
              </li>
              <li>
                {l.trans({
                  en: "`previous` is the document before the write, and is absent on a create.",
                  ko: "`previous`는 쓰기 전의 도큐먼트이며, 생성할 때는 없습니다.",
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="helpers" title={l.trans({ en: "Helpers And Types", ko: "헬퍼와 타입" })}>
          <Docs.Title>{l.trans({ en: "Helpers And Types", ko: "헬퍼와 타입" })}</Docs.Title>
          <Docs.Description>
            <Docs.IntroTable type={l.trans({ en: "Export", ko: "export" })} items={helperRows} />
            <Docs.SubSubTitle>{l.trans({ en: "Types", ko: "타입" })}</Docs.SubSubTitle>
            <Docs.IntroTable type={l.trans({ en: "Type", ko: "타입" })} items={typeRows} />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="errors" title={l.trans({ en: "Errors", ko: "에러" })}>
          <Docs.Title>{l.trans({ en: "Errors", ko: "에러" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: 'Each is an `AkanError` with a `code`. Tell them apart by code, as in `AkanError.is(error, "documentNotFound")`, not by message.',
                ko: '모두 `code`를 가진 `AkanError`입니다. 메시지가 아니라 `AkanError.is(error, "documentNotFound")`처럼 code로 구분하세요.',
              })}
            </div>
            <Docs.Table columns={errorColumns} rows={errorRows} stacked />
            <Docs.LinkGrid
              items={[
                {
                  href: "/references/akanjs/errors",
                  title: l.trans({ en: "Error Codes", ko: "에러 코드" }),
                  desc: l.trans({
                    en: "Every code, with the text its key shows a user.",
                    ko: "모든 code와, 사용자에게 보이는 key의 문구입니다.",
                  }),
                },
              ]}
            />
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
