import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { DataList, Int, resetEnvCache } from "akanjs/base";
import { Err } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import type { ClientSignal } from "akanjs/fetch";
import type { SerializedSignal } from "akanjs/signal";
import type { LiveSubscribePolicy } from "../fetch/client/liveReads";
import { until } from "../test/until";
import { store } from "./store";
import { setTestEnv, stubSignal } from "./store.fixture";
import { StoreInstance } from "./storeInstance";
import { StoreRegistry } from "./storeRegistry";

setTestEnv("formeraccount");
const { CookiePage } = await import("../client/cookiePage.fixture");
const { registerClientRuntime } = await import("../client/clientRuntime");
const { followTabAccount, initAuth, resetAuth, setAuth, setCookie } = await import("../client/cookie");

const LetterInput = via((f) => ({ title: f(String) }));
const LetterObject = via(LetterInput, () => ({}));
const LetterLight = via(LetterObject, ["title"] as const, () => ({}));
const LetterFull = via(LetterObject, LetterLight, () => ({}));
const LetterInsight = via(LetterFull, (f) => ({
  count: f(Int, { default: 0 }),
  unread: f(Int, { default: 0, accumulate: {} }),
}));
const letterConstant = ConstantRegistry.buildModel(
  "letter",
  LetterInput,
  LetterObject,
  LetterFull,
  LetterLight,
  LetterInsight,
  { LetterInput, LetterObject, LetterFull, LetterLight, LetterInsight },
);
const serializedSignal: SerializedSignal = {
  prefix: "letter",
  endpoint: {},
  slice: { inBox: { args: [{ type: "param", name: "box", refName: "String" }], live: { sort: ["latest"] } } },
};

let issued = 0;
const tokenOf = (id: string, claims: object = {}) => {
  issued += 1;
  const payload = { self: { id }, jti: issued, exp: Date.now() / 1000 + 3_600, ...claims };
  return `header.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.signature`;
};
const idOf = (row: number) => row.toString(16).padStart(24, "0");

interface Call {
  key: string;
  as: string;
  answer: () => void;
  refuse: (statusCode?: number) => void;
}

/** A tab of ann's over a session only the server holds, whose server answers as the test lets it. */
class Mailbox {
  readonly page: InstanceType<typeof CookiePage>;
  readonly calls: Call[] = [];
  readonly rooms: LiveSubscribePolicy[] = [];
  readonly instance = { jwt: null as string | null };
  moves = 0;
  /** Letters that came since the list was opened, newest first. */
  arrived = 0;
  readonly #unfollow: () => void;
  readonly #store: StoreInstance;

