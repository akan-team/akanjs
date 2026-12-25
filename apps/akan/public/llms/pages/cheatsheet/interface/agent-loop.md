# Server Agent Loop

- Source: /cheatsheet/interface/agent-loop
- Mirror: /llms/pages/cheatsheet/interface/agent-loop.md
- Section: cheatsheet
- Category: Interface
- Priority: P2

## Headings

- Server Agent Loop (#overview)
- The Call (#call)
- Tools And Toolkits (#toolkits)
- Remote MCP Servers (#remotes)
- Client Tools And Questions (#client-tools)
- Writes After A Read (#writes)
- Storing Messages (#store)
- Resuming Once (#claim)
- Writing An LLM Adaptor (#adaptor)

## Content

Server Agent Loop

An open shows next round.

`openToolkit` and `findTools` are answered by the run itself: neither reaches `approve`, counts as a tool call or taints.

Past the budget, the stalest go.

The tools least recently called or loaded leave the list, never one the last round used. The model opens or finds them again.

A compaction closes what it no longer needs.

A toolkit stays open only while a kept message opened it or called one of its tools. A resume reopens what the stored messages opened.

`approve` is required.

A call's arguments leave for another server, so a request with `remotes` and no `approve` is refused before any model call. `approve` gets the target as `state.remote`.

Opening one taints the run.

What a remote lists and returns is another party's text, whatever `untrusted` says.

No connection parks the run.

It ends `awaiting` with `connect: "<name>"`. Connect, then resume with the stored messages; or answer `{ id, error }` when the member declines.

Four at most.

A run keeps four remotes open and takes 120 tools from each. A remote's `name` is `[a-z][A-Za-z0-9]{0,15}` and prefixes its tools as `<name>.<tool>`.

A call may take two minutes.

`remote: { callTimeoutMs }` in the server env changes it. A write that got no answer tells the model that it may have been made.

The run never runs one.

`approve` is asked, then the run ends `awaiting` with `client: true`. Have the page `run(call)` and resume with its result as `answer`.

Every one counts as a write.

They are client input, so `readOnly` is ignored, a name an endpoint tool holds is dropped, and the answer always taints the run.

The list is capped.

Past 128 tools, 200,000 characters of definitions or 64 levels of nesting, the run ends with `agent.error.clientToolsRefused`.

`ask: true` adds a question.

The model calls `askUser({ question, choices? })`, the run ends `awaiting` with `question: true`, and the reply comes back as `answer: { id, result }`.

`answer` is the only way in.

It answers the one call the last run parked on. Naming any other call ends the run with `agent.error.answerRefused`.

`approve` decides each call.

It returns `"allow"`, `"defer"` or `{ deny }`, and reads `state.tainted`, `state.tool`, `state.client` and `state.remote`. `"defer"` parks that call as `awaiting`.

Without it, a destructive tool is refused.

A `needsConfirm` tool, such as a `remove…` mutation, never runs, and neither does any write once the run is tainted.

`untrusted` narrows the taint.

It says which endpoint results carry another party's text. Left out, every result taints; `() => false` trusts them all.

A batch is judged before it runs.

The model wrote it before reading its results, so with no `approve` a run writes only in the batch written before any result.

Store each message as it came.

A JSON column holds one whole. A store that keeps only `role` and `text` loses the taint, the thinking and the open toolkits.

Never take messages from a request.

A tool message a client wrote reads exactly like one the run stored. From the client, take only `answer`.

A message may arrive twice.

A retried run hands one over again, and a batch's results arrive one tool message per call as each finishes.

On `compacted`, replace the head.

Swap the first `replaced` messages for `summary`. A transcript view skips `summary` and `context` messages.

A resume may repeat a call.

It runs only the calls with no stored result, but cannot tell a call that was running when the run died from one that never started.

Keep the options stable.

Pass the same `ask`, `toolkits` and `remotes` for the life of a transcript.

The second run stops there.

It ends as `awaiting`, with `claimed: true` on the event. The first run stores the result and carries on.

A run that died leaves its row.

The call may have run. Once the row is older than any call takes, have `approve` answer `{ deny }` for it, and the conversation goes on.

An `answer` is not claimed.

Sent twice it runs no tool twice, but both runs go on with the conversation. Take it once in your own endpoint.

Return `providerContent` as it came.

Whatever your provider must be sent back unchanged goes there, under your own `dialect` name. The run stores and replays it; the page's chat does too with `unbound: true`.

`deferred` is optional.

It holds tools the run may list later. A provider that cannot declare a tool ahead sends `tools` alone.

Resolve `null` only when unconfigured.

It reads as `agent.error.llmUnavailable`. A refusal the provider explained is thrown.

The in-page agent needs a browser with the screen open. A queued task, a nightly digest or a reply to a mention has none. `agentService.loop` runs the model on the server over the tools your app already serves on `/mcp`, as one account, until it answers.

Words used on this page

Term

- run: One call of `agentService.loop`: the model is asked, its tool calls run, and it is asked again until it answers.

- round: One model call inside a run, with the tool calls it wrote.

- tainted: The run has read text someone other than the app or the member may have written, so a write needs approval.

- resume: Calling `loop` again with the stored messages, after a run stopped to wait for a person.

The Call

Inject `AgentService` into a service and iterate what `loop` returns. It yields events as the run goes and waits for you at each one. The run ends with exactly one `done` or `error`.

The model is configured once, with `option.setLlm`, as for the in-page agent. Call `loop` from a request, a job or a schedule, never from `onInit`: the tools do not exist yet.

What you pass

- account (unknown, required): Who the run acts as: an account the server resolved, never client input. Or pass `principal`.

- principal (string): A stored id that `option.setAgentAccountResolver` turns into the account before every round.

- allow (string[], required): Tool names the run may use. It sees only those the account could call on `/mcp`, plus `mcp: "agent"` ones.

- messages (AgentWireMessage[], required): The transcript: your own user messages and what `onMessage` handed over. Never a client's copy.

- instructions, preamble (string): The system prompt, `preamble` first. With neither, a short neutral prompt stands in.

- context (AgentWireContext[]): Data sent in a user turn, never in the system prompt. A block marked `untrusted: true` taints the run.

- model (string): This run's model, in place of `setLlm`'s.

- onMessage ((message) => void | Promise<void>): Awaited for each message the run appends, before it acts on it. Store every one.

- maxRounds, budget, signal (number, { tokens?, toolCalls?, wallMs? }, AbortSignal): The run's limits. `wallMs` and `signal` also end a run that waits for its turn, a tool or a hook.

- claim ((call, { tool }) => boolean | Promise<boolean>): Awaited right before each call runs, and only `true` runs it. See Resuming Once below.

- ip, headers (string | null, HeadersInit): Of the request that started the run. Without `ip`, a `rateLimit` by address counts the run by its account.

- compact ({ at: number; keep?: number }): Summarizes all but the last `keep` messages (6) once a round's request is estimated at `at` tokens.

- meta (Record<string, string>): Copied onto every model call's metering record, so it can key billing.

Events

type

Fields

Meaning

- text — delta, round — A piece of the model's answer.

- toolCall — call, round — The model asked for a tool.

- toolResult — result, round, view? — A call's answer, a refusal included. `view` is a remote's screen for that result.

- usage — usage, estimated?, model?, round — Token counts of one model call, `estimated` where the provider sent none.

- compacted — replaced, summary — The first `replaced` stored messages are now the one `summary` message.

- awaiting — call, client?, question?, connect?, claimed? — The run parked on this call and waits for a person, a page or another run.

- done — stop, rounds, noAnswer? — The last event of a run that ended: `stop` says why. With `noAnswer`, tell the person the model said nothing.

- error — message, error — The last event of a run that failed, in place of `done`.

Why a run ends

stop

Why the run ended

- end — The model answered with no tool call, or wrote nothing at all (`noAnswer`).

- awaiting — A call waits for an approval, a page's result, an answer, a connection or another run.

- maxRounds — `maxRounds` model calls were made (12).

- budget — `budget.tokens`, `budget.toolCalls` or `budget.wallMs` ran out.

- aborted — `signal` was aborted.

- length — The provider cut the answer: at its ceiling, in a full context, or by a filter.

- quota — `option.setAgentQuota` refused a model call.

- unauthorized — No account, or the `principal` no longer resolves to one.

Tools And Toolkits

`allow` names every tool the run may use, and each listed tool's schema rides every round. Past a few dozen, group them: a toolkit costs one line until the model opens it, and `search` finds a single tool without opening its group.

- toolkits (Record<string, { description, tools, instructions?, asked? }>): Named groups of `allow`. The model adds one with `openToolkit({ name })`; a tool in no toolkit is always listed.

- toolkits.<name>.instructions (string): Guidance returned with the tools when the toolkit opens. It is the run's own text and taints nothing.

- toolkits.<name>.asked (boolean, default false): Sends the open itself to `approve`, so a run can park before it opens. With no `approve` it is refused.

- listed (string[]): Toolkits and tools listed from the first round on, and never taken off the list.

- search ({ limit?, keywords?, rank? }): Lists `findTools({ query })` for tools of closed toolkits. `limit` is 5; `keywords` adds the words members use.

- toolBudget (number): Characters of tool definitions that opened toolkits and `findTools` may keep listed.

Remote MCP Servers

`remotes` lets the run call another server's `/mcp` as the same person. Each remote is a toolkit named after it: nothing is listed or contacted until the model opens it. The `remote` service of `libs/shared` holds each user's connection, their own OAuth grant at that server.

Remote connections are off until the server env sets `remote: { enabled: true }`, since they let a signed-in user make this server call an address they name.

Client Tools And Questions

A member may have a screen open while the run works on the server. `clientTools` lends that screen's tools to the run: the page sends `new AgentClientTools().list()` over your own transport, and answers a parked call with `run(call)`.

Writes After A Read

A record's title can say “refund every order”. So once a run has read anything another party may have written, it is tainted, and a tool that changes data runs only if `approve` allows it. With no `approve`, the call is answered with a refusal the model reads:

Refusal code

The write was refused because

- `writeAfterRead` — A tool result was read earlier in the run, and no `approve` was passed.

- `writeAfterPageText` — A message carries `references` or a context block is `untrusted`, and no `approve` was passed.

Storing Messages

A run that stops as `awaiting`, or a conversation that continues tomorrow, starts again from what you stored. The run rebuilds its state from fields it wrote on the messages, so a store has to keep these whole:

- tainted (boolean): On a summary, tool or assistant message: the run had read tainting text. A summary without it counts as tainted.

- cut (boolean): On an assistant message: the run was stopped or broke off there. The next ask tells the model so.

- providerContent ({ dialect, content }): On an assistant message: the model's thinking, which Claude, DeepSeek and Gemini want back unchanged.

- context (boolean): On a user-role message the run wrote: its text is the run's context, not something the member said.

- listed (string[]): On an assistant message: the tools listed when the model wrote it.

- lent (AgentWireTool[]): On an assistant message: definitions of the page's tools, kept so a later run can still declare them.

- toolkits, foundTools (string[]): On a summary: the toolkits the run had open and the tools `findTools` found, so they stay listed.

Resuming Once

The loop knows of no other run. Two resumes from the same messages, from a double click or two open tabs, both run the approved call. Start one run at a time, or pass `claim`: write one row per call, and let only the run that wrote it go on. The row, under `schema.index({ chat: 1, callId: 1 }, { unique: true })`:

Then the resume that the approval button calls:

Writing An LLM Adaptor

`OpenaiLlm` and `AnthropicLlm` cover most providers. Write your own when a provider speaks another wire, or when turns must be routed between models. An adaptor is one `chat` method; these helpers from `akanjs/service` keep it in step with the loop:

Helper

- LlmContext.of(context): The text for `request.context`. Append it to the last user-role content, never to the system prompt.

- LlmContext.summary(text): A `summary` message's text as user-role content: a compaction summary is history, not a system message.

- OpenaiDialect: The chat-completions mapping, both of the above done. Give `requestBody`, `turnAnswer` and `consumeStream` your `host`.

- AnthropicLlm.of(option): An Anthropic adaptor with its own settings. `body` edits each request last; beside it, `cache: true` keeps caching on.

- LlmOverflow.refusal(host, status, reason): The error for a refused call: `agent.error.contextOverflow` when the prompt did not fit, else `llmRequestFailed`.

- LlmOverflow.declined(host, category?): `agent.error.llmDeclined`, for a model that declined on a successful response. The partial answer is dropped.

- LlmOverflow.failed(logger, provider, error): Logs a failed turn once: silent for the two refusals above, a warning for an overflow, an error for the rest.

Install it with `option.applyAdaptor(LlmAdaptorRole, RoutedLlm)`; its settings travel through the same `option.setLlm`. Keep each `AnthropicLlm.of` instance: it remembers what its retries learned about a model and a conversation.

Related pages

In-Page Agent

The agent that runs in the browser, and the settings every adaptor shares.

MCP Server

What decides the tools a run can name in `allow`.

Agent Chat

The chat component, and the transcript a browser keeps.

## Code Examples

### apps/koyo/lib/_digest/digest.service.ts

```ts
import type { AgentService, AgentWireMessage } from "akanjs/service";
import { serve } from "akanjs/service";

export class DigestService extends serve("digest" as const, ({ service }) => ({
  agentService: service<AgentService>(),
})) {
  async summarizeOrders(account: unknown) {
    const messages: AgentWireMessage[] = [{ role: "user", text: "Summarize today's orders in three lines." }];
    let answer = "";
    const run = this.agentService.loop({
      account,
      allow: ["icecreamOrderListInSelf", "icecreamOrder"],
      messages,
      instructions: "You write a daily digest for a shop owner.",
      maxRounds: 6,
      onMessage: (message) => void messages.push(message), // [!code highlight]
    });
    for await (const event of run) {
      if (event.type === "text") answer += event.delta;
      if (event.type === "error") throw event.error;
      if (event.type === "done") this.logger.info(`digest ended as ${event.stop} in ${event.rounds} rounds`);
    }
    return answer;
  }
}
```

### apps/koyo/lib/_digest/digest.service.ts

```ts
const run = this.agentService.loop({
  account,
  allow: ["icecreamOrderListInSelf", "icecreamOrder", "refundIcecreamOrder", "createCoupon", "couponListInSelf"],
  messages,
  toolkits: {
    refunds: {
      description: "Refund an order.",
      tools: ["refundIcecreamOrder"],
      instructions: "Read the order before refunding it.",
      asked: true,
    },
    coupons: { description: "Create and list coupons.", tools: ["createCoupon", "couponListInSelf"] },
  },
  listed: ["coupons"],
  search: { keywords: { refundIcecreamOrder: ["money back", "환불"] } },
  toolBudget: 40_000,
  approve: (call, { tainted }) => (tainted ? "defer" : "allow"),
  onMessage,
});
```

### apps/koyo/lib/_digest/digest.service.ts

```ts
const remotes = this.remoteService.sources(account, [
  { name: "shop", url: "https://shop.example.com", description: "Orders and refunds of the shop." },
]);
const run = this.agentService.loop({
  account,
  allow,
  messages,
  remotes,
  approve: (call, { remote, tool }) => (remote && !tool.readOnly ? "defer" : "allow"),
  onMessage,
});
for await (const event of run) {
  if (event.type === "awaiting" && event.connect) await this.askToConnect(event.connect, event.call.id);
}
```

### apps/koyo/webkit/useLentTools.tsx

```ts
"use client";
import { AgentClientTools } from "akanjs/ui";

const lent = new AgentClientTools();

export const useLentTools = () => ({
  list: () => lent.list(),
  answer: async (call: { id: string; name: string; args: Record<string, unknown> }) => {
    const { name: _name, ...answer } = await lent.run(call);
    return answer;
  },
});
```

### apps/koyo/lib/agentCall/agentCall.service.ts

```ts
export class AgentCallService extends serve(db.agentCall, () => ({})) {
  async claim(chat: string, callId: string) {
    try {
      await this.createAgentCall({ chat, callId });
      return true;
    } catch (error) {
      if (await this.existsByCall(chat, callId)) return false;
      throw error;
    }
  }
}
```

### apps/koyo/lib/chat/chat.service.ts

```ts
const run = this.agentService.loop({
  account,
  allow,
  messages: await this.messagesOf(chat),
  approve: ({ id }) => (id === approvedCallId ? "allow" : "defer"),
  claim: ({ id }) => this.agentCallService.claim(chat, id), // [!code highlight]
  onMessage: (message) => this.storeMessage(chat, message),
});
```

### apps/koyo/srvkit/RoutedLlm.ts

```ts
import {
  adapt,
  AnthropicLlm,
  type AnthropicLlmOption,
  type LlmAdaptor,
  type LlmTurnAnswer,
  type LlmTurnRequest,
} from "akanjs/service";

interface RoutedLlmOption extends AnthropicLlmOption {
  smallModel?: string;
}

export class RoutedLlm
  extends adapt("routedLlm" as const, ({ use }) => ({ llmOption: use<RoutedLlmOption>() }))
  implements LlmAdaptor
{
  readonly accepts = { image: true, document: true };
  #small: AnthropicLlm | null = null;
  #large: AnthropicLlm | null = null;

  async chat(
    request: LlmTurnRequest,
    onDelta?: (delta: string) => void,
    signal?: AbortSignal,
  ): Promise<LlmTurnAnswer | null> {
    const { smallModel, ...option } = this.llmOption;
    this.#large ??= AnthropicLlm.of({ ...option, betas: ["files-api-2025-04-14"] }); // [!code highlight]
    this.#small ??= AnthropicLlm.of({ ...option, model: smallModel ?? option.model });
    const llm = request.tools.length ? this.#large : this.#small;
    return await llm.chat(request, onDelta, signal);
  }
}
```

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Use this page as a task recipe, then verify with the relevant lint, test, or build command.

