"use client";
import { cn, isMobileDevice, usePage } from "akanjs/client";
import { AgentPrompts } from "akanjs/store/agent";
import {
  type Dispatch,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
  type SetStateAction,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { type AgentSession, type ChatMessage, SessionContext } from "use-agentic";
import { isEnterPress, isEscapePress } from "../enterPress";
import { holdsScrim, OVERLAY_LAYER_ATTR, OverlayPortalProvider, overlayZ, useOverlayPortal } from "../overlayLayer";
import { agentSessionOf } from "./agentSessionOf";
import Bubble from "./Bubble";
import type { ChatProps } from "./Chat";
import { type ChatCommand, ChatCommands } from "./ChatCommands";
import { ChatHeader } from "./ChatHeader";
import { ChatPendingCards, isAsking, PanelOverlayHosts, usePanelOverlays } from "./ChatPendingCards";
import { Composer, type ComposerHandle } from "./Composer";
import Menu from "./Menu";
import Queued from "./Queued";
import Steps from "./Steps";
import { TurnCode } from "./TurnCode";
import { useAccountBoundSession } from "./useAccountBoundSession";
import { useChatAttachments } from "./useChatAttachments";
import { type QueuedMessage, useChatQueue } from "./useChatQueue";
import { useChatReferences } from "./useChatReferences";
import { useChatVoice } from "./useChatVoice";
import { useDraftRecall } from "./useDraftRecall";
import { useKeyboardFrame } from "./useKeyboardFrame";
import { isNobody, usePersonChange } from "./usePersonChange";
import { type ReferenceSource, useReferenceMenu } from "./useReferenceMenu";
import { useSlashMenu } from "./useSlashMenu";

export interface ChatHandle {
  /** Shows the end of the transcript, and the composer takes the focus of a panel that is open. */
  toComposer: () => void;
}

interface ChatBodyProps extends Omit<
  ChatProps,
  | "defaultOpen"
  | "open"
  | "onOpenChange"
  | "launcher"
  | "shortcut"
  | "launcherClassName"
  | "launcherPlacement"
  | "hideLauncherBelow"
> {
  open: boolean;
  /** `false` draws no close button. */
  closable: boolean;
  /** Asked as the panel opens, and once for each time. */
  takesFocus: () => boolean;
  handle: RefObject<ChatHandle | null>;
  onDismiss: () => void;
  onUnread: (unread: number) => void;
}

// eslint-disable-next-line repo/no-physical-direction -- in the launcher's corner, whose side is a physical one
const panelLayer = "fixed inset-0 sm:inset-auto sm:right-4 sm:bottom-4";
//? Full screen on a phone, the panel lies under the status bar and the home indicator, so it keeps clear of both, and
//? in an app its box ends where the page's does, so the keyboard ride measures the composer against it.
const panelSize =
  "h-[calc(100dvh-var(--akan-keyboard-cover,0px))] w-screen rounded-none pt-[max(var(--akan-top-safe-area,0px),env(safe-area-inset-top,0px))] pb-[max(var(--akan-bottom-safe-area,0px),env(safe-area-inset-bottom,0px))] [html[data-akan-keyboard]_&]:pb-0 sm:h-[min(600px,calc(100dvh-2rem))] sm:w-[min(24rem,calc(100vw-2rem))] sm:rounded-box sm:pt-0 sm:pb-0";

const stickyEdge = 80;

type Translate = ReturnType<typeof usePage>["l"];

type ChatSessionOptions = Pick<
  ChatProps,
  "runner" | "instructions" | "maxTurns" | "compact" | "builtins" | "persist" | "onCompact" | "visual"
>;

const useChatSession = (
  l: Translate,
  { runner, instructions, maxTurns, compact, builtins, persist, onCompact, visual = true }: ChatSessionOptions,
) => {
  const provided = useContext(SessionContext);
  // Read through a ref so the session's own text follows a language switched mid-conversation.
  const translate = useRef(l);
  translate.current = l;
  const held = useRef<AgentSession | null>(null);
  held.current ??=
    provided ??
    agentSessionOf({
      l: (key, param) => translate.current(key, param),
      runner,
      instructions,
      maxTurns,
      compact,
      builtins,
      persist,
      onCompact,
      visual,
    });
  const session = held.current;
  useAccountBoundSession(session === provided ? null : session);
  useEffect(() => {
    if (!runner) void TurnCode.preload();
  }, []);
  const version = useSyncExternalStore(
    session.subscribe,
    () => session.version,
    () => session.version,
  );
  return { provided, session, version };
};

const useAbortOwnedSession = (provided: AgentSession | null, session: AgentSession) => {
  useEffect(
    () => () => {
      // Unmounted, nothing renders an owned session's approvals; a provided one belongs to its provider.
      if (!provided) session.abort();
    },
    [],
  );
};

interface ChatComposerSetup {
  session: AgentSession;
  l: Translate;
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
  files: ReturnType<typeof useChatAttachments>;
  speech: ReturnType<typeof useChatVoice>;
  recall: ReturnType<typeof useDraftRecall>;
  queue: ReturnType<typeof useChatQueue>;
  refs: ReturnType<typeof useChatReferences>;
  reference?: readonly ReferenceSource[];
  sticky: RefObject<boolean>;
  dismiss: () => void;
  overlaid: () => boolean;
}

const useChatComposer = ({
  session,
  l,
  draft,
  setDraft,
  files,
  speech,
  recall,
  queue,
  refs,
  reference,
  sticky,
  dismiss,
  overlaid,
}: ChatComposerSetup) => {
  const write = (text: string) => {
    setDraft(text);
    menu.reopen();
    mentionMenu.reopen();
  };
  const runCommand = (command: ChatCommand) => {
    write("");
    recall.remember(`/${command.name}`);
    // The slot empties before the abort, or the dying turn's last notify would send what was just cleared.
    if (command.name === "new") {
      files.clear();
      session.clearStaged();
      queue.take();
    }
    void ChatCommands.run(command, { session, l });
  };
  const dispatch = (message: QueuedMessage): boolean => {
    if (session.isRunning) return queue.push(message);
    sticky.current = true;
    speech.take(message.byVoice);
    if (!message.attachments.length && !message.references.length) void session.send(message.text);
    else
      void session.send([
        {
          role: "user",
          ...(message.text ? { text: message.text } : {}),
          ...(message.attachments.length ? { attachments: message.attachments } : {}),
          ...(message.references.length ? { references: message.references } : {}),
        },
      ]);
    return true;
  };
  const unpark = () => {
    const message = queue.queued;
    if (!message || !files.restore(message.attachments)) return;
    queue.take();
    session.restoreStaged(message.references);
    write([message.text, draft].filter(Boolean).join("\n"));
    speech.hold(message.byVoice);
  };
  const menu = useSlashMenu({ draft, l, onCommand: runCommand });
  const mentionMenu = useReferenceMenu({ draft, sources: reference ?? [], session, l, onWrite: write });
  // A slash command is the whole draft and a mention ends one, so at most one list ever has rows.
  const list = menu.at() ? menu : mentionMenu;
  const send = () => {
    const text = draft.trim();
    if (!text && !files.attached.length) return;
    const command = AgentPrompts.parseCommand(text);
    const builtin = command ? ChatCommands.find(command.name, l) : null;
    // Ahead of the question and running checks: /new and /copy are what a user reaches for mid-turn.
    if (builtin) {
      runCommand(builtin);
      return;
    }
    const question = session.pendingQuestion;
    if (question) {
      if (!text) {
        session.note(l("base.agentAnswerNeeded"));
        return;
      }
      write("");
      speech.lift();
      question.answer(question.multiple ? [text] : text);
      return;
    }
    if (files.pending) return;
    const byVoice = speech.lift();
    if (!dispatch({ text, attachments: files.attached, references: refs.references, byVoice })) {
      speech.hold(byVoice);
      return;
    }
    write("");
    files.clear();
    session.clearStaged();
    if (text) recall.remember(text);
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    const area = event.currentTarget;
    const onEdgeLine = (up: boolean) =>
      area.selectionStart === area.selectionEnd &&
      !(up ? area.value.slice(0, area.selectionStart) : area.value.slice(area.selectionEnd)).includes("\n");
    const row = list.at();
    if (row) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        list.move(event.key === "ArrowDown" ? 1 : -1);
        return;
      }
      if (event.key === "Tab") {
        event.preventDefault();
        if (list === menu) write(`/${row.name} `);
        else row.pick();
        return;
      }
      if (isEscapePress(event)) {
        event.preventDefault();
        list.hide();
        return;
      }
      if (isEnterPress(event) && !event.shiftKey) {
        event.preventDefault();
        row.pick();
        return;
      }
    }
    if (isEscapePress(event)) {
      //? Left to the escape stack: closing the panel would unmount what it opened, past that overlay's `confirmClose`.
      if (overlaid()) return;
      event.preventDefault();
      dismiss();
      return;
    }
    const up = event.key === "ArrowUp";
    if ((up || event.key === "ArrowDown") && recall.has && onEdgeLine(up)) {
      event.preventDefault();
      const walked = recall.step(up ? 1 : -1, draft);
      if (walked !== null) setDraft(walked);
      return;
    }
    if (!isEnterPress(event) || event.shiftKey) return;
    event.preventDefault();
    send();
  };
  return { write, dispatch, unpark, send, onKeyDown, menu, list };
};

