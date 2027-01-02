import { usePage } from "@apps/akan/client";
import { cardGridRecipe, Code, Divider, Docs, DocsToc, panelRecipe } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "Performance: 변경 | Akan.js" : "Performance: Mutating | Akan.js";
    const description =
      lang === "ko"
        ? "두 가지 쓰기 방식과 원자적 카운터·셋, upsert, 그리고 훅이 실행되지 않는 경우."
        : "Two write styles, atomic counters and sets, upsert, and when hooks do not run.";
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
    const sqlOf = (update: string, sql: string) => `${update}\n// → ${sql}`;

    const pathCards = [
      {
        title: l.trans({ en: "Document Path", ko: "문서 경로" }),
        desc: l.trans({
          en: "Loads the document, changes it and saves it, so hooks run and a removal takes its cascade.",
          ko: "문서를 읽어 와 고친 뒤 저장합니다. 그래서 훅이 실행되고, 삭제라면 cascade도 함께 일어납니다.",
        }),
        code: "await this.updatePost(id, data);",
      },
      {
        title: l.trans({ en: "Query Write", ko: "쿼리 쓰기" }),
        desc: l.trans({
          en: "Sends one atomic SQL statement and loads nothing. Fast and safe under races, but no hook runs.",
          ko: "SQL 문 하나를 원자적으로 보내고 아무것도 읽지 않습니다. 빠르고 동시 요청에도 안전하지만 훅은 실행되지 않습니다.",
        }),
        code: "await this.Post.updateOne(filter, change);",
      },
    ];

    const hookTermRows = [
      {
        name: ["schema.pre", "schema.post"],
        desc: l.trans({
          en: "Schema hooks, registered in `_onSchema`. They run whenever a document is saved or removed.",
          ko: "스키마 훅입니다. `_onSchema`에 등록하고, 문서를 저장하거나 삭제할 때마다 실행됩니다.",
        }),
      },
      {
        name: ["_preCreate", "_postCreate", "_preUpdate", "_postUpdate", "_preRemove", "_postRemove"],
        desc: l.trans({
          en: "Service hooks. Only the service's `create<Model>`, `update<Model>` and `remove<Model>` run them.",
          ko: "서비스 훅입니다. service에 override하며, 생성된 `create<Model>`, `update<Model>`, `remove<Model>`을 거칠 때만 실행됩니다.",
        }),
      },
      {
        name: "cascade",
        desc: l.trans({
          en: "A removal declared on a field: documents linked to the removed one go with it.",
          ko: "field에 선언하는 연쇄 삭제입니다. 지운 문서에 딸린 문서가 함께 지워집니다.",
        }),
      },
    ];

    const hookColumns = [
      { key: "schema", label: l.trans({ en: "Schema hooks", ko: "스키마 훅" }) },
      { key: "service", label: l.trans({ en: "Service hooks", ko: "서비스 훅" }) },
      { key: "cascade", label: "cascade", code: true },
    ];

    const pathGroups = [
      {
        label: l.trans({ en: "Document path: load, change, save", ko: "문서 경로: 읽고, 고치고, 저장" }),
        rows: [
          {
            name: "update<Model>(id, data)",
            desc: l.trans({
              en: "Generated on the service. The default choice for one record.",
              ko: "service에 생성되는 메서드입니다. 레코드 하나를 고칠 때 기본으로 씁니다.",
            }),
            marks: { schema: true, service: true, cascade: false },
          },
          {
            name: "remove<Model>(id)",
            desc: l.trans({
              en: "Generated on the service. Soft-removes the document, then runs the cascade.",
              ko: "service에 생성되는 메서드입니다. 문서를 soft 삭제한 뒤 cascade를 실행합니다.",
            }),
            marks: { schema: true, service: true, cascade: true },
          },
          {
            name: "remove<Model>Many(ids)",
            desc: l.trans({
              en: "The same for a list of ids, in one transaction. An id that is missing or already removed refuses them all.",
              ko: "id 목록을 한 트랜잭션으로 같은 방식으로 지웁니다. 없거나 이미 지운 id가 하나라도 있으면 모두 거절합니다.",
            }),
            marks: { schema: true, service: true, cascade: true },
          },
          {
            name: "pickAndWrite(id, data)",
            desc: l.trans({
              en: "On the model: pick, set, save. `pickOneAndWrite(query, data)` picks by query.",
              ko: "model에서 문서를 집어 값을 넣고 저장합니다. `pickOneAndWrite(query, data)`는 쿼리로 집습니다.",
            }),
            marks: { schema: true, service: false, cascade: false },
          },
          {
            name: "doc.set(data).save()",
            desc: l.trans({
              en: "The same thing, spelled out, when you already hold the document.",
              ko: "이미 문서를 들고 있을 때 같은 일을 직접 쓰는 방식입니다.",
            }),
            marks: { schema: true, service: false, cascade: false },
          },
        ],
      },
      {
        label: l.trans({
          en: "Query write: SQL alone, nothing loaded",
          ko: "쿼리 쓰기: SQL만 실행, 아무것도 읽지 않음",
        }),
        rows: [
          {
            name: "updateOne · updateMany",
            desc: l.trans({
              en: "Change the newest match, or every match.",
              ko: "가장 최근에 만든 행 하나, 또는 맞는 행 전부를 고칩니다.",
            }),
            marks: { schema: false, service: false, cascade: false },
          },
          {
            name: "removeOne · removeMany",
            desc: l.trans({
              en: "Soft-remove the newest match, or every match.",
              ko: "가장 최근에 만든 행 하나, 또는 맞는 행 전부를 soft 삭제합니다.",
            }),
            marks: { schema: false, service: false, cascade: false },
          },
          {
            name: "purge<Filter> · purgeMany",
            desc: l.trans({
              en: "Delete every match for good, removed rows too, up to 1,000 rows a statement.",
              ko: "맞는 행을 삭제된 행까지 영구히 지웁니다. 한 문장에 1,000행까지 지웁니다.",
            }),
            marks: { schema: false, service: false, cascade: false },
          },
          {
            name: "updateById · removeById",
            desc: l.trans({
              en: "The same query writes, narrowed to one id.",
              ko: "같은 쿼리 쓰기를 id 하나로 좁힌 것입니다.",
            }),
            marks: { schema: false, service: false, cascade: false },
          },
          {
            name: "update<Filter>(…).set(…)",
            desc: l.trans({
              en: "Generated per filter, like `remove<Filter>`, `updateOne<Filter>` and `removeOne<Filter>`.",
              ko: "필터마다 생성됩니다. `remove<Filter>`, `updateOne<Filter>`, `removeOne<Filter>`도 같습니다.",
            }),
            marks: { schema: false, service: false, cascade: false },
          },
          {
            name: "bulkWrite(operations)",
            desc: l.trans({
              en: "A list of `updateOne` operations, run one after another.",
              ko: "`updateOne` 작업 목록을 하나씩 차례로 실행합니다.",
            }),
            marks: { schema: false, service: false, cascade: false },
          },
        ],
      },
    ];

    const queryWriteNotes = [
      l.trans({
        en: (
          <>
            <strong>Nothing runs after it.</strong> No schema hook, no service hook (<code>_postRemove</code> included)
            and no <code>cascade</code>. A removed row's files, children and counters stay behind, and because removal
            is soft, nothing reports the loss.
          </>
        ),
        ko: (
          <>
            <strong>뒤따라 실행되는 것이 없습니다.</strong> 스키마 훅도, 서비스 훅(<code>_postRemove</code> 포함)도,{" "}
            <code>cascade</code>도 돌지 않습니다. 지운 행의 파일, 자식 문서, 카운터가 그대로 남고, 삭제가 soft라서
            아무도 그 손실을 알려 주지 않습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>
              <code>updateById</code> and <code>removeById</code> only look like the document call.
            </strong>{" "}
            They are the same query write narrowed to one id, and fire nothing.
          </>
        ),
        ko: (
          <>
            <strong>
              <code>updateById</code>와 <code>removeById</code>는 문서 경로처럼 보일 뿐입니다.
            </strong>{" "}
            id 하나로 좁힌 같은 쿼리 쓰기라서 아무것도 실행하지 않습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>
              <code>updateOne</code> and <code>removeOne</code> always hit the newest match
            </strong>{" "}
            and return only counts. Use them for "there is at most one of these", never to take the next item off a
            queue.
          </>
        ),
        ko: (
          <>
            <strong>
              <code>updateOne</code>과 <code>removeOne</code>은 항상 가장 최근에 만든 행을 건드리고
            </strong>{" "}
            개수만 돌려줍니다. "이런 행은 많아야 하나"일 때 쓰는 것이지, 큐에서 다음 항목을 꺼내는 용도가 아닙니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Live lists miss it too.</strong> A <code>.live()</code> slice is fed by the same hooks, so a query
            write never reaches it. The one exception is a row an upsert inserts.
          </>
        ),
        ko: (
          <>
            <strong>live 목록도 알지 못합니다.</strong> <code>.live()</code> slice는 같은 훅으로 변경을 받으므로 쿼리
            쓰기는 전달되지 않습니다. upsert가 새로 넣은 행만 예외입니다.
          </>
        ),
      }),
    ];

    const formRows = [
      {
        form: l.trans({ en: "Object", ko: "객체" }),
        when: l.trans({
          en: "You only assign values. A bare value means `set`.",
          ko: "값만 넣을 때 씁니다. 값을 그대로 쓰면 `set`과 같습니다.",
        }),
        example: `{ status: "published", pinned: true }`,
      },
      {
        form: l.trans({ en: "Builder", ko: "builder 함수" }),
        when: l.trans({
          en: "You need `inc`, `addToSet` or another operator.",
          ko: "`inc`, `addToSet` 같은 연산자가 필요할 때 씁니다.",
        }),
        example: "({ inc }) => ({ viewNum: inc(1) })",
      },
    ];

    const styleNotes = [
      l.trans({
        en: (
          <>
            <strong>The builder's argument holds every operator,</strong> the way <code>q</code> holds the conditions in
            a filter. Destructure only what you use; there is nothing to import.
          </>
        ),
        ko: (
          <>
            <strong>builder가 받는 인자에 연산자가 모두 들어 있습니다.</strong> 필터에서 <code>q</code>가 조건을 담는
            것과 같습니다. 쓰는 것만 꺼내면 되고, import할 것은 없습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Keys are field paths.</strong> <code>"profile.city"</code> writes inside an object field, and a key
            that names no declared field throws.
          </>
        ),
        ko: (
          <>
            <strong>key는 field 경로입니다.</strong> <code>"profile.city"</code>처럼 쓰면 객체 field 안쪽에 쓰고,
            선언하지 않은 field를 가리키면 에러가 납니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>
              The four base columns take only <code>set</code> and <code>unset</code>.
            </strong>{" "}
            <code>id</code>, <code>createdAt</code>, <code>updatedAt</code> and <code>removedAt</code> refuse{" "}
            <code>inc</code> and every other operator.
          </>
        ),
        ko: (
          <>
            <strong>
              기본 컬럼 네 개에는 <code>set</code>과 <code>unset</code>만 씁니다.
            </strong>{" "}
            <code>id</code>, <code>createdAt</code>, <code>updatedAt</code>, <code>removedAt</code>은 <code>inc</code>를
            비롯한 다른 연산자를 거절합니다.
          </>
        ),
      }),
    ];

    const counterNotes = [
      l.trans({
        en: (
          <>
            <strong>
              Numbers: <code>inc</code>, <code>mul</code>, <code>min</code>, <code>max</code>.
            </strong>{" "}
            A missing field counts as 0 for <code>inc</code> and <code>mul</code>; <code>min</code> and <code>max</code>{" "}
            just write the value. <code>inc()</code> alone adds 1.
          </>
        ),
        ko: (
          <>
            <strong>
              숫자: <code>inc</code>, <code>mul</code>, <code>min</code>, <code>max</code>.
            </strong>{" "}
            field가 없으면 <code>inc</code>와 <code>mul</code>은 0에서 시작하고, <code>min</code>과 <code>max</code>는
            값을 그대로 씁니다. 인자 없는 <code>inc()</code>는 1을 더합니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>
              Arrays: <code>push</code>, <code>addToSet</code>, <code>pull</code>.
            </strong>{" "}
            A missing array starts empty. <code>push</code> always appends, <code>addToSet</code> appends only when the
            value is absent, and <code>pull</code> removes every equal element.
          </>
        ),
        ko: (
          <>
            <strong>
              배열: <code>push</code>, <code>addToSet</code>, <code>pull</code>.
            </strong>{" "}
            배열이 없으면 빈 배열에서 시작합니다. <code>push</code>는 항상 붙이고, <code>addToSet</code>은 없을 때만
            붙이며, <code>pull</code>은 같은 요소를 모두 뺍니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>
              <code>updateMany</code> reports how many rows it touched
            </strong>{" "}
            in <code>modifiedCount</code>, all in one statement.
          </>
        ),
        ko: (
          <>
            <strong>
              <code>updateMany</code>는 건드린 행 수를
            </strong>{" "}
            <code>modifiedCount</code>로 돌려줍니다. SQL 문 하나로 모두 처리됩니다.
          </>
        ),
      }),
    ];

    const numberNotes = [
      l.trans({
        en: (
          <>
            <strong>The next invoice waits.</strong> The series row is held until the transaction ends, and only then
            does another take its number. One that fails gives its number back.
          </>
        ),
        ko: (
          <>
            <strong>다음 청구서는 기다립니다.</strong> 트랜잭션이 끝날 때까지 번호 행을 잡고 있으므로, 그 뒤에야 다음
            청구서가 번호를 받습니다. 실패한 청구서는 번호를 돌려줍니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>So keep it short.</strong> Ask a tax or payment service before the transaction or after it, never
            inside.
          </>
        ),
        ko: (
          <>
            <strong>그래서 짧게 끝냅니다.</strong> 세금이나 결제 서비스에는 트랜잭션 앞이나 뒤에서 묻고, 안에서는 묻지
            않습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>An issued number stays.</strong> A canceled invoice keeps its own, and the credit note takes one
            from a series such as <code>CN-2027</code>.
          </>
        ),
        ko: (
          <>
            <strong>나간 번호는 그대로 둡니다.</strong> 취소한 청구서도 번호를 유지하고, 취소 전표는{" "}
            <code>CN-2027</code> 같은 다른 번호 묶음에서 받습니다.
          </>
        ),
      }),
    ];

    const severalRowNotes = [
      l.trans({
        en: (
          <>
            <strong>
              <code>{"change<Model>"}</code> comes first in the transaction.
            </strong>{" "}
            It holds the room until the end, so the next request for the same room waits there and then sees the new
            booking.
          </>
        ),
        ko: (
          <>
            <strong>
              트랜잭션에서 <code>{"change<Model>"}</code>이 가장 먼저 옵니다.
            </strong>{" "}
            트랜잭션이 끝날 때까지 그 방을 잡고 있으므로, 같은 방을 찾는 다음 요청은 기다렸다가 새 예약을 보게 됩니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>A transaction alone is not enough.</strong> On Postgres both requests still look before either
            creates. A test on SQLite may never show it.
          </>
        ),
        ko: (
          <>
            <strong>트랜잭션만으로는 부족합니다.</strong> Postgres에서는 그래도 두 요청이 모두 먼저 확인할 수 있습니다.
            SQLite에서 하는 테스트로는 드러나지 않을 수 있습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Move a booking the same way.</strong> Take its room, look for others than the booking itself, then
            change it.
          </>
        ),
        ko: (
          <>
            <strong>예약을 옮길 때도 같습니다.</strong> 방을 잡고, 그 예약이 아닌 다른 예약이 있는지 확인한 뒤 바꿉니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>When equal values are all you refuse,</strong> as in one booking for each room and hour, a{" "}
            <code>unique</code> index does it with no transaction.
          </>
        ),
        ko: (
          <>
            <strong>같은 값만 막으면 된다면</strong> 트랜잭션 없이 <code>unique</code> 인덱스로 됩니다. 방과 시각마다
            예약이 하나인 경우가 그렇습니다.
          </>
        ),
      }),
    ];

    const batchNotes = [
      l.trans({
        en: (
          <>
            <strong>
              <code>removeMany</code> takes it too,
            </strong>{" "}
            and so do <code>{"remove<Filter>(…, { batches: true })"}</code> and{" "}
            <code>{"update<Filter>(…).set(patch, { batches: true })"}</code>. A purge always works this way.
          </>
        ),
        ko: (
          <>
            <strong>
              <code>removeMany</code>에도 쓸 수 있습니다.
            </strong>{" "}
            <code>{"remove<Filter>(…, { batches: true })"}</code>와{" "}
            <code>{"update<Filter>(…).set(patch, { batches: true })"}</code>도 같습니다. purge는 늘 이렇게 지웁니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Each batch is stored by itself.</strong> When a crash or a failed batch stops the write, run it
            again: it goes on with the rows that still match. A write whose rows stay in the filter, such as an{" "}
            <code>inc</code>, starts over. The error&apos;s <code>writtenRows</code> tells how many were stored.
          </>
        ),
        ko: (
          <>
            <strong>묶음마다 따로 저장됩니다.</strong> 서버가 죽거나 한 묶음이 실패해 멈췄다면 다시 실행하세요. 아직
            조건에 맞는 행부터 이어서 처리합니다. <code>inc</code>처럼 고친 뒤에도 조건에 맞는 쓰기는 처음부터 다시
            합니다. 에러의 <code>writtenRows</code>는 이미 저장된 행 수입니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Other writes go on meanwhile.</strong> A row that stopped matching before its batch stays as it is
            and is not counted; one that begins to match may be left for the next run.
          </>
        ),
        ko: (
          <>
            <strong>그동안 다른 쓰기도 계속됩니다.</strong> 자기 차례가 오기 전에 조건에서 벗어난 행은 그대로 두고 세지
            않습니다. 새로 조건에 맞게 된 행은 다음 실행에 남을 수 있습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>It is refused inside a transaction,</strong> which holds every other write until it commits.
          </>
        ),
        ko: (
          <>
            <strong>트랜잭션 안에서는 거절됩니다.</strong> 트랜잭션은 커밋할 때까지 다른 쓰기를 모두 기다리게 합니다.
          </>
        ),
      }),
    ];

    const upsertRows = [
      {
        part: `{ key: "daily-visits" }`,
        result: l.trans({
          en: "Values the filter compares with are copied in, also by `q.eq()`. Conditions such as `q.oneOf()` are not.",
          ko: "필터가 같은지 비교한 값은 `q.eq()`로 쓴 것도 새 행에 들어갑니다. `q.oneOf()` 같은 조건은 빠집니다.",
        }),
      },
      {
        part: "total: inc(1)",
        result: l.trans({
          en: "Operators apply to an empty value, so `total` starts at 1.",
          ko: "연산자는 빈 값에 적용되므로 `total`은 1에서 시작합니다.",
        }),
      },
      {
        part: `status: setOnInsert("active")`,
        result: l.trans({
          en: "Written on this insert only. An update that finds a match ignores it.",
          ko: "이 삽입 때만 쓰입니다. 맞는 행을 찾아 고칠 때는 무시됩니다.",
        }),
      },
      {
        part: l.trans({ en: "result", ko: "반환값" }),
        result: l.trans({
          en: "`upsertedId` holds the new id, and `matchedCount` is 0.",
          ko: "`upsertedId`에 새 id가 담기고 `matchedCount`는 0입니다.",
        }),
      },
    ];

    const upsertNotes = [
      l.trans({
        en: (
          <>
            <strong>
              Only <code>updateOne</code>, <code>updateById</code> and <code>bulkWrite</code> upsert.
            </strong>{" "}
            <code>updateMany</code> changes what it finds and inserts nothing.
          </>
        ),
        ko: (
          <>
            <strong>
              upsert는 <code>updateOne</code>, <code>updateById</code>, <code>bulkWrite</code>에서만 됩니다.
            </strong>{" "}
            <code>updateMany</code>는 찾은 행만 고치고 새로 넣지 않습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>
              The insert runs the <code>{'"create"'}</code> schema hooks only.
            </strong>{" "}
            The <code>{'"save"'}</code> hooks and service hooks such as <code>_postCreate</code> do not run.
          </>
        ),
        ko: (
          <>
            <strong>
              삽입할 때는 <code>{'"create"'}</code> 스키마 훅만 실행됩니다.
            </strong>{" "}
            <code>{'"save"'}</code> 훅과 <code>_postCreate</code> 같은 서비스 훅은 실행되지 않습니다.
          </>
        ),
      }),
    ];

    const operatorRows = [
      {
        name: <span className="font-sans">{l.trans({ en: "plain value", ko: "값 그대로" })}</span>,
        desc: l.trans({
          en: "Sets the field. The short form of `set`.",
          ko: "field에 값을 넣습니다. `set`의 줄임입니다.",
        }),
        example: sqlOf(`{ status: "done" }`, `json_set(_doc, '$.status', json(?))`),
      },
      {
        name: "set(value)",
        desc: l.trans({ en: "Sets the field.", ko: "field에 값을 넣습니다." }),
        example: sqlOf(`({ set }) => ({ status: set("done") })`, `json_set(_doc, '$.status', json(?))`),
      },
      {
        name: "unset()",
        desc: l.trans({ en: "Removes the field.", ko: "field를 지웁니다." }),
        example: sqlOf(`({ unset }) => ({ draft: unset() })`, `json_remove(_doc, '$.draft')`),
      },
      {
        name: "inc(by = 1)",
        desc: l.trans({
          en: "Adds `by`. A missing field counts as 0.",
          ko: "`by`만큼 더합니다. field가 없으면 0에서 시작합니다.",
        }),
        example: sqlOf(
          `({ inc }) => ({ viewNum: inc(1) })`,
          `json_set(_doc, '$.viewNum', COALESCE(json_extract(_doc, '$.viewNum'), 0) + ?)`,
        ),
      },
      {
        name: "mul(by)",
        desc: l.trans({
          en: "Multiplies by `by`. A missing field counts as 0. Nothing is rounded, so on an `Int` field `by` is a whole number.",
          ko: "`by`를 곱합니다. field가 없으면 0으로 봅니다. 반올림하지 않으므로 `Int` field에는 정수만 곱합니다.",
        }),
        example: sqlOf(
          `({ mul }) => ({ score: mul(0.9) })`,
          `json_set(_doc, '$.score', COALESCE(json_extract(_doc, '$.score'), 0) * ?)`,
        ),
      },
      {
        name: "min(value)",
        desc: l.trans({
          en: "Keeps the smaller of the stored value and `value`.",
          ko: "저장된 값과 `value` 중 작은 쪽을 남깁니다.",
        }),
        example: sqlOf(
          `({ min }) => ({ lowest: min(10) })`,
          `json_set(_doc, '$.lowest', MIN(COALESCE(json_extract(_doc, '$.lowest'), ?), ?))`,
        ),
      },
      {
        name: "max(value)",
        desc: l.trans({
          en: "Keeps the larger of the stored value and `value`.",
          ko: "저장된 값과 `value` 중 큰 쪽을 남깁니다.",
        }),
        example: sqlOf(
          `({ max }) => ({ highest: max(90) })`,
          `json_set(_doc, '$.highest', MAX(COALESCE(json_extract(_doc, '$.highest'), ?), ?))`,
        ),
      },
      {
        name: "push(value)",
        desc: l.trans({
          en: "Appends to the array. A missing array starts empty.",
          ko: "배열 끝에 붙입니다. 배열이 없으면 빈 배열에서 시작합니다.",
        }),
        example: sqlOf(
          `({ push }) => ({ logs: push(entry) })`,
          `json_set(_doc, '$.logs', json_insert(COALESCE(json_extract(_doc, '$.logs'), json('[]')), '$[#]', json(?)))`,
        ),
      },
      {
        name: "addToSet(value)",
        desc: l.trans({
          en: "Appends only when no equal element is there yet.",
          ko: "같은 요소가 아직 없을 때만 붙입니다.",
        }),
        example: sqlOf(
          `({ addToSet }) => ({ tags: addToSet("urgent") })`,
          `json_set(_doc, '$.tags', CASE WHEN EXISTS (SELECT 1 FROM json_each(...) WHERE value = ?) THEN ... ELSE json_insert(..., '$[#]', json(?)) END)`,
        ),
      },
      {
        name: "pull(value)",
        desc: l.trans({ en: "Removes every element equal to `value`.", ko: "`value`와 같은 요소를 모두 뺍니다." }),
        example: sqlOf(
          `({ pull }) => ({ tags: pull("urgent") })`,
          `json_set(_doc, '$.tags', (SELECT json_group_array(value) FROM json_each(...) WHERE value <> ?))`,
        ),
      },
      {
        name: "setOnInsert(value)",
        desc: l.trans({
          en: "Sets the field only when an upsert inserts a new row.",
          ko: "upsert가 새 행을 넣을 때만 field에 값을 넣습니다.",
        }),
        example: sqlOf(
          `({ setOnInsert }) => ({ status: setOnInsert("new") })`,
          l.trans({ en: "no SQL; applied only to the upsert insert", ko: "SQL 없음. upsert가 새 행을 넣을 때만 적용" }),
        ),
      },
      {
        name: <span className="font-sans">{l.trans({ en: "nested path", ko: "중첩 경로" })}</span>,
        desc: l.trans({
          en: "A dotted key writes inside an object field.",
          ko: "점으로 이은 key는 객체 field 안쪽에 씁니다.",
        }),
        example: sqlOf(`({ set }) => ({ "profile.city": set("Seoul") })`, `json_set(_doc, '$.profile.city', json(?))`),
      },
      {
        name: <span className="font-sans">{l.trans({ en: "combined", ko: "여러 연산 함께" })}</span>,
        desc: l.trans({
          en: "Several operators nest into one expression.",
          ko: "연산자 여러 개가 표현식 하나로 겹쳐집니다.",
        }),
        example: sqlOf(
          `({ inc, addToSet }) => ({ viewNum: inc(1), tags: addToSet("hot") })`,
          `json_set(json_set(_doc, '$.viewNum', ... + ?), '$.tags', ...)`,
        ),
      },
    ];

    const sqlNotes = [
      l.trans({
        en: (
          <>
            <strong>Simplified, in the SQLite dialect.</strong> Postgres uses the matching <code>jsonb</code> functions.
          </>
        ),
        ko: (
          <>
            <strong>개념만 보이도록 줄인 SQLite 기준 SQL입니다.</strong> Postgres는 같은 일을 하는 <code>jsonb</code>{" "}
            함수를 씁니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Every operator reads the document as it was before the update,</strong> so all changes in one call
            see the same original values.
          </>
        ),
        ko: (
          <>
            <strong>모든 연산자는 변경 전 문서를 읽습니다.</strong> 그래서 한 호출 안의 변경은 모두 같은 원래 값을
            봅니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>
              A path into a <code>Map</code> takes any key
            </strong>{" "}
            when the <code>Map</code> holds single values, dots included. In one of objects, change a key that has a dot
            through the document and <code>save()</code>.
          </>
        ),
        ko: (
          <>
            <strong>
              단일 값을 담는 <code>Map</code>의 경로에는 점이 든 key까지 어떤 key든 쓸 수 있습니다.
            </strong>{" "}
            객체를 담는 <code>Map</code>에서 점이 든 key는 문서에서 바꾸고 <code>save()</code>합니다.
          </>
        ),
      }),
    ];

    const tipNotes = [
      l.trans({
        en: (
          <>
            <strong>Query writes for counters and bulk state changes,</strong> on a model with no removal side effect.
            Take a document path whenever hooks, a cascade or domain logic must run.
          </>
        ),
        ko: (
          <>
            <strong>카운터와 대량 상태 변경에는 쿼리 쓰기를 씁니다.</strong> 단, 삭제 부수효과가 없는 model에서만입니다.
            훅, cascade, 도메인 로직이 돌아야 한다면 문서 경로를 쓰세요.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Put atomic writes on the model class</strong> in <code>{"<model>.document.ts"}</code>, and return{" "}
            <code>!!modifiedCount</code> so the service gets a plain yes or no.
          </>
        ),
        ko: (
          <>
            <strong>원자적 쓰기는 model 클래스에 둡니다.</strong> <code>{"<model>.document.ts"}</code>에 쓰고{" "}
            <code>!!modifiedCount</code>를 돌려주면 service는 성공 여부만 받습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>Use the builder form</strong> instead of importing update helpers at module scope.
          </>
        ),
        ko: (
          <>
            <strong>builder 형태를 쓰세요.</strong> update 헬퍼를 module scope에서 import하지 않습니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>
              <code>q.search()</code> cannot filter a write.
            </strong>{" "}
            A query write whose filter searches throws; find the ids first, then write by id.
          </>
        ),
        ko: (
          <>
            <strong>
              <code>q.search()</code>는 쓰기의 필터에 쓸 수 없습니다.
            </strong>{" "}
            검색이 들어간 필터로 쓰면 에러가 나므로, id를 먼저 찾은 뒤 id로 씁니다.
          </>
        ),
      }),
      l.trans({
        en: (
          <>
            <strong>
              <code>bulkWrite</code> runs its operations one by one,
            </strong>{" "}
            each as its own statement, and adds up the counts. Name each row by <code>id</code>: on Postgres, two calls
            that share rows then wait for each other. With another filter, such as a <code>sku</code>, give the
            operations in the same order everywhere, or Postgres can undo one call with 503{" "}
            <code>databaseConflict</code>.
          </>
        ),
        ko: (
          <>
            <strong>
              <code>bulkWrite</code>는 작업을 하나씩 실행합니다.
            </strong>{" "}
            작업마다 SQL 문이 따로 실행되고, 결과의 개수는 합산됩니다. 행은 <code>id</code>로 지정합니다. 그러면
            Postgres에서 같은 행을 쓰는 두 호출이 서로 순서를 기다립니다. <code>sku</code> 같은 다른 필터로 쓸 때는
            어디서나 같은 순서로 작업을 넘깁니다. 순서가 다르면 Postgres가 한쪽을 503 <code>databaseConflict</code>로
            되돌릴 수 있습니다.
          </>
        ),
      }),
    ];

    const resultRows = [
      {
        key: "acknowledged",
        type: "boolean",
        desc: l.trans({ en: "`true` once the statement ran.", ko: "SQL 문이 실행되면 `true`입니다." }),
      },
      {
        key: "matchedCount",
        type: "number",
        desc: l.trans({
          en: "Rows the filter matched. 0 when an upsert inserted instead.",
          ko: "필터에 맞은 행 수입니다. upsert로 새로 넣었다면 0입니다.",
        }),
      },
      {
        key: "modifiedCount",
        type: "number",
        desc: l.trans({
          en: "Rows the write changed, counting an upsert's insert.",
          ko: "쓰기가 바꾼 행 수입니다. upsert로 넣은 행도 셉니다.",
        }),
      },
      {
        key: "upsertedId",
        type: "string | null",
        tags: ["optional"],
        desc: l.trans({
          en: "The new row's id when an upsert inserted; otherwise `null` or absent.",
          ko: "upsert로 새 행을 넣었을 때의 id입니다. 아니면 `null`이거나 없습니다.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="overview" title={l.trans({ en: "Mutating Data", ko: "데이터 변경" })}>
          <Docs.Title>{l.trans({ en: "Mutating Data", ko: "데이터 변경" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "You need to bump a view counter, archive a batch of rows, or edit the one record a user opened. There are two ways to write, and the choice decides whether your hooks run.",
                ko: "조회수를 하나 올리거나, 여러 행을 한꺼번에 보관 처리하거나, 사용자가 연 레코드 하나를 고쳐야 할 때가 있습니다. 쓰는 길은 두 가지이고, 어느 쪽을 고르느냐에 따라 훅이 실행되는지가 갈립니다.",
              })}
            </div>
            <div className={cardGridRecipe({ cols: "mdTwo" }, "my-4")}>
              {pathCards.map(({ title, desc, code }) => (
                <div key={title} className={panelRecipe({ radius: "lg", padding: "sm" }, "min-w-0")}>
                  <div className="mb-1 font-semibold text-primary">{title}</div>
                  <div className="text-sm text-foreground/70">{desc}</div>
                  <code className="mt-2 block overflow-x-auto rounded-md bg-muted/60 px-2.5 py-1.5 font-mono text-xs whitespace-nowrap">
                    {code}
                  </code>
                </div>
              ))}
            </div>
            <Docs.SubSubTitle>{l.trans({ en: "Which one runs what", ko: "무엇이 실행되는가" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: "If a hook or a cascade must run for each document, take a document path. The table uses three words:",
                ko: "문서마다 훅이나 cascade가 돌아야 한다면 문서 경로를 씁니다. 아래 표에는 세 가지 말이 나옵니다:",
              })}
            </div>
            <Docs.IntroTable type={l.trans({ en: "Term", ko: "용어" })} items={hookTermRows} />
            <Docs.Matrix
              type={l.trans({ en: "Method", ko: "메서드" })}
              columns={hookColumns}
              groups={pathGroups}
              markLabel={l.trans({ en: "Runs", ko: "실행됨" })}
              emptyLabel={l.trans({ en: "Does not run", ko: "실행되지 않음" })}
            />
            <Docs.Alert type="warning">
              <div className="font-bold">
                {l.trans({
                  en: "A query write fires no hooks, and therefore no cascade.",
                  ko: "쿼리 쓰기는 훅을 실행하지 않고, 따라서 cascade도 일어나지 않습니다.",
                })}
              </div>
              <ul className="mt-2 list-disc space-y-2 pl-5">
                {queryWriteNotes.map((note, idx) => (
                  <li key={idx}>{note}</li>
                ))}
              </ul>
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="styles" title={l.trans({ en: "Two Write Styles", ko: "두 가지 작성법" })}>
          <Docs.Title>{l.trans({ en: "Two Write Styles", ko: "두 가지 작성법" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Every query write takes a filter first, then the change. Write the change as a plain object or as a builder function:",
                ko: "쿼리 쓰기는 모두 필터를 먼저 받고, 그다음에 바꿀 내용을 받습니다. 바꿀 내용은 객체나 builder 함수로 씁니다:",
              })}
            </div>
            <Docs.Table
              columns={[
                { key: "form", label: l.trans({ en: "Form", ko: "형태" }) },
                { key: "when", label: l.trans({ en: "When", ko: "언제" }) },
                { key: "example", label: l.trans({ en: "Example", ko: "예" }), code: true },
              ]}
              rows={formRows}
            />
            <div>
              {l.trans({
                en: "In a model class, the two look like this:",
                ko: "model 클래스 안에서는 이렇게 씁니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/post/post.document.ts"
            code={`export class PostModel extends into(Post, PostFilter, cnst.post, () => ({})) {
  async publish(postId: string) {
    const { modifiedCount } = await this.Post.updateOne(
      { id: postId },
      { status: "published", pinned: true },
    );
    return !!modifiedCount;
  }
  async markHot(postId: string) {
    const { modifiedCount } = await this.Post.updateOne(
      { id: postId },
      ({ inc, addToSet }) => ({ viewNum: inc(1), tags: addToSet("hot") }),
    );
    return !!modifiedCount;
  }
}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              {styleNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>The builder runs synchronously.</strong> Compute awaited values, such as a password hash,
                    before the call and reference them inside the builder.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>builder는 동기로 실행됩니다.</strong> 비밀번호 해시처럼 await가 필요한 값은 호출 전에 계산해
                    두고, builder 안에서는 그 값을 참조만 합니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="counters" title={l.trans({ en: "Counters And Sets", ko: "카운터와 집합" })}>
          <Docs.Title>{l.trans({ en: "Counters And Sets", ko: "카운터와 집합" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Numeric and array operators run inside the database. Two requests that bump the same counter at once both count, and neither overwrites the other:",
                ko: "숫자와 배열 연산자는 데이터베이스 안에서 실행됩니다. 같은 카운터를 동시에 올리는 두 요청도 둘 다 반영되고, 서로의 변경을 덮어쓰지 않습니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/post/post.document.ts"
            code={`export class PostModel extends into(Post, PostFilter, cnst.post, () => ({})) {
  async addViewToPublished() {
    const { modifiedCount } = await this.Post.updateMany(
      { status: "published" },
      ({ inc }) => ({ viewNum: inc(1) }),
    );
    return modifiedCount;
  }
  async addTag(postId: string, tag: string) {
    const { modifiedCount } = await this.Post.updateOne(
      { id: postId },
      ({ addToSet }) => ({ tags: addToSet(tag) }),
    );
    return !!modifiedCount;
  }
  async subTag(postId: string, tag: string) {
    const { modifiedCount } = await this.Post.updateOne(
      { id: postId },
      ({ pull }) => ({ tags: pull(tag) }),
    );
    return !!modifiedCount;
  }
}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              {counterNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
            <Docs.Alert type="warning">
              {l.trans({
                en: (
                  <span>
                    <strong>Keep sets to plain values.</strong> <code>addToSet</code> and <code>pull</code> compare
                    elements by value: reliable for ids, strings and numbers, not for objects.
                  </span>
                ),
                ko: (
                  <span>
                    <strong>집합에는 단순 값만 담으세요.</strong> <code>addToSet</code>과 <code>pull</code>은 요소를
                    값으로 비교하므로 id, 문자열, 숫자에서는 믿을 수 있지만 객체에서는 그렇지 않습니다.
                  </span>
                ),
              })}
            </Docs.Alert>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="several-rows" title={l.trans({ en: "A Rule Over Several Rows", ko: "여러 행에 걸친 규칙" })}>
          <Docs.Title>{l.trans({ en: "A Rule Over Several Rows", ko: "여러 행에 걸친 규칙" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "No two bookings of a room may overlap, and a class holds ten people. To look first and then create is not enough: two requests can both look before either creates. Take the row that the rule is about, then look, then create:",
                ko: "한 방의 예약은 겹칠 수 없고, 수업에는 열 명까지만 들어갑니다. 먼저 확인하고 만드는 것만으로는 부족합니다. 두 요청이 모두 확인을 마친 뒤에 만들 수 있기 때문입니다. 규칙의 기준이 되는 행을 먼저 잡고, 확인한 다음 만드세요:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/booking/booking.document.ts"
            code={`export class BookingFilter extends from(cnst.Booking, (filter) => ({
  query: {
    overlapping: filter()
      .arg("roomId", ID)
      .arg("from", Date)
      .arg("to", Date)
      .query((roomId, from, to, q) => ({
        room: roomId,
        startAt: q.lt(to),
        endAt: q.gt(from),
      })),
  },
  sort: {},
})) {}`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/booking/booking.service.ts"
            code={`async book(roomId: string, startAt: Dayjs, endAt: Dayjs) {
  return await this.transaction(async () => {
    const room = await this.roomService.changeRoom(roomId, (room) => room);
    const isTaken = await this.existsOverlapping(room.id, startAt, endAt);
    if (isTaken) throw new Err("booking.error.taken");
    return await this.createBooking({ room: room.id, startAt, endAt });
  });
}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              {severalRowNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="like" title={l.trans({ en: "A Like And Its Count", ko: "좋아요와 그 수" })}>
          <Docs.Title>{l.trans({ en: "A Like And Its Count", ko: "좋아요와 그 수" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    A row for each person and post says who likes it, and a number on the post says how many. One
                    transaction changes both:
                  </span>
                ),
                ko: (
                  <span>
                    누가 좋아하는지는 사람과 글마다 한 행이, 몇 명인지는 글의 숫자가 말해 줍니다. 둘은 한 트랜잭션에서
                    바꿉니다:
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/post/post.service.ts"
            code={`async like(postId: string, userId: string, isOn: boolean) {
  return await this.transaction(async () => {
    const post = await this.changePost(postId, (post) => post);
    const like = await this.likeService.findOf(userId, postId);
    if (!!like === isOn) return post;
    if (like) await this.likeService.removeLike(like.id);
    else await this.likeService.createLike({ user: userId, post: postId });
    return await this.changePost(postId, (post) => post.set({ likeNum: post.likeNum + (isOn ? 1 : -1) }));
  });
}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        Send <code>isOn</code>, never “the other way round”.
                      </strong>{" "}
                      A call that arrives twice then changes nothing, and two tabs agree.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        “반대로 바꿔 줘”가 아니라 <code>isOn</code>을 보냅니다.
                      </strong>{" "}
                      그러면 호출이 두 번 도착해도 달라지는 것이 없고, 두 탭의 화면도 같아집니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>A second press comes before the first answer.</strong> A button that sends{" "}
                      <code>!post.isLiked</code> then sends the same again. Keep what was asked for in the store, draw
                      it until the answer is there, and send the presses one after another.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>두 번째 누름은 첫 응답보다 먼저 옵니다.</strong> 이때 <code>!post.isLiked</code>를 보내는
                      버튼은 같은 값을 또 보냅니다. 요청한 값을 스토어에 두고 응답이 올 때까지 그 값을 그리며, 누른
                      순서대로 하나씩 보내세요.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Open lists follow.</strong> <code>change&lt;Model&gt;</code> reaches a live list, and each
                      like of one post waits for the one before: 300 at once took 1 second on SQLite and 3 on Postgres.
                      A number nobody watches, such as views, takes one <code>inc()</code> instead.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>열려 있는 목록에도 반영됩니다.</strong> <code>change&lt;Model&gt;</code>은 라이브 목록에
                      닿고, 같은 글의 좋아요는 앞의 것이 끝나기를 기다립니다. 300개가 한꺼번에 왔을 때 SQLite는 1초,
                      Postgres는 3초 걸렸습니다. 조회수처럼 아무도 지켜보지 않는 숫자는 <code>inc()</code> 하나로
                      충분합니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        “Do I like it?” is a <code>resolveField</code>
                      </strong>{" "}
                      with <code>.with(Self, {"{ nullable: true }"})</code> and a loader, so a page of 20 posts reads
                      the likes once.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        “내가 눌렀나?”는 <code>resolveField</code>입니다.
                      </strong>{" "}
                      <code>.with(Self, {"{ nullable: true }"})</code>와 loader를 쓰면 글 20개짜리 페이지도 좋아요를 한
                      번만 읽습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="numbers" title={l.trans({ en: "Numbers Without Gaps", ko: "빠짐없이 이어지는 번호" })}>
          <Docs.Title>{l.trans({ en: "Numbers Without Gaps", ko: "빠짐없이 이어지는 번호" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Invoices often have to be numbered 1, 2, 3, with none missing and none twice. Keep the last number in a row of its own, and raise it in the transaction that creates the invoice:",
                ko: "청구서 번호는 빠지거나 겹치지 않고 1, 2, 3으로 이어져야 할 때가 많습니다. 마지막 번호를 행 하나에 따로 두고, 청구서를 만드는 트랜잭션 안에서 올리세요:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/numberSeries/numberSeries.document.ts"
            code={`export class NumberSeriesModel extends into(NumberSeries, NumberSeriesFilter, cnst.numberSeries, () => ({})) {
  async next(series: string) {
    await this.NumberSeries.updateOne({ series }, ({ inc }) => ({ last: inc(1) }), { upsert: true });
    return (await this.NumberSeries.pickOne({ series })).last;
  }
  static override _onSchema(schema: SchemaOf<NumberSeriesModel, NumberSeries>) {
    schema.index({ series: 1 }, { unique: true });
  }
}`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/invoice/invoice.service.ts"
            code={`async issue(orderId: string, total: number) {
  return await this.transaction(async () => {
    const number = await this.numberSeriesService.next("2027");
    return await this.createInvoice({ order: orderId, number, total });
  });
}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              {numberNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="batches" title={l.trans({ en: "Very Many Rows", ko: "아주 많은 행" })}>
          <Docs.Title>{l.trans({ en: "Very Many Rows", ko: "아주 많은 행" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "On SQLite a statement runs on the server's only thread, so changing a hundred thousand rows at once keeps every request waiting for seconds. With `{ batches: true }` the write goes up to 1,000 rows at a time and lets other requests in between:",
                ko: "SQLite의 SQL 문은 서버의 하나뿐인 스레드에서 실행됩니다. 십만 행을 한 번에 고치면 모든 요청이 몇 초씩 기다립니다. `{ batches: true }`를 넘기면 1,000행 이하로 나눠 쓰고, 그 사이에 다른 요청을 처리합니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/post/post.document.ts"
            code={`export class PostModel extends into(Post, PostFilter, cnst.post, () => ({})) {
  async archiveDrafts() {
    const { modifiedCount } = await this.Post.updateMany(
      { status: "draft" },
      { status: "archived" },
      { batches: true },
    );
    return modifiedCount;
  }
}`}
          />
          <Docs.Description>
            <ul className={bulletList}>
              {batchNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="upsert" title={l.trans({ en: "Upsert", ko: "Upsert" })}>
          <Docs.Title>{l.trans({ en: "Upsert", ko: "Upsert" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    An upsert changes the match, or inserts a new row when nothing matches. Pass{" "}
                    <code>{"{ upsert: true }"}</code> as the third argument:
                  </span>
                ),
                ko: (
                  <span>
                    upsert는 맞는 행을 고치고, 맞는 행이 없으면 새 행을 넣습니다. 세 번째 인자로{" "}
                    <code>{"{ upsert: true }"}</code>를 넘깁니다:
                  </span>
                ),
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/stat/stat.document.ts"
            code={`export class StatModel extends into(Stat, StatFilter, cnst.stat, () => ({})) {
  async addDailyVisit() {
    const { modifiedCount } = await this.Stat.updateOne(
      { key: "daily-visits" },
      ({ inc, setOnInsert }) => ({
        total: inc(1),
        status: setOnInsert("active"),
      }),
      { upsert: true },
    );
    return !!modifiedCount;
  }
}`}
          />
          <Docs.Description>
            <div>
              {l.trans({
                en: "When nothing matches, each part of the call ends up here:",
                ko: "맞는 행이 없으면 호출의 각 부분은 이렇게 쓰입니다:",
              })}
            </div>
            <Docs.Table
              columns={[
                { key: "part", label: l.trans({ en: "Part of the call", ko: "호출의 부분" }), code: true },
                { key: "result", label: l.trans({ en: "In the new row", ko: "새 행에서는" }) },
              ]}
              rows={upsertRows}
            />
            <ul className={bulletList}>
              {upsertNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="sql" title={l.trans({ en: "How It Becomes SQL", ko: "SQL로 바뀌는 방식" })}>
          <Docs.Title>{l.trans({ en: "How It Becomes SQL", ko: "SQL로 바뀌는 방식" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: (
                  <span>
                    Every operator folds into one nested JSON expression on the <code>_doc</code> column, and{" "}
                    <code>updatedAt</code> is stamped on every write. The database applies the whole update as one
                    statement.
                  </span>
                ),
                ko: (
                  <span>
                    모든 연산자는 <code>_doc</code> 컬럼 위의 JSON 표현식 하나로 겹쳐지고, 쓸 때마다{" "}
                    <code>updatedAt</code>이 갱신됩니다. 데이터베이스는 이 변경 전체를 SQL 문 하나로 적용합니다.
                  </span>
                ),
              })}
            </div>
            <Docs.IntroTable
              type={l.trans({ en: "Operator", ko: "연산자" })}
              descLabel={l.trans({ en: "What it does · SQL", ko: "하는 일 · SQL" })}
              items={operatorRows}
            />
            <ul className={bulletList}>
              {sqlNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="tips" title={l.trans({ en: "Tips And Pitfalls", ko: "팁과 주의할 점" })}>
          <Docs.Title>{l.trans({ en: "Tips And Pitfalls", ko: "팁과 주의할 점" })}</Docs.Title>
          <Docs.Description>
            <ul className={bulletList}>
              {tipNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
            <Docs.SubSubTitle>{l.trans({ en: "What a write returns", ko: "쓰기가 돌려주는 값" })}</Docs.SubSubTitle>
            <div>
              {l.trans({
                en: (
                  <span>
                    Every query write resolves to the same result. Check <code>modifiedCount</code> when the write must
                    have hit a row:
                  </span>
                ),
                ko: (
                  <span>
                    쿼리 쓰기는 모두 같은 모양의 결과를 돌려줍니다. 쓰기가 반드시 어떤 행에 닿아야 한다면{" "}
                    <code>modifiedCount</code>를 확인하세요:
                  </span>
                ),
              })}
            </div>
            <Docs.OptionTable items={resultRows} />
            <Docs.SubSubTitle>{l.trans({ en: "Read next", ko: "이어서 읽기" })}</Docs.SubSubTitle>
            <Docs.LinkGrid
              items={[
                {
                  href: "/cheatsheet/performance/query",
                  title: l.trans({ en: "Querying", ko: "쿼리" }),
                  desc: l.trans({
                    en: (
                      <span>
                        The filters and <code>q</code> conditions a write matches with.
                      </span>
                    ),
                    ko: (
                      <span>
                        쓰기가 행을 고를 때 쓰는 필터와 <code>q</code> 조건입니다.
                      </span>
                    ),
                  }),
                },
                {
                  href: "/conventions/module/document#schema-hooks",
                  title: l.trans({ en: "Schema Hooks", ko: "스키마 훅" }),
                  desc: l.trans({
                    en: (
                      <span>
                        <code>schema.pre</code> and <code>schema.post</code> in <code>_onSchema</code>.
                      </span>
                    ),
                    ko: (
                      <span>
                        <code>_onSchema</code> 안의 <code>schema.pre</code>와 <code>schema.post</code>입니다.
                      </span>
                    ),
                  }),
                },
                {
                  href: "/conventions/module/service#lifecycle-hooks",
                  title: l.trans({ en: "Service Hooks", ko: "서비스 훅" }),
                  desc: l.trans({
                    en: (
                      <span>
                        <code>_preUpdate</code>, <code>_postRemove</code> and the rest.
                      </span>
                    ),
                    ko: (
                      <span>
                        <code>_preUpdate</code>, <code>_postRemove</code> 등입니다.
                      </span>
                    ),
                  }),
                },
                {
                  href: "/conventions/module/constant#cascade-fields",
                  title: l.trans({ en: "Cascade Remove", ko: "cascade 삭제" }),
                  desc: l.trans({
                    en: (
                      <span>
                        What <code>{"remove<Model>"}</code> takes along with it.
                      </span>
                    ),
                    ko: (
                      <span>
                        <code>{"remove<Model>"}</code>이 함께 지우는 것입니다.
                      </span>
                    ),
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
