import "../../test/registerDom";
import { beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode, useState } from "react";
import type { AgentRunner, AgentSession, ChatMessage, MessageAttachment, ToolCallRequest } from "use-agentic";
import { l, mount as mountNode, setTestEnv } from "../testHelpers.fixture";
import type { ChatProps } from "./Chat";
import type { ComposerProps } from "./Composer";

let lib: typeof import("use-agentic");
let DefaultChat: typeof import("./Chat").DefaultChat;
let Chat: typeof import("./Chat").default;
let DefaultComposer: typeof import("./Composer").DefaultComposer;
let Guide: typeof import("./Guide").Guide;
let UiOverrideProvider: typeof import("../UiOverride").UiOverrideProvider;
let overlayZ: typeof import("../overlayLayer").overlayZ;
let Modal: typeof import("../Modal").Modal;

const runtimeFetch: Record<string, unknown> = {};

beforeAll(async () => {
  setTestEnv("chattest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch: runtimeFetch });
  const { FetchClient } = await import("akanjs/fetch");
  new FetchClient("http://chattest", {}, { task: { endpoint: {} } } as never);
  lib = await import("use-agentic");
  ({ DefaultChat, default: Chat } = await import("./Chat"));
  await (await import("./chatCode")).chatCode.preload();
  ({ DefaultComposer } = await import("./Composer"));
  ({ Guide } = await import("./Guide"));
  ({ UiOverrideProvider } = await import("../UiOverride"));
  ({ overlayZ } = await import("../overlayLayer"));
  ({ Modal } = await import("../Modal"));
});

// The chat portals to the body, so the query scope is the body.
const mount = (node: ReactNode) => {
  const { container: host, unmount } = mountNode(node);
  return { container: document.body, host, unmount };
};

const mountChat = (session: AgentSession, props: ChatProps = { defaultOpen: true }) =>
  mount(
    <lib.AgentProvider session={session}>
      <DefaultChat {...props} />
    </lib.AgentProvider>,
  );

type Turn = { text?: string; toolCall?: ToolCallRequest };
const scripted = (...turns: Turn[]): AgentRunner => {
  let index = 0;
  return {
    async *run() {
      const turn = turns[Math.min(index, turns.length - 1)];
      index += 1;
      if (turn.toolCall) {
        yield { type: "toolCall", ...turn.toolCall };
        yield { type: "done", stop: "toolUse" };
        return;
      }
      if (turn.text) yield { type: "text", delta: turn.text };
      yield { type: "done", stop: "end" };
    },
  };
};

const untilFlushed = async (done: () => boolean) => {
  for (let i = 0; i < 100 && !done(); i += 1) await Promise.resolve();
};

const stored = (...messages: ChatMessage[]) => ({
  load: () => messages,
  save: () => {},
  clear: () => {},
});

const stepsSkin = {
  AgentSteps: ({ messages, isRunning }: { messages: readonly ChatMessage[]; isRunning: boolean }) => (
    <div data-running={isRunning ? "yes" : "no"} data-skin="steps">
      {messages.map((message, idx) => (
        <span key={idx}>{message.text ?? `[${message.role}]`}</span>
      ))}
    </div>
  ),
};

const matchingMedia = (...queries: string[]) => {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: queries.includes(query),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  return () => {
    window.matchMedia = original;
  };
};

/** What a screen reader is told the turn waits for: the panel's own live line, beside the log. */
const asked = (container: HTMLElement) => container.querySelector("aside > [aria-live]")?.textContent;

const turns = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>('[data-skin="steps"]')];

// happy-dom dispatch never reaches React's synthetic handlers, so the composer is driven through its (re-read) props.
const composer = (container: HTMLElement) => {
  const field = () => container.querySelector<HTMLTextAreaElement>("textarea");
  const props = () => {
    const input = field();
    const key = Object.keys(input ?? {}).find((name) => name.startsWith("__reactProps$")) ?? "";
    return (input as unknown as Record<string, Record<string, (event: unknown) => void>>)[key];
  };
  return {
    value: () => field()?.value ?? "",
    type: (value: string) => act(() => props().onChange({ target: { value } })),
    // The caret is stated: happy-dom does not track a selection through a props-driven keystroke.
    press: (key: string, options: { shiftKey?: boolean; caret?: number; event?: KeyboardEvent } = {}) =>
      act(() => {
        const value = field()?.value ?? "";
        const at = options.caret ?? value.length;
        props().onKeyDown({
          key,
          shiftKey: !!options.shiftKey,
          preventDefault: () => options.event?.preventDefault(),
          nativeEvent: options.event ?? {},
          currentTarget: { value, selectionStart: at, selectionEnd: at },
        });
      }),
    /** Whether the browser is left to insert the text itself. */
    paste: (files: File[], text = "") => {
      let isLeft = true;
      const clipboardData = { files, getData: (type: string) => (type === "text/plain" ? text : "") };
      act(() =>
        props().onPaste({
          clipboardData,
          preventDefault: () => {
            isLeft = false;
          },
        }),
      );
      return isLeft;
    },
  };
};

const voiceOf = () => {
  const spoken: string[] = [];
  let handlers: {
    onInterim?: (text: string) => void;
    onFinal: (text: string) => void;
    onError: (message: string) => void;
  } | null = null;
  return {
    spoken,
    listening: () => !!handlers,
    partial: (text: string) => handlers?.onInterim?.(text),
    say: (text: string) => handlers?.onFinal(text),
    fail: (message: string) => handlers?.onError(message),
    engine: {
      listen: (given: NonNullable<typeof handlers>) => {
        handlers = given;
        return {
          stop: () => {
            handlers = null;
          },
        };
      },
      speak: (text: string) => {
        spoken.push(text);
        return { cancel: () => {}, done: Promise.resolve() };
      },
    },
  };
};

const menuRows = (container: HTMLElement) =>
  [...container.querySelectorAll("button")]
    .map((button) => button.textContent ?? "")
    .filter((text) => text.startsWith("/"));

