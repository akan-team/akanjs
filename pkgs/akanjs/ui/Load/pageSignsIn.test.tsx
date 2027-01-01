import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, spyOn, test } from "bun:test";
import { Logger } from "akanjs/common";
import { act, type ReactNode } from "react";
import { FetchClient } from "../../fetch/client/fetchClient";
import { endOfTask } from "../../fetch/client/pageWrite";
import { argOf } from "../../fetch/client/sentRequests.fixture";
import type { Screen } from "../../webkit/csrFrame.fixture";
import { jwtOf, type StackedUnits, stackedUnits } from "./stackedUnits.fixture";

let { screenOf, open, elapse, close, session, setAuth, resetAuth } = {} as StackedUnits;
let Load: typeof import("./index").Load;
let router: typeof import("akanjs/client").router;
let CsrLinkOpening: typeof import("../../webkit/CsrLinkOpening").CsrLinkOpening;
/** Every write that the server got, with what it was asked. */
let sent: string[] = [];
/** Whom each read was sent for. */
let asked: string[] = [];

const tokenOf = (sub: string, claims = {}) => jwtOf(sub, { self: { id: sub, nickname: sub, ...claims } });
const whoNow = () => (session.jwt ? (JSON.parse(atob(session.jwt.split(".")[1])) as { sub: string }).sub : "visitor");
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const answers: { [write: string]: (told: string) => string | null } = {
  //? A code names whom it signs in, and works once.
  signInWith: (told) => (sent.filter((one) => one === `signInWith ${told}`).length > 1 ? null : tokenOf(told)),
  addGuest: () => tokenOf(`guest${sent.filter((one) => one.startsWith("addGuest")).length}`),
  signOut: () => (whoNow() === "visitor" ? null : "bye"),
  countVisit: () => "counted",
};
const answerOf = async (url: string | URL | Request, { body }: RequestInit = {}) => {
  const write = new URL(String(url)).pathname.split("/").at(-1) ?? "";
  const told = typeof body === "string" ? String(Object.values(JSON.parse(body) as object)[0] ?? "") : "";
  sent.push(`${write} ${told}`.trim());
  const answer = answers[write](told);
  await wait(100);
  return answer === null
    ? Response.json({ error: "base.error.forbidden" }, { status: 403 })
    : Response.json(answer, { status: 201 });
};
const write = { type: "mutation", returns: { refName: "String" } } as const;
const client = new FetchClient("http://localhost/api", {}, {
  pageSign: {
    endpoint: {
      signInWith: { ...write, args: [argOf("body", "code")] },
      addGuest: { ...write, args: [] },
      signOut: { ...write, args: [] },
      countVisit: { ...write, args: [] },
    },
  },
} as never).handler as { [write: string]: (...told: unknown[]) => Promise<string> };
const option = { duringRender: true };
const signInWith = async (code: string) => setAuth({ jwt: await client.signInWith(code, option) });
const addGuest = async () => setAuth({ jwt: await client.addGuest(option) });
const signOut = async () => {
  await client.signOut(option);
  resetAuth();
};

const ownFetch = globalThis.fetch;
beforeAll(async () => {
  ({ screenOf, open, elapse, close, session, setAuth, resetAuth } = await stackedUnits());
  ({ Load } = await import("./index"));
  ({ router } = await import("akanjs/client"));
  ({ CsrLinkOpening } = await import("../../webkit/CsrLinkOpening"));
  globalThis.fetch = answerOf as typeof fetch;
});
beforeEach(() => {
  [sent, asked] = [[], []];
});
afterEach(async () => await close());
afterAll(() => {
  globalThis.fetch = ownFetch;
  jest.useRealTimers();
});

const countOf = async (ms = 200) => {
  const who = whoNow();
  asked.push(who);
  await wait(ms);
  return `${who}'s count`;
};
const Main = ({ children }: { children: ReactNode }) => <main data-page="front">{children}</main>;
const Count = ({ of }: { of: Promise<string> }) => (
  <Load.Stream of={of as unknown as string} fallback={<b>reading</b>}>
    {(count) => <p>{count}</p>}
  </Load.Stream>
);
const drawCount = async () => <Main>{<Count of={countOf()} />}</Main>;
const pageOf = (draw: Screen["draw"], more: Partial<Screen> = {}): Screen => ({
  segment: "front",
  draw,
  config: { transition: "stack" },
  ...more,
});
type App = ReturnType<StackedUnits["open"]>;
/** Opens `page` as `who`, the way there and what it shows by the end of `ms`. */
const openAs = (who: string | null, ...pages: Screen[]) => {
  resetAuth();
  if (who) setAuth({ jwt: tokenOf(who) });
  return open("/start", [screenOf("start", []), ...pages]);
};
const shownBy = async (app: App, ms = 3000) => {
  const shown: string[] = [];
  for (let waited = 0; waited < ms; waited += 10) {
    await elapse(10);
    const now = app.on("front").join();
    if (now !== shown.at(-1)) shown.push(now);
  }
  return shown;
};

