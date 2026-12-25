"use client";
import { cn, isMcpView, usePage } from "akanjs/client";
import type { AgentVisualOption } from "akanjs/store/agent";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  type AgentRunner,
  type AgentSessionOptions,
  type CompactOptions,
  SessionContext,
  type SessionHistory,
} from "use-agentic";
import { sessionPerson } from "../../client/sessionIdentity";
import type { LazyCode } from "../../webkit/lazyCode";
import { overlayZ } from "../overlayLayer";
import { createOverridable } from "../UiOverride";
import type { BuiltinOption } from "./agentSessionOf";
import { dropOthersTranscripts, isOwnHistory, type PersistOption } from "./agentTranscripts";
import type { AttachLimits, AttachReader } from "./attachment";
import type { ChatHandle } from "./ChatBody";
import { type ChatBodyModule, chatCode, useChatCode } from "./chatCode";
import { ChatReload } from "./ChatReload";
import { Launcher } from "./Launcher";
import type { ReferenceSource } from "./useReferenceMenu";
import type { VoiceEngine } from "./voice";

export interface ChatProps {
  /** Applied to the launcher while closed and to the panel while open. */
  className?: string;
  /** The header's title; also the panel's accessible name when it is a string and `label` is left off. */
  title?: ReactNode;
  /** The panel's accessible name, for a `title` that is not plain text. */
  label?: string;
  /** App-global framing; route-scoped `Agent.Guide`s layer on it. */
  instructions?: string;
  /** Defaults to the app's `runAgentTurn` endpoint. */
  runner?: AgentRunner;
  maxTurns?: number;
  /** Summarizes past `at` estimated tokens or near the server's context window, keeping `keep` messages verbatim;
   *  `{ at: Infinity }` leaves only the window guard, `{ at: 0 }` turns it all off. */
  compact?: CompactOptions;
  /** Every runtime tool by default, `false` none, an array exactly the ones it names. */
  builtins?: BuiltinOption;
  /** Called after a compaction replaced messages with one summary. */
  onCompact?: AgentSessionOptions["onCompact"];
  defaultOpen?: boolean;
  /** Controlled open state, paired with `onOpenChange`; left off, the panel owns it. */
  open?: boolean;
  /** Left off while `open` is controlled, the panel draws no close button. */
  onOpenChange?: (open: boolean) => void;
  /** On by default; `false` draws nothing, `{ cursor: false }` / `{ reveal: false }` turn one effect off. */
  visual?: boolean | AgentVisualOption;
  /** `false` draws no launcher. */
  launcher?: boolean;
  /** sessionStorage by default, `{ storage: "local" }` to outlive the tab, or an app `SessionHistory`. Ignored, like
   *  every session option above, when an enclosing `Agent.Zone` or `AgentProvider` already holds a session. */
  persist?: PersistOption | SessionHistory;
  /** Renders in the page flow instead of floating above it. */
  inline?: boolean;
  /** `false` leaves Cmd/Ctrl+L to the browser. */
  shortcut?: boolean;
  launcherClassName?: string;
  /** The corner the launcher sits in; it clears the page's bottom chrome and safe area either way. */
  launcherPlacement?: "right" | "left";
  /** Draws no launcher below this breakpoint; the panel still opens from the shortcut or a controlled `open`. */
  hideLauncherBelow?: "sm" | "md" | "lg";
  panelClassName?: string;
  /** Shown in place of the intro line while the transcript is empty. */
  intro?: ReactNode;
  /** Extra header controls, left of the built-in clear and close buttons. */
  header?: ReactNode;
  /** `false` draws no header bar, `header` included; clearing stays reachable as `/new`. */
  chrome?: boolean;
  /** The composer's opening text, read once at mount. */
  defaultDraft?: string;
  /** Runs before the built-in reader, which `null` falls back to. The provider fetches a `url` itself, so answer
   *  `data` too when it cannot reach it — `data` is then what is sent and `url` only draws the chip. */
  attach?: AttachReader;
  /** What the composer's `@` menu can point at, one entry per document kind. */
  reference?: readonly ReferenceSource[];
  /** Draws `@` pointers as names; on when `reference` is set, `false` keeps the plain textarea. */
  mentions?: boolean;
  /** Overrides the per-file, per-message and count ceilings on attachments. */
  attachLimits?: AttachLimits;
  /** Speech in and out; a reply is read aloud only when the ask came in by voice. */
  voice?: VoiceEngine;
}

