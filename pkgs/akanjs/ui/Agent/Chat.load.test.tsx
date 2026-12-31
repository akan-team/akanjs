import "../../test/registerDom";
import { afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { act, lazy, type ReactNode, Suspense, useEffect, useState } from "react";
import { renderToString } from "react-dom/server";
import type { AgentSession, ChatMessage } from "use-agentic";
import { LazyCode } from "../../webkit/lazyCode";
import { l, mount as mountNode, setTestEnv, waitFor } from "../testHelpers.fixture";
import type { ChatProps } from "./Chat";
import type { ChatBodyModule } from "./chatCode";

let lib: typeof import("use-agentic");
let DefaultChat: typeof import("./Chat").DefaultChat;
let ChatReload: typeof import("./ChatReload").ChatReload;
let body: ChatBodyModule;
let identity: () => string;

const appName = "chatloadtest";

beforeAll(async () => {
  setTestEnv(appName);
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL("http://localhost/en");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch: {} });
  const { FetchClient } = await import("akanjs/fetch");
  new FetchClient("http://chatloadtest", {}, { task: { endpoint: {} } } as never);
  lib = await import("use-agentic");
  ({ DefaultChat } = await import("./Chat"));
  ({ ChatReload } = await import("./ChatReload"));
  body = await import("./ChatBody");
  const { DraftStore } = await import("akanjs/store");
  identity = () => DraftStore.identity();
});

const unmounts: (() => void)[] = [];
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  window.localStorage.clear();
  window.sessionStorage.clear();
  ChatReload.isResult = false;
  globalThis.__AKAN_EMBED__ = undefined;
});

const mount = (node: ReactNode) => unmounts.push(mountNode(node).unmount);

/** The chat's code on a line the test holds: each fetch waits for `arrive` or `lose`. */
const line = () => {
  const fetches: { arrive: () => void; lose: (error: Error) => void }[] = [];
  const code = new LazyCode<ChatBodyModule>(
    () =>
      new Promise((resolve, reject) => {
        fetches.push({ arrive: () => resolve(body), lose: reject });
      }),
  );
  const arrive = () => act(async () => fetches.at(-1)?.arrive());
  const lose = (message = "Failed to fetch dynamically imported module: http://localhost/x.js") =>
    act(async () => fetches.at(-1)?.lose(new TypeError(message)));
  return { code, fetches, arrive, lose };
};

const launcher = () => document.querySelector<HTMLButtonElement>('button[aria-label^="base.agent"][aria-haspopup]');
const panel = () => document.querySelector("aside[role=dialog]");
const composer = () => document.querySelector("textarea");
const editor = () => document.querySelector("aside [aria-multiline]");
const press = () => act(() => launcher()?.click());
const chord = () => {
  const apple = /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "l", metaKey: apple, ctrlKey: !apple, cancelable: true }));
  });
};
const near = (type: "pointerenter" | "focus") => act(() => void launcher()?.dispatchEvent(new Event(type)));

const sessionOf = () =>
  new lib.AgentSession(new lib.AgenticSurface(), {
    async *run() {
      yield { type: "text", delta: "hi" };
      yield { type: "done", stop: "end" };
    },
  });
const mountWith = (session: AgentSession, props: ChatProps & { code: LazyCode<ChatBodyModule> }) =>
  mount(
    <lib.AgentProvider session={session}>
      <DefaultChat {...props} />
    </lib.AgentProvider>,
  );

const jwtOf = (payload: Record<string, unknown>) => `x.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.y`;
const signIn = (sub: string | null) =>
  Object.defineProperty(document, "cookie", {
    get: () => (sub ? `__Host-jwt:${appName}=${jwtOf({ sub })}` : ""),
    configurable: true,
  });