// A result renders only what no call claimed — a capped transcript can outlive the message that made the call.
const transcriptOf = (session: AgentSession) => {
  const resultOf = new Map(session.messages.flatMap((message) => message.toolResults ?? []).map((r) => [r.id, r]));
  const claimed = new Set(session.messages.flatMap((message) => message.toolCalls?.map((call) => call.id) ?? []));
  const blocks: ({ at: number; user: ChatMessage } | { at: number; turn: ChatMessage[] })[] = [];
  session.messages.forEach((message, idx) => {
    if (message.role === "user") {
      blocks.push({ at: idx, user: message });
      return;
    }
    const orphans = message.role === "tool" ? (message.toolResults ?? []).filter((r) => !claimed.has(r.id)) : null;
    if (orphans && !orphans.length) return;
    const shown = orphans ? { ...message, toolResults: orphans } : message;
    const open = blocks.at(-1);
    if (open && "turn" in open) open.turn.push(shown);
    else blocks.push({ at: idx, turn: [shown] });
  });
  const last = blocks.at(-1);
  return blocks.map((block) =>
    "user" in block ? (
      <Bubble key={block.at} message={block.user} progress={session.progress} results={resultOf} />
    ) : (
      <Steps
        isRunning={session.isRunning && block === last}
        key={block.at}
        messages={block.turn}
        progress={session.progress}
        results={resultOf}
      />
    ),
  );
};