  constructor(jwt = tokenOf("ann")) {
    this.page = new CookiePage(jwt);
    resetEnvCache();
    const setJwt = (token: string | null) => {
      this.instance.jwt = token || null;
    };
    registerClientRuntime({ fetch: { instance: this.instance, setJwt } });
    initAuth();
    this.#unfollow = followTabAccount(() => {
      this.moves += 1;
    });
    const signal = stubSignal("letter", letterConstant, serializedSignal) as ClientSignal<"letter">;
    const letterOf = (id: string, as: string) => new LetterFull({ id, title: as });
    const rowsOf = (as: string, skip: number, limit: number) =>
      Array.from({ length: Math.min(limit, 2) }, (_, idx) => {
        const row = skip + idx + 1 - this.arrived;
        return new LetterLight({ id: idOf(row > 0 ? row : 90 - row), title: as });
      });
    Object.assign(signal.fetch, {
      letterListInBox: (_box: string, skip: number, limit: number) =>
        this.#call("list", (as) => rowsOf(as, skip, limit)),
      letterInsightInBox: () => this.#call("insight", (as) => new LetterInsight({ count: 40, unread: as.length })),
      letter: (id: string) => this.#call("letter", (as) => letterOf(id, as)),
      createLetter: () => this.#call("create", (as) => letterOf(idOf(99), as)),
      updateLetter: (id: string) => this.#call("update", (as) => letterOf(id, as)),
      mergeLetter: (id: string) => this.#call("merge", (as) => letterOf(id, as)),
      subscribeLetterLiveInBox: (...args: unknown[]) => {
        this.rooms.push(args.at(-1) as LiveSubscribePolicy);
        return () => undefined;
      },
      sortValueMap: new Map([["letter", { latest: { createdAt: -1 } }]]),
    });
    class LetterStore extends store(signal, () => ({ greeting: "", last: null as unknown })) {
      async greet() {
        await (this as unknown as { refreshLetterInBox: (form: object) => Promise<void> }).refreshLetterInBox({
          invalidate: true,
        });
        this.set({ greeting: "read" });
      }
      signIn(jwt: string, page: { jwt: string }) {
        page.jwt = jwt;
        setAuth({});
        this.set({ greeting: "signed in" });
      }
    }
    StoreRegistry.register(LetterStore);
    this.#store = new StoreInstance(StoreRegistry.merge(`letterRoot${issued}`, LetterStore));
  }
  #call(key: string, answerOf: (as: string) => unknown) {
    const as = this.person();
    return new Promise((resolve, reject) => {
      const refuse = (statusCode?: number) => reject(new Err("base.error.forbidden", {}, { statusCode }));
      this.calls.push({ key, as, answer: () => resolve(answerOf(as)), refuse });
    });
  }
  person() {
    const claims = this.instance.jwt ?? this.page.jwt;
    if (!claims) return "nobody";
    const { self } = JSON.parse(Buffer.from(claims.split(".")[1], "base64url").toString()) as { self?: { id: string } };
    return self?.id ?? "nobody";
  }
  run(action: string, ...args: unknown[]) {
    return this.#store.do[action](...args) as Promise<void>;
  }
  set(state: object) {
    this.#store.set(state as never);
  }
  /** Everything asked for so far, and what its answers make the page ask for, is answered. */
  async answer() {
    for (;;) {
      await Bun.sleep(0);
      if (!this.calls.length) return;
      for (const call of this.calls.splice(0)) call.answer();
    }
  }
  async open() {
    const opening = this.run("initLetterInBox", "in", { limit: 2 });
    await this.answer();
    await opening;
  }
  /** Types into the open form, and what the drafts that are kept hold then. */
  type(title: string) {
    void this.run("setTitleOnLetter", title);
    this.#store.flushDrafts();
    return this.drafts();
  }
  drafts() {
    const { localStorage: kept } = window;
    return Array.from({ length: kept.length }, (_, at) => kept.key(at) ?? "")
      .filter((key) => key.startsWith("akan.draft."))
      .map((key) => (JSON.parse(kept.getItem(key) ?? "") as { form: { title: string } }).form.title);
  }
  titles() {
    const { letterListInBox: rows } = this.state<{ letterListInBox: DataList<{ id: string; title: string }> }>();
    return [...rows].map(({ title }) => title);
  }
  state<State>() {
    return this.#store.get() as unknown as State;
  }
  [Symbol.dispose]() {
    this.#unfollow();
    this.page.leave();
  }
}