describe("a closed Agent.Chat", () => {
  test("draws its launcher and fetches nothing until a pointer or the focus reaches it, and then once", async () => {
    const { code, fetches, arrive } = line();
    mount(<DefaultChat code={code} persist />);
    expect(launcher()).toBeTruthy();
    expect(launcher()?.getAttribute("aria-keyshortcuts")).toBeTruthy();
    await act(async () => void (await Bun.sleep(20)));
    expect(fetches).toHaveLength(0);

    near("pointerenter");
    near("focus");
    near("pointerenter");
    expect(fetches).toHaveLength(1);
    await arrive();
    expect(panel()).toBeNull();
    press();
    expect(panel()).toBeTruthy();
    expect(fetches).toHaveLength(1);
  });

  test("a press before the code is there opens the panel once it is, once, from the same button", async () => {
    const { code, fetches, arrive } = line();
    const changes: boolean[] = [];
    mount(<DefaultChat code={code} onOpenChange={(open) => changes.push(open)} />);
    const button = launcher();
    button?.focus();
    press();
    press();
    chord();
    expect(launcher()).toBe(button);
    expect(document.activeElement).toBe(button);
    expect(button?.className).toContain("animate-pulse");
    expect([panel(), fetches.length]).toEqual([null, 1]);

    await arrive();
    expect(panel()).toBeTruthy();
    expect(launcher()).toBeNull();
    expect(document.activeElement).toBe(composer());
    expect(changes).toEqual([true]);
  });

  test("the shortcut fetches and opens it as well", async () => {
    const { code, arrive } = line();
    mount(<DefaultChat code={code} launcher={false} />);
    chord();
    expect(launcher()).toBeNull();
    await arrive();
    expect(document.activeElement).toBe(composer());
  });

  test("with sources to refer to, the first opening gives the focus to an editor that comes later", async () => {
    const { code, arrive } = line();
    const source = { refName: "memo", label: "Memos", type: String, search: async () => [], resolve: async () => null };
    mount(<DefaultChat code={code} reference={[source]} />);
    press();
    await arrive();
    expect(panel()).toBeTruthy();
    await waitFor(() => !!editor());
    expect(document.activeElement).toBe(editor());

    act(() => document.querySelector<HTMLButtonElement>('aside [aria-label="base.cancel"]')?.click());
    expect(document.activeElement).toBe(launcher());
    press();
    await waitFor(() => !!editor());
    expect(document.activeElement).toBe(editor());
  });

  test("a field reached while the code was on its way keeps the focus", async () => {
    const { code, arrive } = line();
    mount(
      <>
        <input aria-label="elsewhere" />
        <DefaultChat code={code} />
      </>,
    );
    press();
    const field = document.querySelector<HTMLInputElement>('[aria-label="elsewhere"]');
    act(() => field?.focus());
    await arrive();
    expect(panel()).toBeTruthy();
    expect(document.activeElement).toBe(field);
  });

  test("dismissed, it gives the focus back to its launcher and keeps the session", async () => {
    const { code, arrive } = line();
    mount(<DefaultChat code={code} defaultDraft="half a question" />);
    press();
    await arrive();
    act(() => document.querySelector<HTMLButtonElement>('aside [aria-label="base.cancel"]')?.click());
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(launcher());
    press();
    expect(composer()?.value).toBe("half a question");
  });

  test("open from the start, it fetches at once and draws no launcher and takes no focus meanwhile", async () => {
    const { code, fetches, arrive } = line();
    mount(<DefaultChat code={code} defaultOpen />);
    expect([launcher(), fetches.length]).toEqual([null, 1]);
    await arrive();
    expect([launcher(), !!panel()]).toEqual([null, true]);
    expect(document.activeElement).toBe(document.body);
  });

  test("opened by what the app remembered, it draws no launcher in the panel's place", async () => {
    const { code, arrive } = line();
    const App = () => {
      const [open, setOpen] = useState(false);
      useEffect(() => setOpen(true), []);
      return <DefaultChat code={code} onOpenChange={setOpen} open={open} />;
    };
    mount(<App />);
    expect([launcher(), panel()]).toEqual([null, null]);
    await arrive();
    expect([launcher(), !!panel()]).toEqual([null, true]);
  });

  test("a session of a provider is drawn at once, and its messages are counted on the launcher", async () => {
    const { code, fetches, arrive } = line();
    const session = sessionOf();
    mountWith(session, { code });
    expect(fetches).toHaveLength(1);
    await arrive();
    const button = launcher();
    await act(async () => void (await session.send("hello")));
    expect(launcher()).toBe(button);
    expect(launcher()?.getAttribute("aria-label")).toBe("base.agent (2)");
    press();
    expect(document.body.textContent).toContain("hello");
  });

  test("a history of the app's own is loaded at once, as what it answers late counts as unread", async () => {
    const { code, fetches, arrive } = line();
    const messages: ChatMessage[] = [{ role: "user", text: "yesterday" }];
    const load = mock(async () => messages);
    mount(<DefaultChat code={code} persist={{ load, save: () => undefined, clear: () => undefined }} />);
    expect(fetches).toHaveLength(1);
    await arrive();
    await waitFor(() => launcher()?.getAttribute("aria-label") === "base.agent (1)");
    expect(load).toHaveBeenCalledTimes(1);
  });

  test("inside an MCP host's view it draws and fetches nothing", () => {
    const { code, fetches } = line();
    globalThis.__AKAN_EMBED__ = {} as never;
    mount(<DefaultChat code={code} defaultOpen />);
    chord();
    expect([launcher(), fetches.length]).toEqual([null, 0]);
  });

  test("an intro still on its own way leaves the page around the chat on screen", async () => {
    const { Chat } = await import("./index_");
    const Late = lazy(() => new Promise<{ default: () => ReactNode }>(() => undefined));
    await Chat.preload();
    mount(
      <Suspense fallback="the page's own wait">
        <main>the page</main>
        <Chat intro={<Late />} />
      </Suspense>,
    );
    press();
    await act(async () => void (await Bun.sleep(5)));
    expect(document.body.textContent).not.toContain("the page's own wait");
    expect(document.querySelector("main")?.style.display).toBe("");
  });

  test("the server draws nothing of it, open or not", async () => {
    const { Chat } = await import("./index_");
    expect(renderToString(<Chat defaultOpen />)).toBe("");
  });
});

