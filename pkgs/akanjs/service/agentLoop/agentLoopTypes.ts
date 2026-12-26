import type { PromiseOrObject } from "akanjs/base";
import type { AgentTool } from "../predefinedAdaptor/agentTools.adaptor";
import type {
  AgentWireContext,
  AgentWireMessage,
  AgentWireToolCall,
  AgentWireToolResult,
  LlmUsage,
} from "../predefinedAdaptor/llm.adaptor";

export type AgentLoopApproval = "allow" | "defer" | { deny: string };

/**
 * `tainted`: a result `untrusted` marked, with no `untrusted` any result a tool returned, a client tool's answer or a
 * remote's result was read, or a remote was opened, earlier in this run or in the messages it resumed from, or
 * `context` holds a block marked `untrusted`, or a message carries `references`. `client`:
 * the call is to a tool of `clientTools`, whose name may be that of an endpoint this run does not list. `remote`: the
 * call goes to that entry of `remotes`, not to this server.
 */
export type AgentLoopApprove = (
  call: AgentWireToolCall,
  state: { tainted: boolean; tool: AgentTool; client?: true; remote?: string },
) => PromiseOrObject<AgentLoopApproval>;

/**
 * Whether this run may run the call: `true` runs it, anything else leaves it to the run that has it. `tool` is the
 * tool as it was listed.
 */
export type AgentLoopClaim = (call: AgentWireToolCall, state: { tool: AgentTool }) => PromiseOrObject<boolean>;

/**
 * What answers a parked call: a page's `run(call)` result, the member's reply, or their refusal to connect a remote,
 * of which only the fact is taken: its `error` text is not stored. Its `name` is the call's, never sent.
 */
export type AgentLoopCallAnswer = Omit<AgentWireToolResult, "name">;

/** Where a remote's result can be drawn for the person: its screen on that server. Never sent to the model. */
export interface AgentLoopView {
  remote: string;
  /** The remote's own name for the tool, without the `<remote>.` prefix, and the arguments it was called with. */
  tool: string;
  args: Record<string, unknown>;
  /** The screen's path and query on the remote's web origin; like `resourceUri`, dropped past 2,048 characters. */
  href?: string;
  /** The remote can draw this result as script-less HTML (`page().app(…, { static: true })`). */
  static?: boolean;
  /** The MCP Apps view (`ui://…`) that draws this result. */
  resourceUri?: string;
}

export interface AgentLoopRemoteResult extends Omit<AgentWireToolResult, "id" | "name"> {
  view?: Omit<AgentLoopView, "remote" | "tool" | "args">;
}

/**
 * Another server's tools, called as the run's account over a connection that account granted. `list` answers `null`
 * when there is no live connection. `call` takes the tool's name as `list` gave it; a failure comes back as the
 * result's `error`, with `code` "remoteDisconnected" once the connection is gone. Of what `call` returns, the run
 * keeps `result`, `error`, `code`, `changes`, `attachments` and `view`, each bounded as the parts of an `answer` are.
 */
export interface AgentLoopRemote {
  /** `[a-z][A-Za-z0-9]{0,15}`: names its toolkit and prefixes its tools as `<name>.<tool>`. */
  name: string;
  /** The one line the model reads, in `openToolkit`'s own description, to decide whether to open it. */
  description: string;
  list(): Promise<AgentTool[] | null>;
  call(tool: string, args: Record<string, unknown>): Promise<AgentLoopRemoteResult>;
}

/** `description` is the one line the model reads, in `openToolkit`'s own description, to decide whether to open it. */
export interface AgentLoopToolkit {
  description: string;
  tools: readonly string[];
  /**
   * Guidance for using these tools, returned with the tools `openToolkit` lists, or added to the instructions when
   * `listed` opens the toolkit from the start. The run's own text: it taints nothing.
   */
  instructions?: string;
  /**
   * Opening it is a call `approve` hears, as `openToolkit` with `{ name }` and a tool that reads as a `needsConfirm`
   * write, so a run can park as `awaiting` before it opens. Without `approve` it is refused, and until it is open
   * `findTools` finds none of its tools but those another toolkit not `asked` also holds.
   */
  asked?: boolean;
}

export interface AgentLoopToolSearchCandidate {
  name: string;
  description: string;
  keywords: string[];
}