describe("Agent.Chat", () => {
  test("opens from the launcher into the composer", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const { container, unmount } = mountChat(session, {});
    const launcher = container.querySelector<HTMLButtonElement>('button[aria-label="base.agent"]');
    expect(launcher).toBeTruthy();
    // data-agent-ui is what keeps the chat out of readScreen.
    expect(launcher?.hasAttribute("data-agent-ui")).toBe(true);
    expect(container.innerHTML).not.toContain("base.agentPlaceholder");
    act(() => launcher?.click());
    expect(container.innerHTML).toContain("base.agentPlaceholder");
    expect(container.innerHTML).toContain("base.agentIntro");
    expect(container.querySelector("aside")?.hasAttribute("data-agent-ui")).toBe(true);
    unmount();
  });

  test("opens from the platform shortcut and shows it on the launcher", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const { container, unmount } = mountChat(session, {});
    const apple = /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
    expect(container.querySelector("kbd")?.textContent).toBe(apple ? "⌘L" : "Ctrl+L");
    expect(container.querySelector("button")?.getAttribute("aria-keyshortcuts")).toBe(apple ? "Meta+L" : "Control+L");
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "l", bubbles: true, cancelable: true }));
    });
    expect(container.innerHTML).not.toContain("base.agentPlaceholder");
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "l",
          metaKey: apple,
          ctrlKey: !apple,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(container.innerHTML).toContain("base.agentPlaceholder");
    unmount();
  });

  test("renders the transcript the session accumulates", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "All done." }));
    const { container, unmount } = mountChat(session);
    await act(async () => {
      await session.send("fill the form");
    });
    expect(container.innerHTML).toContain("fill the form");
    expect(container.innerHTML).toContain("All done.");
    unmount();
  });

  const watchSizes = () => {
    const observers = new Set<{ targets: Set<Element>; callback: ResizeObserverCallback }>();
    const Original = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      #own: { targets: Set<Element>; callback: ResizeObserverCallback };
      constructor(callback: ResizeObserverCallback) {
        this.#own = { targets: new Set(), callback };
        observers.add(this.#own);
      }
      observe(target: Element) {
        this.#own.targets.add(target);
      }
      unobserve() {}
      disconnect() {
        this.#own.targets.clear();
      }
    } as unknown as typeof ResizeObserver;
    const resize = (target: Element) =>
      act(() => {
        for (const { targets, callback } of observers)
          if (targets.has(target)) callback([] as ResizeObserverEntry[], {} as ResizeObserver);
      });
    return { resize, restore: () => (globalThis.ResizeObserver = Original) };
  };

  test("a log stands at its end as a late turn grows it, until a person opens something in it", () => {
    const sizes = watchSizes();
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "ok" }));
    const { container, unmount } = mountChat(session);
    const content = container.querySelector<HTMLElement>('[role="log"]');
    const log = content?.parentElement;
    if (!log) throw new Error("no log");
    let scrollTop = 0;
    Object.defineProperty(log, "scrollTop", { get: () => scrollTop, set: (value: number) => (scrollTop = value) });
    Object.defineProperty(log, "scrollHeight", { value: 900, configurable: true });

    sizes.resize(content);
    expect(scrollTop).toBe(900);

    act(() => content.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    Object.defineProperty(log, "scrollHeight", { value: 1200, configurable: true });
    sizes.resize(content);
    expect(scrollTop).toBe(900);
    sizes.resize(log);
    expect(scrollTop).toBe(1200);
    unmount();
    sizes.restore();
  });

  test("a log read to its end stays there when the keyboard shortens it, and one scrolled up stays put", () => {
    const sizes = watchSizes();
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "ok" }));
    const { container, unmount } = mountChat(session);
    const log = container.querySelector<HTMLElement>('[role="log"]')?.parentElement;
    if (!log) throw new Error("no log");
    let scrollTop = 0;
    Object.defineProperty(log, "scrollTop", { get: () => scrollTop, set: (value: number) => (scrollTop = value) });
    Object.defineProperty(log, "scrollHeight", { value: 900, configurable: true });
    Object.defineProperty(log, "clientHeight", { value: 300, configurable: true });
    const shrink = () => sizes.resize(log);

    shrink();
    expect(scrollTop).toBe(900);

    scrollTop = 200;
    act(() => log.dispatchEvent(new Event("scroll")));
    shrink();
    expect(scrollTop).toBe(200);
    unmount();
    sizes.restore();
  });

  test("in an app the composer rides the keys over a panel that keeps the screen, and the log scrolls with them", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "ok" }));
    const { container, unmount } = mountChat(session);
    const field = container.querySelector("textarea");
    const rider = field?.closest("[data-akan-keyboard-ride]");
    expect(rider?.hasAttribute("data-akan-keyboard-overlay")).toBe(true);
    expect(container.querySelector('[role="log"]')?.getAttribute("data-akan-keyboard-ride")).toBe("inset");
    unmount();
  });

  test("an answered approval leaves the focus in the composer, or where the person has taken it", async () => {
    const surface = new lib.AgenticSurface();
    surface.registerTool([], { name: "removeThing", confirm: true, run: () => "removed" });
    const call = (id: string) => ({ toolCall: { id, name: "removeThing", args: {} } });
    const session = new lib.AgentSession(surface, scripted(call("c1"), call("c2"), { text: "Removed." }));
    const { container, unmount } = mountChat(session);
    const elsewhere = document.body.appendChild(document.createElement("input"));
    let sendDone: Promise<void> = Promise.resolve();
    const answerFrom = async (id: string, field: () => HTMLElement | undefined) => {
      await act(() => untilFlushed(() => session.pendingApproval?.callId === id));
      const approve = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("base.approve"));
      act(() => (field() ?? approve)?.focus());
      act(() => approve?.click());
    };
    try {
      act(() => void (sendDone = session.send("remove both")));
      await answerFrom("c1", () => undefined);
      await act(() => untilFlushed(() => session.pendingApproval?.callId === "c2"));
      expect(document.activeElement).toBe(container.querySelector("textarea"));
      await answerFrom("c2", () => elsewhere);
      await act(() => sendDone);
      expect(document.activeElement).toBe(elsewhere);
    } finally {
      session.abort();
      elsewhere.remove();
      unmount();
    }
  });

  test("of two chats on one session, the one an answer was given in keeps the focus", async () => {
    const surface = new lib.AgenticSurface();
    surface.registerTool([], { name: "removeThing", confirm: true, run: () => "removed" });
    const remove = (id: string) => ({ toolCall: { id, name: "removeThing", args: {} } });
    const ask = (id: string) => ({ toolCall: { id, name: "askUser", args: { question: "Which?", choices: ["One"] } } });
    const calls = [remove("c1"), remove("c2"), remove("c3"), ask("c4"), ask("c5"), ask("c6"), ask("c7")];
    const session = new lib.AgentSession(surface, scripted(...calls, { text: "Done." }));
    const { container, unmount } = mount(
      <lib.AgentProvider session={session}>
        <DefaultChat defaultOpen />
        <DefaultChat defaultOpen />
      </lib.AgentProvider>,
    );
    const panels = [...container.querySelectorAll("aside")];
    const waiting = () => (session.pendingApproval ?? session.pendingQuestion)?.callId;
    let sendDone: Promise<void> = Promise.resolve();
    const answerIn = async (id: string, panel: HTMLElement, isFocused: boolean) => {
      await act(() => untilFlushed(() => waiting() === id));
      const isAnswer = ({ textContent }: Element) => /base\.approve|One/.test(textContent ?? "");
      const button = [...panel.querySelectorAll("button")].find(isAnswer);
      act(() => (isFocused ? button?.focus() : (document.activeElement as HTMLElement | null)?.blur()));
      act(() => button?.click());
      await act(() => untilFlushed(() => waiting() !== id));
    };
    try {
      expect(panels).toHaveLength(2);
      act(() => void (sendDone = session.send("remove them")));
      const answers = calls.slice(0, 6).map(({ toolCall }, idx) => ({
        id: toolCall.id,
        panel: panels[idx % 2],
        isFocused: idx > 1,
      }));
      for (const { id, panel, isFocused } of answers) {
        await answerIn(id, panel, isFocused);
        expect(document.activeElement).toBe(panel.querySelector("textarea"));
      }
      const close = [...panels[1].querySelectorAll("button")].find(
        (b) => b.getAttribute("aria-label") === "base.cancel",
      );
      act(() => close?.click());
      expect(panels[1].isConnected).toBe(false);
      act(() => session.pendingQuestion?.answer("One"));
      expect(document.activeElement).toBe(panels[0].querySelector("textarea"));
      await act(() => sendDone);
    } finally {
      session.abort();
      unmount();
    }
  });

  test("gates a confirmed tool behind the approval card and runs it on approve", async () => {
    let ran = 0;
    const surface = new lib.AgenticSurface();
    surface.registerTool([], {
      name: "removeThing",
      confirm: true,
      run: () => {
        ran += 1;
      },
    });
    const session = new lib.AgentSession(
      surface,
      scripted({ toolCall: { id: "c1", name: "removeThing", args: {} } }, { text: "Removed." }),
    );
    const { container, unmount } = mountChat(session);
    let sendDone: Promise<void> = Promise.resolve();
    await act(async () => {
      sendDone = session.send("remove it");
      await untilFlushed(() => !!session.pendingApproval);
    });
    expect(ran).toBe(0);
    expect(container.innerHTML).toContain("Run removeThing?");
    expect(asked(container)).toBe("Run removeThing?");
    expect(container.querySelector('[role="log"]')?.getAttribute("aria-busy")).toBe("false");
    const approve = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("base.approve"));
    expect(approve).toBeTruthy();
    await act(async () => {
      approve?.click();
      await sendDone;
    });
    expect(ran).toBe(1);
    expect(asked(container)).toBe("");
    expect(container.innerHTML).toContain("Removed.");
    expect(container.innerHTML).not.toContain("base.approve");
    unmount();
  });

  test("asks the user through the question card and hands the pick back as the tool result", async () => {
    const session = new lib.AgentSession(
      new lib.AgenticSurface(),
      scripted(
        { toolCall: { id: "q1", name: "askUser", args: { question: "Which theme?", choices: ["Dark", "Light"] } } },
        { text: "Applied." },
      ),
    );
    const { container, unmount } = mountChat(session);
    let sendDone: Promise<void> = Promise.resolve();
    await act(async () => {
      sendDone = session.send("set the theme");
      await untilFlushed(() => !!session.pendingQuestion);
    });
    expect([...container.querySelectorAll("p")].filter((line) => line.textContent === "Which theme?")).toHaveLength(1);
    expect(asked(container)).toBe("Which theme?");
    const dark = [...container.querySelectorAll("button")].find((button) => button.textContent === "Dark");
    expect(dark).toBeTruthy();
    await act(async () => {
      dark?.click();
      await sendDone;
    });
    expect(session.messages.find((message) => message.role === "tool")?.toolResults?.[0].result).toBe("Dark");
    expect(container.innerHTML).not.toContain("askUser");
    expect(container.innerHTML).toContain("Which theme?");
    expect(container.innerHTML).toContain("Applied.");
    unmount();
  });

  test("a restored transcript a run left on askUser opens on its question, and a pick runs the turn on", async () => {
    const parked: ChatMessage[] = [
      { role: "user", text: "Set the theme." },
      {
        role: "assistant",
        toolCalls: [{ id: "q1", name: "askUser", args: { question: "Which theme?", choices: ["Dark", "Light"] } }],
      },
    ];
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "Applied." }), {
      history: stored(...parked),
    });
    const { container, unmount } = mountChat(session);
    const dark = [...container.querySelectorAll("button")].find((button) => button.textContent === "Dark");
    expect(dark).toBeTruthy();
    await act(async () => {
      dark?.click();
      await untilFlushed(() => session.messages.at(-1)?.text === "Applied.");
    });
    expect(session.messages.flatMap((message) => message.toolResults ?? [])).toEqual([
      { id: "q1", name: "askUser", result: "Dark" },
    ]);
    expect(container.innerHTML).toContain("Applied.");
    unmount();
  });

  test("a question with no choices is answered in the card's own input", async () => {
    const session = new lib.AgentSession(
      new lib.AgenticSurface(),
      scripted(
        { toolCall: { id: "q1", name: "askUser", args: { question: "What should I name it?" } } },
        { text: "Named." },
      ),
    );
    const { container, unmount } = mountChat(session);
    let sendDone: Promise<void> = Promise.resolve();
    await act(async () => {
      sendDone = session.send("name the draft");
      await untilFlushed(() => !!session.pendingQuestion);
    });
    expect(container.querySelectorAll("textarea")).toHaveLength(1);
    const input = container.querySelector('textarea[placeholder="base.agentAnswer"]');
    const propsKey = Object.keys(input ?? {}).find((key) => key.startsWith("__reactProps$")) ?? "";
    const props = (input as unknown as Record<string, { onChange: (event: unknown) => void }>)[propsKey];
    act(() => props.onChange({ target: { value: "Spring plan" } }));
    const send = [...container.querySelectorAll("button")].find((button) => button.textContent === "base.send");
    await act(async () => {
      send?.click();
      await sendDone;
    });
    expect(session.messages.find((message) => message.role === "tool")?.toolResults?.[0].result).toBe("Spring plan");
    expect(container.innerHTML).toContain("Named.");
    unmount();
  });

  test("a multi-pick question confirms the whole selection at once", async () => {
    const session = new lib.AgentSession(
      new lib.AgenticSurface(),
      scripted(
        {
          toolCall: {
            id: "q1",
            name: "askUser",
            args: { question: "Which columns?", choices: ["Name", "Status", "Owner"], multiple: true },
          },
        },
        { text: "Shown." },
      ),
    );
    const { container, unmount } = mountChat(session);
    let sendDone: Promise<void> = Promise.resolve();
    await act(async () => {
      sendDone = session.send("choose columns");
      await untilFlushed(() => !!session.pendingQuestion);
    });
    const pick = (label: string) =>
      [...container.querySelectorAll("button")].find((button) => button.textContent === label);
    act(() => pick("Name")?.click());
    act(() => pick("Owner")?.click());
    await act(async () => {
      pick("base.ok")?.click();
      await sendDone;
    });
    expect(session.messages.find((message) => message.role === "tool")?.toolResults?.[0].result).toEqual([
      "Name",
      "Owner",
    ]);
    expect(container.innerHTML).toContain("Shown.");
    unmount();
  });

  test("shows one row per tool call, resolved in place instead of repeated as a result", async () => {
    const surface = new lib.AgenticSurface();
    surface.registerTool([], { name: "searchDocs", run: () => [{ href: "/docs/core/routing" }] });
    const session = new lib.AgentSession(
      surface,
      scripted({ toolCall: { id: "c1", name: "searchDocs", args: { query: "routing" } } }, { text: "Found it." }),
    );
    const { container, unmount } = mountChat(session);
    await act(async () => {
      await session.send("find the routing docs");
    });
    expect(session.messages.filter((message) => message.toolCalls?.length || message.toolResults?.length)).toHaveLength(
      2,
    );
    expect(container.innerHTML.split("searchDocs").length - 1).toBe(1);
    expect(container.innerHTML).toContain("✓");
    expect(container.innerHTML).toContain("routing");
    expect(container.innerHTML).toContain("Found it.");
    unmount();
  });

  test("a slow tool says what it is doing on its own row until it resolves", async () => {
    const surface = new lib.AgenticSurface();
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    surface.registerTool([], {
      name: "uploadImages",
      run: async () => {
        lib.AgentProgress.report("resizing", { done: 1, total: 3 });
        await held;
        return "uploaded";
      },
    });
    const session = new lib.AgentSession(
      surface,
      scripted({ toolCall: { id: "c1", name: "uploadImages", args: { count: 3 } } }, { text: "Uploaded." }),
    );
    const { container, unmount } = mountChat(session);
    let sendDone: Promise<void> = Promise.resolve();
    await act(async () => {
      sendDone = session.send("upload the images");
      await untilFlushed(() => !!session.progress);
    });
    expect(container.innerHTML).toContain("resizing");
    expect(container.innerHTML).toContain("1/3");
    await act(async () => {
      release();
      await sendDone;
    });
    expect(container.innerHTML).not.toContain("resizing");
    expect(container.innerHTML).toContain("uploadImages");
    expect(container.innerHTML).toContain("Uploaded.");
    unmount();
  });

  test("a mounted Guide layers its text into the turn's instructions", async () => {
    const requests: { instructions?: string }[] = [];
    const runner: AgentRunner = {
      async *run(request) {
        requests.push({ instructions: request.instructions });
        yield { type: "text", delta: "ok" };
        yield { type: "done", stop: "end" };
      },
    };
    const session = new lib.AgentSession(new lib.AgenticSurface(), runner, { instructions: "App framing." });
    const { unmount } = mount(
      <lib.AgentProvider session={session}>
        <Guide instructions="This subtree edits the weekly plan." />
        <DefaultChat defaultOpen />
      </lib.AgentProvider>,
    );
    await act(async () => {
      await session.send("hi");
    });
    expect(requests[0].instructions).toBe("App framing.\n\nThis subtree edits the weekly plan.");
    unmount();
  });

  test("resolves an _overrides AgentChat slot in place of the default", () => {
    const Branded = ({ title }: { title?: ReactNode }) => <div data-skin="brand">{title ?? "branded"}</div>;
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const { container, unmount } = mount(
      <lib.AgentProvider session={session}>
        <UiOverrideProvider value={{ AgentChat: Branded }}>
          <Chat title="HELLO" />
        </UiOverrideProvider>
      </lib.AgentProvider>,
    );
    expect(container.innerHTML).toContain('data-skin="brand"');
    expect(container.innerHTML).toContain("HELLO");
    expect(container.querySelector('button[aria-label="base.agent"]')).toBeNull();
    unmount();
  });

  test("takes the open state from the props when the app drives it, and asks before changing it", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const asked: boolean[] = [];
    const { container, unmount } = mountChat(session, { onOpenChange: (next) => asked.push(next), open: false });
    const launcher = document.body.querySelector<HTMLButtonElement>('button[aria-label="base.agent"]');
    act(() => launcher?.click());
    expect(asked).toEqual([true]);
    expect(document.body.querySelector("aside")).toBeNull();
    unmount();
    expect(container).toBeDefined();
  });

  test("draws no launcher when the app says it has its own", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const { unmount } = mountChat(session, { launcher: false });
    expect(document.body.querySelector('button[aria-label="base.agent"]')).toBeNull();
    expect(document.body.querySelector("aside")).toBeNull();
    unmount();
  });

  test("renders the app's own intro and header controls in place of, and beside, the built-in ones", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const { container, unmount } = mountChat(session, {
      defaultOpen: true,
      header: <span>HEADER</span>,
      intro: <span>STARTERS</span>,
    });
    expect(container.innerHTML).toContain("STARTERS");
    expect(container.innerHTML).not.toContain("base.agentIntro");
    expect(container.querySelector("header")?.textContent).toContain("HEADER");
    unmount();
  });

  test("chrome={false} drops the whole header bar, leaving the transcript and composer", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const { container, unmount } = mountChat(session, {
      chrome: false,
      defaultOpen: true,
      header: <span>HEADER</span>,
      inline: true,
    });
    expect(container.querySelector("header")).toBeNull();
    expect(container.innerHTML).not.toContain("HEADER");
    expect(container.querySelector("textarea")).not.toBeNull();
    unmount();
  });

  test("a panel the app controls without listening draws no close button instead of an inert one", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const { container, unmount } = mountChat(session, { inline: true, open: true });
    expect(container.querySelector('button[aria-label="base.cancel"]')).toBeNull();
    unmount();
    const heard: boolean[] = [];
    const listening = mountChat(session, { inline: true, onOpenChange: (next) => heard.push(next), open: true });
    const close = document.body.querySelector<HTMLButtonElement>('button[aria-label="base.cancel"]');
    act(() => close?.click());
    expect(heard).toEqual([false]);
    listening.unmount();
  });

  test("defaultDraft opens with the composer already written in, and sends nothing on its own", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const { container, unmount } = mountChat(session, { defaultDraft: "summarize this page", defaultOpen: true });
    expect(container.querySelector("textarea")?.value).toBe("summarize this page");
    expect(session.messages).toEqual([]);
    unmount();
  });

  test("Shift+Enter writes a newline instead of sending, and the arrows then belong to the textarea", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const { container, unmount } = mountChat(session);
    const input = composer(container);
    input.type("first ask");
    await act(async () => {
      input.press("Enter");
    });
    input.type("line one");
    input.press("Enter", { shiftKey: true });
    expect(input.value()).toBe("line one");
    input.type("line one\nline two");
    input.press("ArrowUp");
    expect(input.value()).toBe("line one\nline two");
    input.press("ArrowUp", { caret: 3 });
    expect(input.value()).toBe("first ask");
    unmount();
  });

  test("resolves a part slot, so a skin replaces the transcript without replacing the loop", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "done" }));
    const { container, unmount } = mount(
      <lib.AgentProvider session={session}>
        <UiOverrideProvider value={{ AgentBubble: ({ message }) => <p data-skin="bubble">{message.text}</p> }}>
          <DefaultChat defaultOpen />
        </UiOverrideProvider>
      </lib.AgentProvider>,
    );
    await act(async () => {
      await session.send("ask");
    });
    expect(container.innerHTML).toContain('data-skin="bubble"');
    expect(container.innerHTML).toContain("ask");
    expect(container.innerHTML).toContain("base.agentPlaceholder");
    unmount();
  });

  test("hands one agent turn to the AgentSteps slot, and leaves the user's own messages beside it", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }), {
      history: stored(
        { role: "assistant", text: "Earlier they asked about routing.", summary: true },
        { role: "user", text: "find it" },
        { role: "assistant", text: "Looking.", toolCalls: [{ id: "c1", name: "searchDocs", args: {} }] },
        { role: "tool", toolResults: [{ id: "c1", name: "searchDocs", result: "ok" }] },
        { role: "assistant", text: "Found it." },
        { role: "user", text: "thanks" },
        { role: "assistant", text: "Any time." },
      ),
    });
    const { container, unmount } = mount(
      <lib.AgentProvider session={session}>
        <UiOverrideProvider value={stepsSkin}>
          <DefaultChat defaultOpen />
        </UiOverrideProvider>
      </lib.AgentProvider>,
    );
    expect(turns(container).map((turn) => [...turn.children].map((step) => step.textContent))).toEqual([
      ["Earlier they asked about routing."],
      ["Looking.", "Found it."],
      ["Any time."],
    ]);
    expect(container.innerHTML).toContain("find it");
    expect(container.innerHTML).toContain("thanks");
    expect(container.innerHTML).toContain("base.agentPlaceholder");
    unmount();
  });

  test("marks only the turn that is still running, and stops marking it once the turn settles", async () => {
    const gates = [0, 1].map(() => {
      let release = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      return { held, release };
    });
    let started = 0;
    const runner: AgentRunner = {
      async *run() {
        const gate = gates[Math.min(started, gates.length - 1)];
        started += 1;
        yield { type: "text", delta: `turn ${started}` };
        await gate.held;
        yield { type: "done", stop: "end" };
      },
    };
    const session = new lib.AgentSession(new lib.AgenticSurface(), runner);
    const { container, unmount } = mount(
      <lib.AgentProvider session={session}>
        <UiOverrideProvider value={stepsSkin}>
          <DefaultChat defaultOpen />
        </UiOverrideProvider>
      </lib.AgentProvider>,
    );
    const running = () => turns(container).map((turn) => turn.getAttribute("data-running"));
    let first: Promise<void> = Promise.resolve();
    await act(async () => {
      first = session.send("first");
      await untilFlushed(() => session.messages.some((message) => message.text === "turn 1"));
    });
    expect(running()).toEqual(["yes"]);
    await act(async () => {
      gates[0].release();
      await first;
    });
    expect(running()).toEqual(["no"]);
    let second: Promise<void> = Promise.resolve();
    await act(async () => {
      second = session.send("second");
      await untilFlushed(() => session.messages.some((message) => message.text === "turn 2"));
    });
    expect(running()).toEqual(["no", "yes"]);
    await act(async () => {
      gates[1].release();
      await second;
    });
    expect(running()).toEqual(["no", "no"]);
    unmount();
  });

  test("the default turn draws the same flat bubbles, adding no element of its own", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }), {
      history: stored(
        { role: "user", text: "ask" },
        { role: "assistant", text: "Working." },
        { role: "assistant", text: "Done." },
      ),
    });
    const { container, unmount } = mountChat(session);
    const log = container.querySelector('[role="log"]');
    expect([...(log?.children ?? [])].map((child) => child.textContent)).toEqual(["ask", "Working.", "Done."]);
    unmount();
  });

  test("groups a restored transcript by the same boundary, with the turn folded to one assistant message", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }), {
      history: stored(
        { role: "user", text: "find it" },
        { role: "assistant", text: "Found it.\n\n[called: searchDocs]" },
        { role: "user", text: "thanks" },
        { role: "assistant", text: "Any time." },
      ),
    });
    const { container, unmount } = mount(
      <lib.AgentProvider session={session}>
        <UiOverrideProvider value={stepsSkin}>
          <DefaultChat defaultOpen />
        </UiOverrideProvider>
      </lib.AgentProvider>,
    );
    const groups = turns(container);
    expect(groups.map((turn) => turn.children.length)).toEqual([1, 1]);
    expect(groups[0]?.textContent).toContain("[called: searchDocs]");
    expect(groups[1]?.textContent).toContain("Any time.");
    unmount();
  });

  test("hands a fenced block to the AgentCode slot with the language the fence named", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "```ts\nconst x = 1;\n```" }));
    const { container, unmount } = mount(
      <lib.AgentProvider session={session}>
        <UiOverrideProvider
          value={{ AgentCode: ({ lang, text }) => <pre data-skin={`code-${lang ?? "none"}`}>{text}</pre> }}
        >
          <DefaultChat defaultOpen />
        </UiOverrideProvider>
      </lib.AgentProvider>,
    );
    await act(async () => {
      await session.send("show me");
    });
    expect(container.innerHTML).toContain('data-skin="code-ts"');
    expect(container.innerHTML).toContain("const x = 1;");
    unmount();
  });

  test("leaves the page subtree for the overlay layer, and stays in flow when inline", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const floating = mountChat(session);
    // Under `#pageContainers` (isolation: isolate) no z-index beats the body-level modal, so the chat must leave.
    expect(floating.host.querySelector("aside")).toBeNull();
    expect(document.body.querySelector("aside")?.style.zIndex).toBe(String(overlayZ.agentPanel));
    floating.unmount();

    const inline = mountChat(session, { defaultOpen: true, inline: true });
    expect(inline.host.querySelector("aside")?.className).not.toContain("fixed");
    inline.unmount();
  });

  test("a modal opened from the floating panel stacks above it, while a page modal stays on the body", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const chat = mount(
      <lib.AgentProvider session={session}>
        <Modal open>
          <p>page modal</p>
        </Modal>
        <DefaultChat
          defaultOpen
          header={
            <Modal open>
              <p>panel modal</p>
            </Modal>
          }
        />
      </lib.AgentProvider>,
    );
    const rootOf = (text: string) =>
      [...document.querySelectorAll<HTMLElement>("p")]
        .find((p) => p.textContent === text)
        ?.closest<HTMLElement>("[style]");
    try {
      const host = document.body.querySelector("aside")?.nextElementSibling as HTMLElement | null;
      expect(host?.style.zIndex).toBe(String(overlayZ.agentPanelOverlay));
      expect(overlayZ.agentPanelOverlay).toBeGreaterThan(overlayZ.agentPanel);
      expect(rootOf("panel modal")?.parentElement).toBe(host);
      expect(rootOf("page modal")?.parentElement).toBe(document.body);
    } finally {
      chat.unmount();
    }
  });

  test("a modal anywhere in the floating panel, not only its header, stacks above it", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const chat = mount(
      <lib.AgentProvider session={session}>
        <DefaultChat
          defaultOpen
          intro={
            <Modal open>
              <p>intro modal</p>
            </Modal>
          }
        />
      </lib.AgentProvider>,
    );
    try {
      const host = document.body.querySelector("aside")?.nextElementSibling as HTMLElement | null;
      expect(host?.textContent).toContain("intro modal");
    } finally {
      chat.unmount();
    }
  });

  test("a turn waiting on an answer sinks a panel modal under its card, and what the card opens stays up", async () => {
    const surface = new lib.AgenticSurface();
    surface.registerTool([], { name: "removeThing", confirm: true, run: () => undefined });
    const session = new lib.AgentSession(
      surface,
      scripted({ toolCall: { id: "c1", name: "removeThing", args: {} } }, { text: "Removed." }),
    );
    const skin = {
      AgentApproval: ({ approval }: { approval: { approve: () => void } }) => (
        <div>
          <button onClick={approval.approve} type="button">
            approve it
          </button>
          <Modal open>
            <p>card modal</p>
          </Modal>
        </div>
      ),
    };
    const chat = mount(
      <lib.AgentProvider session={session}>
        <UiOverrideProvider value={skin as never}>
          <DefaultChat
            defaultOpen
            header={
              <Modal open>
                <p>panel modal</p>
              </Modal>
            }
          />
        </UiOverrideProvider>
      </lib.AgentProvider>,
    );
    const layer = () => document.body.querySelector("aside")?.nextElementSibling as HTMLElement;
    try {
      expect(layer().style.zIndex).toBe(String(overlayZ.agentPanelOverlay));
      let sendDone: Promise<void> = Promise.resolve();
      await act(async () => {
        sendDone = session.send("remove it");
        await untilFlushed(() => !!session.pendingApproval);
      });
      expect(layer().style.zIndex).toBe(String(overlayZ.agentPanelOverlaySunk));
      expect(overlayZ.agentPanelOverlaySunk).toBeLessThan(overlayZ.agentPanel);
      const cardLayer = layer().nextElementSibling as HTMLElement;
      expect(cardLayer.textContent).toContain("card modal");
      expect(cardLayer.style.zIndex).toBe(String(overlayZ.agentPanelCardOverlay));
      expect(overlayZ.agentPanelCardOverlay).toBeGreaterThan(overlayZ.agentPanel);

      await act(async () => {
        [...document.querySelectorAll("button")].find((b) => b.textContent === "approve it")?.click();
        await sendDone;
      });
      expect(layer().style.zIndex).toBe(String(overlayZ.agentPanelOverlay));
    } finally {
      chat.unmount();
    }
  });

  test("a card waiting beside no scrim leaves the panel's overlays above it", async () => {
    const surface = new lib.AgenticSurface();
    surface.registerTool([], { name: "removeThing", confirm: true, run: () => undefined });
    const session = new lib.AgentSession(surface, scripted({ toolCall: { id: "c1", name: "removeThing", args: {} } }));
    const chat = mountChat(session);
    try {
      await act(async () => {
        void session.send("remove it");
        await untilFlushed(() => !!session.pendingApproval);
      });
      const layer = document.body.querySelector("aside")?.nextElementSibling as HTMLElement;
      expect(layer.style.zIndex).toBe(String(overlayZ.agentPanelOverlay));
    } finally {
      chat.unmount();
    }
  });

  test("an inline chat inside a modal leaves the overlays it opens in that modal", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const chat = mount(
      <lib.AgentProvider session={session}>
        <Modal open>
          <p>outer</p>
          <DefaultChat
            defaultOpen
            header={
              <Modal open>
                <p>inner</p>
              </Modal>
            }
            inline
          />
        </Modal>
      </lib.AgentProvider>,
    );
    const rootOf = (text: string) =>
      [...document.querySelectorAll<HTMLElement>("p")]
        .find((p) => p.textContent === text)
        ?.closest<HTMLElement>("[style]");
    try {
      const outer = rootOf("outer");
      expect(outer?.parentElement).toBe(document.body);
      expect(rootOf("inner")?.parentElement).toBe(outer ?? null);
      expect(document.body.querySelector("aside")?.nextElementSibling).toBeNull();
    } finally {
      chat.unmount();
    }
  });

  test("names the panel from `label`, else a plain-text `title`, else the default", () => {
    const named = (props: ChatProps) => {
      const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
      const chat = mountChat(session, { defaultOpen: true, ...props });
      try {
        const name = document.body.querySelector("aside")?.getAttribute("aria-label");
        const title = document.body.querySelector('[data-slot="agent-title"]')?.innerHTML;
        return { name, title };
      } finally {
        chat.unmount();
      }
    };
    expect(named({ title: "Helper" })).toEqual({ name: "Helper", title: "Helper" });
    expect(named({ title: <b>✦ Helper</b>, label: "Helper" })).toEqual({ name: "Helper", title: "<b>✦ Helper</b>" });
    expect(named({ title: <b>Helper</b> }).name).toBe("base.agent");
    expect(named({})).toEqual({ name: "base.agent", title: "base.agent" });
  });

  test("marks the header parts with data-slot hooks, the running dot only while a turn runs", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const runner: AgentRunner = {
      async *run() {
        yield { type: "text", delta: "working" };
        await held;
        yield { type: "done", stop: "end" };
      },
    };
    const session = new lib.AgentSession(new lib.AgenticSurface(), runner);
    const { container, unmount } = mountChat(session);
    const slot = (name: string) => container.querySelector<HTMLElement>(`[data-slot="${name}"]`);
    let sendDone: Promise<void> = Promise.resolve();
    try {
      expect(slot("agent-header")?.className).toContain("border-border");
      expect(slot("agent-title")).toBeTruthy();
      expect(slot("agent-running")).toBeNull();
      await act(async () => {
        sendDone = session.send("go");
        await untilFlushed(() => session.isRunning);
      });
      expect(slot("agent-running")).toBeTruthy();
    } finally {
      await act(async () => {
        release();
        await sendDone;
      });
    }
    expect(slot("agent-running")).toBeNull();
    unmount();
  });

  test("the launcher sits under menus and modals, above the page's bottom chrome, in the corner it is given", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const chat = mountChat(session, { launcherPlacement: "left", hideLauncherBelow: "md" });
    const launcher = document.body.querySelector<HTMLButtonElement>('button[aria-label="base.agent"]');
    expect(launcher?.style.zIndex).toBe(String(overlayZ.agentLauncher));
    expect(launcher?.className).toContain("var(--akan-bottom-inset");
    expect(launcher?.className).toContain("left-[calc(env(safe-area-inset-left,0px)+1rem)]");
    expect(launcher?.className).toContain("max-md:hidden");
    chat.unmount();
  });

  test("a touch screen opens onto the intro without raising its keyboard, a desktop into the composer", () => {
    const openFrom = () => {
      const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
      const chat = mountChat(session, {});
      act(() => chat.container.querySelector<HTMLButtonElement>('button[aria-label="base.agent"]')?.click());
      const focused = document.activeElement?.tagName;
      expect(chat.container.innerHTML).toContain("base.agentIntro");
      chat.unmount();
      return focused;
    };
    expect(openFrom()).toBe("TEXTAREA");
    const restore = matchingMedia("(hover: none) and (pointer: coarse)");
    try {
      expect(openFrom()).not.toBe("TEXTAREA");
    } finally {
      restore();
    }
  });

  test("a full-screen panel is pinned to what the keyboard leaves visible, so its header is never panned away", () => {
    const original = window.visualViewport;
    const viewport = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0, scale: 1 });
    Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
    const restore = matchingMedia("(width < 40rem)");
    const resize = (height: number, offsetTop: number) =>
      act(() => {
        Object.assign(viewport, { height, offsetTop });
        viewport.dispatchEvent(new Event("resize"));
      });
    try {
      const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
      const { container, unmount } = mountChat(session);
      const panel = () => container.querySelector("aside")?.style;
      expect(panel()?.top).toBe("");
      resize(400, 300);
      expect([panel()?.top, panel()?.height]).toEqual(["300px", "400px"]);
      resize(window.innerHeight, 0);
      expect([panel()?.top, panel()?.height]).toEqual(["", ""]);
      unmount();
    } finally {
      restore();
      Object.defineProperty(window, "visualViewport", { configurable: true, value: original });
    }
  });

  test("the / menu offers this chat's own commands", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const { container, unmount } = mountChat(session);
    composer(container).type("/");
    const rows = menuRows(container);
    expect(rows.map((row) => row.split("base.")[0])).toEqual([
      "/new",
      "/retry",
      "/compact",
      "/copy",
      "/help",
      "/tools",
    ]);
    unmount();
  });

  test("/new empties a transcript that is still running", async () => {
    const session = new lib.AgentSession(
      new lib.AgenticSurface(),
      scripted({ toolCall: { id: "c1", name: "unknown", args: {} } }),
    );
    const { container, unmount } = mountChat(session);
    await act(async () => {
      await session.send("do a thing");
    });
    expect(container.innerHTML).toContain("do a thing");
    const input = composer(container);
    input.type("/new");
    await act(async () => {
      input.press("Enter");
      await untilFlushed(() => session.messages.length === 0);
    });
    expect(session.messages).toEqual([]);
    expect(container.innerHTML).toContain("base.agentIntro");
    unmount();
  });

  test("the vertical arrows walk back through what was sent and forward again", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "sure" }));
    const { container, unmount } = mountChat(session);
    const input = composer(container);
    for (const text of ["first ask", "second ask"]) {
      input.type(text);
      await act(async () => {
        input.press("Enter");
        await untilFlushed(() => !session.isRunning);
      });
    }
    input.type("half-written");
    input.press("ArrowUp");
    expect(input.value()).toBe("second ask");
    input.press("ArrowUp");
    expect(input.value()).toBe("first ask");
    input.press("ArrowUp");
    expect(input.value()).toBe("first ask");
    input.press("ArrowDown");
    expect(input.value()).toBe("second ask");
    input.press("ArrowDown");
    expect(input.value()).toBe("half-written");
    unmount();
  });
  test("the keys of an input method leave the draft, the menu and the panel alone", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "sure" }));
    const { container, unmount } = mountChat(session);
    const input = composer(container);
    input.type("first ask");
    await act(async () => {
      input.press("Enter");
      await untilFlushed(() => !session.isRunning);
    });
    const composing = () => new KeyboardEvent("keydown", { isComposing: true });
    input.type("にほん");
    for (const key of ["ArrowUp", "ArrowDown", "Escape"]) input.press(key, { event: composing() });
    input.press("Escape", {
      event: Object.defineProperty(new KeyboardEvent("keydown"), "keyCode", { value: 229 }),
    });
    expect(input.value()).toBe("にほん");
    expect(container.querySelector("aside")).not.toBeNull();

    input.type("/");
    const rows = () =>
      [...container.querySelectorAll('[role="option"]')].map((row) => row.getAttribute("aria-selected"));
    const before = rows();
    expect(before.length).toBeGreaterThan(1);
    for (const key of ["ArrowDown", "Tab", "Escape"]) input.press(key, { event: composing() });
    expect(rows()).toEqual(before);
    expect(input.value()).toBe("/");
    unmount();
  });

  test("/compact folds the transcript into one summary the transcript renders as its own block", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "notes about it all" }));
    const { container, unmount } = mountChat(session);
    const input = composer(container);
    input.type("summarize this");
    await act(async () => {
      input.press("Enter");
      await untilFlushed(() => !session.isRunning);
    });
    input.type("/compact");
    await act(async () => {
      input.press("Enter");
      await untilFlushed(() => session.messages.some((message) => message.summary));
    });
    expect(container.innerHTML).toContain("base.agentSummary");
    expect(container.innerHTML).toContain("base.agentCompacted");
    expect(container.innerHTML).not.toContain("summarize this");
    unmount();
  });

  test("a settled tool row opens onto what the tool returned, with its token cost on the line", async () => {
    const surface = new lib.AgenticSurface();
    surface.registerTool([], { name: "readState", run: () => ({ rows: ["alpha", "beta"] }) });
    const session = new lib.AgentSession(
      surface,
      scripted({ toolCall: { id: "c1", name: "readState", args: { key: "rowsInList" } } }, { text: "Two rows." }),
    );
    const { container, unmount } = mountChat(session);
    await act(async () => {
      await session.send("read the rows");
    });
    const row = [...container.querySelectorAll("details")].find((one) => one.textContent?.includes("readState"));
    expect(row?.querySelector("pre")?.textContent).toContain("alpha");
    expect(row?.textContent).toContain("base.agentTokens");
    expect(container.querySelector("header")?.textContent).toContain("base.agentTokensOf");
    unmount();
  });

  test("the transcript says it is summarizing while the summary is being written", async () => {
    let release: ((summary: string) => void) | null = null;
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "ok" }), {
      compact: { summarize: () => new Promise<string>((resolve) => (release = resolve)) },
    });
    const { container, unmount } = mountChat(session);
    const input = composer(container);
    input.type("something to summarize");
    await act(async () => {
      input.press("Enter");
      await untilFlushed(() => !session.isRunning);
    });
    input.type("/compact");
    await act(async () => {
      input.press("Enter");
      await untilFlushed(() => session.isCompacting);
    });
    expect(container.innerHTML).toContain("base.agentSummarizing");
    await act(async () => {
      release?.("notes");
      await untilFlushed(() => !session.isCompacting);
    });
    expect(container.innerHTML).not.toContain("base.agentSummarizing");
    unmount();
  });

  test("a pasted file is staged as a chip and rides the message it is sent with", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "a chart" }));
    const { container, unmount } = mountChat(session);
    const input = composer(container);
    await act(async () => {
      input.paste([new File(["abc"], "q3.png", { type: "image/png" })]);
      await untilFlushed(() => container.innerHTML.includes("q3.png"));
    });
    expect(container.innerHTML).toContain("q3.png");
    input.type("what does this say?");
    await act(async () => {
      input.press("Enter");
      await untilFlushed(() => !session.isRunning && session.messages.length >= 2);
    });
    expect(session.messages[0]).toEqual({
      role: "user",
      text: "what does this say?",
      attachments: [{ name: "q3.png", mimeType: "image/png", data: btoa("abc") }],
    });
    expect(container.querySelector('button[aria-label="base.agentAttachRemove"]')).toBeNull();
    unmount();
  });

  test("a file no built-in reader handles is named in the transcript instead of staged", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const { container, unmount } = mountChat(session);
    await act(async () => {
      composer(container).paste([new File(["%PDF"], "spec.pdf", { type: "application/pdf" })]);
      await untilFlushed(() => session.messages.length > 0);
    });
    expect(session.messages[0]).toEqual({
      role: "assistant",
      text: "base.agentAttachUnsupported",
      local: true,
    });
    expect(container.querySelector('button[aria-label="base.agentAttachRemove"]')).toBeNull();
    unmount();
  });

  test("a chip for an attachment naming no type renders its name instead of taking the transcript down", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const { container, unmount } = mountChat(session);
    await act(async () => {
      void session.send([
        {
          role: "user",
          text: "what is this?",
          attachments: [{ name: "photo.heic", mimeType: null as unknown as string, data: btoa("abc") }],
        },
      ]);
      await untilFlushed(() => !session.isRunning && session.messages.length >= 2);
    });
    expect(container.innerHTML).toContain("photo.heic");
    unmount();
  });

  test("an image attached by address renders its thumbnail, the shape a reader that uploads produces", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const { container, unmount } = mountChat(session);
    await act(async () => {
      void session.send([
        {
          role: "user",
          text: "what is this?",
          attachments: [{ name: "hero.jpg", mimeType: "image/jpeg", url: "https://cdn/hero.jpg", ref: "file_7" }],
        },
      ]);
      await untilFlushed(() => !session.isRunning && session.messages.length >= 2);
    });
    expect(container.querySelector('img[src="https://cdn/hero.jpg"]')).not.toBeNull();
    unmount();
  });

  test("the app's own reader is what makes a pdf attachable, and runs ahead of the built-in", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "read it" }));
    const { container, unmount } = mountChat(session, {
      attach: async (file) => ({ name: file.name, mimeType: "application/pdf", text: "page one" }),
      defaultOpen: true,
    });
    const input = composer(container);
    await act(async () => {
      input.paste([new File(["%PDF"], "spec.pdf", { type: "application/pdf" })]);
      await untilFlushed(() => container.innerHTML.includes("spec.pdf"));
    });
    await act(async () => {
      input.press("Enter");
      await untilFlushed(() => !session.isRunning && session.messages.length >= 2);
    });
    expect(session.messages[0]).toEqual({
      role: "user",
      attachments: [{ name: "spec.pdf", mimeType: "application/pdf", text: "page one" }],
    });
    unmount();
  });
  test("a reader that takes its time says so, instead of leaving the panel blank", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "read it" }));
    let finish: (value: MessageAttachment | null) => void = () => undefined;
    const { container, unmount } = mountChat(session, {
      attach: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
      defaultOpen: true,
    });
    const input = composer(container);
    await act(async () => {
      input.paste([new File(["%PDF"], "spec.pdf", { type: "application/pdf" })]);
      await untilFlushed(() => container.innerHTML.includes("base.agentAttachReading"));
    });
    expect(container.innerHTML).not.toContain("spec.pdf");
    await act(async () => {
      finish({ name: "spec.pdf", mimeType: "application/pdf", text: "page one" });
      await untilFlushed(() => container.innerHTML.includes("spec.pdf"));
    });
    expect(container.innerHTML).not.toContain("base.agentAttachReading");
    unmount();
  });

  const slowReader = () => {
    const finish: ((value: MessageAttachment | null) => void)[] = [];
    const attach = () => new Promise<MessageAttachment | null>((resolve) => finish.push(resolve));
    return { attach, finish: (at: number, name: string) => finish[at]({ name, mimeType: "text/plain", text: name }) };
  };
  const sendButton = (container: HTMLElement) =>
    [...container.querySelectorAll("button")].find((button) => button.textContent === "base.send");

  test("a message waits for the file still being read, so the file rides it and not the next one", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "a cat" }));
    const reader = slowReader();
    const { container, unmount } = mountChat(session, { attach: reader.attach, defaultOpen: true });
    const input = composer(container);
    input.paste([new File(["abc"], "photo.txt")]);
    input.type("what is on this photo?");
    expect(sendButton(container)?.disabled).toBe(true);
    await act(async () => {
      input.press("Enter");
      await untilFlushed(() => session.messages.length > 0);
    });
    expect(session.messages).toEqual([]);
    expect(input.value()).toBe("what is on this photo?");
    await act(async () => {
      reader.finish(0, "photo.txt");
      await untilFlushed(() => container.innerHTML.includes("photo.txt"));
    });
    expect(sendButton(container)?.disabled).toBe(false);
    await act(async () => {
      input.press("Enter");
      await untilFlushed(() => !session.isRunning && session.messages.length >= 2);
    });
    expect(session.messages[0].attachments?.map((one) => one.name)).toEqual(["photo.txt"]);
    unmount();
  });

  test("a file still being read when the chat starts anew belongs to the old one", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const reader = slowReader();
    const { container, unmount } = mountChat(session, { attach: reader.attach, defaultOpen: true });
    const input = composer(container);
    input.paste([new File(["abc"], "old.txt"), new File(["abc"], "older.txt")]);
    input.type("/new");
    input.press("Enter");
    expect(container.innerHTML).not.toContain("base.agentAttachReading");
    input.paste([new File(["abc"], "fresh.txt")]);
    await act(async () => {
      reader.finish(0, "old.txt");
      await untilFlushed(() => container.innerHTML.includes("old.txt"));
    });
    expect(container.innerHTML).not.toContain("old.txt");
    expect(container.innerHTML).toContain("base.agentAttachReading");
    await act(async () => {
      reader.finish(1, "fresh.txt");
      await untilFlushed(() => container.innerHTML.includes("fresh.txt"));
    });
    expect(container.innerHTML).toContain("fresh.txt");
    expect(container.innerHTML).not.toContain("base.agentAttachReading");
    unmount();
  });

  test("a file whose reading never ends can be taken off, and the message and the other files go without it", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "a cat" }));
    const reader = slowReader();
    const { container, unmount } = mountChat(session, { attach: reader.attach, defaultOpen: true });
    const input = composer(container);
    const removes = () =>
      [...container.querySelectorAll("button")].filter(
        (button) => button.getAttribute("aria-label") === "base.agentAttachRemove",
      );
    input.paste([new File(["abc"], "stuck.txt"), new File(["abc"], "second.txt")]);
    input.paste([new File(["abc"], "third.txt")]);
    input.type("what is in these?");
    expect(removes()).toHaveLength(2);
    await act(async () => {
      removes()[0]?.click();
      await untilFlushed(() => false);
    });
    await act(async () => {
      reader.finish(1, "third.txt");
      reader.finish(2, "second.txt");
      reader.finish(0, "stuck.txt");
      await untilFlushed(() => container.innerHTML.includes("second.txt"));
    });
    expect(sendButton(container)?.disabled).toBe(false);
    await act(async () => {
      input.press("Enter");
      await untilFlushed(() => !session.isRunning && session.messages.length >= 2);
    });
    expect(session.messages[0].attachments?.map((one) => one.name).sort()).toEqual(["second.txt", "third.txt"]);
    unmount();
  });

  test("cells copied from a spreadsheet arrive as their text, and a copied file as the file", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const { container, unmount } = mountChat(session);
    const input = composer(container);
    const drawing = new File(["abc"], "image.png", { type: "image/png" });
    let isLeft = false;
    await act(async () => {
      isLeft = input.paste([drawing], "Q1\t120\nQ2\t140");
      await untilFlushed(() => container.innerHTML.includes("image.png"));
    });
    expect(isLeft).toBe(true);
    expect(container.innerHTML).not.toContain("image.png");
    await act(async () => {
      isLeft = input.paste([new File(["abc"], "q3.png", { type: "image/png" })], "q3.png");
      await untilFlushed(() => container.innerHTML.includes("q3.png"));
    });
    expect(isLeft).toBe(false);
    expect(container.innerHTML).toContain("q3.png");
    unmount();
  });

  test("the microphone fills the composer, and a spoken ask is answered out loud", async () => {
    const voice = voiceOf();
    const session = new lib.AgentSession(
      new lib.AgenticSurface(),
      scripted({ text: "Two sentences. Here is the second." }),
    );
    const { container, unmount } = mountChat(session, { defaultOpen: true, voice: voice.engine });
    const mic = container.querySelector<HTMLButtonElement>('button[aria-label="base.agentListen"]');
    expect(mic).toBeTruthy();
    act(() => mic?.click());
    expect(voice.listening()).toBe(true);
    act(() => voice.partial("show me"));
    expect(composer(container).value()).toBe("show me");
    act(() => voice.say("show me the tasks"));
    expect(composer(container).value()).toBe("show me the tasks");
    expect(voice.listening()).toBe(false);
    await act(async () => {
      composer(container).press("Enter");
      await untilFlushed(() => !session.isRunning && voice.spoken.length >= 2);
    });
    expect(voice.spoken).toEqual(["Two sentences.", "Here is the second."]);
    unmount();
  });

  test("a typed ask is never read aloud", async () => {
    const voice = voiceOf();
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "Answered." }));
    const { container, unmount } = mountChat(session, { defaultOpen: true, voice: voice.engine });
    const input = composer(container);
    input.type("show me the tasks");
    await act(async () => {
      input.press("Enter");
      await untilFlushed(() => !session.isRunning);
    });
    expect(container.innerHTML).toContain("Answered.");
    expect(voice.spoken).toEqual([]);
    unmount();
  });

  test("a failed microphone says so in the transcript and stops listening", () => {
    const voice = voiceOf();
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const { container, unmount } = mountChat(session, { defaultOpen: true, voice: voice.engine });
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="base.agentListen"]')?.click());
    act(() => voice.fail("not-allowed"));
    expect(session.messages[0]).toEqual({ role: "assistant", text: "base.agentVoiceFailed", local: true });
    expect(voice.listening()).toBe(false);
    unmount();
  });

  test("no engine, or one that answers unavailable, renders no microphone", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const silent = mountChat(session);
    expect(silent.container.querySelector('button[aria-label="base.agentListen"]')).toBeNull();
    silent.unmount();
    const voice = voiceOf();
    const unavailable = mountChat(session, { defaultOpen: true, voice: { ...voice.engine, available: () => false } });
    expect(unavailable.container.querySelector('button[aria-label="base.agentListen"]')).toBeNull();
    unavailable.unmount();
  });

  test("a slash command typed while the agent is asking a question is the command, not the answer", async () => {
    const surface = new lib.AgenticSurface();
    const session = new lib.AgentSession(surface, {
      async *run() {
        yield { type: "toolCall", id: "q1", name: "askUser", args: { question: "Which one?" } };
        yield { type: "done", stop: "toolUse" };
      },
    });
    const { container, unmount } = mountChat(session);
    await act(async () => {
      void session.send("pick something");
      await untilFlushed(() => !!session.pendingQuestion);
    });
    const input = composer(container);
    input.type("/new");
    await act(async () => {
      input.press("Enter");
      await untilFlushed(() => session.messages.length === 0);
    });
    expect(session.messages).toEqual([]);
    expect(session.pendingQuestion).toBeNull();
    unmount();
  });

  test("the / menu takes the arrows, Tab completes a name, and Enter picks what is highlighted", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const { container, unmount } = mountChat(session);
    const input = composer(container);
    input.type("/");
    const selected = () => container.querySelector('[aria-selected="true"]')?.textContent ?? "";
    expect(selected().startsWith("/new")).toBe(true);
    input.press("ArrowDown");
    expect(selected().startsWith("/retry")).toBe(true);
    input.press("ArrowUp");
    expect(selected().startsWith("/new")).toBe(true);
    input.press("Tab");
    expect(input.value()).toBe("/new ");
    input.type("/help");
    await act(async () => {
      input.press("Enter");
      await untilFlushed(() => session.messages.length > 0);
    });
    expect(container.innerHTML).toContain("base.agentHelpIntro");
    unmount();
  });

  test("Escape closes the menu first and the panel second", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const { container, unmount } = mountChat(session);
    const input = composer(container);
    input.type("/");
    expect(container.querySelector('[role="option"]')).toBeTruthy();
    input.press("Escape");
    expect(container.querySelector('[role="option"]')).toBeNull();
    expect(input.value()).toBe("/");
    input.press("Escape");
    expect(container.querySelector("aside")).toBeNull();
    expect(container.querySelector('button[aria-label="base.agent"]')).toBeTruthy();
    unmount();
  });

  test("an Escape the composer spends on its menu or its panel leaves a modal under the chat open", () => {
    const onCancel = mock(() => undefined);
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const { container, unmount } = mount(
      <lib.AgentProvider session={session}>
        <Modal open onCancel={onCancel}>
          <div>modal body</div>
        </Modal>
        <DefaultChat defaultOpen />
      </lib.AgentProvider>,
    );
    try {
      const input = composer(container);
      // React handles a keystroke at its root or a portal's container, so the window always hears it afterwards.
      const escape = () => {
        const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
        input.press("Escape", { event });
        act(() => {
          window.dispatchEvent(event);
        });
      };
      input.type("/");
      escape();
      expect(container.querySelector('[role="option"]')).toBeNull();
      expect(onCancel).not.toHaveBeenCalled();

      escape();
      expect(container.querySelector("aside")).toBeNull();
      expect(onCancel).not.toHaveBeenCalled();
      expect(container.textContent).toContain("modal body");
    } finally {
      unmount();
    }
  });

  test("a question leaves focus in a modal the panel opened, and Escape closes that modal through its own close first", async () => {
    const onCancel = mock(() => undefined);
    const confirm = mock(() => false);
    const originalConfirm = window.confirm;
    window.confirm = confirm as unknown as typeof window.confirm;
    const session = new lib.AgentSession(
      new lib.AgenticSurface(),
      scripted({ toolCall: { id: "q1", name: "askUser", args: { question: "Which theme?", choices: ["Dark"] } } }),
    );
    const Header = () => {
      const [open, setOpen] = useState(true);
      return (
        <Modal
          confirmClose
          onCancel={() => {
            onCancel();
            setOpen(false);
          }}
          open={open}
        >
          <input aria-label="modal field" />
        </Modal>
      );
    };
    const { container, unmount } = mount(
      <lib.AgentProvider session={session}>
        <DefaultChat defaultOpen header={<Header />} />
      </lib.AgentProvider>,
    );
    try {
      const field = container.querySelector<HTMLInputElement>('input[aria-label="modal field"]');
      act(() => field?.focus());
      await act(async () => {
        void session.send("set the theme");
        await untilFlushed(() => !!session.pendingQuestion);
      });
      expect(document.activeElement).toBe(field);

      const input = composer(container);
      const escape = () => {
        const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
        input.press("Escape", { event });
        act(() => {
          window.dispatchEvent(event);
        });
      };
      escape();
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(container.querySelector("aside")).toBeTruthy();
      expect(container.querySelector('input[aria-label="modal field"]')).toBeTruthy();

      confirm.mockImplementation(() => true);
      escape();
      expect(onCancel).toHaveBeenCalledTimes(1);
      expect(container.querySelector('input[aria-label="modal field"]')).toBeNull();
      expect(container.querySelector("aside")).toBeTruthy();

      escape();
      expect(container.querySelector("aside")).toBeNull();
    } finally {
      window.confirm = originalConfirm;
      unmount();
    }
  });

  test("Escape in the composer closes a modal a card opened before the panel", async () => {
    const onCancel = mock(() => undefined);
    const surface = new lib.AgenticSurface();
    surface.registerTool([], { name: "removeThing", confirm: true, run: () => undefined });
    const session = new lib.AgentSession(surface, scripted({ toolCall: { id: "c1", name: "removeThing", args: {} } }));
    const skin = {
      AgentApproval: () => (
        <Modal onCancel={onCancel} open>
          <p>card modal</p>
        </Modal>
      ),
    };
    const { container, unmount } = mount(
      <lib.AgentProvider session={session}>
        <UiOverrideProvider value={skin as never}>
          <DefaultChat defaultOpen />
        </UiOverrideProvider>
      </lib.AgentProvider>,
    );
    try {
      await act(async () => {
        void session.send("remove it");
        await untilFlushed(() => !!session.pendingApproval);
      });
      const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      composer(container).press("Escape", { event });
      act(() => {
        window.dispatchEvent(event);
      });
      expect(onCancel).toHaveBeenCalledTimes(1);
      expect(container.querySelector("aside")).toBeTruthy();
    } finally {
      session.abort();
      unmount();
    }
  });

  test("pressing a menu row leaves focus in the composer, so a phone keeps its keyboard up", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const { container, unmount } = mountChat(session);
    composer(container).type("/");
    const row = container.querySelector('[role="option"]');
    const key = Object.keys(row ?? {}).find((name) => name.startsWith("__reactProps$")) ?? "";
    let prevented = false;
    act(() =>
      (row as unknown as Record<string, { onMouseDown: (event: unknown) => void }>)[key].onMouseDown({
        preventDefault: () => {
          prevented = true;
        },
      }),
    );
    expect(prevented).toBe(true);
    unmount();
  });

  test("a composer override is told while a menu is up, so it can leave Enter to pick a row", () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const seen: (boolean | undefined)[] = [];
    const Recording = (props: ComposerProps) => {
      seen.push(props.isMenuOpen);
      return <DefaultComposer {...props} />;
    };
    const { container, unmount } = mount(
      <lib.AgentProvider session={session}>
        <UiOverrideProvider value={{ AgentComposer: Recording }}>
          <DefaultChat defaultOpen />
        </UiOverrideProvider>
      </lib.AgentProvider>,
    );
    const input = composer(container);
    expect(seen.at(-1)).toBe(false);
    input.type("/");
    expect(seen.at(-1)).toBe(true);
    input.press("Escape");
    expect(seen.at(-1)).toBe(false);
    unmount();
  });

  test("the same file is not staged twice, and a message holds no more than the ceiling", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const { container, unmount } = mountChat(session);
    const input = composer(container);
    const shot = (name: string) => new File(["abc"], name, { type: "image/png" });
    const chips = () => container.querySelectorAll('button[aria-label="base.agentAttachRemove"]').length;
    await act(async () => {
      input.paste([shot("a.png"), shot("b.png")]);
      await untilFlushed(() => chips() === 2);
    });
    await act(async () => {
      input.paste([shot("a.png")]);
      await untilFlushed(() => session.messages.length > 0);
    });
    expect(session.messages[0]?.text).toBe("base.agentAttachDuplicate");
    expect(chips()).toBe(2);
    await act(async () => {
      input.paste([shot("c.png"), shot("d.png"), shot("e.png"), shot("f.png")]);
      await untilFlushed(() => session.messages.length > 1);
    });
    expect(chips()).toBe(5);
    expect(session.messages[1]?.text).toBe("base.agentAttachTooMany");
    unmount();
  });

  test("attachments cannot answer a question on their own, and the ask says so", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), {
      async *run() {
        yield { type: "toolCall", id: "q1", name: "askUser", args: { question: "Which one?" } };
        yield { type: "done", stop: "toolUse" };
      },
    });
    const { container, unmount } = mountChat(session);
    const input = composer(container);
    await act(async () => {
      input.paste([new File(["abc"], "q3.png", { type: "image/png" })]);
      await untilFlushed(() => container.innerHTML.includes("q3.png"));
    });
    await act(async () => {
      void session.send("pick something");
      await untilFlushed(() => !!session.pendingQuestion);
    });
    await act(async () => {
      input.press("Enter");
      await untilFlushed(() => session.messages.some((message) => message.text === "base.agentAnswerNeeded"));
    });
    expect(session.pendingQuestion).toBeTruthy();
    await act(async () => {
      session.pendingQuestion?.dismiss();
      await untilFlushed(() => !session.isRunning);
    });
    unmount();
  });

  test("a closed panel counts what arrived while it was closed", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "answered" }));
    const { container, unmount } = mountChat(session, {});
    await act(async () => {
      await session.send("while I look elsewhere");
    });
    const launcher = container.querySelector('button[aria-haspopup="dialog"]');
    expect(launcher?.getAttribute("aria-label")).toBe("base.agent (2)");
    act(() => (launcher as HTMLButtonElement | null)?.click());
    expect(container.querySelector('button[aria-haspopup="dialog"]')).toBeNull();
    unmount();
  });

  test("a session this chat made ends with it, so no turn drives a screen that is gone", async () => {
    const turn: { signal?: AbortSignal } = {};
    let finishTurn: () => void = () => undefined;
    const { container, unmount } = mount(
      <DefaultChat
        defaultOpen
        runner={{
          async *run(request) {
            turn.signal = request.signal;
            await new Promise<void>((resolve) => {
              finishTurn = resolve;
            });
            yield { type: "done", stop: "end" };
          },
        }}
      />,
    );
    const input = composer(container);
    input.type("go");
    await act(async () => {
      input.press("Enter");
      await untilFlushed(() => !!turn.signal);
    });
    expect(turn.signal?.aborted).toBe(false);
    unmount();
    expect(turn.signal?.aborted).toBe(true);
    await act(async () => {
      finishTurn();
      await untilFlushed(() => false);
    });
  });

  const runningTurn = (...after: Turn[]) => {
    const surface = new lib.AgenticSurface();
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    surface.registerTool([], {
      name: "wait",
      run: async () => {
        await held;
        return "waited";
      },
    });
    const session = new lib.AgentSession(
      surface,
      scripted({ toolCall: { id: "c1", name: "wait", args: {} } }, ...after),
    );
    return { session, release: () => release() };
  };
  const parked = (container: HTMLElement) => container.querySelector('[aria-label="base.agentQueued"]');
  const labeled = (container: HTMLElement, label: string) =>
    container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  const captioned = (container: HTMLElement, text: string) =>
    [...container.querySelectorAll("button")].find((button) => button.textContent === text);
  // Returned wrapped: a bare promise returned from an async function is adopted, awaiting the release it waits for.
  const openHeldTurn = async (session: InstanceType<typeof lib.AgentSession>) => {
    let first: Promise<void> = Promise.resolve();
    await act(async () => {
      first = session.send("do the first thing");
      await untilFlushed(() => session.messages.length >= 2);
    });
    return { first };
  };

  test("Enter during a turn parks the message and sends it the moment the turn ends", async () => {
    const { session, release } = runningTurn({ text: "First done." }, { text: "Second done." });
    const { container, unmount } = mountChat(session);
    const { first } = await openHeldTurn(session);
    const input = composer(container);
    expect(container.innerHTML).toContain("base.agentQueuePlaceholder");
    input.type("then the second");
    expect(captioned(container, "base.agentQueue")).toBeTruthy();
    expect(captioned(container, "base.stop")).toBeTruthy();
    input.press("Enter");
    expect(input.value()).toBe("");
    expect(parked(container)?.textContent).toContain("then the second");
    expect(session.messages.some((message) => message.text === "then the second")).toBe(false);
    await act(async () => {
      release();
      await first;
    });
    await act(async () => {
      await untilFlushed(() => !session.isRunning && session.messages.length >= 6);
    });
    expect(parked(container)).toBeNull();
    expect(session.messages[4]).toEqual({ role: "user", text: "then the second" });
    expect(container.innerHTML).toContain("Second done.");
    unmount();
  });

  test("a second send while one is parked joins it, so the model is handed one message", async () => {
    const { session, release } = runningTurn({ text: "First done." }, { text: "Second done." });
    const { container, unmount } = mountChat(session);
    const { first } = await openHeldTurn(session);
    const input = composer(container);
    input.type("then the second");
    input.press("Enter");
    input.type("and the third");
    act(() => captioned(container, "base.agentQueue")?.click());
    expect(input.value()).toBe("");
    expect(parked(container)?.textContent).toContain("then the second");
    expect(parked(container)?.textContent).toContain("and the third");
    await act(async () => {
      release();
      await first;
    });
    await act(async () => {
      await untilFlushed(() => !session.isRunning && session.messages.length >= 6);
    });
    expect(session.messages[4]).toEqual({ role: "user", text: "then the second\nand the third" });
    unmount();
  });

  test("a parked message is dropped from its card, or taken back into the composer ahead of what was typed since", async () => {
    const { session, release } = runningTurn({ text: "First done." });
    const { container, unmount } = mountChat(session);
    const { first } = await openHeldTurn(session);
    const input = composer(container);
    input.type("then the second");
    input.press("Enter");
    act(() => labeled(container, "base.agentQueueCancel")?.click());
    expect(parked(container)).toBeNull();
    input.type("something else");
    input.press("Enter");
    input.type("and more");
    act(() => labeled(container, "base.agentQueueEdit")?.click());
    expect(parked(container)).toBeNull();
    expect(input.value()).toBe("something else\nand more");
    await act(async () => {
      release();
      await first;
    });
    await act(async () => {
      await untilFlushed(() => !session.isRunning);
    });
    expect(session.messages.filter((message) => message.role === "user")).toEqual([
      { role: "user", text: "do the first thing" },
    ]);
    expect(input.value()).toBe("something else\nand more");
    unmount();
  });

  test("Stop hands the parked message back to the composer instead of opening the next turn with it", async () => {
    const { session, release } = runningTurn({ text: "First done." });
    const { container, unmount } = mountChat(session);
    const { first } = await openHeldTurn(session);
    const input = composer(container);
    input.type("then the second");
    input.press("Enter");
    expect(parked(container)).toBeTruthy();
    await act(async () => {
      captioned(container, "base.stop")?.click();
      release();
      await first;
    });
    await act(async () => {
      await untilFlushed(() => !session.isRunning);
    });
    expect(parked(container)).toBeNull();
    expect(input.value()).toBe("then the second");
    expect(session.messages.filter((message) => message.role === "user")).toHaveLength(1);
    unmount();
  });

  test("/new drops the parked message along with the conversation it was written for", async () => {
    const { session, release } = runningTurn({ text: "First done." });
    const { container, unmount } = mountChat(session);
    await openHeldTurn(session);
    const input = composer(container);
    input.type("then the second");
    input.press("Enter");
    expect(parked(container)).toBeTruthy();
    input.type("/new");
    await act(async () => {
      input.press("Enter");
      release();
      await untilFlushed(() => session.messages.length === 0 && !session.isRunning);
    });
    await act(async () => {
      await untilFlushed(() => false);
    });
    expect(parked(container)).toBeNull();
    expect(session.messages).toEqual([]);
    expect(input.value()).toBe("");
    unmount();
  });

  test("files staged with a parked message ride it, and come back to the composer with it", async () => {
    const { session, release } = runningTurn({ text: "First done." }, { text: "A chart." });
    const { container, unmount } = mountChat(session);
    const { first } = await openHeldTurn(session);
    const input = composer(container);
    await act(async () => {
      input.paste([new File(["abc"], "q3.png", { type: "image/png" })]);
      await untilFlushed(() => container.innerHTML.includes("q3.png"));
    });
    input.type("what does this say?");
    input.press("Enter");
    expect(parked(container)?.textContent).toContain("q3.png");
    expect(labeled(container, "base.agentAttachRemove")).toBeNull();
    act(() => labeled(container, "base.agentQueueEdit")?.click());
    expect(labeled(container, "base.agentAttachRemove")).toBeTruthy();
    expect(input.value()).toBe("what does this say?");
    input.press("Enter");
    await act(async () => {
      release();
      await first;
    });
    await act(async () => {
      await untilFlushed(() => !session.isRunning && session.messages.length >= 6);
    });
    expect(session.messages[4]).toEqual({
      role: "user",
      text: "what does this say?",
      attachments: [{ name: "q3.png", mimeType: "image/png", data: btoa("abc") }],
    });
    unmount();
  });

  test("a spoken ask parked behind a turn is the one answered out loud, and the earlier answer is not re-read", async () => {
    const voice = voiceOf();
    const { session, release } = runningTurn({ text: "First done." }, { text: "Second done." });
    const { container, unmount } = mountChat(session, { defaultOpen: true, voice: voice.engine });
    const { first } = await openHeldTurn(session);
    act(() => labeled(container, "base.agentListen")?.click());
    act(() => voice.say("then the second"));
    composer(container).press("Enter");
    expect(parked(container)?.textContent).toContain("then the second");
    await act(async () => {
      release();
      await first;
    });
    await act(async () => {
      await untilFlushed(() => !session.isRunning && session.messages.length >= 6);
    });
    expect(voice.spoken).toEqual(["Second done."]);
    unmount();
  });
});