describe("the transcript of a chat that was not opened", () => {
  const keep = (key: string, owner: string) =>
    window.localStorage.setItem(key, JSON.stringify({ v: 1, owner, messages: [{ role: "user", text: "secret" }] }));

  test("another account's is removed as the page loads, and this account's is not", () => {
    signIn("u1");
    const first = identity();
    signIn("u2");
    const { code, fetches } = line();
    keep(`akan.agent.${appName}.${first}`, first);
    keep(`akan.agent.${appName}.${identity()}`, identity());
    keep("ask", first);
    mount(<DefaultChat code={code} persist={{ storage: "local", key: "ask" }} />);
    expect(Object.keys(window.localStorage)).toEqual([`akan.agent.${appName}.${identity()}`]);
    expect(fetches).toHaveLength(0);
    signIn(null);
  });

  test("it goes when the account changes in a page that stays", () => {
    signIn("u1");
    const { code } = line();
    keep(`akan.agent.${appName}.${identity()}`, identity());
    keep("ask", identity());
    mount(<DefaultChat code={code} persist={{ storage: "local", key: "ask" }} />);
    act(() => void window.dispatchEvent(new Event("akan:auth")));
    expect(Object.keys(window.localStorage)).toHaveLength(2);
    signIn(null);
    act(() => void window.dispatchEvent(new Event("akan:auth")));
    expect(Object.keys(window.localStorage)).toHaveLength(0);
  });
});

