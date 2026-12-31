import "../../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import { DictionaryLookup } from "akanjs/dictionary";
import { createElement } from "react";
import {
  AgenticSurface,
  type AgentSession,
  type ChatMessage,
  type SessionHistory,
  type SurfaceSource,
  type SurfaceView,
} from "use-agentic";
import { until } from "../../test/until";
import { mount, setTestEnv } from "../testHelpers.fixture";

let sessionView: typeof import("./agentSessionOf").sessionView;
let sessionHistoryOf: typeof import("./agentSessionOf").sessionHistoryOf;
let agentSessionOf: typeof import("./agentSessionOf").agentSessionOf;
let identity: () => string;

beforeAll(async () => {
  setTestEnv("historytest");
  ({ agentSessionOf, sessionView, sessionHistoryOf } = await import("./agentSessionOf"));
  const { DraftStore } = await import("akanjs/store");
  identity = () => DraftStore.identity();
});

const jwtOf = (payload: Record<string, unknown>) => `x.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.y`;
const signIn = (sub: string | null) =>
  Object.defineProperty(document, "cookie", {
    get: () => (sub ? `__Host-jwt:historytest=${jwtOf({ sub })}` : ""),
    configurable: true,
  });

// The web-storage branch loads synchronously; only a host's own history may answer with a promise.
const stored = (history: SessionHistory | undefined): ChatMessage[] | null => {
  const loaded = history?.load() ?? null;
  if (loaded instanceof Promise) throw new Error("expected a synchronous web-storage load");
  return loaded;
};

const runtimeSource: SurfaceSource = {
  tools: () => [
    { name: "navigate", run: async () => "went" },
    { name: "goBack", run: async () => "back" },
    { name: "readScreen", run: async () => "screen" },
    { name: "readState", run: async () => "state" },
    { name: "highlight", run: async () => "lit" },
  ],
};

const named = (view: SurfaceView) => view.snapshot().tools.map((tool) => tool.name);

describe("sessionView", () => {
  let surface: AgenticSurface;

  beforeAll(() => {
    surface = new AgenticSurface();
    surface.addSource(runtimeSource);
  });

  test("takes every built-in by default, and hands back the scoped view untouched", () => {
    expect(named(sessionView(surface, []))).toEqual(["goBack", "highlight", "navigate", "readScreen", "readState"]);
    expect(sessionView(surface, [], true)).toBe(surface);
  });

  test("`false` withholds them from the listing and from a call that names one anyway", async () => {
    const view = sessionView(surface, [], false);
    expect(named(view)).toEqual([]);
    expect(view.tool("navigate")).toBeNull();
    await expect(view.call("navigate")).rejects.toThrow("Unknown tool: navigate");
  });

  test("an array keeps exactly what it names", async () => {
    const view = sessionView(surface, [], ["readScreen", "readState"]);
    expect(named(view)).toEqual(["readScreen", "readState"]);
    expect(await view.call("readScreen")).toBe("screen");
    await expect(view.call("goBack")).rejects.toThrow("Unknown tool: goBack");
  });

  test("a tool the screen declares under a built-in name survives, because it is not the runtime's", async () => {
    const own = new AgenticSurface();
    own.addSource(runtimeSource);
    own.registerTool([], { name: "navigate", description: "the app's own", run: async () => "app" });
    const view = sessionView(own, [], false);
    expect(named(view)).toEqual(["navigate"]);
    expect(await view.call("navigate")).toBe("app");
  });

  test("a root declaration does not rescue the built-in inside a zone that withheld it", () => {
    const own = new AgenticSurface();
    own.addSource(runtimeSource);
    own.registerTool([], { name: "navigate", run: async () => "root" });
    own.registerTool(["panel"], { name: "pick", run: async () => "picked" });
    const view = sessionView(own, ["panel"], false);
    expect(named(view)).toEqual(["panel.pick"]);
  });
});

