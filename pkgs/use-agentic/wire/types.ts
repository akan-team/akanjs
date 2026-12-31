export type JsonSchema = Record<string, unknown>;

export interface PublishedTool {
  name: string;
  description?: string;
  parameters?: JsonSchema;
  needsConfirm: boolean;
}

export interface ResourceDiff {
  name: string;
  value?: unknown;
  error?: string;
  removed?: boolean;
  /** Set by a host that reports less than the whole value, so the model reads the rest through a tool. */
  withheld?: boolean;
}

export type ChatRole = "user" | "assistant" | "tool";

export interface ToolCallRequest {
  id: string;
  name: string;
  args: Record<string, unknown>;
  /**
   * The arguments the model wrote were not JSON: the call is answered with this text as its error, never run, and the
   * model writes it again. Such a turn arrives as `length`, which ends it for a client from before this field.
   */
  argsError?: string;
}

export interface WireToolResult {
  id: string;
  name: string;
  /** What `run` returned. Must be JSON-serializable — it rides the wire back to the model. */
  result?: unknown;
  changes?: unknown[];
  error?: string;
  /**
   * The failure's code, when what the tool threw named one, so the model can branch on it rather than on `error`.
   * Never on a `taint: "source"` tool's result, whose text is fenced as page content.
   */
  code?: string;
  /**
   * Files the call handed the model — a picture it looked at — in the shape a user's attachment takes. A `result`
   * cannot carry one: it reaches the model as JSON text, so a URL is read as letters and base64 as a wall of them.
   * Outside the `ToolOutput` ceiling, and only the latest turn's ride the wire as bytes (`Transcript.wire`).
   */
  attachments?: MessageAttachment[];
}

export interface ToolCallResult extends WireToolResult {
  /** What the call changed on the surface — the whole report for a tool that returns nothing. */
  changes?: ResourceDiff[];
}

/**
 * Why an assistant turn ended. `length` is the provider's own ceiling rather than the model's choice, so the turn
 * is incomplete — a truncated answer and a turn cut off before its tool call finished both arrive this way, and
 * neither is distinguishable from `end` without it.
 */
export type TurnStop = "end" | "toolUse" | "length";

/** What the provider counted for one turn. `input` is the whole prompt, cached part included — what the window held. */
export interface TurnUsage {
  input: number;
  output: number;
}

/**
 * What the backend knows about the model it relays to, each only when it was told: a window it guesses is worse
 * than none, because a guard placed on a wrong number fires at the wrong time and nothing says so.
 */
export interface TurnLimits {
  /** The model's context window, prompt and answer together. */
  window?: number;
  /** The answer ceiling the backend actually requests. */
  output?: number;
}

/**
 * A file the user handed the conversation rather than the screen — which is why it rides a message instead of a
 * tool, the same reason `askUser` belongs to the session and not to the surface.
 *
 * Three carriers, one of which every attachment must have: `data` inlines the bytes, `url` points at something the
 * provider can fetch, and `text` is content somebody already extracted — the only form a text-only model can read.
 * They mirror what the server's own `Msg.image` / `Msg.link` / `Msg.resource` builders produce, so a prompt's
 * attachment and a user's are the same thing on the wire.
 *
 * Whether a given carrier reaches the model is the provider's answer, not this type's: a backend drops what its
 * model cannot read and says so in the transcript, because a silently dropped file is one the model then
 * hallucinates about.
 */
export interface MessageAttachment {
  name: string;
  mimeType: string;
  /** Base64, with no `data:` prefix. */
  data?: string;
  url?: string;
  text?: string;
  /**
   * Opaque to the framework, which only carries it: whatever the host needs to find this file again — a file id,
   * a storage key. Without one a host that stores its uploads keeps a map of its own beside the transcript, keyed
   * on name and size, which is the same guess `Attachment.same` has to make and is wrong for two crops of one
   * export. It is not shown to the model; a tool the host publishes is what turns it back into a file.
   */
  ref?: string;
}

/**
 * Data the user pointed at while they were talking, rather than a file they handed over — a record, or one field
 * of one, named in the message the way they named it. It rides a message for the same reason an attachment does:
 * what somebody referred to while asking is part of the asking, and the turn context is rebuilt from the screen
 * every turn, so a screen-shaped carrier forgets what was pointed at three turns ago.
 *
 * **`value` is a snapshot, deliberately.** It is what the data was when the user sent the message, and it is never
 * re-read on a later turn. Re-reading would be wrong twice over: it rewrites what the person was looking at when
 * they spoke, and the common case is an agent that then *edits* the very field it was pointed at, which would
 * leave the reference showing the result and no record of what was being changed from. `refName`, `refId` and
 * `path` are the way back to the current value — a tool re-reads it when the answer needs it.
 *
 * **`value` arrives masked, and nothing downstream can mask it again.** Masking needs the model class
 * (`mask(model, value)`), which no wire carries, so whichever model the host names when it stages the reference is
 * the whole of the decision about what leaves the browser.
 *
 * **A turn sent with one counts as a `taint: "source"` read.** The label and the value are the record's, written by
 * whoever wrote the record, so the first change after the message asks the user first.
 */