const useChatLayers = () => {
  const { layer: panelOverlays, cardLayer: cardOverlays, hosts: overlayHosts } = usePanelOverlays();
  //? An inline chat hands down the portal it sits in, so a modal around it still hosts what it opens.
  const enclosingPortal = useOverlayPortal();
  const overlaid = () => holdsScrim(panelOverlays) || holdsScrim(cardOverlays);
  return { panelOverlays, cardOverlays, overlayHosts, enclosingPortal, overlaid };
};

//? Two chats may show one session, and both see its card go: only the one last pressed or focused takes the focus.
const panelInUse = new WeakMap<AgentSession, object>();

const usePanelFocus = (open: boolean, session: AgentSession, takesFocus: () => boolean, focusComposer: () => void) => {
  const { pendingQuestion, pendingApproval } = session;
  const panel = useRef(null);
  const isOtherInUse = () => (panelInUse.get(session) ?? panel) !== panel;
  useEffect(
    () => () => {
      if (!isOtherInUse()) panelInUse.delete(session);
    },
    [open, session],
  );
  const wasOpen = useRef(false);
  useEffect(() => {
    const opening = !wasOpen.current;
    wasOpen.current = open;
    if (!open) return;
    if (opening ? !takesFocus() : isOtherInUse() || document.activeElement?.closest(`[${OVERLAY_LAYER_ATTR}]`)) return;
    // A touch screen raises its keyboard on focus, covering the intro the panel just opened to and panning the page.
    if (!isMobileDevice()) focusComposer();
  }, [open, pendingQuestion?.callId]);
  const askedFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    const wasAsked = !!askedFor.current;
    askedFor.current = pendingApproval?.callId;
    //? The button that was pressed leaves with its card, and the page's body is left holding the focus.
    if (open && wasAsked && !isOtherInUse() && document.activeElement === document.body && !isMobileDevice())
      focusComposer();
  }, [pendingApproval?.callId]);
  return () => void panelInUse.set(session, panel);
};

interface ChatPanelProps extends Pick<
  ChatProps,
  "className" | "title" | "label" | "intro" | "header" | "panelClassName"
> {
  bubbles: ReactNode[];
  chrome: boolean;
  composer: Omit<ReturnType<typeof useChatComposer>, "dispatch">;
  context: AgentSession["context"];
  draft: string;
  files: ReturnType<typeof useChatAttachments>;
  handleRef: RefObject<ComposerHandle | null>;
  inline: boolean;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  keyboardFrame: ReturnType<typeof useKeyboardFrame>;
  l: Translate;
  layers: ReturnType<typeof useChatLayers>;
  listRef: RefObject<HTMLDivElement | null>;
  mentions: boolean;
  onClear: () => void;
  onClose?: () => void;
  onUse: () => void;
  queue: ReturnType<typeof useChatQueue>;
  refs: ReturnType<typeof useChatReferences>;
  session: AgentSession;
  speech: ReturnType<typeof useChatVoice>;
  sticky: RefObject<boolean>;
}