describe("Agent chat references", () => {
  const cut = (value: unknown, path = "cutFrames.2.content") => ({
    refName: "videoCut",
    refId: "6a1f",
    label: "Cut 3 body",
    path,
    value,
  });

  test("pointing from elsewhere on the page writes the token into the draft and draws a chip", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "hi" }));
    const { container, unmount } = mountChat(session);
    const input = composer(container);
    await act(async () => {
      input.type("make ");
      session.refer(cut("a wide shot"));
      await untilFlushed(() => input.value().includes("mention:"));
    });
    expect(input.value()).toBe("make @[Cut 3 body](mention:videoCut/6a1f#cutFrames.2.content) ");
    expect(container.innerHTML).toContain("Cut 3 body");
    unmount();
  });

  test("the sent message carries the reference, and the slot empties behind it", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "ok" }));
    const { container, unmount } = mountChat(session);
    const input = composer(container);
    await act(async () => {
      session.refer(cut("a wide shot"));
      await untilFlushed(() => input.value().includes("mention:"));
    });
    await act(async () => {
      input.type(`${input.value()}make it dynamic`);
    });
    await act(async () => {
      input.press("Enter");
      await untilFlushed(() => !session.isRunning && session.messages.length >= 2);
    });
    expect(session.messages[0].text).toContain("make it dynamic");
    expect(session.messages[0].references).toEqual([cut("a wide shot")]);
    expect(session.staged).toEqual([]);
    unmount();
  });

  test("deleting the token by hand drops the reference, because the text is what carries it", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "ok" }));
    const { container, unmount } = mountChat(session);
    const input = composer(container);
    await act(async () => {
      session.refer(cut("a wide shot"));
      await untilFlushed(() => input.value().includes("mention:"));
    });
    expect(container.innerHTML).toContain("Cut 3 body");
    await act(async () => {
      input.type("just the words");
      await untilFlushed(() => !container.innerHTML.includes("Cut 3 body"));
    });
    await act(async () => {
      input.press("Enter");
      await untilFlushed(() => !session.isRunning && session.messages.length >= 2);
    });
    expect(session.messages[0].references).toBeUndefined();
    unmount();
  });

  test("removing the chip removes the token, so the two cannot disagree", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "ok" }));
    const { container, unmount } = mountChat(session);
    const input = composer(container);
    await act(async () => {
      input.type("make ");
      session.refer(cut("a wide shot"));
      await untilFlushed(() => input.value().includes("mention:"));
    });
    const remove = container.querySelector<HTMLButtonElement>('button[aria-label="base.agentReferenceRemove"]');
    if (!remove) throw new Error("expected a remove control on the chip");
    const props = Object.keys(remove).find((name) => name.startsWith("__reactProps$")) ?? "";
    await act(async () => {
      (remove as unknown as Record<string, { onClick: () => void }>)[props].onClick();
      await untilFlushed(() => !input.value().includes("mention:"));
    });
    expect(input.value()).toBe("make");
    expect(session.staged).toEqual([]);
    unmount();
  });

  test("a token pasted with no value behind it travels as a pointer that says to read it again", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "ok" }));
    const { container, unmount } = mountChat(session);
    const input = composer(container);
    await act(async () => {
      input.type("fix @[Cut 3 body](mention:videoCut/6a1f#cutFrames.2.content) please");
    });
    await act(async () => {
      input.press("Enter");
      await untilFlushed(() => !session.isRunning && session.messages.length >= 2);
    });
    expect(session.messages[0].references).toEqual([
      {
        refName: "videoCut",
        refId: "6a1f",
        label: "Cut 3 body",
        path: "cutFrames.2.content",
        note: lib.Reference.unstagedNote,
      },
    ]);
    unmount();
  });
});

