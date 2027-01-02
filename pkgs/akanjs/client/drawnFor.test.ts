import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { signedInPeople } from "../common/signedInPeople";
import { setTestEnv } from "../store/store.fixture";
import { pass, useFakeClock } from "../test/fakeClock.fixture";

setTestEnv("drawnFor");
process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
const { resetEnvCache } = await import("../base/baseEnv");
const { CookiePage } = await import("./cookiePage.fixture");
const { registerClientRuntime } = await import("./clientRuntime");
const { lastSignedIn, noteSignedIn, shownFor } = await import("./pagePeople");
const { clearStoredAuthToken, followTabAccount, getCookie, getStoredAuthToken, initAuth, resetAuth, setAuth } =
  await import("./cookie");
//* A copy of the module is another tab: what it remembers is its own.
const otherTab = (await import(`${import.meta.dir}/cookie.ts?otherTab`)) as typeof import("./cookie");
await import("./tabAccount");

let issued = 0;
const sessionOf = (named: object) => {
  issued += 1;
  const app = { appName: "drawnFor", environment: "testing" };
  const claims = { ...app, jti: issued, exp: Date.now() / 1000 + 3_600, ...named };
  return `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;
};
const ann = { self: { id: "ann" }, selfSid: "one", sid: "one" };
const bob = { self: { id: "bob" }, selfSid: "three", sid: "three" };
const admin = { me: { id: "root" }, meSid: "two" };
const tellingKeys = ["akan:account:jwt:drawnFor", "akan:found:jwt:drawnFor"];

/** An origin whose tabs begin one after another over the same cookies and storage. */
class Origin {
  readonly page = new CookiePage(sessionOf(ann));
  readonly instance = { jwt: null as string | null };
  draws = 0;
  readonly heard: boolean[] = [];
  #unfollow = () => undefined as void;
  #held: string | null = signedInPeople(sessionOf(ann));
  /** The count of sign-outs that each person's last document was asked for with. */
  readonly #documents = new Map<string, number | undefined>();

  constructor() {
    resetEnvCache();
    const setJwt = (token: string | null) => {
      this.instance.jwt = token || null;
    };
    registerClientRuntime({ fetch: { instance: this.instance, setJwt } });
    window.addEventListener("akan:auth", ({ detail }) => this.heard.push(detail.fromTab));
  }
  /** The browser holds this session by now, `isUnread` where no script reads it, or none, and no tab is told. */
  redirect(named: object | null, { isUnread = false } = {}) {
    this.#held = named && signedInPeople(sessionOf(named));
    this.page.jwt = named && !isUnread ? sessionOf(named) : "";
  }
  /** Another tab, which begins as things stand, signs this one in. */
  async signIn(named: object) {
    await this.page.inAnotherTab(async () => {
      otherTab.initAuth();
      this.redirect(named);
      otherTab.setAuth({});
      await pass(1);
    });
  }
  async signOut(option?: { sessionEnded: true }) {
    await this.page.inAnotherTab(async () => {
      otherTab.initAuth();
      this.redirect(null);
      otherTab.resetAuth(option);
      await pass(1);
    });
  }
  /**
   * Starts the page that the server drew for `named`; how often it is drawn once more. Asked for now where the browser
   * holds their session, and else the last one that it keeps of theirs.
   */
  async load(named: object | null) {
    this.#unfollow();
    noteSignedIn(null);
    initAuth();
    this.heard.length = 0;
    this.draws = 0;
    const people = named && signedInPeople(sessionOf(named));
    if (people && people === this.#held)
      this.#documents.set(people, Number(getCookie("akan.sign-outs.drawnFor")) || undefined);
    globalThis.__AKAN_DRAWN_FOR__ = people || undefined;
    globalThis.__AKAN_SIGN_OUTS__ = people ? this.#documents.get(people) : undefined;
    await this.mount();
    return this.draws;
  }
  /** A page that finds nobody begins in another tab. */
  async leaveElsewhere() {
    await this.page.inAnotherTab(async () => {
      this.redirect(null);
      otherTab.initAuth();
      otherTab.followTabAccount(() => undefined)();
    });
  }
  async mount() {
    this.#unfollow();
    this.#unfollow = followTabAccount(() => {
      this.draws += 1;
    });
    await pass(5);
  }
  /** Starts a page of whoever is signed in; how often it tells the other tabs. */
  async tells(named: object | null) {
    this.redirect(named);
    using store = spyOn(localStorage, "setItem");
    expect(await this.load(named)).toBe(0);
    return store.mock.calls.filter(([key]) => tellingKeys.includes(key)).length;
  }
  /** Says that a page found somebody whom no tab was told of; how often this one is drawn once more. */
  async hearFound(named: object | null, tidings?: string) {
    this.redirect(named);
    this.draws = 0;
    this.page.hearAnotherTab("found", tidings);
    await pass(5);
    return this.draws;
  }
  [Symbol.dispose]() {
    this.#unfollow();
    this.page.leave();
  }
}

describe("a page and whom the server drew it for", () => {
  useFakeClock();
  beforeAll(() => {
    process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
    resetEnvCache();
  });
  afterAll(() => {
    delete process.env.AKAN_PUBLIC_RENDER_ENV;
    resetEnvCache();
  });

  test.each<[string, (origin: Origin) => unknown]>([
    ["somebody else signed in", (origin) => origin.signIn(bob)],
    ["an admin signed in in their place", (origin) => origin.signIn(admin)],
    ["a redirect signed somebody else in", (origin) => origin.redirect(bob)],
    ["the person signed out", (origin) => origin.signOut()],
  ])("is drawn once more, as another tab's move, where %s", async (_, move) => {
    using origin = new Origin();
    await origin.load(ann);
    await move(origin);
    expect(await origin.load(ann)).toBe(1);
    expect(origin.heard).toEqual([true]);
    await origin.mount();
    expect(origin.draws).toBe(1);
  });

  test.each<[string, object | null, (origin: Origin) => unknown]>([
    ["nobody moved it", ann, () => undefined],
    ["it was asked for after the move", bob, (origin) => origin.signIn(bob)],
    ["it was asked for after the sign-out", null, (origin) => origin.signOut()],
    ["the session was renewed", ann, (origin) => origin.signIn(ann)],
    ["the person signed in anew", ann, (origin) => origin.signIn({ ...ann, selfSid: "nine", sid: "nine" })],
    ["they have another nickname", ann, (origin) => origin.signIn({ ...ann, self: { id: "ann", nickname: "Annie" } })],
    ["an admin signed in beside them", ann, (origin) => origin.signIn({ ...ann, ...admin })],
    ["the admin beside them signed out", { ...ann, ...admin }, (origin) => origin.signIn(ann)],
    [
      "the admin's session was renewed last",
      { ...ann, ...admin },
      (origin) => origin.redirect({ ...ann, ...admin, sid: "two" }),
    ],
    ["the session ended by itself", ann, (origin) => origin.signOut({ sessionEnded: true })],
    ["the cookie lapsed", ann, (origin) => origin.redirect(null)],
    ["it was drawn for a visitor, as a cache may share it", null, (origin) => origin.signIn(bob)],
    ["the token does not say whom it names", { memberId: "1" }, (origin) => origin.signIn({ memberId: "2" })],
  ])("is left as it came where %s", async (_, named, move) => {
    using origin = new Origin();
    await origin.load(ann);
    await move(origin);
    expect(await origin.load(named)).toBe(0);
    expect(origin.heard).toEqual([]);
  });

  test.each<[string, object, object, number]>([
    [
      "is left as it is where the server renews the admin's session",
      { ...ann, ...admin },
      { ...ann, ...admin, sid: "two" },
      0,
    ],
    [
      "is left as it is where the token does not say whom it names",
      { memberId: "1", role: "a" },
      { memberId: "1", role: "b" },
      0,
    ],
    ["is drawn once more where the server names somebody else", { ...ann, ...admin }, { ...bob, ...admin }, 1],
    ["is drawn once more where no usual claim names the next one", { memberId: "1" }, { memberId: "2" }, 1],
    ["is drawn once more where no claim that is known does", { handle: "ann" }, { handle: "bob" }, 1],
    [
      "is drawn once more where the person went to another account of theirs",
      { sub: "ann", accountId: "home" },
      { sub: "ann", accountId: "work" },
      1,
    ],
  ])("whose session had ended %s with the next page", async (_, before, named, draws) => {
    using origin = new Origin();
    const ended = { ...before, exp: Date.now() / 1000 - 1 };
    origin.redirect(ended);
    origin.instance.jwt = origin.page.jwt;
    await origin.load(ended);
    origin.redirect(named);
    globalThis.__AKAN_PAGE_ANSWERED__?.();
    await pass(5);
    expect([origin.draws, origin.heard]).toEqual([draws, draws ? [true] : []]);
  });

  test("is left as it came where two copies of the cookie do not say who is signed in", async () => {
    using origin = new Origin();
    origin.page.isCopied = true;
    expect(await origin.load(bob)).toBe(0);
  });

  test("is left as it came where the page before it moved the account and went on at once", async () => {
    using origin = new Origin();
    await origin.load(ann);
    origin.redirect(bob);
    setAuth({});
    expect(await origin.load(bob)).toBe(0);
    origin.redirect(null);
    resetAuth();
    expect(await origin.load(null)).toBe(0);
  });

  test("is drawn once more each time Back brings a kept document of the one before, and no other", async () => {
    using origin = new Origin();
    await origin.signIn(bob);
    const backs = [await origin.load(ann), await origin.load(bob), await origin.load(ann), await origin.load(bob)];
    expect(backs).toEqual([1, 0, 1, 0]);
  });

  test("is drawn once more as Back shows it as it was, where it had signed somebody else in and was left at once", async () => {
    using origin = new Origin();
    await origin.load(ann);
    origin.redirect(bob);
    setAuth({});
    await pass(1);
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await pass(5);
    expect(origin.draws).toBe(1);
  });

  test.each<[string, object | null, (origin: Origin) => void, number]>([
    [
      "the person was signed in anew on it",
      ann,
      (origin) => {
        origin.redirect({ ...ann, sid: "nine" });
        setAuth({});
      },
      0,
    ],
    [
      "it named nobody as somebody signed in on it",
      null,
      (origin) => {
        origin.redirect(bob);
        setAuth({});
      },
      0,
    ],
    [
      "the server answered for it again after somebody else signed in on it",
      ann,
      (origin) => {
        origin.redirect(bob);
        setAuth({});
        globalThis.__AKAN_PAGE_ANSWERED__?.();
      },
      0,
    ],
    [
      "the person signed out on it",
      ann,
      (origin) => {
        origin.redirect(null);
        resetAuth();
      },
      1,
    ],
    [
      "the session ended on it",
      ann,
      (origin) => {
        origin.redirect(null);
        resetAuth({ sessionEnded: true });
      },
      0,
    ],
  ])("that Back shows as it was left, where %s, is drawn once more or not", async (_, named, leave, draws) => {
    using origin = new Origin();
    origin.redirect(named);
    await origin.load(named);
    leave(origin);
    await pass(1);
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await pass(5);
    expect(origin.draws).toBe(draws);
  });

  test("is left as it came where no script can read the session, also after a sign-out", async () => {
    using origin = new Origin();
    origin.redirect(ann, { isUnread: true });
    expect(await origin.load(ann)).toBe(0);
    resetAuth();
    await pass(5);
    expect([await origin.load(ann), await origin.load(ann)]).toEqual([0, 0]);
  });

  test.each([
    ["as it starts", false],
    ["once it follows the others", true],
  ])("is drawn once more by Back after a redirect to a page that signs out %s", async (_, isFollowing) => {
    using origin = new Origin();
    await origin.load(ann);
    origin.redirect(null);
    noteSignedIn(null);
    const landing = (await import(`${import.meta.dir}/cookie.ts?landing${isFollowing}`)) as typeof import("./cookie");
    landing.initAuth();
    const unfollow = isFollowing ? landing.followTabAccount(() => undefined) : () => undefined;
    landing.resetAuth();
    await pass(1);
    unfollow();
    expect(await origin.load(ann)).toBe(1);
  });

  test("is drawn once for a session whose cookie no page can read, after a sign-out of one that a page could", async () => {
    using origin = new Origin();
    await origin.load(ann);
    origin.redirect(null);
    resetAuth();
    await pass(1);
    origin.redirect(bob, { isUnread: true });
    expect([await origin.load(bob), await origin.load(bob)]).toEqual([0, 0]);
  });

  test("is left as it came for the person who signs in again where no script can read it", async () => {
    using origin = new Origin();
    await origin.signIn(bob);
    await origin.load(bob);
    await origin.signIn(ann);
    await origin.load(ann);
    await origin.signOut();
    expect(await origin.load(ann)).toBe(1);
    origin.redirect(ann, { isUnread: true });
    expect([await origin.load(ann), await origin.load(ann), await origin.load(bob)]).toEqual([0, 0, 1]);
    await origin.signIn(ann);
    expect(await origin.load(ann)).toBe(0);
    await origin.signOut();
    expect(await origin.load(ann)).toBe(1);
  });

  test.each<[string, (origin: Origin) => Promise<void>]>([
    [
      "asked for before the sign-out",
      async (origin) => {
        await origin.signOut();
        globalThis.__AKAN_PAGE_ANSWERED__?.();
      },
    ],
    [
      "that comes as the person is signed in where scripts read it",
      async (origin) => {
        await origin.signOut();
        await origin.load(null);
        await origin.signIn(ann);
        globalThis.__AKAN_PAGE_ANSWERED__?.();
        await origin.signOut();
      },
    ],
    [
      "for nobody",
      async (origin) => {
        await origin.signOut();
        await origin.load(null);
        globalThis.__AKAN_PAGE_ANSWERED__?.();
      },
    ],
  ])("is drawn once more by Back whatever page the server answered with, one %s", async (_, move) => {
    using origin = new Origin();
    await origin.load(ann);
    await move(origin);
    expect([await origin.load(ann), await origin.load(ann)]).toEqual([1, 1]);
  });

  test.each<[string, object | null, object | null, object | null]>([
    ["who asked for it, where somebody else is signed in as it comes", ann, bob, ann],
    ["who asked for it, where they signed in anew meanwhile", ann, { ...ann, sid: "nine" }, ann],
    ["whom the server renewed, where the session had lapsed", null, ann, ann],
    ["nobody, where the server ended the session", ann, null, null],
  ])("is of %s", async (_, asker, answered, reader) => {
    using origin = new Origin();
    await origin.load(ann);
    origin.redirect(asker);
    const asked = globalThis.__AKAN_PAGE_ASKED__?.();
    origin.redirect(answered);
    globalThis.__AKAN_PAGE_ANSWERED__?.(asked);
    expect(shownFor()).toBe(reader ? signedInPeople(sessionOf(reader)) : "");
  });

  test("is of who asked for it, where they signed out meanwhile", async () => {
    using origin = new Origin();
    await origin.load(ann);
    const asked = globalThis.__AKAN_PAGE_ASKED__?.();
    await origin.signOut();
    globalThis.__AKAN_PAGE_ANSWERED__?.(asked);
    expect(shownFor()).toBe(signedInPeople(sessionOf(ann)));
  });

  test.each<[string, (origin: Origin) => unknown, boolean]>([
    ["somebody else is signed in on it", () => setAuth({ jwt: sessionOf(bob) }), true],
    [
      "the person is signed out on it",
      (origin) => {
        origin.redirect(null);
        resetAuth();
      },
      true,
    ],
    ["the person has another session", () => setAuth({ jwt: sessionOf({ ...ann, sid: "nine" }) }), false],
    ["the person has another role", () => setAuth({ jwt: sessionOf({ ...ann, roles: ["admin"] }) }), false],
    ["an admin is signed in beside them", () => setAuth({ jwt: sessionOf({ ...ann, ...admin }) }), false],
    [
      "their session ended by itself",
      (origin) => {
        origin.redirect(null);
        resetAuth({ sessionEnded: true });
      },
      false,
    ],
    ["the answer itself signs somebody else in", (origin) => origin.redirect(bob), false],
  ])("is known for that of a former person once %s", async (_, change, isFormers) => {
    using origin = new Origin();
    await origin.load(ann);
    const asked = globalThis.__AKAN_PAGE_ASKED__?.();
    change(origin);
    expect(asked?.isFormers()).toBe(isFormers);
  });

  test("asked for with nobody signed in is nobody's before", async () => {
    using origin = new Origin();
    await origin.load(null);
    const asked = globalThis.__AKAN_PAGE_ASKED__?.();
    setAuth({ jwt: sessionOf(ann) });
    expect(asked?.isFormers()).toBe(false);
  });

  test("is drawn once more by Back where the page that signs out is the first to read the session", async () => {
    using origin = new Origin();
    origin.redirect(null);
    await origin.load(null);
    origin.redirect(ann);
    otherTab.noteSignOut();
    origin.redirect(null);
    otherTab.resetAuth();
    await pass(1);
    expect(await origin.load(ann)).toBe(1);
    origin.redirect(bob, { isUnread: true });
    expect(await origin.load(bob)).toBe(0);
  });

  test("leaves nothing of a person beside their session but in the tab, and there nothing once they are signed out", async () => {
    using origin = new Origin();
    const keptBeside = (storage: Storage) =>
      Array.from({ length: storage.length }, (_, at) => storage.key(at) ?? "").map((key) => storage.getItem(key));
    const [annMark, bobMark] = [ann, bob].map((named) => signedInPeople(sessionOf(named)));
    await origin.load(ann);
    expect([keptBeside(localStorage), keptBeside(sessionStorage)]).toEqual([[], [annMark]]);
    origin.redirect(bob);
    setAuth({});
    await pass(1);
    expect([keptBeside(localStorage), keptBeside(sessionStorage)]).toEqual([[], [bobMark]]);
    origin.page.isCopied = true;
    origin.page.hearAnotherTab();
    await pass(1);
    expect(keptBeside(sessionStorage)).toEqual([]);
    origin.page.isCopied = false;
    origin.redirect(null);
    resetAuth();
    await pass(1);
    expect([keptBeside(localStorage), keptBeside(sessionStorage)]).toEqual([["1", "1"], [""]]);
    expect(document.cookie.split("; ").filter((pair) => !pair.endsWith("="))).toEqual(["akan.sign-outs.drawnFor=1"]);
  });

  test("is left as Back shows it where the person signed in again, the server answered, and the session ended", async () => {
    using origin = new Origin();
    await origin.load(ann);
    for (const move of [() => origin.signOut(), () => origin.signIn(ann)]) {
      await move();
      origin.page.hearAnotherTab();
      await pass(5);
    }
    globalThis.__AKAN_PAGE_ANSWERED__?.();
    origin.draws = 0;
    await origin.signOut({ sessionEnded: true });
    origin.page.hearAnotherTab();
    await pass(5);
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await pass(5);
    expect(origin.draws).toBe(1);
  });

  test("is drawn once more by Back where the app clears its storage as the person signs out", async () => {
    using origin = new Origin();
    await origin.load(ann);
    origin.redirect(null);
    localStorage.clear();
    resetAuth();
    await pass(1);
    expect(await origin.load(ann)).toBe(1);
  });

  test("asked for between resetAuth and the server's sign-out is left as it came, and one from before that is not", async () => {
    using origin = new Origin();
    await origin.load(ann);
    origin.redirect(null);
    resetAuth();
    await pass(1);
    expect(await origin.load(ann)).toBe(1);
    origin.redirect(ann, { isUnread: true });
    expect(await origin.load(ann)).toBe(0);
  });

  test("compares also where storage is refused", async () => {
    using origin = new Origin();
    Object.defineProperty(window, "localStorage", {
      get: () => {
        throw new DOMException("denied", "SecurityError");
      },
    });
    expect([await origin.load(ann), await origin.load(bob)]).toEqual([0, 1]);
  });

  test.each<[string, object | null, number]>([
    ["is drawn once more", bob, 1],
    ["is left as it came", { ...ann, sid: "nine" }, 0],
  ])("that was fetched and begun ahead %s as it is shown", async (_, named, draws) => {
    using origin = new Origin();
    Object.defineProperty(document, "prerendering", { value: true, configurable: true });
    await origin.load(ann);
    await origin.signIn(named ?? {});
    expect(origin.draws).toBe(0);
    document.dispatchEvent(new Event("prerenderingchange"));
    await pass(5);
    expect(origin.draws).toBe(draws);
  });

  describe("that starts after a redirect", () => {
    test.each<[string, object | null, object]>([
      ["signed somebody else in", ann, bob],
      ["signed somebody in where nobody was", null, ann],
      ["signed an admin in in the user's place", ann, admin],
    ])("tells the other tabs, once, that it %s", async (_, before, after) => {
      using origin = new Origin();
      await origin.tells(before);
      expect([await origin.tells(after), await origin.tells(after)]).toEqual([1, 0]);
    });

    test.each<[string, object | null]>([
      ["renewed the session", ann],
      ["renewed it with another nickname", { ...ann, self: { id: "ann", nickname: "Annie" } }],
      ["signed the same person in once more", { ...ann, selfSid: "nine", sid: "nine" }],
    ])("tells nobody that it %s", async (_, after) => {
      using origin = new Origin();
      await origin.tells(ann);
      expect(await origin.tells(after)).toBe(0);
      expect(await origin.tells(ann)).toBe(0);
    });

    test("tells the others, once, that it left nobody signed in, and whom the next one signs in", async () => {
      using origin = new Origin();
      await origin.tells(ann);
      expect([await origin.tells(null), await origin.tells(null), await origin.tells(ann)]).toEqual([1, 0, 1]);
    });

    test.each<[string, (origin: Origin) => Promise<void>]>([
      ["a redirect had signed them out", (origin) => origin.leaveElsewhere()],
      ["they had signed out on a page", (origin) => origin.signOut()],
    ])(
      "tells the others, once, of the same person where %s in another tab while this one was away",
      async (_, leave) => {
        using origin = new Origin();
        await origin.tells(ann);
        await leave(origin);
        expect([await origin.tells(ann), await origin.tells(ann)]).toEqual([1, 0]);
      },
    );

    test("has a tab that follows its sign-in follow the sign-out after it, and no other tab", async () => {
      using origin = new Origin();
      origin.redirect(null);
      await origin.load(null);
      const found = [bob, null, null, ann, bob, { ...bob, sid: "nine" }, null];
      const draws: number[] = [];
      for (const named of found) draws.push(await origin.hearFound(named));
      expect(draws).toEqual([1, 1, 0, 1, 1, 0, 1]);
      await origin.signIn(bob);
      expect([await origin.load(ann), await origin.hearFound(null)]).toEqual([1, 1]);
    });

    test("tells the others with a word of doubt where it is its tab's first, which only a tab of somebody heeds", async () => {
      using origin = new Origin();
      using store = spyOn(localStorage, "setItem");
      await origin.load(ann);
      const [, tidings] = store.mock.calls.find(([key]) => key === "akan:found:jwt:drawnFor") ?? [];
      expect(tidings).toBe("unsure");
      expect([await origin.hearFound({ ...ann, sid: "nine" }, tidings), await origin.hearFound(bob, tidings)]).toEqual([
        0, 1,
      ]);
      origin.redirect(null);
      await origin.load(null);
      expect([await origin.hearFound(ann, tidings), await origin.hearFound(ann)]).toEqual([0, 1]);
      await origin.signOut();
      origin.page.hearAnotherTab();
      await pass(5);
      expect(await origin.hearFound(bob, tidings)).toBe(1);
    });

    test("tells the others for certain where it is its tab's first and another one shows nobody", async () => {
      using origin = new Origin();
      await origin.leaveElsewhere();
      origin.redirect(ann);
      using store = spyOn(localStorage, "setItem");
      await origin.load(ann);
      expect(store.mock.calls).toEqual([["akan:found:jwt:drawnFor", "1"]]);
    });

    test("begins, and follows the others, where the browser's storage throws as it is read", async () => {
      using origin = new Origin();
      using _damaged = spyOn(localStorage, "getItem").mockImplementation(() => {
        throw new Error("the store is damaged");
      });
      expect(await origin.load(ann)).toBe(0);
      expect(await origin.hearFound(bob)).toBe(1);
    });

    test("tells nobody where it is its tab's first and nobody is signed in", async () => {
      using origin = new Origin();
      expect(await origin.tells(null)).toBe(0);
    });

    test("leaves a page as it is that Back shows and that signed the person in itself, where nobody is any more", async () => {
      using origin = new Origin();
      await origin.load(ann);
      origin.redirect(bob);
      setAuth({});
      window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
      await pass(5);
      expect([origin.draws, await origin.hearFound(null)]).toEqual([1, 0]);
    });

    test("leaves a tab as it is that another one told of the person, where nobody is signed in any more", async () => {
      using origin = new Origin();
      origin.redirect(null);
      await origin.load(null);
      expect(await origin.hearFound(ann)).toBe(1);
      for (const named of [bob, ann]) {
        await origin.signIn(named);
        origin.page.hearAnotherTab();
        await pass(5);
      }
      expect([origin.draws, await origin.hearFound(null)]).toEqual([3, 0]);
    });

    test("still knows a sign-out that a tab of the same person takes for a session that ended", async () => {
      using origin = new Origin();
      await origin.load(ann);
      await origin.signOut();
      noteSignedIn(signedInPeople(sessionOf(ann)));
      otherTab.resetAuth({ sessionEnded: true });
      await pass(1);
      expect(await origin.load(ann)).toBe(1);
    });

    test("tells nobody what the other tabs were told of already", async () => {
      using origin = new Origin();
      await origin.tells(ann);
      await origin.signIn(bob);
      origin.page.hearAnotherTab();
      await pass(5);
      expect(await origin.tells(bob)).toBe(0);
    });

    test("tells nobody of what it cannot read from two copies of the cookie", async () => {
      using origin = new Origin();
      await origin.tells(ann);
      origin.page.isCopied = true;
      expect(await origin.tells(bob)).toBe(0);
    });

    test("tells nobody where no server drew it, nor of whom it signs in itself", async () => {
      using origin = new Origin();
      await origin.tells(ann);
      process.env.AKAN_PUBLIC_RENDER_ENV = "csr";
      resetEnvCache();
      origin.instance.jwt = sessionOf(bob);
      expect(await origin.tells(null)).toBe(0);
      //* The first read loads what storing a token needs, which takes longer than this clock knows.
      await getStoredAuthToken();
      setAuth({ jwt: sessionOf(bob) });
      await pass(5);
      expect(await getStoredAuthToken()).toBe(origin.instance.jwt as string);
      expect(sessionStorage.getItem("akan:acts-for:jwt:drawnFor")).toBe(signedInPeople(sessionOf(ann)));
      process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
      resetEnvCache();
      origin.instance.jwt = null;
      expect(await origin.tells(ann)).toBe(0);
    });

    test("does not take the sign-out of server-drawn tabs for its own where no server drew it", async () => {
      using origin = new Origin();
      await origin.load(ann);
      const drawBy = (env: "csr" | "ssr") => {
        process.env.AKAN_PUBLIC_RENDER_ENV = env;
        resetEnvCache();
      };
      drawBy("csr");
      origin.instance.jwt = sessionOf(ann);
      await origin.load(null);
      drawBy("ssr");
      await origin.signOut();
      //* The tabs of this file share what a page remembers of who was signed in last.
      noteSignedIn(signedInPeople(sessionOf(ann)));
      drawBy("csr");
      await clearStoredAuthToken();
      origin.page.hearAnotherTab();
      await getStoredAuthToken();
      await pass(5);
      expect([origin.draws, lastSignedIn()]).toEqual([1, signedInPeople(sessionOf(ann))]);
      drawBy("ssr");
    });

    test("keeps nothing of whom it signs out where no server drew it", async () => {
      using origin = new Origin();
      origin.redirect(null);
      process.env.AKAN_PUBLIC_RENDER_ENV = "csr";
      resetEnvCache();
      origin.instance.jwt = sessionOf(ann);
      await origin.load(null);
      resetAuth();
      await getStoredAuthToken();
      await pass(5);
      expect(lastSignedIn()).toBe("");
      expect([sessionStorage.length, getCookie("akan.sign-outs.drawnFor")]).toEqual([0, undefined]);
      process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
      resetEnvCache();
    });

    test.each<[string, object | null, object | null, number]>([
      ["is drawn once more where somebody else is signed in", ann, bob, 1],
      ["is drawn once more where nobody was", null, ann, 1],
      ["is left as it is where the same person is signed in anew", ann, { ...ann, selfSid: "nine", sid: "nine" }, 0],
      ["is left as it is where an admin is signed in beside them", ann, { ...ann, ...admin }, 0],
      [
        "is left as it is where the admin's session was renewed last",
        { ...ann, ...admin },
        { ...ann, ...admin, sid: "two" },
        0,
      ],
      ["is left as it is where nobody is, as a session may have ended by itself", ann, null, 0],
      ["is left as it is where the token does not say whom it names", { memberId: "1" }, { memberId: "2" }, 0],
    ])("and a tab that is told by it %s", async (_, before, after, draws) => {
      using origin = new Origin();
      origin.redirect(before);
      await origin.load(before);
      expect([await origin.hearFound(after), await origin.hearFound(after)]).toEqual([draws, 0]);
    });
  });
});