export interface MessageReference {
  /** The host's own `refName`, unchanged — the vocabulary its published tools already speak. */
  refName: string;
  refId: string;
  /** What the chip draws and what the token in the text spells, so the two can never disagree. */
  label: string;
  /** A dotted path into the document, in `pathSet`'s vocabulary. Absent means the whole of it. */
  path?: string;
  value?: unknown;
  /** Read by the model in place of a value there is none of — clipped, unreadable, or gone from a restored chat. */
  note?: string;
}

export interface WireMessage {
  role: ChatRole;
  text?: string;
  /** Files the message carries. Content, not instructions — a backend frames them the way it frames context. */
  attachments?: MessageAttachment[];
  /** Data the message points at. Content, framed like attachments and for the same reason. */
  references?: MessageReference[];
  toolCalls?: ToolCallRequest[];
  toolResults?: WireToolResult[];
  /** A failed or capped turn, recorded in the transcript rather than thrown past it. */
  error?: string;
  /**
   * Stands in for the messages compaction replaced. It rides the wire like any other message — it is what the
   * model now remembers of them — but it is not something the user said, so a backend frames it as a summary and
   * a host renders it as one.
   */
  summary?: boolean;
  /**
   * On an assistant message: what the backend gave with it, sent back unchanged with every later turn. It is the
   * backend's own and nothing to show or read; a host that stores messages keeps it, or the model may lose its thinking.
   */
  kept?: string;
}

export interface ChatMessage extends WireMessage {
  toolResults?: ToolCallResult[];
  /** The code the runner named that failure by, for a host to branch on where `error` is text. Never sent. */
  errorCode?: string;
  /**
   * Host-rendered and never sent: a command's own output belongs in the transcript the user reads but not in the
   * history the model reads, which would take it for something it had said itself.
   */
  local?: boolean;
  /**
   * What the provider counted for the turn that wrote this assistant message. Kept on the message so it moves,
   * persists and is summarized away with it; never sent, and dropped from what a compaction keeps, since it
   * measured a prompt that no longer exists.
   */
  usage?: TurnUsage;
}

export interface TranscriptMessage extends WireMessage {
  local?: boolean;
  context?: boolean;
  usage?: TurnUsage;
  errorCode?: string;
}

/** One block of screen context the host assembles per turn. `kind` is the host's vocabulary; the wire forwards it verbatim. */
export interface ContextBlock {
  kind: string;
  /**
   * The block holds text someone other than the host's developer or the user may have written. A backend fences it
   * as page content, and the turn counts as a `taint: "source"` read: the next change asks first.
   */
  untrusted?: boolean;
  [key: string]: unknown;
}

export type RunnerEvent =
  | { type: "text"; delta: string }
  | ({ type: "toolCall" } & ToolCallRequest)
  /** `cutBy` names what cut a `length` turn where it was not the ceiling. */
  | { type: "done"; stop: TurnStop; cutBy?: "filter"; usage?: TurnUsage; limits?: TurnLimits; kept?: string }
  /**
   * `data` accompanies a message that is a code rather than a sentence — the values whoever resolves the code
   * interpolates into its text. A host that does not know the code shows the message as it stands.
   *
   * `overflow` marks the provider refusing a prompt too long for its window — the one refusal a session can undo
   * on its own, by compacting and asking again. `limit` is the window when the refusal named it.
   *
   * `code` names the failure for a host to branch on, since `message` may reach it already translated: a
   * dictionary key (`<module>.error.<key>`) or a camelCase token, never prose.
   */
  | {
      type: "error";
      message: string;
      code?: string;
      data?: Record<string, string | number>;
      overflow?: TurnOverflow;
    };

/** `limit` alone is a window in tokens; with `requested` beside it, both are in the refusal's own unit, bytes included. */
export interface TurnOverflow {
  limit?: number;
  requested?: number;
}

export interface RunnerRequest {
  messages: ChatMessage[];
  tools: PublishedTool[];
  context: ContextBlock[];
  instructions?: string;
  signal: AbortSignal;
}

/** One model turn: request in, streamed events out. Where the loop runs is the implementation's business. */
export interface AgentRunner {
  run: (request: RunnerRequest) => AsyncIterable<RunnerEvent>;
}