type Move = (box: Mailbox) => unknown;
const isSignIn = (when: string) => !/signs(?: the person)? out/.test(when);
const signedInElsewhere: Move = async (box) => {
  const { moves } = box;
  box.page.renewInAnotherTab(tokenOf("bob"));
  await until(() => box.moves > moves, 5_000, 1);
};
const leaves: [string, Move][] = [
  ["another tab signs somebody else in", signedInElsewhere],
  [
    "somebody else signs in here",
    (box) => {
      box.page.jwt = tokenOf("bob");
      setAuth({});
    },
  ],
  [
    "the person signs out",
    (box) => {
      box.page.jwt = "";
      resetAuth();
    },
  ],
  [
    "another tab signs the person out",
    async (box) => {
      const { moves } = box;
      setCookie("akan.sign-outs.formeraccount", "1");
      box.page.renewInAnotherTab("");
      await until(() => box.moves > moves, 5_000, 1);
    },
  ],
];
const stays: [string, Move][] = [
  [
    "the session is renewed here",
    (box) => {
      box.page.jwt = tokenOf("ann");
      setAuth({});
    },
  ],
  [
    "the renewal hands the page a token, with another nickname and role",
    (box) => {
      box.page.jwt = tokenOf("ann", { self: { id: "ann", nickname: "Annie" }, plan: "pro" });
      setAuth({ jwt: box.page.jwt });
    },
  ],
  [
    "another tab renews the session",
    async (box) => {
      box.page.renewInAnotherTab(tokenOf("ann"));
      await Bun.sleep(5);
    },
  ],
  [
    "the person signs in anew",
    (box) => {
      box.page.jwt = tokenOf("ann", { sid: "next", selfSid: "next" });
      setAuth({});
    },
  ],
  [
    "an admin signs in beside them",
    (box) => {
      box.page.jwt = tokenOf("ann", { me: { id: "admin" } });
      setAuth({});
    },
  ],
  [
    "the admin beside them signs out",
    (box) => {
      box.page.jwt = tokenOf("ann", { me: { id: "admin" } });
      setAuth({});
      box.page.jwt = tokenOf("ann");
      setAuth({});
    },
  ],
  [
    "the session ends by itself",
    (box) => {
      box.page.jwt = "";
      resetAuth({ sessionEnded: true });
    },
  ],
  [
    "another tab finds the session ended",
    async (box) => {
      const { moves } = box;
      box.page.renewInAnotherTab("");
      await until(() => box.moves > moves, 5_000, 1);
    },
  ],
  [
    "the cookie lapses before its renewal",
    (box) => {
      box.page.jwt = "";
    },
  ],
];

const shownOf = (box: Mailbox) => {
  const { letter, letterForm, letterInsightInBox, letterModal } = box.state<{
    letter: { title: string } | null;
    letterForm: { title: string };
    letterInsightInBox: { unread: number };
    letterModal: string | null;
  }>();
  return {
    rows: box.titles(),
    letter: letter?.title ?? null,
    form: letterForm.title || null,
    unread: letterInsightInBox.unread,
    modal: letterModal,
  };
};
const cleared = { rows: [], letter: null, form: null, unread: 0, modal: null };
const clear = (box: Mailbox) =>
  box.set({ letterListInBox: new DataList([]), letterInsightInBox: new LetterInsight({ count: 0, unread: 0 }) });

const reads: [string, (box: Mailbox) => Promise<void>, object, { isAskedAgain?: true }?][] = [
  [
    "a list read again",
    (box) => box.run("refreshLetterInBox", { invalidate: true }),
    { rows: ["ann", "ann"], unread: 3 },
    { isAskedAgain: true },
  ],
  [
    "another page of a list",
    (box) => box.run("setPageOfLetterInBox", 2),
    { rows: ["ann", "ann"] },
    { isAskedAgain: true },
  ],
  [
    "a list under another argument",
    (box) => box.run("setQueryArgsOfLetterInBox", "sent"),
    { rows: ["ann", "ann"], unread: 3 },
    { isAskedAgain: true },
  ],
  ["more rows", (box) => box.run("loadMoreOfLetterInBox"), { rows: ["ann", "ann"] }],
  [
    "a list an app's own action reads",
    (box) => box.run("greet"),
    { rows: ["ann", "ann"], unread: 3 },
    { isAskedAgain: true },
  ],
  ["a record opened", (box) => box.run("viewLetter", idOf(5)), { letter: "ann", modal: "view" }],
  ["a record to edit", (box) => box.run("editLetter", idOf(5)), { letter: "ann", form: "ann", modal: "edit" }],
];

