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
    const title = lang === "ko" ? "Interface: Webhook 받기 | Akan.js" : "Interface: Receive A Webhook | Akan.js";
    const description =
      lang === "ko"
        ? "서명을 확인하고, 같은 이벤트를 한 번만 처리하고, 큐에서 일하는 webhook 핸들러와 결제창에서 돌아오는 form 받기."
        : "A webhook handler that checks the signature, handles each event once and works in a queue, and the form a payment page posts back.";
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

    const dutyColumns = [
      { key: "fact", label: l.trans({ en: "What can happen", ko: "생길 수 있는 일" }) },
      { key: "duty", label: l.trans({ en: "What the handler does", ko: "핸들러가 하는 일" }) },
    ];
    const dutyRows = [
      {
        fact: l.trans({ en: "Anyone can call the address.", ko: "주소를 아는 누구나 호출합니다." }),
        duty: l.trans({
          en: "Checks the provider's signature over the raw body.",
          ko: "본문 원문에 붙은 제공자의 서명을 확인합니다.",
        }),
      },
      {
        fact: l.trans({ en: "A copied call is sent again later.", ko: "가로챈 호출을 나중에 다시 보냅니다." }),
        duty: l.trans({ en: "Refuses a time more than five minutes off.", ko: "5분 넘게 어긋난 시각은 거절합니다." }),
      },
      {
        fact: l.trans({
          en: "One event arrives twice, even at the same moment.",
          ko: "같은 이벤트가 두 번, 때로는 동시에 옵니다.",
        }),
        duty: l.trans({ en: "Keeps one row per event id.", ko: "이벤트 id마다 행을 하나만 둡니다." }),
      },
      {
        fact: l.trans({
          en: "The provider stops waiting after a few seconds.",
          ko: "제공자는 몇 초만 기다립니다.",
        }),
        duty: l.trans({ en: "Answers first and works in a queue.", ko: "먼저 응답하고, 일은 큐에서 합니다." }),
      },
    ];

    const verifyNotes: Note[] = [
      {
        lead: l.trans({ en: "Another provider, another format.", ko: "제공자마다 형식이 다릅니다." }),
        body: l.trans({
          en: "This is the Standard Webhooks format, which many share. For others change the header names, the signed text and the encoding, and keep the rest.",
          ko: "위 코드는 여러 곳이 함께 쓰는 Standard Webhooks 형식입니다. 다른 곳이라면 헤더 이름, 서명 대상 문자열, 인코딩만 바꾸고 나머지는 그대로 둡니다.",
        }),
      },
      {
        lead: l.trans({ en: "Compare with `timingSafeEqual`.", ko: "`timingSafeEqual`로 비교합니다." }),
        body: l.trans({
          en: "`===` answers sooner the earlier two texts differ, and that time tells a caller how close a guess was.",
          ko: "`===`는 앞에서 다를수록 빨리 끝나서, 걸린 시간이 추측이 얼마나 맞았는지 알려 줍니다.",
        }),
      },
      {
        lead: l.trans({ en: "Without a secret, every call is refused.", ko: "비밀 값이 없으면 모두 거절합니다." }),
        body: l.trans({
          en: "Set `PAYMENT_WEBHOOK_SECRET` where the server runs. An empty key would be one that anyone can sign with.",
          ko: "서버가 도는 곳에 `PAYMENT_WEBHOOK_SECRET`을 설정하세요. 빈 키라면 누구나 서명할 수 있습니다.",
        }),
      },
      {
        lead: l.trans({ en: "Changing the secret?", ko: "비밀 값을 바꾸나요?" }),
        body: l.trans({
          en: "Read the old one from a second variable, and take a signature made with either until the provider has dropped it.",
          ko: "이전 값을 두 번째 환경 변수에서 읽고, 제공자가 이전 값을 버릴 때까지 둘 중 하나로 만든 서명을 모두 받으세요.",
        }),
      },
      {
        lead: l.trans({ en: "Five minutes are for the clocks.", ko: "5분은 시계 차이를 위한 것입니다." }),
        body: l.trans({
          en: "A provider signs every delivery anew, so one that is repeated a day later passes as well.",
          ko: "제공자는 보낼 때마다 새로 서명하므로, 하루 뒤에 다시 보낸 이벤트도 통과합니다.",
        }),
      },
      {
        lead: l.trans({ en: "A form-encoded call works the same.", ko: "form 형식의 호출도 같습니다." }),
        body: l.trans({
          en: "Check the signature first, then read `new URLSearchParams(raw)` in place of `JSON.parse(raw)`.",
          ko: "서명을 먼저 확인하고, `JSON.parse(raw)` 대신 `new URLSearchParams(raw)`로 읽습니다.",
        }),
      },
    ];

    const rowNotes: Note[] = [
      {
        lead: l.trans({ en: "The event's id is the row's id.", ko: "이벤트의 id가 곧 행의 id입니다." }),
        body: l.trans({
          en: "Two deliveries at once write the same row, so there is nothing to look up first and nothing to lock.",
          ko: "동시에 온 두 번의 호출도 같은 행에 씁니다. 먼저 찾아보거나 잠글 필요가 없습니다.",
        }),
      },
      {
        lead: l.trans({
          en: "`receive` is `false` once the work is done.",
          ko: "일이 끝난 뒤에는 `receive`가 `false`입니다.",
        }),
        body: l.trans({
          en: "Until then a repeat answers `true` and queues again, which heals a server that stopped between the row and the queue.",
          ko: "그 전에 다시 오면 `true`라서 큐에 또 넣습니다. 행을 쓰고 큐에 넣기 전에 서버가 멈췄어도 이렇게 복구됩니다.",
        }),
      },
      {
        lead: l.trans({ en: "Remove the module's five screens.", ko: "모듈의 화면 파일 다섯 개는 지웁니다." }),
        body: l.trans({
          en: "Nobody looks at these rows, so `WebhookEvent.*.tsx` can go. Then run `akan sync myapp`.",
          ko: "이 행을 보는 사람은 없으니 `WebhookEvent.*.tsx`를 지우고 `akan sync myapp`을 실행합니다.",
        }),
      },
    ];

    const handlerNotes: Note[] = [
      {
        lead: l.trans({ en: "Declare no `.body()` argument.", ko: "`.body()` 인자를 선언하지 않습니다." }),
        body: l.trans({
          en: "Akan would read the body to fill it, and the signature covers the exact text that was sent. `.with(Req)` hands you the call unread.",
          ko: "선언하면 Akan이 본문을 먼저 읽어 버리는데, 서명은 보낸 원문 그대로에 붙어 있습니다. `.with(Req)`는 읽지 않은 호출을 넘겨줍니다.",
        }),
      },
      {
        lead: l.trans({ en: "Shut the slice.", ko: "slice는 닫아 둡니다." }),
        body: l.trans({
          en: "A new module lets anyone read its rows, and these hold what the provider told you.",
          ko: "새 모듈은 누구나 행을 읽게 되어 있는데, 여기에는 제공자가 알려 준 내용이 들어 있습니다.",
        }),
      },
      {
        lead: l.trans({ en: "The row and the order change together.", ko: "행과 주문은 함께 바뀝니다." }),
        body: l.trans({
          en: "If the work throws, the transaction takes `done` back, and the next try or the next delivery does it. An outside call goes in `this.afterCommit()`.",
          ko: "일이 실패하면 트랜잭션이 `done`도 되돌리므로, 다음 재시도나 다음 호출이 마저 합니다. 외부 호출은 `this.afterCommit()`에 넣습니다.",
        }),
      },
      {
        lead: l.trans({ en: "600 calls a minute, 16 MB each.", ko: "1분에 600번, 한 번에 16MB까지입니다." }),
        body: l.trans({
          en: "Past `calls` the provider gets a 429 and comes again later. Raise it when your nightly renewals bring more at once. A larger body gets a 413.",
          ko: "`calls`를 넘기면 제공자는 429를 받고 나중에 다시 보냅니다. 밤마다 하는 갱신이 한꺼번에 더 많이 보낸다면 올리세요. 더 큰 본문은 413을 받습니다.",
        }),
      },
      {
        lead: l.trans({ en: "Events arrive out of order.", ko: "이벤트는 순서대로 오지 않습니다." }),
        body: l.trans({
          en: "A refund may come before its payment. Where that matters, ask the provider for the payment's state now and store that.",
          ko: "환불이 결제보다 먼저 올 수 있습니다. 순서가 중요하면 제공자에게 결제의 현재 상태를 물어 그 값을 저장하세요.",
        }),
      },
      {
        lead: l.trans({ en: "Compare the amount.", ko: "금액을 비교합니다." }),
        body: l.trans({
          en: '`markPaid` is one write of yours: `this.Order.updateOne({ id, amount, status: "waiting" }, { status: "paid" })`. It changes nothing when the amount is not the order\'s.',
          ko: '`markPaid`는 직접 만들 쓰기 하나입니다. `this.Order.updateOne({ id, amount, status: "waiting" }, { status: "paid" })`는 금액이 주문과 다르면 아무것도 바꾸지 않습니다.',
        }),
      },
    ];

    const returnNotes: Note[] = [
      {
        lead: l.trans({ en: "No cookie reaches this endpoint.", ko: "이 endpoint에는 쿠키가 오지 않습니다." }),
        body: l.trans({
          en: "Any site can make a visitor's browser post here, so `crossSite` leaves the session behind, whoever calls. A guard that asks for a signed-in user refuses every browser.",
          ko: "어떤 사이트든 방문자의 브라우저로 여기에 보낼 수 있습니다. 그래서 `crossSite`는 누가 부르든 세션을 떼어 냅니다. 로그인을 요구하는 guard를 달면 어떤 브라우저도 통과하지 못합니다.",
        }),
      },
      {
        lead: l.trans({ en: "Change nothing on its word.", ko: "이 호출만 믿고 바꾸지 않습니다." }),
        body: l.trans({
          en: "Here it only brings the visitor back, and the webhook marks the order. Never trust the caller's address either: it is the visitor's.",
          ko: "여기서는 방문자를 돌려보내기만 하고, 주문은 webhook이 바꿉니다. 호출한 IP 주소도 방문자의 것이므로 믿을 근거가 아닙니다.",
        }),
      },
      {
        lead: l.trans({ en: "If the payment is approved here", ko: "여기서 결제를 승인해야 한다면" }),
        body: l.trans({
          en: "check the form's signature, compare the amount with the order, and approve each payment once, as the webhook does.",
          ko: "webhook에서처럼 form의 서명을 확인하고, 금액을 주문과 비교하고, 결제마다 한 번만 승인하세요.",
        }),
      },
    ];

    return (
      <Scroll>
        <Scroll.Slide id="overview" title={l.trans({ en: "Receive A Webhook", ko: "Webhook 받기" })}>
          <Docs.Title>{l.trans({ en: "Receive A Webhook", ko: "Webhook 받기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "A webhook is a call from another service to yours: a payment went through, a mail bounced. The caller has no account in your app, so the endpoint is open, and four things decide what its handler looks like:",
                ko: "webhook은 다른 서비스가 내 서버를 부르는 호출입니다. 결제가 끝났거나 메일이 반송됐을 때 옵니다. 호출하는 쪽은 내 앱의 계정이 없으니 endpoint는 열려 있고, 핸들러의 모양은 네 가지가 정합니다:",
              })}
            </div>
            <Docs.Table columns={dutyColumns} rows={dutyRows} />
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "The example marks an order as paid. It assumes an `order` module with an `amount` and a `status`.",
                  ko: "예제는 주문을 결제됨으로 바꿉니다. `amount`와 `status`가 있는 `order` 모듈이 있다고 가정합니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="signature" title={l.trans({ en: "Check The Signature", ko: "서명 확인하기" })}>
          <Docs.Title>{l.trans({ en: "Check The Signature", ko: "서명 확인하기" })}</Docs.Title>
          <Docs.Description>
            <div>
              {l.trans({
                en: "The provider and you share a secret. It signs the id, the time and the body of each call, and you sign the same text and compare:",
                ko: "제공자와 나는 비밀 값을 나눠 가집니다. 제공자는 호출마다 id, 시각, 본문에 서명하고, 나는 같은 문자열에 서명해 비교합니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/srvkit/webhookVerifier.ts"
            code={`import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { adapt } from "akanjs/service";

export interface PaymentEvent {
  id: string;
  type: string;
  data: { orderId: string; amount: number };
}

const toleranceSeconds = 5 * 60;

export class WebhookVerifier extends adapt("webhookVerifier", ({ env }) => ({
  secret: env(() => process.env.PAYMENT_WEBHOOK_SECRET ?? ""),
})) {
  verify(headers: Headers, raw: string): PaymentEvent | null {
    const id = headers.get("webhook-id");
    const timestamp = headers.get("webhook-timestamp");
    if (!this.secret || !id || !timestamp) return null;
    const age = Math.abs(Date.now() / 1000 - Number(timestamp));
    if (Number.isNaN(age) || age > toleranceSeconds) return null;
    if (!this.#isSigned(\`\${id}.\${timestamp}.\${raw}\`, headers.get("webhook-signature") ?? "")) return null;
    const { type, data } = JSON.parse(raw) as Omit<PaymentEvent, "id">;
    return { id: createHash("sha256").update(id).digest("hex").slice(0, 24), type, data };
  }
  #isSigned(content: string, header: string) {
    const key = Buffer.from(this.secret.replace("whsec_", ""), "base64");
    const expected = createHmac("sha256", key).update(content).digest();
    return header.split(" ").some((entry) => {
      const [version, text = ""] = entry.split(",");
      const signature = Buffer.from(text, "base64");
      return version === "v1" && signature.length === expected.length && timingSafeEqual(signature, expected);
    });
  }
}`}
          />
          <Docs.Description>{notes(verifyNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="one-row" title={l.trans({ en: "One Row Per Event", ko: "이벤트마다 행 하나" })}>
          <Docs.Title>{l.trans({ en: "One Row Per Event", ko: "이벤트마다 행 하나" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Make a module for the events with `akan create-module webhookEvent myapp` and give it three fields:",
                  ko: "`akan create-module webhookEvent myapp`으로 이벤트 모듈을 만들고 필드 세 개를 둡니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/webhookEvent/webhookEvent.constant.ts"
            code={`import { Any, enumOf } from "akanjs/base";
import { via } from "akanjs/constant";

export class WebhookEventStatus extends enumOf("webhookEventStatus", ["received", "done"] as const) {}

export class WebhookEventInput extends via((field) => ({
  type: field(String),
  data: field(Any),
  status: field(WebhookEventStatus, { default: "received" }),
})) {}

export class WebhookEventObject extends via(WebhookEventInput, (field) => ({})) {}

export class LightWebhookEvent extends via(WebhookEventObject, ["type", "status"] as const, (resolve) => ({})) {}

export class WebhookEvent extends via(WebhookEventObject, LightWebhookEvent, (resolve) => ({})) {}

export class WebhookEventInsight extends via(WebhookEvent, (field) => ({})) {}`}
          />
          <Docs.Description>
            <div>
              {l.trans({
                en: "Its model writes the row and closes it, each in one statement:",
                ko: "모델은 행을 쓰고 닫습니다. 둘 다 문장 하나로 끝납니다:",
              })}
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/webhookEvent/webhookEvent.document.ts"
            code={`import type { PaymentEvent } from "@apps/myapp/srvkit";
import { by, from, into } from "akanjs/document";

import * as cnst from "../cnst";

export class WebhookEventFilter extends from(cnst.WebhookEvent, (filter) => ({
  query: {},
  sort: {},
})) {}

export class WebhookEvent extends by(cnst.WebhookEvent) {}

export class WebhookEventModel extends into(WebhookEvent, WebhookEventFilter, cnst.webhookEvent, () => ({})) {
  async receive({ id, type, data }: PaymentEvent) {
    const { upsertedId, modifiedCount } = await this.WebhookEvent.upsertById(
      { id, type, data, status: "received" },
      { where: { status: "received" } },
    );
    return !!upsertedId || !!modifiedCount;
  }
  async finish(id: string) {
    const { modifiedCount } = await this.WebhookEvent.updateOne({ id, status: "received" }, { status: "done" });
    return !!modifiedCount;
  }
}`}
          />
          <Docs.Description>{notes(rowNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="handler" title={l.trans({ en: "Answer, Then Work", ko: "먼저 응답하고 일하기" })}>
          <Docs.Title>{l.trans({ en: "Answer, Then Work", ko: "먼저 응답하고 일하기" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "The endpoint takes the raw call. Give the provider its address: `https://myapp.com/api/webhookEvent/receiveWebhook`.",
                  ko: "endpoint가 호출을 원문 그대로 받습니다. 제공자에게는 `https://myapp.com/api/webhookEvent/receiveWebhook` 주소를 등록합니다.",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/webhookEvent/webhookEvent.signal.ts"
            code={`import { ID } from "akanjs/base";
import { endpoint, internal, None, Public, Req, slice } from "akanjs/signal";

import * as srv from "../srv";

export class WebhookEventInternal extends internal(srv.webhookEvent, ({ process }) => ({
  handleWebhook: process(Boolean)
    .msg("webhookEventId", ID)
    .exec(async function (webhookEventId) {
      await this.webhookEventService.handleWebhook(webhookEventId);
      return true;
    }),
})) {}

export class WebhookEventSlice extends slice(
  srv.webhookEvent,
  { guards: { root: None, get: None, cru: None } },
  () => ({}),
) {}

export class WebhookEventEndpoint extends endpoint(srv.webhookEvent, ({ mutation }) => ({
  receiveWebhook: mutation(Boolean, { guards: [Public], rateLimit: { calls: 600 } })
    .with(Req) // [!code highlight]
    .exec(async function (req) {
      return await this.webhookEventService.receiveWebhook(req.headers, await req.text());
    }),
})) {}`}
          />
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "The service refuses or queues, and does the work later. `notSigned` goes in the `.error({})` of the module's dictionary:",
                  ko: "service는 거절하거나 큐에 넣고, 일은 나중에 합니다. `notSigned`는 모듈 dictionary의 `.error({})`에 적습니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/webhookEvent/webhookEvent.service.ts"
            code={`import { type PaymentEvent, WebhookVerifier } from "@apps/myapp/srvkit";
import { serve } from "akanjs/service";

import * as db from "../db";
import { Err } from "../dict";
import type * as sig from "../sig";
import type * as srv from "../srv";

export class WebhookEventService extends serve(db.webhookEvent, ({ service, signal, plug }) => ({
  orderService: service<srv.OrderService>(),
  webhookEventSignal: signal<sig.WebhookEvent>(),
  webhookVerifier: plug(WebhookVerifier),
})) {
  async receiveWebhook(headers: Headers, raw: string) {
    const event = this.webhookVerifier.verify(headers, raw);
    if (!event) throw new Err("webhookEvent.error.notSigned");
    const isOpen = await this.webhookEventModel.receive(event);
    if (isOpen) await this.webhookEventSignal.handleWebhook(event.id, { attempts: 5, backoff: 10_000 });
    return true;
  }
  async handleWebhook(id: string) {
    await this.transaction(async () => {
      if (!(await this.webhookEventModel.finish(id))) return;
      const { type, data } = await this.webhookEventModel.getWebhookEvent(id);
      const { orderId, amount } = data as PaymentEvent["data"];
      if (type === "payment.paid") await this.orderService.markPaid(orderId, amount);
    });
  }
}`}
          />
          <Docs.Description>{notes(handlerNotes)}</Docs.Description>
        </Scroll.Slide>
        <Divider />

        <Scroll.Slide id="form-return" title={l.trans({ en: "Back From A Payment Page", ko: "결제창에서 돌아오기" })}>
          <Docs.Title>{l.trans({ en: "Back From A Payment Page", ko: "결제창에서 돌아오기" })}</Docs.Title>
          <Docs.Description>
            <div>
              <Docs.CodeText>
                {l.trans({
                  en: "Some payment pages send the visitor back with a form `POST`. A mutation refuses a form from another site, and one whose browser names no site at all. `crossSite: true` admits both, on this mutation alone. Add it beside `receiveWebhook`, with `Any` from `akanjs/base`:",
                  ko: "방문자를 form `POST`로 돌려보내는 결제창이 있습니다. mutation은 다른 사이트에서 온 form도, 브라우저가 출처를 밝히지 않은 form도 거절합니다. `crossSite: true`를 붙인 mutation만 둘 다 받습니다. `receiveWebhook` 옆에 두고, `Any`는 `akanjs/base`에서 가져옵니다:",
                })}
              </Docs.CodeText>
            </div>
          </Docs.Description>
          <Code.Snippet
            className="w-full"
            title="apps/myapp/lib/webhookEvent/webhookEvent.signal.ts"
            code={`returnFromPayment: mutation(Any, { guards: [Public], crossSite: true }) // [!code highlight]
  .with(Req)
  .exec(async (req) => {
    const form = new URLSearchParams(await req.text());
    return Response.redirect(\`/order/\${encodeURIComponent(form.get("orderId") ?? "")}\`, 303);
  }),`}
          />
          <Docs.Description>
            {notes(returnNotes)}
            <Docs.SubSubTitle>{l.trans({ en: "Related pages", ko: "함께 볼 페이지" })}</Docs.SubSubTitle>
            <Docs.LinkGrid
              items={[
                {
                  href: "/cheatsheet/interface/public-api#send-webhooks",
                  title: l.trans({ en: "Send Webhooks", ko: "Webhook 보내기" }),
                  desc: l.trans({
                    en: "The other side: call an address a customer gave you, in order and again.",
                    ko: "반대쪽입니다. 고객이 준 주소로 순서대로, 될 때까지 보냅니다.",
                  }),
                },
                {
                  href: "/references/cli/tunnel",
                  title: l.trans({ en: "Tunnel CLI", ko: "터널 CLI" }),
                  desc: l.trans({
                    en: "A public address for the handler while you write it.",
                    ko: "핸들러를 만드는 동안 쓸 공개 주소입니다.",
                  }),
                },
                {
                  href: "/cheatsheet/performance/queue",
                  title: l.trans({ en: "Queueing", ko: "큐" }),
                  desc: l.trans({
                    en: "Retries, delays and which server runs the work.",
                    ko: "재시도와 지연, 그리고 일을 맡을 서버.",
                  }),
                },
                {
                  href: "/conventions/module/signal",
                  title: l.trans({ en: "Signal", ko: "signal" }),
                  desc: l.trans({
                    en: "Every option of an endpoint, `crossSite` among them.",
                    ko: "`crossSite`를 포함한 endpoint의 모든 옵션.",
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