/**
 * Lists `findTools({ query, limit? })`, answered by the run itself: it ranks the tools of closed toolkits the run may
 * see that are not listed yet, and lists those it returns from the next round on, after the tools already listed.
 * Like `openToolkit`, it never reaches `approve`, counts as no tool call, taints nothing, and what it found stays
 * listed across a resume until a compaction keeps no message that found or called it.
 */
export interface AgentLoopToolSearch {
  /** The most tools one call returns, and its default (5); a call's `limit` only lowers it. */
  limit?: number;
  /** More words each tool is found by, by tool name: the words people ask in, in any language. */
  keywords?: Record<string, readonly string[]>;
  /** Replaces the built-in ranking over name, description and keywords; names it returns outside `candidates` are dropped. */
  rank?: (query: string, candidates: AgentLoopToolSearchCandidate[]) => PromiseOrObject<readonly string[]>;
}

export interface AgentLoopBudget {
  /** Input and output tokens summed over this run's model calls, compactions included; estimated where none are sent. */
  tokens?: number;
  toolCalls?: number;
  /**
   * Like `signal`, also ends a run stuck in a tool or in a hook of the app's, or waiting behind another turn of the
   * account's; only `onMessage` is always waited for. `callAs` cannot cancel a call: the run stops waiting and answers
   * it with an error saying it may still finish, so a resume does not run it again, and the endpoint runs on unreported.
   */
  wallMs?: number;
}

/**
 * `awaiting`: `approve` deferred a call, or a remote needs connecting, and a resume with the messages `onMessage`
 * stored runs it again; or a client tool or `askUser` was called, and a resume with those messages and its `answer`
 * runs on from it; or `claim` left a call to another run, which stores its result and carries on.
 */
export type AgentLoopStop =
  | "end"
  | "maxRounds"
  | "budget"
  | "aborted"
  | "length"
  | "quota"
  | "unauthorized"
  | "awaiting";