// `platform` is deprecated but still the only answer in Safari and WebViews; the user agent is the last resort.
const isApplePlatform = () => {
  const data = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  return /Mac|iPhone|iPad|iPod/i.test(data?.platform || navigator.platform || navigator.userAgent);
};

// Portalled to the body: `#pageContainers` is `isolation: isolate`, so a z-index inside it never tops a body overlay.
// The launcher reads the page's frame off `<html>` (FrameRootVars), so it clears the tab bar and the home indicator.
const launcherLayer =
  "fixed bottom-[calc(var(--akan-bottom-inset,0px)+max(var(--akan-bottom-safe-area,0px),env(safe-area-inset-bottom,0px))+1rem)]";
const launcherStyle = { zIndex: overlayZ.agentLauncher } as const;
const launcherSides = {
  right: "right-[calc(env(safe-area-inset-right,0px)+1rem)]",
  left: "left-[calc(env(safe-area-inset-left,0px)+1rem)]",
} as const;
const launcherHiddenBelow = { sm: "max-sm:hidden", md: "max-md:hidden", lg: "max-lg:hidden" } as const;

const useOpenState = (defaultOpen: boolean, openProp?: boolean, onOpenChange?: (open: boolean) => void) => {
  const [ownOpen, setOwnOpen] = useState(defaultOpen);
  const open = openProp ?? ownOpen;
  const setOpen = (next: boolean) => {
    if (openProp === undefined) setOwnOpen(next);
    onOpenChange?.(next);
  };
  return [open, setOpen] as const;
};

type Hotkey = { label: string; keys: string };

const useChatShortcut = (shortcut: boolean, onChord: () => void): Hotkey | null => {
  const [hotkey, setHotkey] = useState<Hotkey | null>(null);
  const latest = useRef(onChord);
  latest.current = onChord;
  useEffect(() => {
    if (!shortcut || isMcpView()) return;
    const apple = isApplePlatform();
    setHotkey(apple ? { label: "⌘ L", keys: "Meta+L" } : { label: "Ctrl+L", keys: "Control+L" });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.key.toLowerCase() !== "l" || event.shiftKey || event.altKey) return;
      const chord = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (!chord) return;
      event.preventDefault();
      latest.current();
    };
    // Cmd/Ctrl+L is the browser location bar; capture so preventDefault wins.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [shortcut]);
  return hotkey;
};

//? Listened to on the button, not asked as a prop: an app's own launcher then fetches the chat ahead as well.
const useLauncherButton = (onNear: () => void) => {
  const ref = useRef<HTMLButtonElement | null>(null);
  const attach = useCallback((node: HTMLButtonElement | null) => {
    ref.current = node;
    if (!node) return;
    node.addEventListener("pointerenter", onNear);
    node.addEventListener("focus", onNear);
    return () => {
      ref.current = null;
      node.removeEventListener("pointerenter", onNear);
      node.removeEventListener("focus", onNear);
    };
  }, []);
  return { ref, attach };
};

const useReturningFocus = (open: boolean, button: RefObject<HTMLButtonElement | null>) => {
  const returning = useRef(false);
  useEffect(() => {
    if (open) return;
    if (returning.current) button.current?.focus();
    returning.current = false;
  }, [open]);
  return returning;
};

const useOpeningFocus = (open: boolean, inline: boolean, isReady: boolean) => {
  //? A floating panel that is open as the page loads has never taken the focus from the page.
  const isOpenFromStart = useRef(open && !inline);
  const waitedAt = useRef<{ field: Element | null } | null>(null);
  useLayoutEffect(() => {
    if (!open) isOpenFromStart.current = false;
    waitedAt.current = open && !isReady ? { field: document.activeElement } : null;
  }, [open]);
  return () => {
    const waited = waitedAt.current;
    waitedAt.current = null;
    if (isOpenFromStart.current) return false;
    const focused = document.activeElement;
    //? The launcher leaves with the wait, and the page's body holds the focus of a button that is gone.
    return !waited || !focused || focused === document.body || focused === waited.field;
  };
};

