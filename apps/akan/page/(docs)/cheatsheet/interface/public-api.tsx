import { usePage } from "@apps/akan/client";
import { Code, Divider, Docs, DocsToc } from "@apps/akan/ui";
import { Scroll } from "@libs/util/ui";
import { page } from "akanjs/client";

interface Note {
  lead: string;
  body: string;
}

export default page()
  .config({ transition: "fade" })
  .head(({ lang }) => {
    const title = lang === "ko" ? "Interface: 공개 API | Akan.js" : "Interface: Public API | Akan.js";
    const description =
      lang === "ko"
        ? "다른 회사의 프로그램이 쓰는 API: 키, 바뀌지 않는 주소, 변경분 따라가기, 서명한 webhook 보내기, 오래된 주소 정리."
        : "An API for other companies' programs: keys, addresses that stay, following changes, sending signed webhooks, and retiring an address.";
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

    const notes = (items: Note[]) => (
      <ul className="my-4 list-disc space-y-2 pl-5">
        {items.map((item, idx) => (
          <li key={idx}>
            <strong>
              <Docs.CodeText>{item.lead}</Docs.CodeText>
            </strong>{" "}
            <Docs.CodeText>{item.body}</Docs.CodeText>
          </li>
        ))}
      </ul>
    );

    const needColumns = [
      { key: "need", label: l.trans({ en: "What the caller needs", ko: "호출하는 쪽에 필요한 것" }) },
      { key: "give", label: l.trans({ en: "What you give", ko: "내가 주는 것" }) },
    ];
    const needRows = [
      {
        need: l.trans({ en: "To prove who it is, without a login.", ko: "로그인 없이 누구인지 밝히기." }),
        give: l.trans({ en: "A key, shown once and stored as a hash.", ko: "한 번만 보여 주고 해시로 저장하는 키." }),
      },
      {
        need: l.trans({ en: "An address that is the same next year.", ko: "내년에도 그대로인 주소." }),
        give: l.trans({ en: "A `path` of your own, with a version in it.", ko: "버전이 들어간 나만의 `path`." }),
      },
      {
        need: l.trans({
          en: "Every row, while rows are added and removed.",
          ko: "행이 늘고 주는 동안에도 빠짐없이 읽기.",
        }),
        give: l.trans({
          en: "Pages that go on from a row, not a number.",
          ko: "번호가 아니라 행에서 이어지는 페이지.",
        }),
      },
      {
        need: l.trans({ en: "To hear of a change.", ko: "바뀐 것을 바로 알기." }),
        give: l.trans({
          en: "A signed webhook, stored before it is sent.",
          ko: "보내기 전에 저장해 둔, 서명한 webhook.",
        }),
      },
    ];

    const keyNotes: Note[] = [
      {
        lead: l.trans({ en: "Show the key once.", ko: "키는 한 번만 보여 줍니다." }),
        body: l.trans({
          en: "Only its hash is stored, as `hash: field.secret(String)` with a unique index. Keep the first few letters in a field of their own, so a list can tell keys apart.",
          ko: "저장하는 것은 해시뿐이고, `hash: field.secret(String)`에 unique 인덱스를 둡니다. 목록에서 구분하도록 앞 몇 글자는 다른 필드에 남기세요.",
        }),
      },
      {
        lead: l.trans({ en: "Two keys for two days.", ko: "이틀 동안은 키가 두 개입니다." }),
        body: l.trans({
          en: "`turn` makes the new key and lets the old one end later, so the other company changes it without a gap. To revoke a key, set `expiresAt` to now.",
          ko: "`turn`은 새 키를 만들고 이전 키를 나중에 끝냅니다. 상대 회사는 멈추지 않고 키를 바꿀 수 있습니다. 바로 막으려면 `expiresAt`을 지금으로 바꿉니다.",
        }),
      },
      {
        lead: l.trans({ en: "`sub` is who the caller is.", ko: "`sub`는 호출한 쪽이 누구인지입니다." }),
        body: l.trans({
          en: "An `Idempotency-Key` belongs to it. Name the company and not the key, and a write repeated after the key was changed is still known.",
          ko: "`Idempotency-Key`가 여기에 묶입니다. 키가 아니라 회사를 적어 두면, 키를 바꾼 뒤에 다시 보낸 쓰기도 알아봅니다.",
        }),
      },
      {
        lead: l.trans({ en: "The limit counts on every server.", ko: "제한은 모든 서버를 합쳐 셉니다." }),
        body: l.trans({
          en: "`RateLimit` shares its count, and an error with `seconds` in its data sends the `Retry-After` header.",
          ko: "`RateLimit`은 횟수를 서버끼리 나눕니다. 데이터에 `seconds`가 있는 에러는 `Retry-After` 헤더도 보냅니다.",
        }),
      },
      {
        lead: l.trans({
          en: "401 is a bad key, 403 a key that may not.",
          ko: "401은 틀린 키, 403은 권한 없는 키입니다.",
        }),
        body: l.trans({
          en: "A guard that answers `false` gives 403. Without a key at all, throw `Err.Unauthorized`, or the caller looks for the wrong fault.",
          ko: "guard가 `false`면 403입니다. 키가 아예 없을 때는 `Err.Unauthorized`를 던지세요. 그러지 않으면 호출한 쪽이 엉뚱한 원인을 찾습니다.",
        }),
      },
    ];

    const addressNotes: Note[] = [
      {
        lead: l.trans({
          en: "Write every `.param()` into the `path`.",
          ko: "`.param()`은 모두 `path`에 적습니다.",
        }),
        body: l.trans({
          en: "Without `:itemId` in it, no call can bring the id and each answers 400 `base.error.requiredArgument`.",
          ko: "`path`에 `:itemId`가 없으면 id를 보낼 길이 없어서, 모든 호출이 400 `base.error.requiredArgument`를 받습니다.",
        }),
      },
      {
        lead: l.trans({ en: "Left out and `null` are the same.", ko: "보내지 않은 값과 `null`은 같습니다." }),
        body: l.trans({
          en: "Both reach `exec` as `null`, so a `PATCH` cannot tell “leave it” from “clear it”. `SentFields` reads the names that came.",
          ko: "`exec`에는 둘 다 `null`로 옵니다. 그래서 `PATCH`는 “그대로”와 “지우기”를 구분하지 못합니다. `SentFields`가 실제로 온 이름을 읽습니다.",
        }),
      },
      {
        lead: l.trans({ en: "A wrong name is not refused.", ko: "틀린 이름은 거절하지 않습니다." }),
        body: l.trans({
          en: "`?statuss=sold` answers every row, as no argument has that name. Say so in your description of the API.",
          ko: "`?statuss=sold`에는 전체 행을 답합니다. 그런 이름의 인자가 없기 때문입니다. API 설명에 적어 두세요.",
        }),
      },
      {
        lead: l.trans({ en: "An unknown address answers a page.", ko: "없는 주소에는 페이지가 나갑니다." }),
        body: l.trans({
          en: 'For JSON, add a query and a mutation with `path: "v1/*"` that throw `new Err.NotFound(...)`. An address of its own always goes first.',
          ko: 'JSON으로 답하려면 `path: "v1/*"`인 query와 mutation을 만들어 `new Err.NotFound(...)`를 던집니다. 따로 있는 주소가 언제나 먼저입니다.',
        }),
      },
      {
        lead: l.trans({ en: "A write may be repeated.", ko: "쓰기를 다시 보낼 수 있습니다." }),
        body: l.trans({
          en: "With the header `Idempotency-Key` a mutation runs once: for 24 hours a repeat gets the first answer, from any server. The same key with another body runs anew.",
          ko: "`Idempotency-Key` 헤더가 있으면 mutation은 한 번만 실행됩니다. 24시간 안에 다시 보내면 어느 서버든 첫 응답을 돌려줍니다. 본문이 다르면 같은 키라도 새로 실행합니다.",
        }),
      },
    ];

    const changeNotes: Note[] = [
      {
        lead: l.trans({ en: "A changed row moves to the end.", ko: "바뀐 행은 끝으로 갑니다." }),
        body: l.trans({
          en: "So the caller may meet it twice and never misses it. With `skip`, each row removed on an earlier page hides one from the next.",
          ko: "두 번 만날 수는 있어도 놓치지는 않습니다. `skip`을 쓰면 앞 페이지에서 행이 지워질 때마다 다음 페이지에서 하나씩 빠집니다.",
        }),
      },
      {
        lead: l.trans({ en: "Removed rows are told, too.", ko: "지운 행도 알려 줍니다." }),
        body: l.trans({
          en: "`withRemoved` gives them with their `removedAt`. That is why this index does not begin with `removedAt`, as others do.",
          ko: "`withRemoved`면 지운 행이 `removedAt`과 함께 나옵니다. 그래서 이 인덱스는 다른 것과 달리 `removedAt`으로 시작하지 않습니다.",
        }),
      },
      {
        lead: l.trans({
          en: "Begin the next round a few seconds earlier.",
          ko: "다음에는 몇 초 앞에서 시작합니다.",
        }),
        body: l.trans({
          en: "A time is set before its row is stored, so on Postgres a row can appear behind one already read. Ask `changedSince` with the last `updatedAt` less five seconds, and keep rows by id.",
          ko: "시각은 행이 저장되기 전에 정해집니다. 그래서 Postgres에서는 이미 읽은 행보다 앞선 시각의 행이 나중에 나타날 수 있습니다. 마지막 `updatedAt`에서 5초를 뺀 값으로 `changedSince`를 묻고, 행은 id로 저장하세요.",
        }),
      },
      {
        lead: l.trans({ en: "Write only what changed.", ko: "바뀐 것만 씁니다." }),
        body: l.trans({
          en: "An update to the same values moves `updatedAt` as well, and every caller reads the row again.",
          ko: "같은 값으로 고쳐도 `updatedAt`은 움직입니다. 그러면 모든 호출자가 그 행을 다시 읽습니다.",
        }),
      },
    ];

    const hookNotes: Note[] = [
      {
        lead: l.trans({ en: "`RemoteFetch` refuses your own network.", ko: "`RemoteFetch`는 내부망을 막습니다." }),
        body: l.trans({
          en: "A customer may type `https://10.0.0.5` or a name that leads there. It takes `https` alone, checks the address it connects to and follows no redirect. Call `parse(url)` when the address is saved.",
          ko: "고객은 `https://10.0.0.5`나 그리로 이어지는 이름을 적을 수 있습니다. `https`만 받고, 실제로 연결할 주소를 확인하고, redirect는 따라가지 않습니다. 주소를 저장할 때 `parse(url)`을 부르세요.",
        }),
      },
      {
        lead: l.trans({ en: "`allowPrivate` is for your machine.", ko: "`allowPrivate`는 내 컴퓨터용입니다." }),
        body: l.trans({
          en: "It reaches `http://localhost` while you write the receiver. Never set it where the app runs.",
          ko: "받는 쪽을 만드는 동안 `http://localhost`로 보낼 수 있습니다. 앱이 도는 곳에서는 켜지 마세요.",
        }),
      },
      {
        lead: l.trans({ en: "The receiver checks a known format.", ko: "받는 쪽은 아는 형식으로 확인합니다." }),
        body: l.trans({
          en: "These are the headers of Standard Webhooks. The secret is `whsec_` and 24 random bytes in base64, shown once as the key is.",
          ko: "Standard Webhooks의 헤더입니다. 비밀 값은 `whsec_` 뒤에 임의의 24바이트를 base64로 적은 것이고, 키처럼 한 번만 보여 줍니다.",
        }),
      },
    ];

    const orderNotes: Note[] = [
      {
        lead: l.trans({
          en: "Call `tell` in the change's transaction.",
          ko: "`tell`은 변경과 같은 트랜잭션에서 부릅니다.",
        }),
        body: l.trans({
          en: "Then no change goes untold, and none that was undone is told. `countUp` gives each hook its next number in one `updateMany` with `inc(1)`.",
          ko: "그러면 알리지 않은 변경도, 취소됐는데 알린 변경도 없습니다. `countUp`은 `inc(1)`을 쓴 `updateMany` 한 번으로 hook마다 다음 번호를 줍니다.",
        }),
      },
      {
        lead: l.trans({ en: "One job per hook keeps the order.", ko: "hook마다 일 하나가 순서를 지킵니다." }),
        body: l.trans({
          en: "`take` is an `updateOne` that succeeds while `busyUntil` is empty or past, so a second server leaves the hook alone and a killed one loses it a minute later. A receiver that hangs holds up nobody else.",
          ko: "`take`는 `busyUntil`이 비었거나 지났을 때만 성공하는 `updateOne`입니다. 다른 서버는 이 hook을 건드리지 않고, 죽은 서버는 1분 뒤에 hook을 놓습니다. 응답 없는 수신자가 다른 수신자를 막지 않습니다.",
        }),
      },
      {
        lead: l.trans({ en: "`nextDue` never skips a row.", ko: "`nextDue`는 행을 건너뛰지 않습니다." }),
        body: l.trans({
          en: "It reads the lowest `number` still `waiting`, and gives nothing before its `nextAt` or while the hook is paused. Otherwise “removed” could arrive before “created”.",
          ko: "아직 `waiting`인 행 중 `number`가 가장 작은 것을 읽습니다. `nextAt` 전이거나 hook이 멈춰 있으면 아무것도 주지 않습니다. 그러지 않으면 “삭제”가 “생성”보다 먼저 도착할 수 있습니다.",
        }),
      },
      {
        lead: l.trans({ en: "`note` decides when to try again.", ko: "`note`는 언제 다시 보낼지 정합니다." }),
        body: l.trans({
          en: "A status of 200 to 299 is `sent`. Otherwise set `nextAt` with `Backoff.delay(tries, { min: 10_000, max: 7_200_000 })`, and after a day give up, pause the hook and write to the customer.",
          ko: "200~299면 `sent`입니다. 아니면 `Backoff.delay(tries, { min: 10_000, max: 7_200_000 })`로 `nextAt`을 정합니다. 하루가 지나면 그만두고, hook을 멈추고, 고객에게 알리세요.",
        }),
      },
      {
        lead: l.trans({ en: "An `interval` finds what is due.", ko: "때가 된 것은 `interval`이 찾습니다." }),
        body: l.trans({
          en: "Every few seconds it queues `deliverHook` for each hook with a waiting row past its `nextAt`: after a failed try, and after a server that stopped.",
          ko: "몇 초마다 `nextAt`이 지난 행이 있는 hook의 `deliverHook`을 큐에 넣습니다. 실패한 뒤에도, 서버가 멈춘 뒤에도 이렇게 이어집니다.",
        }),
      },
      {
        lead: l.trans({ en: "Let the customer see the rows.", ko: "고객이 기록을 보게 합니다." }),
        body: l.trans({
          en: "Keep status, time and the first 500 letters of each answer. Sending again sets the row back to `waiting` under the same id, which the receiver knows.",
          ko: "응답마다 상태, 시각, 앞 500자를 남깁니다. 다시 보내기는 같은 id의 행을 `waiting`으로 되돌리는 것이라, 받는 쪽이 중복을 알아봅니다.",
        }),
      },
    ];

    const laterNotes: Note[] = [
      {
        lead: l.trans({ en: "Add, and let the old one stay.", ko: "더하고, 예전 것은 남겨 둡니다." }),
        body: l.trans({
          en: "For a field that gets a better name, answer both and take either. A new required argument breaks every caller.",
          ko: "필드 이름을 바꿀 때는 둘 다 답하고 둘 다 받습니다. 필수 인자를 새로 더하면 모든 호출자가 깨집니다.",
        }),
      },
      {
        lead: l.trans({ en: "A new choice reaches old callers.", ko: "새 선택지는 예전 호출자에게도 갑니다." }),
        body: l.trans({
          en: "A program written for three statuses meets a fourth. Write into your description that choices may be added.",
          ko: "상태 세 개를 보고 만든 프로그램이 네 번째를 만납니다. 선택지가 늘 수 있다고 API 설명에 적어 두세요.",
        }),
      },
      {
        lead: l.trans({ en: "Retire an address with 410.", ko: "주소를 없앨 때는 410을 답합니다." }),
        body: l.trans({
          en: '`throw new Err("item.error.gone", { now: "/v1/items" }, { statusCode: 410 })` tells a program more than a 404. Read the log for who still calls before you do it.',
          ko: '`throw new Err("item.error.gone", { now: "/v1/items" }, { statusCode: 410 })`은 404보다 많은 것을 알려 줍니다. 그 전에 누가 아직 부르는지 로그에서 확인하세요.',
        }),
      },
      {
        lead: l.trans({ en: "`/openapi.json` describes it.", ko: "`/openapi.json`이 설명해 줍니다." }),
        body: l.trans({
          en: "It has the arguments, answers, guards and named errors with their sentences. It lists every endpoint of the app, so copy the `/v1` paths into the file you hand out.",
          ko: "인자, 응답, guard, 선언한 에러와 그 문장이 들어 있습니다. 앱의 모든 endpoint가 나오므로, 나눠 줄 파일에는 `/v1` 경로만 옮기세요.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="overview" title={l.trans({ en: "Public API", ko: "공개 API" })}>
          <Docs.Title>{l.trans({ en: "Public API", ko: "공개 API" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "Another company's program calls your app at night, with nobody watching, and is changed once a year. It calls the same endpoints as your pages, and needs four things your pages do not:",
                ko: "다른 회사의 프로그램은 아무도 보지 않는 밤에 앱을 부르고, 1년에 한 번쯤 바뀝니다. 내 페이지와 같은 endpoint를 부르지만, 네 가지가 더 필요합니다:",
              })}
            </div>
            <Docs.Table columns={needColumns} rows={needRows} />
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "The example opens an `item` module to the companies in `company`. Keys, hooks and deliveries are modules of their own: `apiKey`, `hook`, `delivery`.",
                  ko: "예제는 `item` 모듈을 `company`의 회사들에게 엽니다. 키, hook, 발송 기록은 각각 `apiKey`, `hook`, `delivery` 모듈입니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="keys" title={l.trans({ en: "Keys", ko: "키" })}>
          <Docs.Title>{l.trans({ en: "Keys", ko: "키" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "A key is a random text that names a company. The `apiKey` module makes it and finds its row again:",
                  ko: "키는 회사를 가리키는 임의의 문자열입니다. `apiKey` 모듈이 키를 만들고, 키로 행을 다시 찾습니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/apiKey/apiKey.service.ts"
            code={`import { ApiSecret } from "@apps/myapp/srvkit";
import { dayjs } from "akanjs/base";
import { serve } from "akanjs/service";

import type * as cnst from "../cnst";
import * as db from "../db";
import { Err } from "../dict";

export class ApiKeyService extends serve(db.apiKey, () => ({})) {
  async make(companyId: string, name: string, scopes: cnst.KeyScope["value"][]) {
    const secret = ApiSecret.make();
    const { id } = await this.createApiKey({ company: companyId, name, scopes, hash: ApiSecret.hashOf(secret) });
    return { apiKeyId: id, secret };
  }
  async turn(apiKeyId: string) {
    const old = await this.getApiKey(apiKeyId);
    return await this.transaction(async () => {
      const made = await this.make(old.company, old.name, old.scopes);
      await old.set({ expiresAt: dayjs().add(2, "day") }).save();
      return made;
    });
  }
  async holderOf(secret: string) {
    const apiKey = await this.findOfHash(ApiSecret.hashOf(secret));
    if (!apiKey || apiKey.expiresAt?.isBefore(dayjs())) throw new Err.Unauthorized("apiKey.error.unknown");
    return apiKey;
  }
}`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/myapp/srvkit/apiSecret.ts"
            code={`export class ApiSecret {
  static readonly prefix = "myapp_";
  static make() {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    return \`\${ApiSecret.prefix}\${Buffer.from(bytes).toString("base64url")}\`;
  }
  static hashOf(secret: string) {
    return new Bun.CryptoHasher("sha256").update(secret).digest("hex");
  }
}`}
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "A middleware reads the key of each call, counts it and says who calls. Add it in `lib/option.ts` with `.applyMiddleware(ApiKeyMiddleware)`:",
                  ko: "미들웨어가 호출마다 키를 읽고, 횟수를 세고, 누가 불렀는지 남깁니다. `lib/option.ts`에서 `.applyMiddleware(ApiKeyMiddleware)`로 더합니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/srvkit/apiKeyMiddleware.ts"
            code={`import { bearerTokenOf } from "akanjs/common";
import { RateLimit } from "akanjs/service";
import { middleware, type SignalContext } from "akanjs/signal";

import { Err } from "../lib/dict";
import type * as srv from "../lib/srv";
import { ApiSecret } from "./apiSecret";

export class ApiKeyMiddleware extends middleware("apiKey") {
  static readonly passesAnswer = true;
  override async use() {
    return async (context: SignalContext, next: () => Promise<unknown>) => {
      if (context.transport !== "http") return await next();
      const { req } = context.getHttpContext();
      const secret = bearerTokenOf(req.headers.get("authorization"));
      if (!secret?.startsWith(ApiSecret.prefix)) return await next();
      const { id, company, scopes } = await context.getService<srv.ApiKeyService>("apiKey").holderOf(secret);
      const counted = await context.getAdaptor(RateLimit).consume(\`apiKey:\${id}\`, { calls: 600, windowMs: 60_000 });
      if (!counted.ok) {
        const seconds = Math.ceil(counted.retryAfterMs / 1000);
        throw new Err("apiKey.error.tooManyCalls", { seconds }, { statusCode: 429 });
      }
      Object.assign(req, { account: { sub: \`company:\${company}\`, caller: { companyId: company, scopes } } });
      return await next();
    };
  }
}`}
          />
          <Docs.Description>{notes(keyNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="addresses" title={l.trans({ en: "Addresses That Stay", ko: "바뀌지 않는 주소" })}>
          <Docs.Title>{l.trans({ en: "Addresses That Stay", ko: "바뀌지 않는 주소" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "An endpoint is called by the name of its module and its key, and both may change with your code. `path` fixes the address, and `prefix: false, globalPrefix: false` take `/api/item` off its front:",
                  ko: "endpoint의 주소는 모듈 이름과 키이고, 둘 다 코드와 함께 바뀔 수 있습니다. `path`는 주소를 고정하고, `prefix: false, globalPrefix: false`는 앞의 `/api/item`을 뗍니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/item/item.signal.ts"
            code={`import { KeyCompany, KeyReads, KeyWrites, SentFields } from "@apps/myapp/srvkit";
import { ID, Int } from "akanjs/base";
import { endpoint } from "akanjs/signal";

import * as cnst from "../cnst";
import * as srv from "../srv";

const v1 = { prefix: false, globalPrefix: false } as const;

export class ItemEndpoint extends endpoint(srv.item, ({ query, mutation }) => ({
  apiItems: query(cnst.ItemPage, { ...v1, path: "v1/items", guards: [KeyReads] })
    .search("cursor", String)
    .search("changedSince", Date)
    .search("limit", Int)
    .with(KeyCompany)
    .exec(async function (cursor, changedSince, limit, companyId) {
      return await this.itemService.pageChanged(companyId, cursor ?? null, changedSince?.toDate() ?? null, limit ?? 100);
    }),
  changeApiItem: mutation(cnst.Item, {
    ...v1,
    path: "v1/items/:itemId", // [!code highlight]
    method: "PATCH",
    guards: [KeyWrites],
    errors: { 404: ["item.error.unknown"] },
  })
    .param("itemId", ID)
    .body("title", String, { nullable: true })
    .body("availableFrom", Date, { nullable: true })
    .with(KeyCompany)
    .with(SentFields)
    .exec(async function (itemId, title, availableFrom, companyId, sent) {
      const change = { ...(title && { title }), ...(sent.includes("availableFrom") && { availableFrom }) };
      return await this.itemService.changeOwn(companyId, itemId, change);
    }),
})) {}`}
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "The company comes from the key and never from an argument, so `changeOwn` loads the item and throws `Err.NotFound` when it belongs to another:",
                  ko: "회사는 인자가 아니라 키에서 옵니다. `changeOwn`은 item을 불러와서, 다른 회사의 것이면 `Err.NotFound`를 던집니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/srvkit/keyCaller.ts"
            code={`import type { Guard, GuardScope, InternalArg, SignalContext } from "akanjs/signal";

import { Err } from "../lib/dict";

interface KeyCaller {
  companyId: string;
  scopes: string[];
}

const callerOf = (context: SignalContext) => context.get<{ caller?: KeyCaller }>("account")?.caller;

export class KeyReads implements Guard {
  static name = "KeyReads";
  static scope: GuardScope = "account";
  canPass(context: SignalContext) {
    const caller = callerOf(context);
    if (!caller) throw new Err.Unauthorized("apiKey.error.missing");
    return caller.scopes.includes("read");
  }
}

export class KeyCompany implements InternalArg<string> {
  getArg(context: SignalContext) {
    return callerOf(context)?.companyId ?? null;
  }
}

export class SentFields implements InternalArg<string[]> {
  getArg(context: SignalContext) {
    return Object.keys(context.getHttpContext().body);
  }
}`}
          />
          <Docs.Description>{notes(addressNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="changes" title={l.trans({ en: "Follow The Changes", ko: "변경분 따라가기" })}>
          <Docs.Title>{l.trans({ en: "Follow The Changes", ko: "변경분 따라가기" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "A caller copies 50,000 rows and then asks for what changed. Both are one list: by the last change, going on behind the last row it has.",
                  ko: "호출하는 쪽은 행 5만 개를 복사한 뒤 바뀐 것만 묻습니다. 둘 다 같은 목록입니다. 마지막으로 바뀐 순서로 놓고, 받은 마지막 행 뒤에서 이어 읽습니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/item/item.document.ts"
            code={`import { by, documentQueryHelper as q, into, type SchemaOf } from "akanjs/document";
// …
export class ItemModel extends into(Item, ItemFilter, cnst.item, () => ({})) {
  async pageChanged(companyId: string, after: { at: Date; id: string } | null, limit: number) {
    const isBehind = after && [
      { updatedAt: q.gte(after.at) },
      q.any({ updatedAt: q.gt(after.at) }, { id: q.gt(after.id) }),
    ];
    return await this.Item.find(q.all({ company: companyId }, ...(isBehind ?? [])), undefined, {
      withRemoved: !!after,
    })
      .sort({ updatedAt: 1, id: 1 })
      .limit(limit);
  }
  static override _onSchema(schema: SchemaOf<ItemModel, Item>) {
    schema.index({ company: 1, updatedAt: 1, id: 1 });
  }
}`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/item/item.service.ts"
            code={`async pageChanged(companyId: string, cursor: string | null, changedSince: Date | null, limit: number) {
  const place = cursor ? placeOf(cursor) : changedSince && { at: changedSince, id: "" };
  if (cursor && !place) throw new Err.BadRequest("item.error.badCursor");
  const size = Math.min(Math.max(limit, 1), 500);
  const items = await this.itemModel.pageChanged(companyId, place, size);
  const last = items.at(-1);
  return { items, nextCursor: last && items.length === size ? cursorOf(last.updatedAt.toDate(), last.id) : null };
}`}
          />
          <Code.Snippet
            className="w-full"
            title="apps/myapp/common/pageCursor.ts"
            code={`export const cursorOf = (at: Date, id: string) => Buffer.from(\`\${at.toISOString()} \${id}\`).toString("base64url");

export const placeOf = (cursor: string) => {
  const [at = "", id = ""] = Buffer.from(cursor, "base64url").toString("utf8").split(" ");
  const time = new Date(at);
  return Number.isNaN(time.getTime()) || !id ? null : { at: time, id };
};`}
          />
          <Docs.Description>{notes(changeNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="send-webhooks" title={l.trans({ en: "Send Webhooks", ko: "Webhook 보내기" })}>
          <Docs.Title>{l.trans({ en: "Send Webhooks", ko: "Webhook 보내기" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "A customer gives you an address, and your server calls it. Use `RemoteFetch` for that and never `fetch`, as the address is a stranger's:",
                  ko: "고객이 주소를 주면 내 서버가 그리로 보냅니다. 주소는 남이 적은 것이므로 `fetch` 대신 `RemoteFetch`를 씁니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/srvkit/hookPost.ts"
            code={`import { createHmac } from "node:crypto";
import { RemoteFetch } from "akanjs/server";
import { adapt } from "akanjs/service";

export class HookPost extends adapt("hookPost", ({ env }) => ({
  allowPrivate: env(() => process.env.HOOK_ALLOW_PRIVATE === "true"),
})) {
  async send(url: string, secret: string, { id, body }: { id: string; body: string }) {
    const seconds = Math.floor(Date.now() / 1000);
    const key = Buffer.from(secret.replace("whsec_", ""), "base64");
    const signature = createHmac("sha256", key).update(\`\${id}.\${seconds}.\${body}\`).digest("base64");
    const remote = new RemoteFetch({ allowPrivate: this.allowPrivate, timeoutMs: 10_000, maxBytes: 65_536 }); // [!code highlight]
    try {
      const { status, text } = await remote.send(url, {
        method: "POST",
        body,
        headers: {
          "content-type": "application/json",
          "webhook-id": id,
          "webhook-timestamp": String(seconds),
          "webhook-signature": \`v1,\${signature}\`,
        },
      });
      return { status, answer: text.slice(0, 500) };
    } catch (error) {
      return { status: null, answer: error instanceof Error ? error.message : String(error) };
    }
  }
}`}
          />
          <Docs.Description>
            {notes(hookNotes)}
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Receivers are down for hours, so each event is a row of `delivery` first: the hook, its number there, the body, `waiting` and `nextAt`. One job per hook sends them in order:",
                  ko: "받는 쪽은 몇 시간씩 멈추기도 합니다. 그래서 이벤트는 먼저 `delivery`의 행이 됩니다. hook, 그 hook에서의 번호, 본문, `waiting`, `nextAt`을 담습니다. 보내는 일은 hook마다 하나씩, 순서대로 합니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/hook/hook.service.ts"
            code={`async tell(event: cnst.HookEvent["value"], { id, company, sku, title }: db.Item) {
  await this.hookModel.countUp(company, event);
  const hooks = await this.listListening(company, event);
  await this.deliveryService.createDeliveryMany(
    hooks.map(({ id: hook, lastNumber: number }) => ({
      hook,
      number,
      nextAt: dayjs(),
      body: JSON.stringify({ type: event, number, item: { id, sku, title } }),
    })),
  );
  await this.afterCommit(async () => {
    for (const hook of hooks) await this.hookSignal.deliverHook(hook.id);
  });
}
async deliver(hookId: string) {
  if (!(await this.hookModel.take(hookId, 60_000))) return;
  try {
    for (;;) {
      const delivery = await this.deliveryService.nextDue(hookId);
      if (!delivery) return;
      await this.hookModel.keep(hookId, 60_000);
      const { url, secret } = await this.hookModel.addressOf(hookId);
      await this.deliveryService.note(delivery.id, await this.hookPost.send(url, secret, delivery));
    }
  } finally {
    await this.hookModel.letGo(hookId);
  }
}`}
          />
          <Docs.Description>{notes(orderNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="change-it-later" title={l.trans({ en: "Change It Later", ko: "나중에 바꾸기" })}>
          <Docs.Title>{l.trans({ en: "Change It Later", ko: "나중에 바꾸기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "You cannot release another company's program. What you change must let the old one go on:",
                ko: "다른 회사의 프로그램은 내가 배포할 수 없습니다. 무엇을 바꾸든 예전 프로그램이 계속 돌아야 합니다:",
              })}
            </div>
            {notes(laterNotes)}
            <Docs.SubSubTitle>{l.trans({ en: "Related pages", ko: "함께 볼 페이지" })}</Docs.SubSubTitle>
            <Docs.LinkGrid
              items={[
                {
                  href: "/cheatsheet/interface/webhook",
                  title: l.trans({ en: "Webhook", ko: "Webhook" }),
                  desc: l.trans({
                    en: "The other side: check a signature and handle each event once.",
                    ko: "반대쪽입니다. 서명을 확인하고 이벤트를 한 번만 처리합니다.",
                  }),
                },
                {
                  href: "/cheatsheet/interface/import",
                  title: l.trans({ en: "Import A File", ko: "파일 가져오기" }),
                  desc: l.trans({
                    en: "For the customers who send a CSV file from Excel instead.",
                    ko: "프로그램 대신 엑셀 CSV 파일을 보내는 고객을 위해.",
                  }),
                },
                {
                  href: "/docs/core/runtime#openapi-json",
                  title: l.trans({ en: "OpenAPI JSON", ko: "OpenAPI JSON" }),
                  desc: l.trans({
                    en: "Turn on the description others can read by machine.",
                    ko: "기계가 읽을 수 있는 설명을 켭니다.",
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