describe("Agent chat @ menu", () => {
  const source = (resolve: (id: string) => Promise<unknown>) => ({
    refName: "videoCharacter",
    label: "People",
    type: String,
    search: async (query: string) =>
      [{ refId: "c1", label: "Karina" }].filter((one) => one.label.toLowerCase().startsWith(query.toLowerCase())),
    resolve,
  });
  // Two acts: a nested sync act inside an async one does not flush until the outer act exits, so a sleep sharing
  // the act with the keystroke would wait out the debounce against the draft as it was before it.
  const typeAndSettle = async (input: ReturnType<typeof composer>, text: string) => {
    await act(async () => {
      input.type(text);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 250));
    });
  };

  test("typing @ offers the app's own rows and picking one writes the token and stages the value", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "ok" }));
    const { container, unmount } = mountChat(session, {
      defaultOpen: true,
      mentions: false,
      reference: [source(async () => "a dancer in a red coat")],
    });
    try {
      const input = composer(container);
      await typeAndSettle(input, "compare @Kar");
      expect(container.innerHTML).toContain("People");
      await act(async () => {
        input.press("Enter");
        await untilFlushed(() => session.staged.length > 0);
      });
      expect(input.value()).toBe("compare @[Karina](mention:videoCharacter/c1) ");
      expect(session.staged[0].value).toBe("a dancer in a red coat");
      expect(container.innerHTML).not.toContain("People");
    } finally {
      unmount();
    }
  });

  test("a resolve that fails leaves the pointer and says so, rather than a chip that means nothing", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "ok" }));
    const { container, unmount } = mountChat(session, {
      defaultOpen: true,
      mentions: false,
      reference: [source(async () => Promise.reject(new Error("gone")))],
    });
    try {
      const input = composer(container);
      await typeAndSettle(input, "compare @Kar");
      await act(async () => {
        input.press("Enter");
        await untilFlushed(() => session.messages.length > 0);
      });
      expect(input.value()).toContain("mention:videoCharacter/c1");
      expect(session.staged).toEqual([]);
      expect(container.innerHTML).toContain("base.agentReferenceFailed");
    } finally {
      unmount();
    }
  });

  test("two records with the same title are two rows, and the arrow picks the second", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "ok" }));
    const titled = (refName: string, label: string, refIds: string[]) => ({
      refName,
      label,
      type: String,
      search: async () => refIds.map((refId) => ({ refId, label: "Minutes" })),
      resolve: async (refId: string) => refId,
    });
    const errors: unknown[][] = [];
    const consoleError = console.error;
    console.error = (...args: unknown[]) => errors.push(args);
    const { container, unmount } = mountChat(session, {
      defaultOpen: true,
      mentions: false,
      reference: [titled("pageNote", "Pages", ["p1", "p2"]), titled("ticket", "Tickets", ["t1"])],
    });
    try {
      const input = composer(container);
      await typeAndSettle(input, "see @Min");
      expect(container.querySelectorAll('[role="option"]').length).toBe(3);
      await act(async () => {
        input.press("ArrowDown");
      });
      await act(async () => {
        input.press("Enter");
        await untilFlushed(() => session.staged.length > 0);
      });
      expect(input.value()).toBe("see @[Minutes](mention:pageNote/p2) ");
      expect(errors.filter((args) => String(args[0]).includes("same key"))).toEqual([]);
    } finally {
      console.error = consoleError;
      unmount();
    }
  });

  test("a chat given no sources keeps the @ key as an ordinary character", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "ok" }));
    const { container, unmount } = mountChat(session);
    try {
      const input = composer(container);
      await typeAndSettle(input, "mail me @kar");
      await act(async () => {
        input.press("Enter");
        await untilFlushed(() => !session.isRunning && session.messages.length >= 2);
      });
      expect(session.messages[0].text).toBe("mail me @kar");
      expect(session.messages[0].references).toBeUndefined();
    } finally {
      unmount();
    }
  });
});