describe("sessionHistoryOf", () => {
  test("round-trips through sessionStorage under a key scoped to the app and the signed-in account", () => {
    const history = sessionHistoryOf(true);
    if (!history) throw new Error("expected a history");
    const messages: ChatMessage[] = [{ role: "user", text: "hi" }];
    history.save(messages);
    expect(window.sessionStorage.getItem("akan.agent.historytest.anon")).toContain('"hi"');
    expect(stored(history)).toEqual(messages);
    history.clear();
    expect(stored(history)).toBeNull();
  });

  test("a reference keeps its pointer and loses its value, so a restored chat re-reads instead of guessing", () => {
    const history = sessionHistoryOf(true, "refs");
    if (!history) throw new Error("expected a history");
    history.save([
      {
        role: "user",
        text: "make this more dynamic",
        references: [
          { refName: "videoCut", refId: "6a1f", label: "Cut 3", path: "cutFrames.2.content", value: "a wide shot" },
          { refName: "videoCharacter", refId: "c1", label: "Karina", value: { name: "Karina" } },
        ],
      },
    ]);
    const raw = window.sessionStorage.getItem("akan.agent.historytest.anon.refs") ?? "";
    expect(raw).not.toContain("a wide shot");
    expect(raw).toContain("videoCut");
    const [message] = stored(history) ?? [];
    expect(message.references).toEqual([
      {
        refName: "videoCut",
        refId: "6a1f",
        label: "Cut 3",
        path: "cutFrames.2.content",
        note: "the conversation was restored from storage, which keeps what the user pointed at but not the value it held",
      },
      {
        refName: "videoCharacter",
        refId: "c1",
        label: "Karina",
        note: "the conversation was restored from storage, which keeps what the user pointed at but not the value it held",
      },
    ]);
  });

  test("a zone path keys its own entry, and local storage is the explicit opt-up", () => {
    const zone = sessionHistoryOf(true, "comments");
    zone?.save([{ role: "user", text: "zone" }]);
    expect(window.sessionStorage.getItem("akan.agent.historytest.anon.comments")).toContain('"zone"');
    const local = sessionHistoryOf({ storage: "local" });
    local?.save([{ role: "user", text: "kept" }]);
    expect(window.localStorage.getItem("akan.agent.historytest.anon")).toContain('"kept"');
    zone?.clear();
    local?.clear();
  });

  test("a stale version envelope is discarded instead of replayed", () => {
    window.sessionStorage.setItem(
      "akan.agent.historytest.anon",
      JSON.stringify({ v: 0, owner: "anon", messages: [{ role: "user" }] }),
    );
    const history = sessionHistoryOf(true);
    expect(stored(history)).toBeNull();
    window.sessionStorage.removeItem("akan.agent.historytest.anon");
  });

  test("a host's own history is handed back untouched, cap and attachment stripping included", async () => {
    const saved: ChatMessage[][] = [];
    const own: SessionHistory = {
      load: async () => [{ role: "user", text: "from the server" }],
      save: (messages) => void saved.push([...messages]),
      clear: () => undefined,
    };
    const history = sessionHistoryOf(own, "server");
    expect(history).toBe(own);
    expect(await history?.load()).toEqual([{ role: "user", text: "from the server" }]);
    history?.save([{ role: "user", text: "kept whole" }]);
    expect(saved).toEqual([[{ role: "user", text: "kept whole" }]]);
    expect(window.sessionStorage.getItem("akan.agent.historytest.anon.server")).toBeNull();
  });

  test("only the newest messages survive the cap", () => {
    const history = sessionHistoryOf(true, "cap");
    const many: ChatMessage[] = Array.from({ length: 60 }, (_, idx) => ({ role: "user", text: `m${idx}` }));
    history?.save(many);
    const loaded = stored(history);
    expect(loaded).toHaveLength(50);
    expect(loaded?.[0]?.text).toBe("m10");
    history?.clear();
  });

  test("a storage too small for what the backend had kept with the messages still takes the messages", () => {
    const messages: ChatMessage[] = [
      { role: "user", text: "hi" },
      { role: "assistant", text: "Hello.", kept: "A".repeat(2_000) },
    ];
    const roomy = sessionHistoryOf(true, "full");
    roomy?.save(messages);
    expect(stored(roomy)).toEqual(messages);
    const { sessionStorage } = window;
    const small = {
      length: 0,
      getItem: (key: string) => sessionStorage.getItem(key),
      setItem: (key: string, value: string) => {
        if (value.length > 1_000) throw new DOMException("full", "QuotaExceededError");
        sessionStorage.setItem(key, value);
      },
    };
    Object.defineProperty(window, "sessionStorage", { value: small, configurable: true });
    try {
      sessionHistoryOf(true, "full")?.save([...messages, { role: "user", text: "more" }]);
    } finally {
      Object.defineProperty(window, "sessionStorage", { value: sessionStorage, configurable: true });
    }
    expect(stored(roomy)).toEqual([
      { role: "user", text: "hi" },
      { role: "assistant", text: "Hello." },
      { role: "user", text: "more" },
    ]);
    roomy?.clear();
  });

  test("attachment content is left out of storage while the name and a url stay", () => {
    const history = sessionHistoryOf(true, "attach");
    history?.save([
      {
        role: "user",
        text: "read these",
        attachments: [
          { name: "shot.png", mimeType: "image/png", data: "AAAA" },
          { name: "spec.pdf", mimeType: "application/pdf", text: "a very long extraction" },
          { name: "hosted.png", mimeType: "image/png", url: "https://cdn/hosted.png" },
          { name: "kept.png", mimeType: "image/png", data: "BBBB", ref: "file_42" },
        ],
      },
    ]);
    const raw = window.sessionStorage.getItem("akan.agent.historytest.anon.attach") ?? "";
    expect(raw).not.toContain("AAAA");
    expect(raw).not.toContain("a very long extraction");
    expect(stored(history)?.[0]?.attachments).toEqual([
      { name: "shot.png", mimeType: "image/png" },
      { name: "spec.pdf", mimeType: "application/pdf" },
      { name: "hosted.png", mimeType: "image/png", url: "https://cdn/hosted.png" },
      { name: "kept.png", mimeType: "image/png", ref: "file_42" },
    ]);
    history?.clear();
  });

  test("a picture a tool returned is left out of storage the same way", () => {
    const history = sessionHistoryOf(true, "toolfile");
    history?.save([
      { role: "user", text: "what is she wearing?" },
      { role: "assistant", toolCalls: [{ id: "c1", name: "viewImage", args: { src: "/card.jpg" } }] },
      {
        role: "tool",
        toolResults: [
          {
            id: "c1",
            name: "viewImage",
            result: "Attached card.jpg",
            attachments: [{ name: "card.jpg", mimeType: "image/jpeg", data: "CCCC" }],
          },
        ],
      },
    ]);
    expect(window.sessionStorage.getItem("akan.agent.historytest.anon.toolfile") ?? "").not.toContain("CCCC");
    expect(stored(history)?.[2]?.toolResults).toEqual([
      {
        id: "c1",
        name: "viewImage",
        result: "Attached card.jpg",
        attachments: [{ name: "card.jpg", mimeType: "image/jpeg" }],
      },
    ]);
    history?.clear();
  });

  test("another account neither restores, overwrites nor keeps the last one's transcript", () => {
    signIn("u1");
    const first = identity();
    const before = sessionHistoryOf({ storage: "local" }, "switch");
    before?.save([{ role: "user", text: "u1 said" }]);
    expect(window.localStorage.getItem(`akan.agent.historytest.${first}.switch`)).toContain("u1 said");

    signIn("u2");
    before?.save([
      { role: "user", text: "u1 said" },
      { role: "user", text: "written after" },
    ]);
    const after = sessionHistoryOf({ storage: "local" }, "switch");
    expect(stored(after)).toBeNull();
    expect(window.localStorage.getItem(`akan.agent.historytest.${first}.switch`)).toBeNull();
    expect(window.localStorage.getItem(`akan.agent.historytest.${identity()}.switch`)).toBeNull();
    signIn(null);
  });

  test("a new nickname keeps the transcripts, those an earlier release kept under the whole token included", async () => {
    const { sessionIdentity } = await import("../../client/sessionIdentity");
    const tokenOf = (nickname: string) => jwtOf({ self: { id: "u1", nickname } });
    const holding = (token: string) =>
      Object.defineProperty(document, "cookie", { get: () => `__Host-jwt:historytest=${token}`, configurable: true });
    holding(tokenOf("Mina"));
    const former = sessionIdentity();
    const said = [{ role: "user", text: "u1 said" }];
    const transcript = JSON.stringify({ v: 1, owner: former, messages: said });
    for (const key of [`akan.agent.historytest.${former}`, `akan.agent.historytest.${former}.notes`, "own-chat"])
      window.sessionStorage.setItem(key, transcript);
    const histories = () => [
      sessionHistoryOf(true),
      sessionHistoryOf(true, "notes"),
      sessionHistoryOf({ key: "own-chat" }),
    ];
    for (const history of histories()) expect(stored(history)).toEqual(said as ChatMessage[]);
    sessionHistoryOf({ key: "own-chat" })?.save(said as ChatMessage[]);

    holding(tokenOf("Mina Kim"));
    for (const history of histories()) {
      expect(stored(history)).toEqual(said as ChatMessage[]);
      history?.clear();
    }
    signIn(null);
  });

  test("an app-chosen key is dropped, not restored, once another account loads it", () => {
    signIn("u1");
    sessionHistoryOf({ key: "app-chat" })?.save([{ role: "user", text: "u1 said" }]);
    signIn("u2");
    expect(stored(sessionHistoryOf({ key: "app-chat" }))).toBeNull();
    expect(window.sessionStorage.getItem("app-chat")).toBeNull();
    signIn(null);
  });

  test("an app-chosen key under the app's prefix survives a reload and another session's load", () => {
    signIn("u1");
    const keys = ["akan.agent.historytest", "akan.agent.historytest.support"];
    for (const key of keys) sessionHistoryOf({ key })?.save([{ role: "user", text: key }]);
    window.sessionStorage.setItem(`akan.agent.historytest.0badf00d.support`, JSON.stringify({ v: 1, messages: [] }));
    for (const key of keys) expect(stored(sessionHistoryOf({ key }))).toEqual([{ role: "user", text: key }]);
    expect(stored(sessionHistoryOf(true, "support"))).toBeNull();
    for (const key of keys) expect(window.sessionStorage.getItem(key)).toContain(`"text":"${key}"`);
    expect(window.sessionStorage.getItem(`akan.agent.historytest.0badf00d.support`)).toBeNull();
    for (const key of keys) window.sessionStorage.removeItem(key);
    signIn(null);
  });

  test("a transcript stored before it named its account is discarded", () => {
    window.sessionStorage.setItem("akan.agent.historytest", JSON.stringify({ v: 1, messages: [{ role: "user" }] }));
    expect(stored(sessionHistoryOf(true))).toBeNull();
    expect(window.sessionStorage.getItem("akan.agent.historytest")).toBeNull();
  });

  test("a mounted session ends once someone else is signed in, and the last account's transcripts go", async () => {
    const { useAccountBoundSession } = await import("./useAccountBoundSession");
    let resets = 0;
    const session = {
      reset: async () => {
        resets += 1;
      },
    } as unknown as AgentSession;
    const Probe = () => {
      useAccountBoundSession(session);
      return null;
    };
    signIn("u1");
    const first = identity();
    window.localStorage.setItem(`akan.agent.historytest.${first}`, "{}");
    const { unmount } = mount(createElement(Probe));

    window.dispatchEvent(new Event("akan:auth"));
    expect(resets).toBe(0);
    signIn(null);
    window.dispatchEvent(new Event("akan:auth"));
    expect(resets).toBe(1);
    expect(window.localStorage.getItem(`akan.agent.historytest.${first}`)).toBeNull();
    signIn("u2");
    window.dispatchEvent(new Event("focus"));
    expect(resets).toBe(2);

    unmount();
    signIn(null);
    window.dispatchEvent(new Event("akan:auth"));
    expect(resets).toBe(2);
  });

  test("after an account change, the session's own transcript is kept under the account now signed in", async () => {
    const { agentSessionOf } = await import("./agentSessionOf");
    const { useAccountBoundSession } = await import("./useAccountBoundSession");
    signIn("u1");
    const first = identity();
    const session = agentSessionOf({
      l: (key) => key,
      view: ["rebind"],
      persist: { storage: "local" },
      runner: {
        async *run() {
          yield { type: "text", delta: "ok" };
          yield { type: "done", stop: "end" };
        },
      },
    });
    const Probe = () => {
      useAccountBoundSession(session);
      return null;
    };
    const { unmount } = mount(createElement(Probe));
    const settled = () => new Promise((resolve) => setTimeout(resolve, 350));
    await session.send("from u1");
    await settled();
    expect(window.localStorage.getItem(`akan.agent.historytest.${first}.rebind`)).toContain("from u1");

    signIn("u2");
    window.dispatchEvent(new Event("akan:auth"));
    await settled();
    expect(session.messages).toEqual([]);
    expect(window.localStorage.getItem(`akan.agent.historytest.${first}.rebind`)).toBeNull();
    await session.send("from u2");
    await settled();
    const kept = window.localStorage.getItem(`akan.agent.historytest.${identity()}.rebind`) ?? "";
    expect(kept).toContain("from u2");
    expect(kept).not.toContain("from u1");
    unmount();
    window.localStorage.removeItem(`akan.agent.historytest.${identity()}.rebind`);
    signIn(null);
  });

  test("persist off or no window answers undefined", () => {
    expect(sessionHistoryOf(undefined)).toBeUndefined();
    expect(sessionHistoryOf(false)).toBeUndefined();
  });

  test("the cap can cut a call from its result, so what is stored is repaired before it is stored", () => {
    const history = sessionHistoryOf(true, "capped");
    if (!history) throw new Error("expected a history");
    const long: ChatMessage[] = [];
    for (let at = 0; at < 60; at += 1)
      long.push(
        at % 2
          ? { role: "tool", toolResults: [{ id: `c${at}`, name: "bump", result: at }] }
          : { role: "assistant", toolCalls: [{ id: `c${at + 1}`, name: "bump", args: {} }] },
      );
    history.save(long);
    const kept = stored(history) ?? [];
    const calls = kept.flatMap((message) => message.toolCalls ?? []).map((call) => call.id);
    const answers = kept.flatMap((message) => message.toolResults ?? []).map((result) => result.id);
    expect(answers.every((id) => calls.includes(id))).toBe(true);
    expect(calls.every((id) => answers.includes(id))).toBe(true);
    history.clear();
  });
});

