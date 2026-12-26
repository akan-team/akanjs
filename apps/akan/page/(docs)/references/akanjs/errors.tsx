import { usePage } from "@apps/akan/client";
import { type ErrorCodeGroup, errorCodes } from "@apps/akan/common";
import { Code, Divider, Docs, DocsToc } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";
import { Link } from "akanjs/ui";

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "에러 코드 | Akan.js" : "Error Codes | Akan.js";
    const description =
      lang === "ko"
        ? "프레임워크가 답하는 모든 에러 코드와 상태 코드, 그리고 호출자가 할 일."
        : "Every error code the framework answers with, its status, and what the caller does.";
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
    const { l, lang } = usePage();

    const bulletList = "my-4 list-disc space-y-2 pl-5";

    const statusesOf = (code: string) => {
      const statuses = errorCodes.groups.filter((group) => group.codes.includes(code)).map((group) => group.statusCode);
      const answered = statuses.filter((status) => status !== 500);
      return [...new Set(answered.length ? answered : statuses)].join(" / ");
    };
    const codeOfStatus = (status: string) =>
      errorCodes.statuses.find((entry) => String(entry.statusCode) === status)?.code ?? `http${status}`;

    const statusNotes = [
      {
        name: "400",
        desc: l.trans({
          en: "The request is refused as sent. Fix the argument or the body; sending it again changes nothing.",
          ko: "보낸 요청 그대로는 받지 않습니다. 인자나 body를 고칩니다. 그대로 다시 보내도 결과는 같습니다.",
        }),
      },
      {
        name: "401",
        desc: l.trans({
          en: "No caller is signed in, or the session ended. Sign in again, then repeat the call.",
          ko: "로그인한 호출자가 없거나 세션이 끝났습니다. 다시 로그인한 뒤 호출을 반복합니다.",
        }),
      },
      {
        name: "403",
        desc: l.trans({
          en: "The signed-in caller may not do this. Use an account that may, rather than retrying.",
          ko: "로그인한 호출자에게 이 작업의 권한이 없습니다. 재시도하지 말고 권한이 있는 계정을 씁니다.",
        }),
      },
      {
        name: "404",
        desc: l.trans({
          en: "No endpoint at that path, or no record with that id. Check the path and the id.",
          ko: "그 경로에 endpoint가 없거나 그 id의 레코드가 없습니다. 경로와 id를 확인합니다.",
        }),
      },
      {
        name: "409",
        desc: l.trans({
          en: "The request collides with the current state. Read the state again before repeating it.",
          ko: "요청이 현재 상태와 충돌합니다. 상태를 다시 읽은 뒤에 반복합니다.",
        }),
      },
      {
        name: "413",
        desc: l.trans({
          en: "The body is over the server's limit. Send less, or raise the limit on the server.",
          ko: "body가 서버 한도를 넘었습니다. 더 적게 보내거나 서버의 한도를 올립니다.",
        }),
      },
      {
        name: "415",
        desc: l.trans({
          en: "The endpoint does not take this content type. Send the body in a type it declares.",
          ko: "endpoint가 이 content type을 받지 않습니다. 선언된 타입으로 body를 보냅니다.",
        }),
      },
      {
        name: "429",
        desc: l.trans({
          en: "Too many calls in the window. Wait for the time in `Retry-After`, then repeat.",
          ko: "정해진 시간 안의 호출이 너무 많습니다. `Retry-After`가 알려 주는 시간만큼 기다린 뒤 반복합니다.",
        }),
      },
      {
        name: "500",
        desc: l.trans({
          en: "A fault on the server, not in the request. The cause is in the server log, under the answer's `traceId`.",
          ko: "요청이 아니라 서버의 문제입니다. 원인은 서버 로그에서 응답의 `traceId`로 찾습니다.",
        }),
      },
      {
        name: "502",
        desc: l.trans({
          en: "A server this one called failed or answered badly. Retry later; the request itself is fine.",
          ko: "이 서버가 호출한 다른 서버가 실패했거나 잘못 답했습니다. 요청에는 문제가 없으니 나중에 재시도합니다.",
        }),
      },
      {
        name: "503",
        desc: l.trans({
          en: "The server or its database is away. Retry after `Retry-After`; without it a mutation may be half done.",
          ko: "서버나 데이터베이스가 잠시 없습니다. `Retry-After` 뒤에 재시도하고, 없으면 쓰기가 일부 남았을 수 있습니다.",
        }),
      },
      {
        name: "504",
        desc: l.trans({
          en: "The work took longer than its deadline. Retry later, or ask for less in one call.",
          ko: "작업이 제한 시간보다 오래 걸렸습니다. 나중에 재시도하거나 한 번에 요청하는 양을 줄입니다.",
        }),
      },
    ];

    const callerNotes = [
      {
        name: ["routeNotFound"],
        desc: l.trans({
          en: "No endpoint at the API path, or a websocket message naming a route this server does not have.",
          ko: "API 경로에 endpoint가 없거나, websocket 메시지가 이 서버에 없는 route를 가리켰습니다.",
        }),
        does: l.trans({
          en: "Check the path and its prefix. A client built for another server version reloads.",
          ko: "경로와 prefix를 확인합니다. 다른 서버 버전에 맞춰 빌드된 클라이언트라면 새로고침합니다.",
        }),
      },
      {
        name: ["moduleNotMounted"],
        desc: l.trans({
          en: "The endpoint's module is not mounted on this server. Answered only where error detail is on, as under `akan start`.",
          ko: "endpoint의 module이 이 서버에 mount되지 않았습니다. `akan start`처럼 에러 상세가 켜진 곳에서만 응답합니다.",
        }),
        does: l.trans({
          en: "Read the message: it names the module and why. A signal test passes `enableModules` to `configureSignalTest`.",
          ko: "메시지에 module 이름과 이유가 있습니다. signal 테스트라면 `configureSignalTest`에 `enableModules`를 넘깁니다.",
        }),
      },
      {
        name: ["invalidMessage"],
        desc: l.trans({
          en: "A websocket frame that is not JSON, is not an object, has no `key`, or whose `data` is not an array.",
          ko: "websocket frame이 JSON이 아니거나, 객체가 아니거나, `key`가 없거나, `data`가 배열이 아닙니다.",
        }),
        does: l.trans({
          en: "Send through the generated client, which builds the frame, rather than writing one by hand.",
          ko: "frame을 직접 만들지 말고, frame을 만들어 주는 generated client로 보냅니다.",
        }),
      },
      {
        name: ["payloadTooLarge"],
        desc: l.trans({
          en: "A request body over the server's limit: 16 MiB by default, 128 MiB for an upload.",
          ko: "요청 body가 서버 한도를 넘었습니다. 기본 16 MiB, 업로드는 128 MiB입니다.",
        }),
        does: l.trans({
          en: "Send less, or set `AKAN_MAX_REQUEST_BODY` or `AKAN_MAX_UPLOAD_BODY` on the server.",
          ko: "더 적게 보내거나, 서버에 `AKAN_MAX_REQUEST_BODY` 또는 `AKAN_MAX_UPLOAD_BODY`를 설정합니다.",
        }),
      },
      {
        name: ["requiredArgument"],
        desc: l.trans({
          en: "The client was called without an argument the endpoint requires, so nothing was sent.",
          ko: "endpoint가 필수로 받는 인자 없이 client를 호출해서, 요청이 나가지 않았습니다.",
        }),
        does: l.trans({
          en: "Pass the argument the message names.",
          ko: "메시지가 알려 주는 인자를 넘깁니다.",
        }),
      },
      {
        name: ["documentNotFound"],
        desc: l.trans({
          en: "A read by id, or a query that must find one, found no record. Its `error` is `base.error.documentNotFound`.",
          ko: "id로 읽었거나 반드시 하나를 찾아야 하는 query가 레코드를 찾지 못했습니다. `error`는 `base.error.documentNotFound`입니다.",
        }),
        does: l.trans({
          en: "Check the id, and treat the record as gone.",
          ko: "id를 확인하고, 그 레코드는 없는 것으로 처리합니다.",
        }),
      },
      {
        name: ["duplicateKey"],
        desc: l.trans({
          en: "A write repeats a value a `unique` index allows once. `data.field` names the field.",
          ko: "`unique` 인덱스가 하나만 허용하는 값을 다시 쓰려 했습니다. `data.field`가 그 필드입니다.",
        }),
        does: l.trans({
          en: "Ask for another value. Its `error` is `base.error.duplicate`, which already names the field.",
          ko: "다른 값을 받습니다. `error`는 `base.error.duplicate`이고, 문구에 필드 이름이 들어 있습니다.",
        }),
      },
      {
        name: ["valueTooLong"],
        desc: l.trans({
          en: "An indexed text is longer than Postgres takes, about 870 letters. `data.field` names the field.",
          ko: "인덱스에 든 글이 Postgres가 받는 길이(약 870자)를 넘었습니다. `data.field`가 그 필드입니다.",
        }),
        does: l.trans({
          en: "Ask for a shorter text, and give the field a `maxlength`. SQLite never refuses one.",
          ko: "더 짧은 글을 받고, 필드에 `maxlength`를 정합니다. SQLite는 거부하지 않습니다.",
        }),
      },
      {
        name: ["invalidFilter"],
        desc: l.trans({
          en: "A list query whose filter argument is missing, has the wrong shape or too many items, or names no filter.",
          ko: "목록 query의 filter 인자가 없거나, 모양이 다르거나, 항목이 너무 많거나, 없는 filter를 가리켰습니다.",
        }),
        does: l.trans({
          en: "Send the arguments the filter declares.",
          ko: "filter가 선언한 인자대로 보냅니다.",
        }),
      },
      {
        name: ["unstorableValue"],
        desc: l.trans({
          en: "A value to store holds a string with U+0000 (NUL), which no database mode stores.",
          ko: "저장할 값에 U+0000(NUL)이 든 문자열이 있습니다. 어떤 database mode도 이 값을 저장하지 않습니다.",
        }),
        does: l.trans({
          en: "Remove the NUL character from the text before sending it.",
          ko: "보내기 전에 텍스트에서 NUL 문자를 지웁니다.",
        }),
      },
      {
        name: ["liveRoomLimit"],
        desc: l.trans({
          en: "A live list asked for more live rooms than the server follows. `data` holds the `limit` and what it is counted `per`.",
          ko: "live 목록이 서버가 따라가는 live room 수를 넘겨 요청했습니다. `data`에 `limit`과 세는 단위 `per`가 있습니다.",
        }),
        does: l.trans({
          en: "A new list is not live: reload, or open fewer live lists. One that was live before a reconnect is asked for again.",
          ko: "새 목록은 실시간으로 갱신되지 않습니다. 새로고침하거나 live 목록을 덜 엽니다. 재연결 전에 실시간이던 목록은 다시 요청합니다.",
        }),
      },
      {
        name: ["livePaused"],
        desc: l.trans({
          en: "A subscription to a live slice while an argument named in `.live({ pauseOn })` carries a value.",
          ko: "`.live({ pauseOn })`에 적힌 인자에 값이 있는 동안 live slice를 구독하려 했습니다.",
        }),
        does: l.trans({
          en: "Nothing: the list updates by refetching instead of subscribing.",
          ko: "할 일이 없습니다. 목록은 구독 대신 다시 불러오는 방식으로 갱신됩니다.",
        }),
      },
      {
        name: ["authRequired"],
        desc: l.trans({
          en: "An MCP request for something guarded arrived with no `Authorization` header.",
          ko: "guard가 걸린 대상을 향한 MCP 요청이 `Authorization` 헤더 없이 왔습니다.",
        }),
        does: l.trans({
          en: "Finish the OAuth sign-in the answer points to, then repeat the request with the token.",
          ko: "응답이 안내하는 OAuth 로그인을 마친 뒤, 토큰과 함께 요청을 반복합니다.",
        }),
      },
      {
        name: ["invalidArgument"],
        desc: l.trans({
          en: "An MCP tool call with an argument the tool does not declare, or a value its schema refuses.",
          ko: "MCP tool 호출에 tool이 선언하지 않은 인자가 있거나, schema가 받지 않는 값이 있습니다.",
        }),
        does: l.trans({
          en: "Read the tool's input schema and call again with matching arguments.",
          ko: "tool의 input schema를 읽고 맞는 인자로 다시 호출합니다.",
        }),
      },
      {
        name: ["remoteUnauthorized"],
        desc: l.trans({
          en: "A remote MCP server the agent called asks for a sign-in.",
          ko: "agent가 호출한 원격 MCP 서버가 로그인을 요구합니다.",
        }),
        does: l.trans({
          en: "Sign in to the remote server, then repeat the turn.",
          ko: "원격 서버에 로그인한 뒤 턴을 반복합니다.",
        }),
      },
      {
        name: ["remoteUrlRejected", "remoteOAuth", "remoteProtocol", "remoteTooLarge", "remoteUnavailable"],
        desc: l.trans({
          en: "A remote MCP server was refused by URL, failed OAuth setup, refused the request, answered too much, or did not answer.",
          ko: "원격 MCP 서버가 URL 단계에서 거부됐거나, OAuth 설정에 실패했거나, 요청을 거부했거나, 응답이 너무 크거나, 응답하지 않았습니다.",
        }),
        does: l.trans({
          en: "Use an `https` URL with no credentials in it; for the rest, retry later or ask the remote's owner.",
          ko: "자격 증명이 없는 `https` URL을 씁니다. 나머지는 나중에 재시도하거나 원격 서버 운영자에게 문의합니다.",
        }),
      },
      {
        name: ["invalidInsightQuery", "insightTimeout"],
        desc: l.trans({
          en: "An insight query the database refuses, or one stopped at its time limit. It runs beside the server on both databases.",
          ko: "database가 insight query를 거부했거나, 제한 시간에 멈췄습니다. 두 database 모두 server 옆에서 실행합니다.",
        }),
        does: l.trans({
          en: "Send one statement without `;`, and narrow a query that times out.",
          ko: "`;` 없이 문장 하나만 보내고, 시간이 초과되는 query는 범위를 좁힙니다.",
        }),
      },
      {
        name: ["invalidStorageKey"],
        desc: l.trans({
          en: "A storage path that points outside the storage root.",
          ko: "storage 경로가 storage root 밖을 가리킵니다.",
        }),
        does: l.trans({
          en: "Pass a key inside the root, with no `..` segment.",
          ko: "`..` 없이 root 안쪽의 key를 넘깁니다.",
        }),
      },
    ];

    const callerColumns = [
      { key: "code", label: l.trans({ en: "Code", ko: "코드" }), code: true },
      { key: "status", label: l.trans({ en: "Status", ko: "상태" }), code: true },
      { key: "when", label: l.trans({ en: "Answered when", ko: "응답하는 경우" }) },
      { key: "does", label: l.trans({ en: "What the caller does", ko: "호출자가 할 일" }) },
    ];
    const statusColumns = [
      { key: "status", label: l.trans({ en: "Status", ko: "상태" }), code: true },
      { key: "code", label: l.trans({ en: "Code", ko: "코드" }), code: true },
      { key: "does", label: l.trans({ en: "What the caller does", ko: "호출자가 할 일" }) },
    ];
    const allColumns = [
      { key: "error", label: l.trans({ en: "Error", ko: "에러" }), code: true },
      { key: "status", label: l.trans({ en: "Status", ko: "상태" }), code: true },
      { key: "answer", label: l.trans({ en: "Answer", ko: "응답" }) },
      { key: "codes", label: l.trans({ en: "Codes", ko: "코드" }), code: true },
    ];

    const setWhenThrown = l.trans({ en: "set when thrown", ko: "던질 때 정함" });
    const answerOf = (group: ErrorCodeGroup) => {
      if (!group.forwarded) return l.trans({ en: "code and status", ko: "코드와 상태" });
      return group.wire
        ? l.trans({ en: "its own JSON", ko: "자신의 JSON" })
        : l.trans({ en: "its own JSON, without `code`", ko: "자신의 JSON, `code` 없음" });
    };
    const codesOf = (group: ErrorCodeGroup) => {
      if (group.codes.length) return group.codes.join(", ");
      return group.byStatus ? l.trans({ en: "by status", ko: "상태에 따라" }) : setWhenThrown;
    };

    return (
      <Scroll>
        <Scroll.Slide id="error-codes" title={l.trans({ en: "Error Codes", ko: "에러 코드" })}>
          <Docs.Title>{l.trans({ en: "Error Codes", ko: "에러 코드" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Every failure the framework itself answers with carries a code. Branch on `error.code`, or on the `code` of the JSON you received, never on the message. The lists on this page are generated from the framework's sources.",
                ko: "프레임워크가 직접 답하는 실패에는 모두 code가 있습니다. 메시지가 아니라 `error.code`, 또는 받은 JSON의 `code`로 분기합니다. 이 페이지의 목록은 프레임워크 소스에서 생성됩니다.",
              })}
            </div>
            <Code.Snippet
              className="w-full"
              language="json"
              showLineNumbers={false}
              code={`{
  "error": "Payload Too Large",
  "statusCode": 413,
  "code": "payloadTooLarge",
  "timestamp": "2026-05-25T00:00:00.000Z"
}`}
            />
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Your own failures are not here.</strong> An app throws <code>Err</code> with a dictionary
                      key, and the answer carries that key in <code>error</code>.{" "}
                      <Link href="/cheatsheet/observability/error" className="text-primary">
                        Error Handling
                      </Link>{" "}
                      covers them.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>앱이 직접 던지는 실패는 여기에 없습니다.</strong> 앱은 dictionary key로 <code>Err</code>를
                      던지고, 응답의 <code>error</code>에 그 key가 들어갑니다.{" "}
                      <Link href="/cheatsheet/observability/error" className="text-primary">
                        에러 처리
                      </Link>
                      에서 다룹니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Production hides the message.</strong> A framework error answers with its code and status,
                      and <code>error</code> holds the status's reason. <code>akan start</code> and{" "}
                      <code>AKAN_ERROR_DETAIL=1</code> keep the real message.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>production에서는 메시지를 가립니다.</strong> 프레임워크 에러는 code와 상태 코드로 답하고,{" "}
                      <code>error</code>에는 상태의 reason이 들어갑니다. <code>akan start</code>와{" "}
                      <code>AKAN_ERROR_DETAIL=1</code>에서는 실제 메시지가 남습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>
                        In code, test with <code>is</code>.
                      </strong>{" "}
                      <code>AkanError.is(error, "payloadTooLarge")</code> matches any framework error with that code.{" "}
                      <code>AkanError</code> comes from <code>akanjs/base</code>.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>
                        코드에서는 <code>is</code>로 검사합니다.
                      </strong>{" "}
                      <code>AkanError.is(error, "payloadTooLarge")</code>는 그 code를 가진 프레임워크 에러와 맞습니다.{" "}
                      <code>AkanError</code>는 <code>akanjs/base</code>에 있습니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="by-status" title={l.trans({ en: "By Status", ko: "상태 코드별" })}>
          <Docs.Title>{l.trans({ en: "By Status", ko: "상태 코드별" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "The status says what to do before the code does. An error thrown by status alone, such as a guard's refusal, takes the code in this table; any other status is coded `http<status>`.",
                ko: "code보다 먼저 상태 코드가 할 일을 알려 줍니다. guard의 거부처럼 상태만으로 던진 에러는 이 표의 code를 갖고, 표에 없는 상태는 `http<status>`가 됩니다.",
              })}
            </div>
            <Docs.Table
              columns={statusColumns}
              rows={statusNotes.map(({ name, desc }) => ({ status: name, code: codeOfStatus(name), does: desc }))}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="caller-codes" title={l.trans({ en: "Codes A Caller Meets", ko: "호출자가 만나는 코드" })}>
          <Docs.Title>{l.trans({ en: "Codes A Caller Meets", ko: "호출자가 만나는 코드" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "These are the codes an HTTP, websocket or MCP caller is most likely to receive, with what each one asks of the caller.",
                ko: "HTTP, websocket, MCP 호출자가 받을 가능성이 가장 높은 code와, 각 code에서 호출자가 할 일입니다.",
              })}
            </div>
            <Docs.Table
              columns={callerColumns}
              rows={callerNotes.map(({ name, desc, does }) => ({
                code: name.join(", "),
                status: [...new Set(name.map(statusesOf))].join(" / "),
                when: desc,
                does,
              }))}
              stacked
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="base-error-keys" title={l.trans({ en: "base.error Keys", ko: "base.error key" })}>
          <Docs.Title>{l.trans({ en: "base.error Keys", ko: "base.error key" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Some framework failures are answered like an app's own: `error` holds a `base.error.*` dictionary key, and the client shows its sentence. A missing argument arrives as `base.error.requiredArgument` with the argument's `name` in `data`.",
                ko: "프레임워크의 실패 중 일부는 앱의 실패처럼 응답합니다. `error`에 `base.error.*` dictionary key가 들어가고, client가 그 문장을 보여 줍니다. 인자가 빠지면 `base.error.requiredArgument`와 함께 `data`에 인자의 `name`이 옵니다.",
              })}
            </div>
            <Docs.IntroTable
              type="key"
              descLabel={l.trans({ en: "Sentence", ko: "문장" })}
              items={errorCodes.keys.map(({ key, en, ko }) => ({ name: key, desc: lang === "ko" ? ko : en }))}
            />
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="all-codes" title={l.trans({ en: "Every Code", ko: "모든 코드" })}>
          <Docs.Title>{l.trans({ en: "Every Code", ko: "모든 코드" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "One row per error class and status. Most 500 rows never reach a caller: they stop a boot, a build or a declaration, and their message is in the server log.",
                ko: "에러 클래스와 상태 코드마다 한 줄입니다. 500인 줄은 대부분 호출자에게 가지 않습니다. 부팅, 빌드, 선언 단계에서 멈추며 메시지는 서버 로그에 있습니다.",
              })}
            </div>
            <ul className={bulletList}>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Code and status.</strong> The caller gets the code, the status and, outside production,
                      the message.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>코드와 상태.</strong> 호출자는 code와 상태 코드를 받고, production이 아니면 메시지도
                      받습니다.
                    </span>
                  ),
                })}
              </li>
              <li>
                {l.trans({
                  en: (
                    <span>
                      <strong>Its own JSON.</strong> The error is forwarded as it is, with its key and <code>data</code>
                      . Where that JSON has no <code>code</code>, tell it apart by <code>error</code> and the status.
                    </span>
                  ),
                  ko: (
                    <span>
                      <strong>자신의 JSON.</strong> 에러가 key와 <code>data</code>를 담은 그대로 전달됩니다. 그 JSON에{" "}
                      <code>code</code>가 없으면 <code>error</code>와 상태 코드로 구분합니다.
                    </span>
                  ),
                })}
              </li>
            </ul>
            <Docs.Table
              columns={allColumns}
              rows={errorCodes.groups.map((group) => ({
                error: group.error,
                status: group.statusCode ?? setWhenThrown,
                answer: answerOf(group),
                codes: codesOf(group),
              }))}
              stacked
            />
          </Docs.Description>
        </Scroll.Slide>
        <DocsToc />
      </Scroll>
    );
  });