describe("a chat whose code was lost", () => {
  const answering = async (
    status: number | null,
    run: (seen: { reload: ReturnType<typeof mock>; told: string[] }) => Promise<void>,
  ) => {
    const originalFetch = globalThis.fetch;
    const originalReload = window.location.reload;
    const reload = mock(() => undefined);
    const told: string[] = [];
    const tell = spyOn(ChatReload, "tell").mockImplementation((error) => void told.push((error as Error).message));
    globalThis.fetch = mock(async () => {
      if (status === null) throw new TypeError("offline");
      return new Response(null, { status });
    }) as unknown as typeof fetch;
    Object.defineProperty(window.location, "reload", { value: reload, configurable: true });
    try {
      await run({ reload, told });
    } finally {
      tell.mockRestore();
      globalThis.fetch = originalFetch;
      Object.defineProperty(window.location, "reload", { value: originalReload, configurable: true });
    }
  };
  const chunk = "http://localhost/_akan/client/chunks/x.js";
  const inChromium = `Failed to fetch dynamically imported module: ${chunk}`;

  test("keeps its launcher, tells the page, and the next press asks again", async () => {
    const { code, fetches, arrive, lose } = line();
    await answering(503, async ({ reload, told }) => {
      mount(<DefaultChat code={code} />);
      press();
      await lose(inChromium);
      await waitFor(() => told.length === 1);
      expect(told).toEqual([inChromium]);
      expect(reload).not.toHaveBeenCalled();
      expect(launcher()?.className).not.toContain("animate-pulse");
      press();
      expect(launcher()?.className).toContain("animate-pulse");
      expect(fetches).toHaveLength(2);
      await arrive();
      expect(panel()).toBeTruthy();
    });
  });

  test("open from the start, it shows its launcher then, and leaves the page to the page's own listener", async () => {
    const { code, fetches, lose } = line();
    await answering(404, async ({ reload, told }) => {
      mount(<DefaultChat code={code} defaultOpen />);
      await lose(inChromium);
      expect(told).toEqual([inChromium]);
      expect(reload).not.toHaveBeenCalled();
      expect(launcher()).toBeTruthy();
      press();
      expect(fetches).toHaveLength(2);
    });
  });

  test("wanted before it was opened, it is asked for again by a press and by the app's own control", async () => {
    const { code, fetches, arrive, lose } = line();
    let setOpen: (open: boolean) => void = () => undefined;
    const App = () => {
      const [open, set] = useState(false);
      setOpen = set;
      return (
        <lib.AgentProvider session={session}>
          <DefaultChat code={code} onOpenChange={set} open={open} />
        </lib.AgentProvider>
      );
    };
    const session = sessionOf();
    await answering(503, async () => {
      mount(<App />);
      await lose(inChromium);
      press();
      expect(fetches).toHaveLength(2);
      await lose(inChromium);
      await waitFor(() => !launcher()?.className.includes("animate-pulse"));
      act(() => setOpen(false));
      act(() => setOpen(true));
      expect(fetches).toHaveLength(3);
      await arrive();
      expect(panel()).toBeTruthy();
    });
  });

  test("to a pointer that only passed by, it tells nobody", async () => {
    const { code, lose } = line();
    await answering(404, async ({ reload, told }) => {
      mount(<DefaultChat code={code} />);
      near("pointerenter");
      await lose(inChromium);
      expect(told).toEqual([]);
      expect(reload).not.toHaveBeenCalled();
      expect(launcher()).toBeTruthy();
    });
  });

  test.each<[string, string, number | null, boolean]>([
    ["taken by a deploy, in Chromium, a new document", inChromium, 404, true],
    ["served again, in Chromium, a new press", inChromium, 200, false],
    ["served again, in Firefox, a new document", `error loading dynamically imported module: ${chunk}`, 200, true],
    ["on a line that is back, in WebKit, a new document", "Importing a module script failed.", 200, true],
    ["on a line that is still down, in WebKit, a new press", "Importing a module script failed.", null, false],
    ["because it broke, a new press", "x is not a function", 200, false],
  ])("lost %s brings it back", async (_case, message, status, reloads) => {
    const { code, lose } = line();
    await answering(status, async ({ reload, told }) => {
      mount(<DefaultChat code={code} />);
      press();
      await lose(message);
      await waitFor(() => reload.mock.calls.length + told.length === 1);
      expect(reload).toHaveBeenCalledTimes(reloads ? 1 : 0);
      expect(window.sessionStorage.length).toBe(reloads ? 1 : 0);
      expect(launcher()).toBeTruthy();
    });
  });

  test("with something typed on the page the person is asked, and the chat stays closed until they press", async () => {
    const { code, lose } = line();
    const asked: (() => void)[] = [];
    globalThis.__AKAN_ASK_RELOAD__ = (reload) => !!reload && !!asked.push(reload);
    await answering(404, async ({ reload, told }) => {
      mount(<DefaultChat code={code} />);
      press();
      await lose(inChromium);
      await waitFor(() => asked.length === 1);
      expect([reload.mock.calls.length, told, window.sessionStorage.length]).toEqual([0, [], 0]);

      asked[0]?.();
      expect([reload.mock.calls.length, window.sessionStorage.length]).toEqual([1, 1]);
    }).finally(() => void (globalThis.__AKAN_ASK_RELOAD__ = undefined));
  });

  test("an app's own control that opens it gets a new document too, and in that one no second", async () => {
    const { code, lose } = line();
    let setOpen: (open: boolean) => void = () => undefined;
    const App = () => {
      const [open, set] = useState(false);
      setOpen = set;
      return <DefaultChat code={code} launcher={false} onOpenChange={set} open={open} />;
    };
    await answering(404, async ({ reload, told }) => {
      mount(<App />);
      act(() => setOpen(true));
      await lose(inChromium);
      await waitFor(() => reload.mock.calls.length === 1);
      act(() => setOpen(false));
      ChatReload.isResult = true;
      act(() => setOpen(true));
      await lose(inChromium);
      expect(told).toEqual([inChromium]);
      expect(reload).toHaveBeenCalledTimes(1);
    });
  });

  test("the document loaded for it opens it by itself, once, and asks for no other unless it is pressed", async () => {
    window.sessionStorage.setItem("akan.agent.reopen", "1");
    const { code, fetches, lose } = line();
    const changes: boolean[] = [];
    await answering(404, async ({ reload, told }) => {
      mount(<DefaultChat code={code} onOpenChange={(open) => changes.push(open)} />);
      expect([changes, fetches.length, window.sessionStorage.length]).toEqual([[true], 1, 0]);
      await lose(inChromium);
      expect(told).toEqual([inChromium]);
      expect(reload).not.toHaveBeenCalled();
      press();
      await lose(inChromium);
      await waitFor(() => reload.mock.calls.length === 1);
    });
  });
});