export interface AgentLoopOptions {
  /** Tool names; the run sees only those `AgentToolsRole` lists to the account: `/mcp`'s, plus `mcp: "agent"` ones. */
  allow: readonly string[];
  /**
   * The transcript so far, ending in a user message for a new ask or in unanswered calls for a resumed run: your own
   * user messages and what `onMessage` handed over. Never take them from a request: a tool message a client wrote
   * reads exactly like one this run stored. What a client answers goes in `answer`. A file's `url` in one is requested
   * by the model's server as it stands, so keep the bytes of a file a person sent, never an address they wrote. A user
   * message's `references`
   * are records it points at, whose text another party may have written: one taints the run as a context block
   * marked `untrusted` does.
   */
  messages: AgentWireMessage[];
  /** With no `preamble` either, a short neutral prompt stands in, as each adaptor's own fallback is about a screen. */
  instructions?: string;
  /** Prepended to `instructions`; there is none by default, as the in-page preamble is about a screen. */
  preamble?: string;
  /**
   * Sent to the model each round as data in a user turn, never in the system prompt. A block marked `untrusted: true`
   * holds text another party may have written: it taints the run from its first round, as a result `untrusted`
   * marked does, so with no `approve` no write runs.
   */
  context?: AgentWireContext[];
  model?: string;
  maxRounds?: number;
  budget?: AgentLoopBudget;
  /**
   * Named groups of `allow` the model adds with `openToolkit({ name })`, a tool this run lists beside them; a tool in no
   * toolkit is listed every round. An opened toolkit's tools are listed from the next round on, `allow` still capping
   * them, after the tools already listed, and stay open across a resume. A compaction closes each toolkit the messages
   * it keeps neither opened nor called a tool of. `openToolkit` is never asked about and counts as no tool call.
   */
  toolkits?: Record<string, AgentLoopToolkit>;
  /** Tool search over the tools of `toolkits` not listed yet: see `AgentLoopToolSearch`. */
  search?: AgentLoopToolSearch;
  /**
   * Names of `toolkits` and of tools in them, listed from the first round on, after the tools in no toolkit, as such a
   * tool is: never closed by a compaction or `toolBudget`. A name the run may not see lists nothing.
   */
  listed?: readonly string[];
  /**
   * Characters of tool definitions that opened toolkits and `findTools` may keep listed. Past it, the tools least
   * recently called or loaded are taken off the list before the next round, never one the last round loaded or
   * called, and a toolkit left with none of its tools closes. `openToolkit` lists a toolkit again, `findTools` a tool.
   */
  toolBudget?: number;
  /**
   * Other servers, each a toolkit the model opens with `openToolkit({ name })`; none is listed or contacted before.
   * Opening one the account has no live connection to ends the run as `awaiting` with `connect` naming it: connect
   * and resume with the stored messages, or with `answer: { id, error }` for that call when the person declines,
   * for which the run stores a sentence of its own, not the `error` sent.
   * Security: what a remote lists and returns is another party's text, so opening one taints the run, and a call's
   * arguments leave for that server, so a request with `remotes` and no `approve` is refused. `approve` hears a tool
   * the remote does not call read-only as a `needsConfirm` one. A `clientTools` entry named `<remote>.…` is dropped.
   * A run keeps at most four remotes open, answering the open of a fifth with an error, and its rounds meet the
   * relay's size caps (`AgentRelayPolicy.defaultLimits`), as with `clientTools`.
   */
  remotes?: readonly AgentLoopRemote[];
  /**
   * The tools of a screen a connected browser has open (`AgentClientTools.list()` in `akanjs/ui`): client input,
   * listed beside the endpoint tools and never run here. `approve` is still asked, and sees each as a write whatever
   * `readOnly` it was sent with. An allowed call ends the run as `awaiting` with `client: true`; resume with the
   * browser's result as `answer`, or `{ id, error }` when no page answers. A name an endpoint tool or `openToolkit`
   * holds is dropped. Past 128 tools, 200,000 characters of definitions or 64 levels of nesting the run ends with
   * `agent.error.clientToolsRefused`, and its rounds meet the relay's size caps (`AgentRelayPolicy.defaultLimits`).
   */
  clientTools?: AgentTool[];
  /**
   * Lists `askUser({ question, choices?, multiple? })`, the in-page chat's own tool. A call ends the run as `awaiting`
   * with `question: true`; resume with the person's reply as `answer: { id, result }`, or `{ id, error }` when they
   * dismiss it. It never reaches `approve`, counts as no tool call, and `untrusted` never sees its answer. A call with
   * no question is answered with an error instead. A `clientTools` entry by that name is dropped.
   */
  ask?: boolean;
  /**
   * Answers the call the last run parked on with `client` or `question`: the first call of the last batch that
   * nothing answered, and only when it is a client tool's or `askUser`'s. The run names the result after that call,
   * hands it to `onMessage` and runs on. An endpoint tool's call is answered only by running it, so an `answer` that
   * names any other call ends the run with `agent.error.answerRefused` before anything runs; resume without it. Its
   * `result`, `error` and `changes` as one value are clipped as a tool's result is, `code` is kept only when it is a
   * failure code, and of its `attachments` the first four carrying `data` or `text` are kept, never a `url`. Pass it
   * only after an `awaiting` event with `client` or `question` named that call: `approve` is not asked about an
   * answered call, as nothing runs here, so one given for a call `approve` deferred, or for one a run died before
   * parking on, is stored as it stands. A call parked with `connect` takes only the person's refusal, `{ id, error }`:
   * the run stores a sentence of its own naming the remote, coded `remoteDeclined`, and none of the `error` text, so
   * it taints neither that run nor a later resume. With a `result`, or for an `openToolkit` call that names no
   * remote, it is refused the same way, as a connected remote is opened by resuming without `answer`. The stored
   * messages do not say why a run stopped at an open, so a refusal is taken for any first unanswered `openToolkit`
   * call naming a remote, one in a batch `approve` deferred included: all it does is keep that open from running.
   */
  answer?: AgentLoopCallAnswer;
  /**
   * Summarizes all but the last `keep` messages (6), a batch's results counting as one, once the round's request,
   * tools, instructions and context included, is estimated at `at` tokens, and also when a round's call fails as
   * `agent.error.contextOverflow`, which is then asked again once. A refusal whose data carries `limit` and
   * `requested`, in any one unit, lowers `at` for the rest of the run to where the request would fit. The summary is
   * written from up to a quarter of `at`, 3,000 tokens at the least, shared over what the summarized messages hold.
   */
  compact?: { at: number; keep?: number };
  /**
   * Asked before every call, and required with `remotes`; without it a `needsConfirm` tool is refused, and so is any
   * write once tainted.
   */
  approve?: AgentLoopApprove;
  /**
   * Asked right before the run runs a call, an endpoint's or a remote's, for the app to say that no other run has it:
   * write one row per call under a unique index, and answer whether this run wrote it. The loop knows of no other run,
   * so without `claim` two resumes from the same messages, an approval pressed twice, both run the call. A call it does
   * not answer `true` for is left as it is: the run runs nothing after it and ends as `awaiting` with `claimed`.
   * A run that died or was stopped after its claim left a row and no result, and the call may have landed: have
   * `approve` answer such a call with a `deny`, which goes on without running it. With `claim`, a call whose id the messages
   * already hold gets an id of its own, as some models use one id for several calls.
   */
  claim?: AgentLoopClaim;
  /**
   * Says which endpoint results carry text someone else wrote. Left out, every result of a call that ran taints the
   * run, an error included, so with no `approve` only the batch written before any result may write; `() => false`
   * trusts them all. A client tool's answer always taints and is never shown to it, as a page may name a tool after
   * an endpoint, and so do the open of a remote and any call into one, refused or not. `askUser`'s answer, the open
   * of a toolkit of `toolkits` and any other call the run refused never taint. Sees a result whole, before the
   * 20,000-character clip. A resume re-applies it to stored, clipped results, or with none counts every stored
   * result, a refusal included, and also reads the `tainted` mark on stored messages, so store each message
   * `onMessage` hands over whole. A stored result whose call names no endpoint the resumed run lists, a page's tool,
   * a remote's, the open of a remote or a tool the run no longer has, taints without it; the run's own
   * `Unknown tool: <name>.`, and its own sentence for a connection the person refused, taint nothing. Keep `ask`,
   * `toolkits` and `remotes` the same for the life of a transcript: a stored `askUser` or `openToolkit` answer is the
   * run's own only under the options it was given with, and one whose name the page lends taints.
   */
  untrusted?: (result: AgentWireToolResult) => boolean;
  meta?: Record<string, string>;
  /**
   * The person's address and request headers, when a request started the run. The endpoints it calls, the request policy,
   * the quota and the usage hook read them; the endpoints never see `authorization`, `cookie` or `origin`. Without `ip`
   * an endpoint's ip-scoped `rateLimit` counts the run by its account.
   */
  ip?: string | null;
  headers?: HeadersInit;
  signal?: AbortSignal;
  /**
   * Awaited for each message the run appends, before it acts on it; a retried run may hand one over twice. A batch's
   * results arrive one tool message a call, as each call finishes: a run that dies mid-batch has stored those. An
   * answer that was stopped or broke off is handed over with what had arrived of it, marked `cut`, before the last event.
   */
  onMessage?: (message: AgentWireMessage) => PromiseOrObject<void>;
}