type Act = () => Promise<unknown>;
const places: [string, (run: Act) => Screen][] = [
  [
    "in its render",
    (run) =>
      pageOf(async () => {
        await run();
        return await drawCount();
      }),
  ],
  ["in its layout", (run) => pageOf(drawCount, { layout: async () => void (await run()) })],
  ["in its guard", (run) => pageOf(drawCount, { guard: async () => void (await run()) })],
];
const forms: [string, (move: Act) => Act][] = [
  ["is drawn at once then", (move) => move],
  ["reads on then", (move) => async () => [await move(), await countOf(150)]],
  [
    "reads on as somebody else and waits a while",
    (move) => async () => [await countOf(50), await move(), await wait(900)],
  ],
];

describe.each(places)("a page that moves the account %s", (_, pageThat) => {
  describe.each(forms)("and %s", (_, formOf) => {
    test.each<[string, string | null, Act, string[], string]>([
      ["signs in with a code over somebody else", "mina", () => signInWith("joon"), ["signInWith joon"], "joon"],
      ["signs in whoever is signed in", "mina", () => signInWith("mina"), ["signInWith mina"], "mina"],
      ["signs out", "mina", signOut, ["signOut"], "visitor"],
    ])("%s by one write", async (_, before, move, writes, who) => {
      const app = openAs(before, pageThat(formOf(move)));
      await elapse(1000);
      await app.push("/front");
      const shown = await shownBy(app);

      expect(sent).toEqual(writes);
      expect(shown.at(-1)).toBe(`${who}'s count`);
      if (before !== who) expect(shown.join()).not.toContain("mina's");
    });

    test("signs in with a code where nobody was by one write", async () => {
      const app = openAs(null, pageThat(formOf(() => signInWith("joon"))));
      await elapse(1000);
      await app.push("/front");
      expect((await shownBy(app)).at(-1)).toMatch(/count$/);
      expect([whoNow(), sent]).toEqual(["joon", ["signInWith joon"]]);
    });

    test("has a guest of its own each time it is opened", async () => {
      const app = openAs("mina", pageThat(formOf(addGuest)));
      await elapse(1000);
      for (let opened = 0; opened < 3; opened++) {
        const before = sent.length;
        await app.push("/front");
        const shown = await shownBy(app);
        expect([shown.at(-1), sent.length]).toEqual([`guest${before + 1}'s count`, before + 1]);
        await app.back();
        await elapse(1500);
      }
    });
  });
});

test("two such pages in a row each make their own write", async () => {
  const next = (code: string, segment: string): Screen =>
    pageOf(
      async () => {
        await signInWith(code);
        const count = await countOf();
        return <main data-page={segment}>{<p>{count}</p>}</main>;
      },
      { segment },
    );
  const app = openAs("mina", next("joon", "front"), next("kim", "second"));
  await elapse(1000);
  await app.push("/front");
  expect((await shownBy(app)).at(-1)).toBe("joon's count");
  expect(sent).toEqual(["signInWith joon"]);
  await app.push("/second");
  await elapse(1000);
  expect(app.on("second")).toEqual(["kim's count"]);
  expect(sent.filter((one) => one === "signInWith kim")).toHaveLength(1);
});

test("a write that signs nobody in is sent each time the page asks for it", async () => {
  const app = openAs(
    "mina",
    pageOf(async () => {
      await client.countVisit(option);
      await signInWith("joon");
      await client.countVisit(option);
      return <Main>{<p>{await countOf()}</p>}</Main>;
    }),
  );
  await elapse(1000);
  await app.push("/front");
  expect((await shownBy(app)).at(-1)).toBe("joon's count");
  expect(sent).toEqual(["countVisit", "signInWith joon", "countVisit", "countVisit", "countVisit"]);
});