//? Without a session nothing else keeps one account's transcript from the next; a body that is drawn sees to it itself.
const useOthersTranscriptsDropped = (persist: ChatProps["persist"], isBodyDrawn: boolean) => {
  useEffect(() => {
    if (isBodyDrawn) return;
    if (persist) dropOthersTranscripts(persist);
    let owner = sessionPerson();
    const recheck = () => {
      const signedIn = sessionPerson();
      if (signedIn === owner) return;
      owner = signedIn;
      dropOthersTranscripts(persist);
    };
    window.addEventListener("akan:auth", recheck);
    window.addEventListener("focus", recheck);
    return () => {
      window.removeEventListener("akan:auth", recheck);
      window.removeEventListener("focus", recheck);
    };
  }, [isBodyDrawn]);
};

interface DefaultChatProps extends ChatProps {
  /** @internal */
  code?: LazyCode<ChatBodyModule>;
}

/** The launcher and what opens the chat. The session and the panel, `ChatBody`, are fetched when they are first wanted. */
export const DefaultChat = ({
  code = chatCode,
  defaultOpen = false,
  open: openProp,
  onOpenChange,
  launcher = true,
  shortcut = true,
  launcherClassName,
  launcherPlacement = "right",
  hideLauncherBelow,
  defaultDraft,
  ...bodyProps
}: DefaultChatProps) => {
  const { className, inline = false, persist } = bodyProps;
  const { l } = usePage();
  const isProvided = !!useContext(SessionContext);
  const [open, setOpen] = useOpenState(defaultOpen, openProp, onOpenChange);
  const [firstDraft] = useState(defaultDraft);
  const [unread, setUnread] = useState(0);
  const [isAsked, setAsked] = useState(false);
  const isPressed = useRef(false);
  const wasOpenAtMount = useRef(open);
  const wasDrawn = useRef(false);
  const handle = useRef<ChatHandle>(null);
  //? An app's own history can answer late, and what it then brings is counted on the launcher.
  const isNeededClosed = isProvided || (!!persist && isOwnHistory(persist));
  const { module, isFailed, load } = useChatCode(code, {
    open: open && !isMcpView(),
    isNeededClosed: isNeededClosed && !isMcpView(),
    mayReload: () => isPressed.current || (open && !wasOpenAtMount.current && !ChatReload.isResult),
  });
  const isDrawn = !!module && (open || isNeededClosed || wasDrawn.current);
  wasDrawn.current = isDrawn;
  const takesFocus = useOpeningFocus(open, inline, !!module);
  const launcherButton = useLauncherButton(() => void code.preload());
  const returning = useReturningFocus(open, launcherButton.ref);
  useOthersTranscriptsDropped(persist, isDrawn || isProvided);
  const ask = () => {
    setAsked(true);
    if (!module) void load();
    if (module || !open) setOpen(true);
  };
  const press = () => {
    isPressed.current = true;
    ask();
  };
  const hotkey = useChatShortcut(shortcut, () => {
    handle.current?.toComposer();
    press();
  });
  useEffect(() => {
    if (ChatReload.take()) ask();
  }, []);
  //? Inside an MCP host's view the person is already talking to an agent, and this one's relay is out of reach.
  if (isMcpView()) return null;
  const isWaiting = open && !module;
  //? A chat that is open from the start leaves its place empty while it loads: a launcher there would flash by.
  const showsLauncher = launcher && (!open || (isWaiting && (isAsked || isFailed)));
  const launcherNode = (
    <Launcher
      className={cn(
        !inline && [launcherLayer, launcherSides[launcherPlacement]],
        hideLauncherBelow && launcherHiddenBelow[hideLauncherBelow],
        isWaiting && !isFailed && "animate-pulse",
        className,
        launcherClassName,
      )}
      style={inline ? undefined : launcherStyle}
      hotkey={hotkey}
      label={l("base.agent")}
      buttonRef={launcherButton.attach}
      onOpen={press}
      unread={unread}
    />
  );
  return (
    <>
      {showsLauncher ? (inline ? launcherNode : createPortal(launcherNode, document.body)) : null}
      {isDrawn ? (
        <module.ChatBody
          {...bodyProps}
          closable={openProp === undefined || !!onOpenChange}
          defaultDraft={firstDraft}
          handle={handle}
          onDismiss={() => {
            returning.current = true;
            setOpen(false);
          }}
          onUnread={setUnread}
          open={open}
          takesFocus={takesFocus}
        />
      ) : null}
    </>
  );
};

export default /* @__PURE__ */ createOverridable("AgentChat", DefaultChat);