const useKeptEnd = (listRef: ChatPanelProps["listRef"], sticky: ChatPanelProps["sticky"]) => {
  //? The keyboard shortens the log with no new message, so a log read to its end is kept there as it shrinks.
  useEffect(() => {
    const list = listRef.current;
    if (!list || typeof ResizeObserver === "undefined") return;
    const toEnd = () => {
      if (sticky.current && !list.hasAttribute("data-akan-keyboard-glide")) list.scrollTop = list.scrollHeight;
    };
    const observer = new ResizeObserver(toEnd);
    observer.observe(list);
    //? So does a turn whose look is loaded late, as it grows. Only until the log is touched: a tool row that a person
    //? opens at the end grows it too, and has to stay under the finger.
    const late = new ResizeObserver(toEnd);
    if (list.firstElementChild) late.observe(list.firstElementChild);
    const leave = () => late.disconnect();
    list.addEventListener("pointerdown", leave);
    list.addEventListener("keydown", leave);
    return () => {
      observer.disconnect();
      leave();
    };
  }, []);
};

const ChatPanel = ({
  bubbles,
  chrome,
  className,
  composer,
  context,
  draft,
  files,
  handleRef,
  header,
  inline,
  inputRef,
  intro,
  keyboardFrame,
  l,
  label,
  layers,
  listRef,
  mentions,
  onClear,
  onClose,
  onUse,
  panelClassName,
  queue,
  refs,
  session,
  speech,
  sticky,
  title,
}: ChatPanelProps) => {
  useKeptEnd(listRef, sticky);
  // data-agent-ui keeps the chat out of readScreen, so a turn never re-reads its own transcript.
  return (
    <>
      <aside
        aria-label={label ?? (typeof title === "string" ? title : l("base.agent"))}
        data-agent-ui=""
        className={cn(
          "flex flex-col overflow-hidden border border-border bg-background",
          inline ? "h-full w-full rounded-box" : [panelLayer, panelSize, "shadow-xl"],
          files.dragging && "border-primary ring-2 ring-primary/40",
          className,
          panelClassName,
        )}
        onClickCapture={onUse}
        onFocusCapture={onUse}
        role="dialog"
        style={inline ? undefined : { zIndex: overlayZ.agentPanel, ...keyboardFrame }}
        {...files.dropProps}
      >
        <OverlayPortalProvider value={inline ? layers.enclosingPortal : layers.panelOverlays}>
          {chrome ? (
            <ChatHeader
              context={context}
              controls={header}
              running={session.isRunning}
              title={title}
              onClear={session.messages.length ? onClear : undefined}
              onClose={onClose}
            />
          ) : null}
          <div
            className="scrollbar-thin flex flex-1 flex-col overflow-y-auto px-4 py-3"
            onScroll={() => {
              const list = listRef.current;
              if (list) sticky.current = list.scrollHeight - list.scrollTop - list.clientHeight < stickyEdge;
            }}
            ref={listRef}
          >
            <div
              aria-busy={session.isRunning && !isAsking(session)}
              aria-live="polite"
              className="flex flex-col gap-2"
              data-akan-keyboard-ride="inset"
              role="log"
            >
              {bubbles.length
                ? bubbles
                : (intro ?? <p className="py-6 text-center text-sm text-foreground/60">{l("base.agentIntro")}</p>)}
              {session.isCompacting ? (
                <p className="flex items-center gap-2 text-xs text-foreground/60">
                  <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary" />
                  {l("base.agentSummarizing")}
                </p>
              ) : null}
            </div>
          </div>
          <ChatPendingCards portal={inline ? layers.enclosingPortal : layers.cardOverlays} session={session} />
          {/* In an app the panel keeps the whole screen while the keys are up, as a native chat does, and this rides them. */}
          <div className="shrink-0" data-akan-keyboard-overlay="" data-akan-keyboard-ride="">
            {queue.queued ? (
              <Queued message={queue.queued} onCancel={() => queue.take()} onEdit={composer.unpark} />
            ) : null}
            <Menu
              onPick={(row) => row.pick()}
              prefix={composer.list === composer.menu ? "/" : "@"}
              rows={composer.list.rows}
              selected={composer.list.selected}
            />
            <Composer
              attached={files.attached}
              pending={files.pending}
              draft={draft}
              handleRef={handleRef}
              inputRef={inputRef}
              isMenuOpen={!!composer.list.at()}
              mentions={mentions}
              {...(speech.canListen ? { mic: { listening: speech.listening, onToggle: speech.toggle } } : {})}
              onDraft={composer.write}
              onFiles={(picked) => void files.add(picked)}
              onKeyDown={composer.onKeyDown}
              onRemoveFile={files.remove}
              onRemovePending={files.removePending}
              onRemoveReference={refs.remove}
              onSend={composer.send}
              references={refs.references}
              onStop={() => {
                speech.silence();
                composer.unpark();
                session.abort();
              }}
              session={session}
            />
          </div>
        </OverlayPortalProvider>
      </aside>
      {inline ? null : <PanelOverlayHosts asking={isAsking(session)} {...layers.overlayHosts} />}
    </>
  );
};