test("a page that asks for two guests, one after the other, gets two", async () => {
  const app = openAs(
    null,
    pageOf(async () => {
      await addGuest();
      await addGuest();
      return <Main>{<p>{await countOf()}</p>}</Main>;
    }),
  );
  await elapse(1000);
  await app.push("/front");
  await elapse(250);
  expect([whoNow(), sent]).toEqual(["guest2", ["addGuest", "addGuest"]]);
});

test("a press that signs in with the same words later is sent again", async () => {
  const app = openAs(
    "mina",
    pageOf(async () => <Main>{<p>{await countOf(500)}</p>}</Main>),
  );
  await elapse(1000);
  await app.push("/front");
  await act(async () => void addGuest());
  expect((await shownBy(app)).at(-1)).toBe("guest1's count");
  await act(async () => void addGuest());
  await elapse(500);
  expect([whoNow(), sent]).toEqual(["guest2", ["addGuest", "addGuest"]]);
});

test("a press is sent as well where the page, asked for again, made no more use of the answer it had", async () => {
  const invites = pageOf(async () => {
    if (whoNow() === "mina") {
      await addGuest();
      await countOf(150);
    }
    return <Main>{<p>{await countOf()}</p>}</Main>;
  });
  const app = openAs("mina", invites);
  await elapse(1000);
  await app.push("/front");
  expect((await shownBy(app)).at(-1)).toBe("guest1's count");
  await act(async () => void addGuest());
  await elapse(500);
  expect([whoNow(), sent]).toEqual(["guest2", ["addGuest", "addGuest"]]);
});

test("a page that is ready and held back for a link is not drawn as the press that lets go of it signs them out", async () => {
  const app = openAs(
    "mina",
    pageOf(async () => <Main>{<p>{await countOf(2000)}</p>}</Main>),
  );
  await elapse(1000);
  await app.push("/front");
  await elapse(1500);
  const front = (app.seen.latest as unknown as { location: Location }).location as never;
  CsrLinkOpening.begin(front, { ...(front as object), entryId: "linked", href: "/en/linked" } as never, true);
  await elapse(1000);
  expect([asked, app.on("front")]).toEqual([["mina"], []]);
  await act(async () => {
    resetAuth();
    CsrLinkOpening.returnTo(front);
  });
  const shown = await shownBy(app);
  expect(shown.join()).not.toContain("mina's");
  expect(shown.at(-1)).toBe("visitor's count");
});

test("a page that renews the token of who signed in meanwhile, as its last step, draws nothing of the person before", async () => {
  const app = openAs(
    "mina",
    pageOf(async () => {
      const count = await countOf();
      await wait(300);
      setAuth({ jwt: tokenOf(whoNow(), { nickname: "renewed" }) });
      return <Main>{<p>{count}</p>}</Main>;
    }),
  );
  await elapse(1000);
  await app.push("/front");
  await elapse(300);
  await act(async () => setAuth({ jwt: tokenOf("joon") }));
  const shown = await shownBy(app);
  expect(shown.join()).not.toContain("mina's");
  expect([shown.at(-1), asked]).toEqual(["joon's count", ["mina", "joon"]]);
});

test.each(forms)("a page that signs the one out and the other in, and %s, does so by one write", async (_, formOf) => {
  const signsOver = formOf(async () => {
    const jwt = await client.signInWith("joon", option);
    resetAuth();
    setAuth({ jwt });
  });
  const app = openAs(
    "mina",
    pageOf(async () => {
      await signsOver();
      return await drawCount();
    }),
  );
  await elapse(1000);
  await app.push("/front");
  expect((await shownBy(app)).at(-1)).toBe("joon's count");
  expect(sent).toEqual(["signInWith joon"]);
});

describe("a page that signs somebody in by itself, with no write of the app's client", () => {
  let runs = 0;
  let warned: string[] = [];
  beforeEach(() => {
    [runs, warned] = [0, []];
    spyOn(Logger, "warn").mockImplementation((message) => void warned.push(String(message)));
  });
  afterEach(() => jest.restoreAllMocks());
  const signInBesides = () => {
    runs += 1;
    setAuth({ jwt: tokenOf(`guest${runs}`) });
  };

  test.each(places)("%s is run once where it is drawn at once", async (_, pageThat) => {
    const app = openAs(
      "mina",
      pageThat(async () => [await wait(100), signInBesides()]),
    );
    await elapse(1000);
    await app.push("/front");
    expect((await shownBy(app)).at(-1)).toBe("guest1's count");
    expect([runs, warned]).toEqual([1, []]);
  });

  const guarded = (screen: Screen): Screen => ({ guard: () => undefined, ...screen });
  test.each<(typeof places)[number]>([
    ...places,
    ["behind a guard, in its render", (run) => guarded(places[0][1](run))],
  ])("%s is run three times where it reads on, and says so", async (_, pageThat) => {
    const app = openAs(
      "mina",
      pageThat(async () => [await wait(100), signInBesides(), await countOf()]),
    );
    await elapse(1000);
    await app.push("/front");
    expect((await shownBy(app, 6000)).at(-1)).toBe("guest3's count");
    expect(runs).toBe(3);
    expect(warned.filter((line) => line.includes("/:lang/front"))).not.toEqual([]);
  });
});