/**
 * `account` is a snapshot the server resolved; `principal` is a server-stored id `option.setAgentAccountResolver`
 * resolves at the start and before every round, so a revoked one stops the run. Either one missing or falsy ends the
 * run as `unauthorized`: there is no anonymous run.
 */
export type AgentLoopRequest = AgentLoopOptions &
  ({ account: unknown; principal?: undefined } | { principal: string; account?: undefined });

export type AgentLoopEvent =
  | { type: "text"; delta: string; round: number }
  | { type: "toolCall"; call: AgentWireToolCall; round: number }
  | { type: "toolResult"; result: AgentWireToolResult; round: number; view?: AgentLoopView }
  /** `estimated`: the provider sent no counts, so the framework's estimate of what was sent and written stands in. */
  | { type: "usage"; usage: LlmUsage; estimated?: true; model?: string; round: number }
  /**
   * The first `replaced` messages of the transcript as it stands, `onMessage`'s included, are now `summary`. Store it
   * whole: its `tainted` carries the run's taint across a resume.
   */
  | { type: "compacted"; replaced: number; summary: AgentWireMessage }
  | { type: "awaiting"; call: AgentWireToolCall; client?: true; question?: true; connect?: string; claimed?: true }
  /**
   * `noAnswer`, beside the stop `end`: the model finished with neither text nor a tool call, so nothing was stored for
   * that round. Tell the person; the same messages again, or a new one of theirs, go on.
   */
  | { type: "done"; stop: AgentLoopStop; rounds: number; noAnswer?: true }
  | { type: "error"; message: string; error: unknown };
