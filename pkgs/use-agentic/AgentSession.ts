import type { AgentProgressReport } from "./AgentProgress";
import type { LeaveListener } from "./LateWrite";
import { ParkedCall } from "./ParkedCall";
import { SavedTranscript } from "./SavedTranscript";
import { SessionCompaction } from "./SessionCompaction";
import { SessionQuestion } from "./SessionQuestion";
import { SessionReferences } from "./SessionReferences";
import { SessionTranscript } from "./SessionTranscript";
import { type ToolCardAnswer, ToolRunner, type ToolRunnerHost } from "./ToolRunner";
import { TurnFrame } from "./TurnFrame";
import { TurnLoop } from "./TurnLoop";
import type {
  AgentRunner,
  ChatMessage,
  ContextBlock,
  MessageReference,
  PublishedTool,
  SurfaceView,
  ToolActivity,
  ToolCard,
} from "./types";
import { askUserTool } from "./wire/askUser";
import type { CompactOptions } from "./wire/Compaction";

export interface PendingApproval {
  callId: string;
  name: string;
  args: Record<string, unknown>;
  message: string;
  approve: () => void;
  reject: (reason?: string) => void;
}

/**
 * A decision the agent handed back to the user mid-turn. The loop is parked on it until it settles, exactly as it
 * parks on an approval. `choices` is empty for a free-text ask, and `multiple` never accompanies an empty one.
 */
export interface PendingQuestion {
  callId: string;
  question: string;
  choices: string[];
  multiple: boolean;
  answer: (value: string | string[]) => void;
  dismiss: (reason?: string) => void;
}

/**
 * A call parked on a component the app declared with the tool — a form to fill in, a choice no list of strings
 * could carry. The loop waits on it exactly as it waits on an approval, and `render` is the app's own, so the
 * framework decides where the card sits and nothing about what it asks.
 */
export interface PendingCard {
  callId: string;
  name: string;
  args: Record<string, unknown>;
  render: ToolCard;
  submit: (value: unknown) => void;
  dismiss: (reason?: string) => void;
}

/**
 * Where a session keeps its transcript across page loads. Storage-neutral: the host decides what backs it, so a
 * server-side transcript is as legal as web storage — which is why every method may answer asynchronously. A
 * `load` still in flight when the user sends the first message is dropped rather than merged: the conversation
 * on screen is the one they are having, and splicing a restored one under it would rewrite what they just said.
 *
 * Which makes **sending on mount a race the restore loses** — an opening prompt fired from an effect beats the
 * fetch, and the user watches the conversation they came back to never arrive. Wait for `isRestoring` to clear,
 * or write the prompt into the composer and leave the send to them.
 */
export interface SessionHistory {
  load(): ChatMessage[] | null | Promise<ChatMessage[] | null>;
  save(messages: readonly ChatMessage[]): void | Promise<void>;
  clear(): void | Promise<void>;
}