test("whoever signs in by hand, one after the other, never sees what the one before was asked for", async () => {
  const app = openAs(
    "mina",
    pageOf(async () => <Main>{<p>{await countOf(600)}</p>}</Main>),
  );
  await elapse(1000);
  await app.push("/front");
  const people = ["joon", "kim", "lee", "park", "choi"];
  const shown: string[] = [];
  for (const who of people) {
    shown.push(...(await shownBy(app, 400)));
    window.dispatchEvent(new Event("pointerdown"));
    await act(async () => setAuth({ jwt: tokenOf(who) }));
  }
  shown.push(...(await shownBy(app)));
  expect([...new Set(shown)].filter((words) => words.includes("count"))).toEqual(["choi's count"]);
});

test("a page that was asked for again and drawn is asked for again as often at the next refresh", async () => {
  const app = openAs(
    "mina",
    pageOf(async () => <Main>{<p>{await countOf(400)}</p>}</Main>),
  );
  await elapse(1000);
  await app.push("/front");
  const signIn = (who: string) => act(async () => setAuth({ jwt: tokenOf(who) }));
  const shown: string[] = [];
  for (const [who, isRefreshed] of [["joon"], ["kim"], ["lee", true], ["park"]] as [string, boolean?][]) {
    shown.push(...(await shownBy(app, isRefreshed ? 1000 : 200)));
    await signIn(who);
    if (isRefreshed) await act(async () => void router.refresh());
  }
  shown.push(...(await shownBy(app)));
  expect([...new Set(shown)].filter((words) => words.includes("count"))).toEqual(["kim's count", "park's count"]);
});

describe("a page that stays mounted from one address to the next (`remount: false`)", () => {
  const roomOf = (draw: (id: string) => Promise<ReactNode>, more: Partial<Screen> = {}): Screen => ({
    segment: "front",
    param: "id",
    config: { transition: "none", remount: false },
    draw: async ({ id }: { id: string }) => <Main>{await draw(id)}</Main>,
    ...more,
  });
  const openRoom = async (room: Screen) => {
    const app = openAs("mina", room);
    await elapse(500);
    await app.push("/front/1");
    await shownBy(app, 2000);
    asked = [];
    return app;
  };
  let layoutMs = 0;
  beforeEach(() => {
    layoutMs = 0;
  });

  test.each<[string, Screen]>([
    ["awaits what it read", roomOf(async () => <p>{await countOf(400)}</p>)],
    ["hands over what it read", roomOf(async () => <Count of={countOf(400)} />)],
    ["is ready before its layout", roomOf(async () => <p>{await countOf(50)}</p>, { layout: () => wait(layoutMs) })],
  ])("and %s has its next address asked for whoever signs in meanwhile", async (_, room) => {
    const app = await openRoom(room);
    layoutMs = 900;
    await app.push("/front/2");
    await elapse(200);
    await act(async () => setAuth({ jwt: tokenOf("joon") }));
    const shown = await shownBy(app);

    expect(shown.slice(1).join()).not.toContain("mina's");
    expect([shown.at(-1), asked]).toEqual(["joon's count", ["mina", "joon"]]);
  });

  test.each(forms)("and signs in at its next address, and %s, does so by one write", async (_, formOf) => {
    //* As in a browser, where React draws only after the task in which the account moved.
    const drawAfterTask = async (ms: number) => {
      for (let waited = 0; waited < ms; waited += 10)
        await act(async () => {
          jest.advanceTimersByTime(10);
          await endOfTask();
        });
    };
    const signsIn = formOf(() => signInWith("joon"));
    const app = await openRoom(
      roomOf(async (id) => {
        if (id === "2") await signsIn();
        return <Count of={countOf()} />;
      }),
    );
    await app.push("/front/2");
    await drawAfterTask(3000);
    expect(app.on("front")).toEqual(["joon's count"]);
    expect(sent).toEqual(["signInWith joon"]);
  });
});