describe("Agent chat tool cards", () => {
  const contactSession = () => {
    const surface = new lib.AgenticSurface();
    surface.registerTool([], {
      name: "collectContact",
      description: "Ask the user for their name and phone number.",
      card: ({ submit, cancel }) => (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit({ name: "Bora" });
          }}
        >
          <input aria-label="name" defaultValue="Bora" />
          <button type="submit">Send it</button>
          <button onClick={() => cancel("Not now.")} type="button">
            Not now
          </button>
        </form>
      ),
    });
    return new lib.AgentSession(
      surface,
      scripted({ toolCall: { id: "c1", name: "collectContact", args: {} } }, { text: "Booked." }),
    );
  };

  test("renders the app's own card in the panel and sends what it submits back as the result", async () => {
    const session = contactSession();
    const { container, unmount } = mountChat(session);
    try {
      let sendDone: Promise<void> = Promise.resolve();
      await act(async () => {
        sendDone = session.send("book me in");
        await untilFlushed(() => !!session.pendingCard);
      });
      expect(container.innerHTML).toContain("Send it");
      expect(asked(container)).toBe("base.agentToolCard");
      const submit = [...container.querySelectorAll("button")].find((button) => button.textContent === "Send it");
      await act(async () => {
        submit?.click();
        await sendDone;
      });
      expect(session.messages.find((message) => message.role === "tool")?.toolResults?.[0].result).toEqual({
        name: "Bora",
      });
      expect(container.innerHTML).not.toContain("Send it");
      expect(container.innerHTML).toContain("Booked.");
    } finally {
      unmount();
    }
  });

  test("the frame's own skip closes a card the app gave no way out of", async () => {
    const surface = new lib.AgenticSurface();
    surface.registerTool([], { name: "collectContact", description: "Ask for a contact.", card: () => <p>Name?</p> });
    const session = new lib.AgentSession(
      surface,
      scripted({ toolCall: { id: "c1", name: "collectContact", args: {} } }, { text: "Fine." }),
    );
    const { container, unmount } = mountChat(session);
    try {
      let sendDone: Promise<void> = Promise.resolve();
      await act(async () => {
        sendDone = session.send("book me in");
        await untilFlushed(() => !!session.pendingCard);
      });
      const skip = [...container.querySelectorAll("button")].find((button) => button.textContent === "base.skip");
      expect(skip).toBeTruthy();
      await act(async () => {
        skip?.click();
        await sendDone;
      });
      expect(session.pendingCard).toBeNull();
      expect(session.messages.find((message) => message.role === "tool")?.toolResults?.[0].error).toContain(
        "without filling it in",
      );
    } finally {
      unmount();
    }
  });
});