export interface AgentSessionOptions {
  instructions?: string;
  buildContext?: (surface: SurfaceView) => ContextBlock[];
  /** Assistant turns per send before the session asks whether to keep going, or stops. */
  maxTurns?: number;
  /**
   * Restores settled messages at construction and saves after every change, debounced, and at once when a turn ends
   * or the page is left. Failures are silent, and saves are chained rather than issued in parallel — an async host
   * would otherwise persist an older transcript last. Leaving can still cut off a save that needs the network.
   */
  history?: SessionHistory;
  /** How this host learns that the page is hidden or left, where `pagehide` and `visibilitychange` do not say it all. */
  onLeave?: LeaveListener;
  /**
   * Awaited after a tool that changed something and before its change report is taken. A surface is read
   * synchronously and a screen does not settle synchronously, so without this the report describes the moment
   * before the change landed. `ScreenSettle.wait` is what an akan app passes.
   */
  settle?: () => Promise<void> | void;
  /**
   * Turns the turn cap into a question instead of a dead end. Omitted, the cap fails as before — a host that
   * renders no `pendingQuestion` would otherwise wait forever for an answer nobody can give. Read per ask rather
   * than at construction, so the text follows a language switched mid-conversation.
   */
  continueAsk?: () => { question: string; keep: string };
  /** What the chat says when the model ends a turn with neither text nor a call. Read per turn, as `continueAsk` is. */
  noAnswer?: () => string;
  /** What the chat says beside an answer cut at its ceiling, or by the provider's content filter. Read per turn too. */
  cutAnswer?: (by?: "filter") => string;
  /** The question of an approval whose tool gives no words of its own, as `ToolRunnerHost.askText` has it. */
  askText?: ToolRunnerHost["askText"];
  /**
   * Keeps a long conversation inside the model's window: past `at` estimated tokens the history above the last
   * few messages is replaced by one summary of itself, before the turn that would have overflowed is sent.
   */
  compact?: CompactOptions;
  /**
   * Fires after a compaction replaced `replaced` with `summary`. A host that keeps its own server-side summary
   * uses it to move its watermark to the same cut, so the two do not summarize the same messages twice.
   *
   * It matters most to a host whose watermark is a *position*: compaction shrinks the transcript in place, so a
   * "sync everything past index N" scheme silently stops syncing once N is past the shortened array — no
   * duplicate, no error, just messages that never reach the server. Reset the mark here.
   */
  onCompact?: (replaced: readonly ChatMessage[], summary: ChatMessage) => void;
  /**
   * Called as each tool call starts and ends — where a host draws what the agent is doing on the page itself.
   * The session keeps none of it: nothing here is transcript, and holding it would mean a re-render per call for
   * something no message renders.
   */
  onActivity?: (event: ToolActivity) => void | Promise<void>;
  /** `false` lets a call after a `taint: "source"` read run as its own `confirm` decides; see `ToolRunnerHost`. */
  askAfterUntrusted?: boolean;
  /**
   * Called when a turn starts and when it settles — the boundary a host draws the agent's own presence in. The
   * calls of one turn arrive with model turns between them, seconds long, so anything measured in the gap
   * between *calls* keeps ending and restarting inside a turn that never stopped.
   *
   * Only the conversation loop reports here. `compact` runs under the same flag and drives nothing on screen, so
   * a host drawing the agent at work would draw it for a summary nobody asked to watch.
   */
  onTurn?: (running: boolean) => void;
}

/**
 * The client-side conversation loop: send → model turn → tool calls → approval gate → execute → report diffs → next
 * turn. The loop lives here rather than on a server because the tools do — the runner is one stateless model turn,
 * so any backend that answers it works and none has to hold a session.
 *
 * Failures land in the transcript instead of being thrown past it: a refused guard, a rejected approval, and an
 * unknown tool are all things the agent did, and the model reads them as tool results the same way a person reads
 * them in the chat.
 */
export class AgentSession {
  /**
   * The one built-in the session owns instead of the surface: the answer comes from the conversation, not the
   * screen, so every host that renders `pendingQuestion` gets it and a zone agent asks inside its own transcript.
   * A surface tool of this name shadows it, like any other built-in.
   */
  static readonly askUserTool: PublishedTool = askUserTool;
  static readonly #frameMs = 16;