describe("agentSessionOf approval", () => {
  test("asks in the page's language, naming the tool", async () => {
    const { ensureStoreSurface } = await import("akanjs/store/agent");
    const { surface } = ensureStoreSurface();
    const release = surface.registerTool([], { name: "wipeDesk", confirm: true, run: () => "wiped" });
    const session = agentSessionOf({
      l: (key, param) => `${key} ${JSON.stringify(param)}`,
      runner: {
        async *run(request) {
          const isAsked = request.messages.at(-1)?.role === "user";
          if (isAsked) yield { type: "toolCall", id: "c1", name: "wipeDesk", args: {} };
          yield { type: "done", stop: isAsked ? "toolUse" : "end" };
        },
      },
    });
    try {
      const turn = session.send("wipe it");
      await until(() => !!session.pendingApproval);
      expect(session.pendingApproval?.message).toBe('base.agentAsk {"name":"wipeDesk"}');
      session.pendingApproval?.reject();
      await turn;
    } finally {
      release();
    }
  });
});

describe("agentSessionOf page leave", () => {
  test("a page left in the middle of an answer finds what had arrived in web storage", async () => {
    signIn("user-1");
    const key = "leave-chat";
    window.localStorage.removeItem(key);
    let goOn: () => void = () => undefined;
    const session = agentSessionOf({
      l: (word) => word,
      persist: { storage: "local", key },
      runner: {
        async *run() {
          yield { type: "text", delta: "half an answer" };
          await new Promise<void>((resolve) => {
            goOn = resolve;
          });
          yield { type: "done", stop: "end" };
        },
      },
    });
    const turn = session.send("question");
    for (let tick = 0; tick < 50 && session.messages.at(-1)?.text !== "half an answer"; tick += 1)
      await new Promise((resolve) => setTimeout(resolve, 0));
    expect(window.localStorage.getItem(key)).toBeNull();

    window.dispatchEvent(new Event("pagehide"));
    await Promise.resolve();
    const reopened = stored(sessionHistoryOf({ storage: "local", key }));
    expect(reopened?.map((message) => message.text)).toEqual(["question", "half an answer"]);
    goOn();
    await turn;
    signIn(null);
  });
});

describe("agentSessionOf", () => {
  test("a model that gave no answer is told of in the app's language, read when it happens", async () => {
    let lang = "en";
    const session = agentSessionOf({
      l: (key) => new DictionaryLookup(lang).text(key) ?? key,
      persist: false,
      runner: {
        async *run() {
          yield { type: "done", stop: "end" };
        },
      },
    });
    await session.send("hi");
    lang = "ko";
    await session.send("again");
    const told = session.messages.flatMap(({ error, errorCode }) => (error ? [[error, errorCode]] : []));
    expect(told).toEqual([
      ["The model gave no answer. Send a message to go on.", "noAnswer"],
      ["모델이 답하지 않았습니다. 메시지를 보내면 이어서 진행합니다.", "noAnswer"],
    ]);
  });
});