describe("Agent chat mention pills", () => {
  const source = {
    refName: "videoCharacter",
    label: "People",
    type: String,
    search: async (query: string) =>
      [{ refId: "c1", label: "Karina" }].filter((one) => one.label.toLowerCase().startsWith(query.toLowerCase())),
    resolve: async () => "a dancer in a red coat",
  };
  const editorOf = (container: HTMLElement) => container.querySelector<HTMLElement>('[role="textbox"]');
  const rowOf = (container: HTMLElement, label: string) =>
    [...container.querySelectorAll("button")].find((button) => button.textContent?.includes(label));
  // The editor is a lazy chunk, and loading it is a module read that no fixed wait is sure to outlast.
  const untilDrawn = async (done: () => boolean) => {
    for (let i = 0; i < 300 && !done(); i += 1)
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
  };

  test("a picked pointer is drawn as the name it points at, never as the token that carries it", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "ok" }));
    const { container, unmount } = mountChat(session, {
      defaultDraft: "compare @Kar",
      defaultOpen: true,
      reference: [source],
    });
    try {
      await untilDrawn(() => !!editorOf(container)?.textContent && !!rowOf(container, "Karina"));
      expect(editorOf(container)?.textContent).toBe("compare @Kar");
      const row = rowOf(container, "Karina");
      expect(row).toBeTruthy();
      await act(async () => {
        row?.click();
        await untilFlushed(() => session.staged.length > 0);
      });
      const editor = editorOf(container);
      expect(editor?.textContent).toBe("compare Karina ");
      expect(editor?.innerHTML).not.toContain("mention:");
      expect(session.staged[0].value).toBe("a dancer in a red coat");
    } finally {
      unmount();
    }
  });

  test("a draft opened with a token already in it renders the pointer the same way", async () => {
    const session = new lib.AgentSession(new lib.AgenticSurface(), scripted({ text: "ok" }));
    const { container, unmount } = mountChat(session, {
      defaultDraft: "fix @[Cut 3 body](mention:videoCut/6a1f#cutFrames.2.content) please",
      defaultOpen: true,
      reference: [source],
    });
    try {
      await untilDrawn(() => !!editorOf(container)?.textContent);
      expect(editorOf(container)?.textContent).toBe("fix Cut 3 body please");
    } finally {
      unmount();
    }
  });
});
