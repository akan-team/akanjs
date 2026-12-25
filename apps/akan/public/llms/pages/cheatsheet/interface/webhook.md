# Webhook

- Source: /cheatsheet/interface/webhook
- Mirror: /llms/pages/cheatsheet/interface/webhook.md
- Section: cheatsheet
- Category: Interface
- Priority: P2

## Headings

- Receive A Webhook (#overview)
- Check The Signature (#signature)
- One Row Per Event (#one-row)
- Answer, Then Work (#handler)
- Back From A Payment Page (#form-return)

## Content

Webhook

Another provider, another format.

This is the Standard Webhooks format, which many share. For others change the header names, the signed text and the encoding, and keep the rest.

Compare with `timingSafeEqual`.

`===` answers sooner the earlier two texts differ, and that time tells a caller how close a guess was.

Without a secret, every call is refused.

Set `PAYMENT_WEBHOOK_SECRET` where the server runs. An empty key would be one that anyone can sign with.

A form-encoded call works the same.

Check the signature first, then read `new URLSearchParams(raw)` in place of `JSON.parse(raw)`.

The event's id is the row's id.

Two deliveries at once write the same row, so there is nothing to look up first and nothing to lock.

`receive` is `false` once the work is done.

Until then a repeat answers `true` and queues again, which heals a server that stopped between the row and the queue.

Remove the module's five screens.

Nobody looks at these rows, so `WebhookEvent.*.tsx` can go. Then run `akan sync myapp`.

Declare no `.body()` argument.

Akan would read the body to fill it, and the signature covers the exact text that was sent. `.with(Req)` hands you the call unread.

Shut the slice.

A new module lets anyone read its rows, and these hold what the provider told you.

The row and the order change together.

If the work throws, the transaction takes `done` back, and the next try or the next delivery does it. An outside call goes in `this.afterCommit()`.

Events arrive out of order.

A refund may come before its payment. Where that matters, ask the provider for the payment's state now and store that.

Compare the amount.

`markPaid` is one write of yours: `this.Order.updateOne({ id, amount, status: "waiting" }, { status: "paid" })`. It changes nothing when the amount is not the order's.

No cookie reaches this endpoint.

Any site can make a visitor's browser post here, so `crossSite` leaves the session behind, whoever calls. A guard that asks for a signed-in user refuses every browser.

Change nothing on its word.

Here it only brings the visitor back, and the webhook marks the order. Never trust the caller's address either: it is the visitor's.

If the payment is approved here

check the form's signature, compare the amount with the order, and approve each payment once, as the webhook does.

Receive A Webhook

A webhook is a call from another service to yours: a payment went through, a mail bounced. The caller has no account in your app, so the endpoint is open, and four things decide what its handler looks like:

What can happen

What the handler does

- Anyone can call the address. — Checks the provider's signature over the raw body.

- A copied call is sent again later. — Refuses a time more than five minutes off.

- One event arrives twice, even at the same moment. — Keeps one row per event id.

- The provider stops waiting after a few seconds. — Answers first and works in a queue.

The example marks an order as paid. It assumes an `order` module with an `amount` and a `status`.

Check The Signature

The provider and you share a secret. It signs the id, the time and the body of each call, and you sign the same text and compare:

One Row Per Event

Make a module for the events with `akan create-module webhookEvent myapp` and give it three fields:

Its model writes the row and closes it, each in one statement:

Answer, Then Work

The endpoint takes the raw call. Give the provider its address: `https://myapp.com/api/webhookEvent/receiveWebhook`.

The service refuses or queues, and does the work later. `notSigned` goes in the `.error({})` of the module's dictionary:

Back From A Payment Page

Some payment pages send the visitor back with a form `POST`. A mutation refuses a form from another site, and one whose browser names no site at all. `crossSite: true` admits both, on this mutation alone. Add it beside `receiveWebhook`, with `Any` from `akanjs/base`:

Related pages

Tunnel CLI

A public address for the handler while you write it.

Queueing

Retries, delays and which server runs the work.

Signal

Every option of an endpoint, `crossSite` among them.

## Code Examples

### apps/myapp/srvkit/webhookVerifier.ts

```ts
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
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
    if (!this.#isSigned(`${id}.${timestamp}.${raw}`, headers.get("webhook-signature") ?? "")) return null;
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
}
```

### apps/myapp/lib/webhookEvent/webhookEvent.constant.ts

```ts
import { Any, enumOf } from "akanjs/base";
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

export class WebhookEventInsight extends via(WebhookEvent, (field) => ({})) {}
```

### apps/myapp/lib/webhookEvent/webhookEvent.document.ts

```ts
import type { PaymentEvent } from "@apps/myapp/srvkit";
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
}
```

### apps/myapp/lib/webhookEvent/webhookEvent.signal.ts

```ts
import { ID } from "akanjs/base";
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
})) {}
```

### apps/myapp/lib/webhookEvent/webhookEvent.service.ts

```ts
import { type PaymentEvent, WebhookVerifier } from "@apps/myapp/srvkit";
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
}
```

### apps/myapp/lib/webhookEvent/webhookEvent.signal.ts

```ts
returnFromPayment: mutation(Any, { guards: [Public], crossSite: true }) // [!code highlight]
  .with(Req)
  .exec(async (req) => {
    const form = new URLSearchParams(await req.text());
    return Response.redirect(`/order/${encodeURIComponent(form.get("orderId") ?? "")}`, 303);
  }),
```

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Use this page as a task recipe, then verify with the relevant lint, test, or build command.