  readonly #surface: SurfaceView;
  readonly #options: AgentSessionOptions;
  readonly #transcript = new SessionTranscript(
    () => this.#notify(),
    () => this.#notifyInFrame(),
  );
  readonly #references = new SessionReferences(() => this.#announce());
  readonly #questions = new SessionQuestion(() => this.#notify());
  readonly #approval = new ParkedCall<PendingApproval, true | string>(() => this.#notify());
  readonly #card = new ParkedCall<PendingCard, ToolCardAnswer>(() => this.#notify());
  readonly #saved: SavedTranscript;
  readonly #tools: ToolRunner;
  readonly #compaction: SessionCompaction;
  readonly #loop: TurnLoop;
  #running = false;
  //? A turn that `reset` ended is over before the transcript is empty, and what is sent in between would go with it.
  #resets = 0;
  #progress: (AgentProgressReport & { callId: string }) | null = null;
  #controller: AbortController | null = null;
  #active: Promise<void> | null = null;
  #version = 0;
  #frame: ReturnType<typeof setTimeout> | null = null;
  #listeners = new Set<() => void>();

  constructor(surface: SurfaceView, runner: AgentRunner, options: AgentSessionOptions = {}) {
    this.#surface = surface;
    this.#options = options;
    const transcript = this.#transcript;
    const questions = this.#questions;
    const frame = new TurnFrame(surface, options);
    this.#tools = new ToolRunner(surface, {
      approve: (request, signal) =>
        this.#approval.park(signal, "The user aborted the turn.", (settle) => ({
          ...request,
          approve: () => settle(true),
          reject: (reason) => settle(reason ?? "The user declined."),
        })),
      ...(options.askAfterUntrusted === false ? { askAfterUntrusted: false } : {}),
      ...(options.askText ? { askText: options.askText } : {}),
      card: (request, signal) =>
        this.#card.park(signal, { error: "The user aborted the turn." }, (settle) => ({
          ...request,
          submit: (value) => settle({ result: value }),
          dismiss: (reason) => settle({ error: reason ?? "The user closed the card without filling it in." }),
        })),
      settle: () => options.settle?.(),
      activity: (event) => options.onActivity?.(event),
      progress: ({ callId, report }) => {
        if (report) this.#progress = { ...report, callId };
        else if (this.#progress?.callId === callId) this.#progress = null;
        // A clear that names a call the slot has already moved past is not this row's to take back.
        else return;
        this.#notify();
      },
      fallback: async (call, signal) =>
        call.name === AgentSession.askUserTool.name
          ? await questions.ask(call, signal)
          : { id: call.id, name: call.name, error: frame.unknown(call.name) },
    });
    const parts = { options, runner, transcript, frame };
    this.#compaction = new SessionCompaction(parts, () => this.#notify());
    this.#loop = new TurnLoop({ ...parts, tools: this.#tools, compaction: this.#compaction, questions });
    this.#saved = new SavedTranscript(transcript, (messages) => this.#restore(messages), options.onLeave);
    this.#saved.attach(options.history);
    const loaded = this.#saved.load();
    if (loaded) this.#reopen(loaded);
  }

  /**
   * True while an async `history.load()` is still in flight — the transcript is empty but not yet known to be.
   * A host that opens with a prompt of its own waits for this before sending, or the restore loses the race.
   */
  get isRestoring() {
    return this.#saved.isRestoring;
  }

  get surface(): SurfaceView {
    return this.#surface;
  }

  get messages(): readonly ChatMessage[] {
    return this.#transcript.messages;
  }

  get isRunning() {
    return this.#running || this.#resets > 0;
  }

  /**
   * True while the conversation is summarizing itself. Distinct from `isRunning`, which an auto-compaction runs
   * inside: the summarizing turn answers nothing the user asked for and takes as long as a model turn, so a chat
   * that only says "running" reads as a question being ignored.
   */
  get isCompacting() {
    return this.#compaction.isCompacting;
  }

  get pendingApproval(): PendingApproval | null {
    return this.#approval.pending;
  }

  get pendingQuestion(): PendingQuestion | null {
    return this.#questions.pending;
  }

  get pendingCard(): PendingCard | null {
    return this.#card.pending;
  }

  /**
   * What the user has pointed at and not yet sent.
   *
   * Held by the session rather than by the composer, which is where staged *files* live — and the difference is
   * not an inconsistency. A file only ever arrives from the composer's own picker or drop zone, so composer-local
   * state can reach every producer of one. A reference arrives from whichever component drew the data: a card
   * partway down the page, reaching the session it is already inside. Composer state is unreachable from there,
   * and a chat that replaces its composer has no state to reach anyway.
   *
   * A staging slot, not a tray. `send` empties it, so what somebody pointed at belongs to the message they were
   * writing and never leaks into the next one.
   */
  get staged(): readonly MessageReference[] {
    return this.#references.staged;
  }

  /**
   * Pointing at the same field twice replaces it: the newer value is the one they meant, and one chip is honest.
   *
   * Stages the value only. The caller is the composer's own `@` menu, which is already writing the token as the
   * user picks — `refer` is the entry point for everything that is not the composer.
   */
  stage = this.#references.stage;

  /**
   * Points at something from a component that is not the composer — a card the user clicked beside the data.
   *
   * Two halves, because the composer owns one of them: the value is staged here, and the token the message needs
   * is left for whichever chat is rendering this session's draft to write. That is why nothing is queued when no
   * chat is: the value would sit staged with no token anywhere naming it, and the message text is what decides
   * which references a turn carries — so the user would press a button and watch nothing happen, which is the
   * failure this warns about instead.
   */
  refer = this.#references.refer;

  /**
   * Tokens a chat has not written into its draft yet. State rather than a queue somebody drains, for the reason
   * `pendingApproval` is state: two chats may be mounted on one session — a responsive app renders a desktop and
   * a mobile composer and hides one in CSS — and each holds its own draft, so each has to write the token. A
   * destructive read would hand it to whichever rendered first and leave the other silently without it.
   */
  get pendingInserts(): readonly MessageReference[] {
    return this.#references.inserts;
  }

  /** Idempotent by key: the second chat to apply the same insert is acknowledging one that is already gone. */
  insertApplied = this.#references.insertApplied;

  /**
   * Stages references back from a message that was parked behind a running turn. What was pointed at since wins:
   * the parked value is the older read of the same field, and letting it land would undo an edit made in between.
   * No token is written — the parked text carries them already, and the composer is putting that text back.
   */
  restoreStaged = this.#references.restore;

  /**
   * Registered by a chat for as long as it is rendering this session's draft, so `refer` can tell the difference
   * between a token nobody has written yet and one nobody ever will.
   */
  attachChat = this.#references.attachChat;

  /** By key, never by index: what orders the references of a message is its text, and that is not this list. */
  unstage = this.#references.unstage;

  clearStaged = this.#references.clear;

  /** What the tool running now last said about its own progress, for the row that is still spinning. */
  get progress(): (AgentProgressReport & { callId: string }) | null {
    return this.#progress;
  }

  /** Bumped on every change, so a store binding can use it as the snapshot. */
  get version() {
    return this.#version;
  }

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /** A user's text, or prewritten messages — how a host injects a prompt's result as the user's turn. */
  send = async (input: string | ChatMessage[]) => {
    if (this.isRunning) throw new Error("A turn is already running.");
    this.#questions.clear();
    this.#running = true;
    const run = this.#turn(input);
    this.#active = run;
    await run;
  };

  async #turn(input: string | ChatMessage[]) {
    const controller = new AbortController();
    this.#controller = controller;
    this.#options.onTurn?.(true);
    if (typeof input === "string") this.#transcript.append({ role: "user", text: input });
    else for (const message of input) this.#transcript.append(message);
    try {
      await this.#loop.run(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) this.#transcript.fail(error instanceof Error ? error.message : String(error));
    } finally {
      this.#running = false;
      this.#controller = null;
      this.#active = null;
      this.#approval.clear();
      this.#questions.clear();
      this.#card.clear();
      this.#progress = null;
      // Stop caught before the first delta leaves the draft this turn opened, and the rendered transcript is the
      // one place it survives — `Transcript` already drops it from the wire and from history. A bubble draws an
      // assistant message with no text as still being written, so the draft outlives the turn as a live spinner.
      this.#transcript.dropDraft();
      this.#options.onTurn?.(false);
      this.#notify(0);
      this.#compaction.fetchAhead();
    }
  }

  abort = () => {
    this.#controller?.abort();
  };

  /**
   * Empties the transcript and the persisted history, ending a turn that is still running. Awaiting the abort
   * matters: the loop settles in its own `finally`, a microtask later, and a transcript emptied before that lands
   * is one the winding-down turn appends onto. The returned promise waits for the history to clear too.
   * `keepHistory` leaves the persisted history as it is, and drops a save still pending for the old transcript.
   */
  reset = async ({ keepHistory = false }: { keepHistory?: boolean } = {}) => {
    if (this.#active) {
      this.#resets += 1;
      this.#controller?.abort();
      //? Its failure is told to the one who sent it, and the conversation has to go all the same.
      await this.#active.catch(() => undefined);
      this.#resets -= 1;
    }
    this.#transcript.replace([]);
    this.#questions.clear();
    this.#references.forget();
    this.#tools.forgetUntrusted();
    this.#compaction.forget();
    const cleared = this.#saved.forget({ keepHistory });
    // Awaited so the returned promise means what it says: an async host has cleared by the time this resolves.
    if (cleared) {
      this.#announce();
      await cleared;
    }
    this.#announce();
  };

  /**
   * Attaches a transcript store to a session built without one — what `Agent.History` mounts, so a zone can be
   * assembled by a server component and still keep its transcript wherever the app keeps it. `null` detaches.
   *
   * Restoring follows the rule an async `load` already follows: it lands only while nothing has happened to this
   * session yet. Attach before the first turn and it restores; attach after and it saves from there on, with the
   * store never asked for a transcript that would be discarded. One rule rather than a mount-order surprise.
   *
   * Returns the detach, which clears the slot only while this call's store is still the one in it.
   */
  setHistory = (history: SessionHistory | null) => {
    const detach = this.#saved.attach(history);
    const loaded = history && this.#version === 0 ? this.#saved.load() : null;
    if (loaded) this.#restore(loaded);
    return detach;
  };

  /** The compaction hook as a setter, for the same reason `setHistory` is one: a host attaches it after the fact. */
  setOnCompact = (onCompact: AgentSessionOptions["onCompact"] | null) => this.#compaction.attach(onCompact);

  /**
   * Re-runs the last user message, dropping what the previous attempt produced. Turns fail for reasons that have
   * nothing to do with what was asked — a refused relay, a model that is unavailable — and retyping is otherwise the
   * only way back. Only the trailing message is replayed, so a prompt's own preamble stays where it is.
   */
  retry = async (): Promise<boolean> => {
    if (this.isRunning) return false;
    const { messages } = this.#transcript;
    const at = messages.findLastIndex(
      // A summary wears the user's role but is history, not an ask: replaying it would send the notes as a question.
      (message) => message.role === "user" && !message.summary && (!!message.text || !!message.attachments?.length),
    );
    if (at < 0) return false;
    const again = messages[at];
    this.#transcript.replace(messages.slice(0, at));
    await this.send([again]);
    return true;
  };

  /**
   * Replaces the history with one summary of itself and returns whether anything was replaced. `keep` leaves that
   * many trailing messages verbatim; the command that a user types keeps none, because a summary of everything is
   * what they asked for. A turn in flight refuses — the transcript it is appending to is not one to rewrite.
   */
  compact = async ({ keep = 0 }: { keep?: number } = {}): Promise<boolean> => {
    if (this.isRunning) return false;
    const controller = new AbortController();
    this.#controller = controller;
    this.#questions.clear();
    this.#running = true;
    // Summarizing is a model turn like any other, so the chat shows it as one — and Stop reaches it.
    this.#notify();
    const run = this.#compaction.run(keep, controller.signal);
    // Swallowed on this branch only: `reset` awaits `#active` to let a dying run finish, and a rejection there
    // would come out of `/new` instead of out of the caller below, which is the one that reports it.
    this.#active = run.then(
      () => undefined,
      () => undefined,
    );
    try {
      return await run;
    } catch (error) {
      // Stop is not a failure — the loop records nothing for an aborted turn either.
      if (controller.signal.aborted) return false;
      throw error;
    } finally {
      this.#running = false;
      this.#controller = null;
      this.#active = null;
      this.#notify(0);
    }
  };

  /** What the transcript is estimated to cost the next turn, in tokens — the number the `at` ceiling watches. */
  get tokens() {
    return this.#compaction.tokens;
  }

  /**
   * How close the conversation is to summarizing itself, measured against whichever trigger is nearer: the `at`
   * ceiling over the transcript, or the window guard over the whole prompt once the backend has reported its
   * window. Each pair is in its own unit, which is why only the nearer one is answered. No `compactAt` means
   * nothing will compact it.
   */
  get context(): { used: number; compactAt?: number } {
    return this.#compaction.context;
  }

  /** Records a host-side failure (a prompt fetch, an upload) in the transcript, where every other failure lands. */
  report = (error: string) => {
    this.#transcript.append({ role: "assistant", error });
  };

  /** A line the host wrote — a command's own output. Rendered in the transcript, withheld from the model. */
  note = (text: string) => {
    this.#transcript.append({ role: "assistant", text, local: true });
  };

  /** `0` once a turn is over: a task later, so a host whose `save` asks its rendered state has heard that it ended. */
  #notify(saveInMs?: number) {
    this.#announce();
    this.#saved.save(saveInMs);
  }

  //? A provider's stream arrives in bursts of hundreds of pieces, each a redraw of the whole answer where a listener
  //? draws at once. A timer, as a hidden tab gives no animation frame; any other change tells of what is owed.
  #notifyInFrame() {
    this.#frame ??= setTimeout(() => this.#notify(), AgentSession.#frameMs);
  }

  /**
   * A change that is not the transcript's. Staged references live beside the messages rather than in them, so
   * announcing one has to redraw the composer without scheduling a save of messages nothing touched.
   */
  #announce() {
    if (this.#frame) clearTimeout(this.#frame);
    this.#frame = null;
    this.#version += 1;
    for (const listener of this.#listeners) listener();
  }

  /**
   * Lands a restore only into a session nothing has happened to yet: `#version` is still 0 exactly while the
   * transcript is untouched, so a user who sent a message — or cleared the chat — during the fetch keeps what they
   * did. Announced either way, because `isRestoring` may have turned over with it, and never through `#notify`,
   * which would save the transcript it has just loaded.
   */
  #restore(messages: ChatMessage[]) {
    if (this.#version === 0 && messages.length) this.#reopen(messages);
    this.#announce();
  }

  #reopen(messages: ChatMessage[]) {
    this.#transcript.replace(messages);
    if (messages.length) this.#compaction.fetchAhead();
    this.#questions.reopen(messages, (result) => void this.send([{ role: "tool", toolResults: [result] }]));
  }
}