describe("an answer that comes once the page acts for somebody else", () => {
  beforeAll(() => {
    process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
    resetEnvCache();
  });
  afterAll(() => {
    delete process.env.AKAN_PUBLIC_RENDER_ENV;
    resetEnvCache();
  });

  for (const [what, read, landed, { isAskedAgain } = {}] of reads) {
    test.each(leaves)(`${what} is dropped as %s, and its caller goes on`, async (when, move) => {
      using box = new Mailbox();
      await box.open();
      const reading = read(box);
      await Bun.sleep(0);
      await move(box);
      clear(box);
      await box.answer();
      await reading;
      const asked = isAskedAgain && isSignIn(when) ? { ...landed, rows: ["bob", "bob"] } : {};
      expect(shownOf(box)).toEqual({ ...cleared, ...asked });
      const flags = box.state<{
        letterListLoadingInBox: boolean;
        letterLoading: unknown;
        letterFormLoading: unknown;
      }>();
      expect(flags.letterListLoadingInBox).toBe(false);
      expect([flags.letterLoading, flags.letterFormLoading]).not.toContain(idOf(5));
    });

    test.each(stays)(`${what} lands as %s`, async (_, move) => {
      using box = new Mailbox();
      await box.open();
      clear(box);
      const reading = read(box);
      await Bun.sleep(0);
      await move(box);
      await box.answer();
      await reading;
      expect(shownOf(box)).toMatchObject(landed);
    });
  }

  const writes: [string, (box: Mailbox) => Promise<void>][] = [
    ["created", (box) => box.run("createLetter", { title: "new" }, { sliceName: "letterInBox", path: "last" })],
    ["created from the form", (box) => box.run("createLetterInForm", { sliceName: "letterInBox", path: "last" })],
    ["updated", (box) => box.run("updateLetter", idOf(1), { title: "new" }, { path: "last" })],
    ["merged", (box) => box.run("mergeLetter", idOf(1), { title: "new" })],
  ];
  for (const [what, write] of writes) {
    const written = async (box: Mailbox, move: Move) => {
      await box.open();
      box.set({ letterForm: { title: "new" } });
      const writing = write(box);
      await Bun.sleep(0);
      await move(box);
      box.set({ letterListInBox: new DataList([new LetterLight({ id: idOf(1), title: "kept" })]) });
      await box.answer();
      await writing;
      const { last } = box.state<{ last: { title: string } | null }>();
      return [...box.titles(), last?.title ?? null, shownOf(box).letter];
    };

    test.each(leaves)(`a record ${what} is not shown as %s, and its caller goes on`, async (_, move) => {
      using box = new Mailbox();
      expect(await written(box, move)).toEqual(["kept", null, null]);
    });

    test.each(stays)(`a record ${what} is shown as %s`, async (_, move) => {
      using box = new Mailbox();
      expect(await written(box, move)).toContain("ann");
    });
  }

  test.each<[string, [string, Move][], string[], number]>([
    ["is dropped as the person signs out", leaves.filter(([when]) => !isSignIn(when)), [], 0],
    ["is asked for again as somebody else signs in", leaves.filter(([when]) => isSignIn(when)), ["bob", "bob"], 3],
    ["lands for the same person", stays, ["ann", "ann"], 3],
  ])("what a live list reads by itself %s", async (_, moves, rows, unread) => {
    for (const [, move] of moves) {
      using box = new Mailbox();
      await box.open();
      await box.run("watchLiveLetterInBox", ["in"]);
      box.rooms[0].onResync?.();
      await until(() => box.calls.length > 0, 5_000, 1);
      await move(box);
      clear(box);
      await box.answer();
      expect(shownOf(box)).toMatchObject({ rows, unread });
    }
  });

  test.each<[string, Move[], number]>([
    ["the counters of a live list are dropped", leaves.map(([, move]) => move), 0],
    ["the counters of a live list land for the same person", stays.map(([, move]) => move), 3],
  ])("%s", async (_, moves, unread) => {
    for (const move of moves) {
      using box = new Mailbox();
      await box.open();
      await box.run("watchLiveLetterInBox", ["in"]);
      const light = { id: idOf(9), title: "new" };
      void box.run("applyLiveLetterInBox", { op: "enter", id: light.id, light }, { isOwn: true });
      await until(() => box.calls.some(({ key }) => key === "insight"), 5_000, 1);
      await move(box);
      clear(box);
      await box.answer();
      expect(shownOf(box).unread).toBe(unread);
    }
  });

  test("more rows that are asked for twice, as a row left meanwhile, are dropped as well", async () => {
    using box = new Mailbox();
    await box.open();
    await box.run("watchLiveLetterInBox", ["in"]);
    const reading = box.run("loadMoreOfLetterInBox");
    await Bun.sleep(0);
    void box.run("applyLiveLetterInBox", { op: "leave", id: idOf(1) });
    const [first] = box.calls.splice(0);
    first.answer();
    await until(() => box.calls.some(({ key }) => key === "list"), 5_000, 1);
    await signedInElsewhere(box);
    clear(box);
    await box.answer();
    await reading;
    expect(shownOf(box)).toEqual(cleared);
  });

  test.each([
    ["without a session", ""],
    ["with a token that names nobody", tokenOf("", { self: undefined, appName: "formeraccount" })],
  ])("a list asked for by nobody, %s, lands for whoever signs in meanwhile", async (_, visitor) => {
    using box = new Mailbox(visitor);
    const opening = box.run("initLetterInBox", "in", { limit: 2 });
    await Bun.sleep(0);
    box.page.jwt = tokenOf("ann");
    setAuth({});
    await box.answer();
    await opening;
    expect(box.titles()).toEqual(["nobody", "nobody"]);
  });

  test.each(leaves)(
    "a list that is being read again for the rows new ones pushed out holds nobody else's rows, as %s",
    async (when, move) => {
      using box = new Mailbox();
      const opening = box.run("initLetterInBox", "in", { limit: 1 });
      await box.answer();
      await opening;
      const more = box.run("loadMoreOfLetterInBox");
      await box.answer();
      await more;
      box.arrived = 1;
      const refreshing = box.run("refreshLetterInBox", { invalidate: true });
      for (const { answer } of box.calls.splice(0)) answer();
      await Bun.sleep(0);
      expect(box.calls.map(({ key, as }) => [key, as])).toEqual([["list", "ann"]]);
      await move(box);
      await box.answer();
      await refreshing;
      const titles = box.titles();
      expect(new Set(titles).size).toBe(1);
      if (isSignIn(when)) expect(titles).toEqual(["bob", "bob"]);
      expect(box.calls).toEqual([]);
    },
  );

  test("a list of the same person that is read again holds the rows new ones pushed out", async () => {
    using box = new Mailbox();
    const opening = box.run("initLetterInBox", "in", { limit: 1 });
    await box.answer();
    await opening;
    const more = box.run("loadMoreOfLetterInBox");
    await box.answer();
    await more;
    box.arrived = 1;
    const refreshing = box.run("refreshLetterInBox", { invalidate: true });
    await box.answer();
    await refreshing;
    expect(box.titles()).toEqual(["ann", "ann", "ann"]);
  });

  test("the first rows of a list that anybody may read land as the session ends by itself", async () => {
    using box = new Mailbox();
    const opening = box.run("initLetterInBox", "in", { limit: 2 });
    await Bun.sleep(0);
    box.page.jwt = "";
    resetAuth({ sessionEnded: true });
    await box.answer();
    await opening;
    expect(box.state()).toMatchObject({ letterListLoadingInBox: false });
    expect(box.titles()).toHaveLength(2);
  });

  test.each<[string, object, object]>([
    ["`memberId`, as their role changes", { memberId: "m1", role: "member" }, { memberId: "m1", role: "owner" }],
    ["`email`, as their name changes", { email: "a@b.c", name: "Ann" }, { email: "a@b.c", name: "Annie" }],
  ])("a list lands as the session is renewed for a person whom the token names by %s", async (_, before, after) => {
    const claimsOf = (claims: object) => ({ self: undefined, ...claims });
    using box = new Mailbox(tokenOf("", claimsOf(before)));
    const opening = box.run("initLetterInBox", "in", { limit: 2 });
    await Bun.sleep(0);
    box.page.jwt = tokenOf("", claimsOf(after));
    setAuth({});
    await box.answer();
    await opening;
    expect(box.titles()).toHaveLength(2);
  });

  test.each<[string, object]>([
    ["`self`", { self: { id: "ann" } }],
    ["`memberId`", { self: undefined, memberId: "m1" }],
  ])("a list lands as another tab finds the session ended of a person named by %s", async (_, claims) => {
    using box = new Mailbox(tokenOf("", claims));
    box.page.jwt = "";
    resetAuth();
    await Bun.sleep(0);
    box.page.jwt = tokenOf("", claims);
    setAuth({});
    await Bun.sleep(0);
    const opening = box.run("initLetterInBox", "in", { limit: 2 });
    await Bun.sleep(0);
    box.page.renewInAnotherTab("");
    await until(() => box.moves > 0, 5_000, 1);
    await box.answer();
    await opening;
    expect(box.titles()).toHaveLength(2);
  });

  test("a list lands for a visitor with a token of their own who signs in meanwhile", async () => {
    using box = new Mailbox(tokenOf("", { self: undefined, sub: "visitor-1" }));
    const opening = box.run("initLetterInBox", "in", { limit: 2 });
    await Bun.sleep(0);
    box.page.jwt = tokenOf("", { self: undefined, sub: "ann" });
    setAuth({});
    await box.answer();
    await opening;
    expect(box.titles()).toHaveLength(2);
  });

  test.each([
    ["ends with no rows and no error where they may not see it", 403, false],
    ["ends with no rows and no error where their session is over already", 401, false],
    ["fails where the server could not answer", 503, true],
  ] as const)("a list asked for again for the next person %s", async (_, statusCode, isFailure) => {
    using box = new Mailbox();
    const opening = box.run("initLetterInBox", "in", { limit: 2 }).then(
      () => false,
      () => true,
    );
    await Bun.sleep(0);
    await signedInElsewhere(box);
    for (const { answer } of box.calls.splice(0)) answer();
    await until(() => box.calls.length > 0, 5_000, 1);
    expect(box.calls.map(({ as }) => as)).toEqual(["bob", "bob"]);
    for (const { refuse } of box.calls.splice(0)) refuse(statusCode);
    expect(await opening).toBe(isFailure);
    expect(box.state()).toMatchObject({ letterListLoadingInBox: false, isRefreshingOfLetterInBox: false });
    expect(shownOf(box)).toEqual(cleared);
  });

  test("a list on screen holds none of the former one's rows once the next person may not see it", async () => {
    using box = new Mailbox();
    await box.open();
    const reading = box.run("refreshLetterInBox", { invalidate: true });
    await Bun.sleep(0);
    await signedInElsewhere(box);
    for (const { answer } of box.calls.splice(0)) answer();
    await until(() => box.calls.length > 0, 5_000, 1);
    for (const { refuse } of box.calls.splice(0)) refuse(403);
    await reading;
    expect(box.titles()).toEqual([]);
  });

  const lists: [string, (box: Mailbox) => Promise<void>][] = [
    ["read again", (box) => box.run("refreshLetterInBox", { invalidate: true })],
    ["turned to another page", (box) => box.run("setPageOfLetterInBox", 3)],
    ["asked for under another argument", (box) => box.run("setQueryArgsOfLetterInBox", "sent")],
  ];
  const listOf = (box: Mailbox) => {
    const held = box.state<Record<string, { length: number }>>();
    const { letterInsightInBox: insight } = box.state<{ letterInsightInBox: { count: number } }>();
    const state = box.state<Record<string, number | boolean>>();
    return {
      rows: [held.letterListInBox, held.letterInitListInBox, held.letterSelectionInBox].map(({ length }) => length),
      count: insight.count,
      page: state.pageOfLetterInBox,
      lastPage: state.lastPageOfLetterInBox,
      hasMore: state.hasMoreOfLetterInBox,
      isCumulative: state.isCumulativeOfLetterInBox,
      isLoading: state.letterListLoadingInBox,
    };
  };
  const paging = { page: 1, lastPage: 1, hasMore: false, isCumulative: false };
  const none = { rows: [0, 0, 0], count: 0, ...paging, isLoading: false };
  /** Whether what `read` asks for on a list of ann's fails, refused with `statusCode` once `move` is through. */
  const refusedAfter = async (box: Mailbox, read: (box: Mailbox) => Promise<void>, statusCode: number, move?: Move) => {
    await box.open();
    for (const [action, ...args] of [["setPageOfLetterInBox", 2], ["loadMoreOfLetterInBox"]] as const) {
      const loading = box.run(action, ...args);
      await box.answer();
      await loading;
    }
    void box.run("selectLetterInBox", new LetterLight({ id: idOf(3), title: "ann" }));
    const reading = read(box).then(
      () => false,
      () => true,
    );
    await until(() => box.calls.length > 0, 5_000, 1);
    if (move) {
      await signedInElsewhere(box);
      for (const { answer } of box.calls.splice(0)) answer();
      await until(() => box.calls.length > 0, 5_000, 1);
      await move(box);
    }
    for (const { refuse } of box.calls.splice(0)) refuse(statusCode);
    return await reading;
  };

  test.each(lists)(
    "a list on screen, %s, is as one of no rows once it is refused to the next person",
    async (_, read) => {
      for (const [statusCode, isFailure] of [
        [403, false],
        [401, false],
        [503, true],
      ] as const) {
        using box = new Mailbox();
        expect([await refusedAfter(box, read, statusCode, () => undefined), listOf(box)]).toEqual([isFailure, none]);
        const opening = box.run("initLetterInBox", "in", { limit: 2 });
        await box.answer();
        await opening;
        expect(box.titles()).toEqual(["bob", "bob"]);
      }
    },
  );

  test.each(lists)(
    "a list on screen, %s, stays as it is where it is refused to whoever asked for it",
    async (_, read) => {
      using box = new Mailbox();
      expect(await refusedAfter(box, read, 403)).toBe(true);
      expect(box.titles()).toEqual(["ann", "ann", "ann", "ann"]);
      expect(listOf(box)).toMatchObject({ rows: [4, 2, 1], count: 40, page: 2, lastPage: 20, isLoading: false });
    },
  );

  test("the next person keeps the page that was read for them once the read after it fails", async () => {
    using box = new Mailbox();
    await box.open();
    const turning = box.run("setPageOfLetterInBox", 3).catch(() => undefined);
    await Bun.sleep(0);
    await signedInElsewhere(box);
    for (const { answer } of box.calls.splice(0)) answer();
    await until(() => box.calls.length > 0, 5_000, 1);
    await Bun.sleep(2);
    box.set({ letterStaleAtInBox: new Date() });
    for (const { answer } of box.calls.splice(0)) answer();
    await until(() => box.calls.length > 0, 5_000, 1);
    expect(box.titles()).toEqual(["bob", "bob"]);
    for (const { refuse } of box.calls.splice(0)) refuse(503);
    await turning;
    expect(box.titles()).toEqual(["bob", "bob"]);
  });

  test("a list holds none of the former one's rows once the next person's own read of it is refused", async () => {
    using box = new Mailbox();
    await box.open();
    const former = box.run("refreshLetterInBox", { invalidate: true });
    await Bun.sleep(0);
    await signedInElsewhere(box);
    const own = box.run("refreshLetterInBox", { invalidate: true }).catch(() => undefined);
    await Bun.sleep(0);
    for (const { as, answer, refuse } of box.calls.splice(0)) as === "ann" ? answer() : refuse(403);
    await Promise.all([former, own]);
    expect(box.titles()).toEqual([]);
  });

  test("rows of the former one that came with the page go as well once the next person may not see the list", async () => {
    using box = new Mailbox();
    await box.open();
    const seeded = new DataList([new LetterLight({ id: idOf(7), title: "ann" })]);
    box.set({ letterInitListInBox: seeded, letterListInBox: seeded });
    const former = box.run("refreshLetterInBox", { invalidate: true });
    await Bun.sleep(0);
    await signedInElsewhere(box);
    for (const { answer } of box.calls.splice(0)) answer();
    await until(() => box.calls.length > 0, 5_000, 1);
    for (const { refuse } of box.calls.splice(0)) refuse(403);
    await former;
    expect(box.titles()).toEqual([]);
  });

  test("what the former one selected goes with their rows, however the next one's come, and stays for the same person", async () => {
    const reads: ((box: Mailbox) => Promise<void>)[] = [
      (box) => box.run("refreshLetterInBox", { invalidate: true }),
      (box) => box.run("setPageOfLetterInBox", 2),
    ];
    const selected = (box: Mailbox) =>
      box.state<{ letterSelectionInBox: { length: number } }>().letterSelectionInBox.length;
    for (const read of reads)
      for (const isAskedBefore of [true, false])
        for (const [move, count] of [[signedInElsewhere, 0] as const, ...stays.map(([, move]) => [move, 1] as const)]) {
          using box = new Mailbox();
          await box.open();
          void box.run("selectLetterInBox", new LetterLight({ id: idOf(1), title: "ann" }));
          if (!isAskedBefore) await move(box);
          const reading = read(box);
          await until(() => box.calls.length > 0, 5_000, 1);
          if (isAskedBefore) await move(box);
          await box.answer();
          await reading;
          expect([box.titles()[0], selected(box)]).toEqual([count ? expect.any(String) : "bob", count]);
        }
  });

  test("rows that the page put on screen since are not emptied by what is refused to the next person", async () => {
    using box = new Mailbox();
    const seed: Move = () =>
      box.set({
        queryArgsOfLetterInBox: ["in"],
        letterListInBox: new DataList([new LetterLight({ id: idOf(7), title: "bob" })]),
      });
    expect(await refusedAfter(box, lists[0][1], 403, seed)).toBe(false);
    expect(box.titles()).toEqual(["bob"]);
  });

  test("a list is dropped as somebody signs out whom no usual claim names, their cookies gone with the answer", async () => {
    using box = new Mailbox(tokenOf("", { self: undefined, memberId: "m1" }));
    const opening = box.run("initLetterInBox", "in", { limit: 2 });
    await Bun.sleep(0);
    box.page.jwt = "";
    resetAuth();
    await box.answer();
    await opening;
    expect(shownOf(box)).toEqual(cleared);
  });

  test("a list that somebody asks for and may not see fails for them", async () => {
    using box = new Mailbox();
    const opening = box.run("initLetterInBox", "in", { limit: 2 }).then(
      () => false,
      () => true,
    );
    await Bun.sleep(0);
    for (const { refuse } of box.calls.splice(0)) refuse(403);
    expect(await opening).toBe(true);
  });

  test("what the next one asks for lands, also beside the former one's answer", async () => {
    using box = new Mailbox();
    await box.open();
    const former = box.run("refreshLetterInBox", { invalidate: true });
    await Bun.sleep(0);
    await signedInElsewhere(box);
    const next = box.run("refreshLetterInBox", { invalidate: true });
    await box.answer();
    await Promise.all([former, next]);
    expect(box.titles()).toEqual(["bob", "bob"]);
  });

  test.each(leaves.filter(([when]) => isSignIn(when)))(
    "what the next one types into a form left open is no draft of the one before, as %s",
    async (_, move) => {
      using box = new Mailbox();
      void box.run("newLetter", {}, { draftScope: "new:letter" });
      expect(box.type("of ann")).toEqual(["of ann"]);
      await move(box);
      expect(box.type("of bob")).toEqual(["of ann"]);
      const saving = box.run("createLetterInForm").catch(() => undefined);
      for (const { refuse } of box.calls.splice(0)) refuse();
      await saving;
      expect(box.drafts()).toEqual(["of ann"]);
    },
  );

  test.each(stays)("what is typed on is kept as %s", async (_, move) => {
    using box = new Mailbox();
    void box.run("newLetter", {}, { draftScope: "new:letter" });
    box.type("half");
    await move(box);
    expect(box.type("half a letter")).toEqual(["half a letter"]);
  });

  test("an action that signs somebody in goes on writing", async () => {
    using box = new Mailbox();
    await box.run("signIn", tokenOf("bob"), box.page);
    expect(box.state()).toMatchObject({ greeting: "signed in" });
  });
});