/** The session and the panel of a chat; nothing while it is closed, where the session goes on. */
export const ChatBody = ({
  className,
  title,
  label,
  open,
  closable,
  takesFocus,
  handle,
  onDismiss,
  onUnread,
  inline = false,
  panelClassName,
  intro,
  header,
  chrome = true,
  defaultDraft,
  attach,
  attachLimits,
  reference,
  mentions,
  voice,
  ...sessionOptions
}: ChatBodyProps) => {
  const { l } = usePage();
  const { provided, session, version } = useChatSession(l, sessionOptions);
  const [draft, setDraft] = useState(defaultDraft ?? "");
  const files = useChatAttachments({ session, attach, limits: attachLimits, l });
  const speech = useChatVoice({
    session,
    engine: voice,
    version,
    onTranscript: setDraft,
    onFailed: () => session.note(l("base.agentVoiceFailed")),
  });
  const recall = useDraftRecall(session.messages);
  // `dispatch` is declared below and only ever called from the flush effect, after this render has finished.
  const queue = useChatQueue({ session, limits: attachLimits, version, l, onFlush: (message) => dispatch(message) });
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const handleRef = useRef<ComposerHandle | null>(null);
  // An override composer drawing its own textarea fills no handle, so the input ref answers instead.
  const focusComposer = () => {
    if (handleRef.current) handleRef.current.focus();
    else inputRef.current?.focus();
  };
  const refs = useChatReferences({ session, draft, version, handleRef, onDraft: setDraft });
  const sticky = useRef(true);
  const read = useRef(session.messages.length);
  const keyboardFrame = useKeyboardFrame();
  const layers = useChatLayers();
  useEffect(() => {
    if (open) read.current = session.messages.length;
    if (sticky.current) listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [version, open]);
  useImperativeHandle(handle, () => ({
    toComposer: () => {
      sticky.current = true;
      focusComposer();
    },
  }));
  const onUse = usePanelFocus(open, session, takesFocus, focusComposer);
  useAbortOwnedSession(provided, session);
  usePersonChange(
    (left) => {
      //? What nobody signed in wrote is most often the words of the one who signs in for them.
      if (isNobody(left)) return;
      queue.take();
      files.clear();
      session.clearStaged();
      recall.forget();
      speech.forget();
      setDraft("");
    },
    { outlastsSession: true },
  );
  const { dispatch, ...composer } = useChatComposer({
    session,
    l,
    draft,
    setDraft,
    files,
    speech,
    recall,
    queue,
    refs,
    reference,
    sticky,
    dismiss: onDismiss,
    overlaid: layers.overlaid,
  });
  // Per transcript change, not per render: the composer re-renders on every keystroke.
  const bubbles = useMemo(() => transcriptOf(session), [version]);
  // The estimate walks every message.
  const context = useMemo(() => session.context, [version]);
  const unread = open ? 0 : Math.max(0, session.messages.length - read.current);
  useLayoutEffect(() => onUnread(unread), [unread]);
  if (!open) return null;
  const clear = () => {
    files.clear();
    queue.take();
    void session.reset();
    //? The button goes with the conversation it clears.
    if (!isMobileDevice()) focusComposer();
  };
  const panel = (
    <ChatPanel
      bubbles={bubbles}
      chrome={chrome}
      className={className}
      composer={composer}
      context={context}
      draft={draft}
      files={files}
      handleRef={handleRef}
      header={header}
      inline={inline}
      inputRef={inputRef}
      intro={intro}
      keyboardFrame={keyboardFrame}
      l={l}
      label={label}
      layers={layers}
      listRef={listRef}
      mentions={mentions ?? !!reference?.length}
      onClear={clear}
      onClose={closable ? onDismiss : undefined}
      onUse={onUse}
      panelClassName={panelClassName}
      queue={queue}
      refs={refs}
      session={session}
      speech={speech}
      sticky={sticky}
      title={title}
    />
  );
  return inline ? panel : createPortal(panel, document.body);
};
