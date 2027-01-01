import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, test } from "bun:test";
import { act, type ReactNode, useState } from "react";
import type { Screen } from "../../webkit/csrFrame.fixture";
import { idOf, jwtOf, refused, rowsOf, type StackedUnits, stackedUnits } from "./stackedUnits.fixture";

let { lab, slice, screenOf, open, elapse, close, session, setAuth, resetAuth } = {} as StackedUnits;
let Load: typeof import("./index").Load;
let router: typeof import("akanjs/client").router;
beforeAll(async () => {
  ({ lab, slice, screenOf, open, elapse, close, session, setAuth, resetAuth } = await stackedUnits());
  ({ Load } = await import("./index"));
  ({ router } = await import("akanjs/client"));
  //? Loaded late, which the set clock of a test does not wait for.
  await Promise.all([import("./View"), import("./Units"), import("../Model/Edit"), import("../Model/LoadStore")]);
});
/** Whom each read was sent for. */
let asked: string[] = [];
let fails: string[] = [];
let guarded: string[] = [];
beforeEach(() => {
  lab.db = { "mina/own": rowsOf("Mina's order"), "joon/own": rowsOf("Joon's order"), own: rowsOf("Public order") };
  lab.readMs = 300;
  session.jwt = tokenOf("mina");
  [asked, fails, guarded] = [[], [], []];
});
afterEach(async () => await close());
afterAll(() => void jest.useRealTimers());

const tokenOf = (sub: string, claims = {}) => jwtOf(sub, { self: { id: sub, nickname: sub, ...claims } });
const whoNow = () => (session.jwt ? (JSON.parse(atob(session.jwt.split(".")[1])) as { sub: string }).sub : "visitor");
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const readOf = async <Answer,>(answerOf: (who: string) => Answer, ms = 300) => {
  const who = whoNow();
  asked.push(who);
  await wait(ms);
  if (fails.includes(who)) throw refused();
  return answerOf(who);
};
const record = (who: string) => ({ id: idOf("record"), title: `${who}'s record`, updatedAt: new Date() });
const viewOf = () =>
  readOf((who) => ({ refName: "stackItem", stackItemObj: record(who), stackItemViewAt: new Date() }));
const insightOf = (ms?: number) => readOf((who) => `${who}'s count`, ms);

const View = ({ view }: { view: unknown }) => (
  <Load.View<"stackItem", { id: string; title: string }>
    view={view as never}
    loading={<b>reading</b>}
    renderView={({ title }) => <p>{title}</p>}
  />
);
const Title = () => <p>{(slice.get().stackItemForm as { title: string }).title}</p>;
const Form = ({ edit }: { edit: unknown }) => (
  <Load.Edit
    slice={{ refName: "stackItem", sliceName: "stackItem", argLength: 1 }}
    type="form"
    draft={false}
    renderSubmit={false}
    loading={<b>reading</b>}
    edit={edit as never}
  >
    <Title />
  </Load.Edit>
);
const Count = ({ of }: { of: unknown }) => (
  <Load.Stream of={of as string} fallback={<b>reading</b>}>
    {(count) => <p>{count}</p>}
  </Load.Stream>
);
const Main = ({ children }: { children: ReactNode }) => <main data-page="front">{children}</main>;
const pageOf = (draw: Screen["draw"], more: Partial<Screen> = {}): Screen => ({
  segment: "front",
  draw,
  config: { transition: "stack" },
  ...more,
});
type App = ReturnType<StackedUnits["open"]>;
const shownFor = async (app: App, ms: number) => {
  const shown: string[] = [];
  for (let waited = 0; waited < ms; waited += 10) {
    await elapse(10);
    const now = app.on("front").join();
    if (now !== shown.at(-1)) shown.push(now);
  }
  return shown;
};
const openAs = async (page: Screen) => {
  const app = open("/start", [screenOf("start", []), page, { segment: "signin", config: { transition: "stack" } }]);
  await elapse(1000);
  asked = [];
  await app.push("/front");
  await elapse(100);
  return app;
};
const signIn = (sub: string) => act(async () => setAuth({ jwt: tokenOf(sub) }));
const signOut = () => act(async () => resetAuth());

type Read = () => Promise<unknown>;
const parts: [string, (read: unknown) => ReactNode, Read, string][] = [
  ["a view", (view) => <View view={view} />, viewOf, "record"],
  ["a form", (edit) => <Form edit={edit} />, viewOf, "record"],
  ["an insight", (count) => <Count of={count} />, () => insightOf(), "count"],
];
const pages = parts.flatMap(([what, draw, read, noun]): [string, () => Screen, string][] => [
  [`awaits ${what}`, () => pageOf(async () => <Main>{draw(await read())}</Main>), noun],
  [`hands over ${what}`, () => pageOf(async () => <Main>{draw(read())}</Main>), noun],
  [`hands over ${what} without being async`, () => pageOf(() => <Main>{draw(read())}</Main>), noun],
]);

describe.each(pages)("a page that %s, on its way", (_, page, noun) => {
  test.each<[string, () => Promise<unknown>, string]>([
    ["somebody else signs in", () => signIn("joon"), "joon"],
    ["they sign out", signOut, "visitor"],
  ])("as %s, is asked for whoever is there", async (_, move, who) => {
    const app = await openAs(page());
    await move();
    const shown = await shownFor(app, 2500);

    expect(shown.join()).not.toContain("mina's");
    expect(shown.at(-1)).toBe(`${who}'s ${noun}`);
    expect(asked).toEqual(["mina", who]);
  });

  test("as two sign in one after the other, is asked for the last", async () => {
    const app = await openAs(page());
    await signIn("joon");
    await elapse(250);
    await signIn("kim");
    const shown = await shownFor(app, 2500);

    expect(shown.join()).not.toMatch(/mina's|joon's/);
    expect(shown.at(-1)).toBe(`kim's ${noun}`);
  });

  test("as the app refreshes for the next one, is asked for them once", async () => {
    const app = await openAs(page());
    await signIn("joon");
    await act(async () => void router.refresh());
    const shown = await shownFor(app, 2500);

    expect(shown.join()).not.toContain("mina's");
    expect(shown.at(-1)).toBe(`joon's ${noun}`);
    expect(asked).toEqual(["mina", "joon"]);
  });

  test("whose read is refused as somebody else signs in, is asked for them", async () => {
    fails = ["mina"];
    const app = await openAs(page());
    await signIn("joon");

    expect((await shownFor(app, 2500)).at(-1)).toBe(`joon's ${noun}`);
  });

  test("that the next one may not see, says so", async () => {
    fails = ["visitor"];
    const app = await openAs(page());
    await signOut();
    const shown = await shownFor(app, 2500);

    expect(shown.join()).not.toContain("mina's");
    expect(document.querySelectorAll("[role=alert]")).toHaveLength(1);
  });

  test.each<[string, () => unknown]>([
    ["has a new nickname", () => setAuth({ jwt: tokenOf("mina", { nickname: "min" }) })],
    ["has a new role", () => setAuth({ jwt: tokenOf("mina", { roles: ["admin"] }) })],
    ["has a new session", () => setAuth({ jwt: jwtOf("mina", { self: { id: "mina" }, selfSid: "another" }) })],
    [
      "has their token renewed",
      () => setAuth({ jwt: jwtOf("mina", { self: { id: "mina", nickname: "mina" }, exp: 9 }) }),
    ],
    ["is joined by an admin", () => setAuth({ jwt: jwtOf("mina", { self: { id: "mina" }, me: { id: "root" } }) })],
    ["has a session that ends by itself", () => resetAuth({ sessionEnded: true })],
  ])("is asked once where the same person %s", async (_, move) => {
    const app = await openAs(page());
    await act(async () => void move());

    expect((await shownFor(app, 2500)).at(-1)).toBe(`mina's ${noun}`);
    expect(asked).toEqual(["mina"]);
  });
});

test("a page with several parts on their way is asked once more, and what stood goes with the new drawing", async () => {
  const app = await openAs(
    pageOf(async () => (
      <Main>
        <Count of={await insightOf(10)} />
        <Count of={insightOf(400)} />
        <Count of={insightOf(700)} />
        <Count of={insightOf(1000)} />
      </Main>
    )),
  );
  await signIn("joon");
  const shown = await shownFor(app, 4000);

  expect(asked).toEqual([...Array(4).fill("mina"), ...Array(4).fill("joon")]);
  expect(shown[0]).toBe("mina's count,reading,reading,reading");
  expect(shown.at(-1)).toBe(Array(4).fill("joon's count").join());
});

test("a page whose guard sends a visitor to the sign-in asks it again", async () => {
  const guard = async () => {
    guarded.push(whoNow());
    if (whoNow() === "visitor") router.redirect("/signin");
  };
  for (const draw of [
    async () => <Main>{<Count of={await insightOf()} />}</Main>,
    async () => <Main>{<Count of={insightOf()} />}</Main>,
  ]) {
    session.jwt = tokenOf("mina");
    guarded = [];
    const app = await openAs(pageOf(draw, { guard }));
    await signOut();
    const shown = await shownFor(app, 2500);

    expect(shown.join()).not.toContain("mina's");
    expect(guarded).toEqual(["mina", "visitor"]);
    expect(app.stack().at(-1)).toBe("/en/signin");
    await close();
  }
});

test("a page that is being drawn for the next one already is not asked for a third time", async () => {
  let drawn = 0;
  const app = await openAs(
    pageOf(async () => {
      if (drawn++) await wait(500);
      return <Main>{<Count of={insightOf()} />}</Main>;
    }),
  );
  await signIn("joon");
  await act(async () => void router.refresh());
  const shown = await shownFor(app, 2500);

  expect(shown.join()).not.toContain("mina's");
  expect([shown.at(-1), drawn, asked]).toEqual(["joon's count", 2, ["mina", "joon"]]);
});

describe("a page that another one covers by then", () => {
  let covers = 0;
  const coveredAs = async (movedMs: number, readMs: number, isRefreshed = false) => {
    covers = 0;
    const cover = pageOf(async () => <main data-page="cover">{`cover ${++covers}`}</main>, { segment: "cover" });
    const front = pageOf(async () => <Main>{<Count of={insightOf(readMs)} />}</Main>);
    const app = open("/start", [screenOf("start", []), front, cover]);
    await elapse(1000);
    await app.push("/front");
    await elapse(100);
    await app.push("/cover");
    await elapse(movedMs);
    await signIn("joon");
    await elapse(400);
    if (isRefreshed) await act(async () => void router.refresh());
    await elapse(1000);
    return app;
  };

  test.each([
    ["its read ends as the other slides in", 20, 140],
    ["somebody signs in as the other slides in", 20, 900],
    ["somebody signs in over the other", 500, 900],
  ])("is asked again as it is back, and the other is not: %s", async (_, movedMs, readMs) => {
    const app = await coveredAs(movedMs, readMs);
    expect([covers, app.stack().join()]).toEqual([1, "/en/start,/en/front,/en/cover"]);

    await act(async () => router.back());
    const shown = await shownFor(app, 2500);
    expect(shown.join()).not.toContain("mina's");
    expect(shown.at(-1)).toBe("joon's count");
  });

  test.each([20, 500])(
    "is asked again as it is back where the other was refreshed meanwhile: %dms",
    async (movedMs) => {
      const app = await coveredAs(movedMs, 1500, true);
      expect(covers).toBe(2);
      await act(async () => router.back());
      const shown = await shownFor(app, 2500);
      expect(shown.join()).not.toContain("mina's");
      expect(shown.at(-1)).toBe("joon's count");
    },
  );
});

test("a page whose part was closed before its read ended is not asked again for it", async () => {
  let drawn = 0;
  let close = () => undefined as void;
  const Closing = ({ children }: { children: ReactNode }) => {
    const [isOpen, setIsOpen] = useState(true);
    close = () => setIsOpen(false);
    return isOpen ? children : <p>closed</p>;
  };
  const app = await openAs(
    pageOf(async () => {
      drawn += 1;
      return (
        <Main>
          <Closing>{<Count of={insightOf()} />}</Closing>
        </Main>
      );
    }),
  );
  await act(async () => close());
  await signIn("joon");
  expect([(await shownFor(app, 1500)).at(-1), drawn]).toEqual(["closed", 1]);
});

test("a page that signs somebody in and leads on runs no more often where they are somebody else", async () => {
  const runsAs = async (jwt: string) => {
    let runs = 0;
    session.jwt = tokenOf("mina");
    const app = await openAs(
      pageOf(async () => {
        runs += 1;
        await wait(100);
        setAuth({ jwt });
        router.redirect("/signin");
        return undefined;
      }),
    );
    await elapse(2000);
    expect(app.stack().at(-1)).toBe("/en/signin");
    await close();
    return runs;
  };
  expect(await runsAs(tokenOf("joon"))).toBe(await runsAs(tokenOf("mina", { nickname: "min" })));
});

describe("a page that signs somebody in with a code that works once", () => {
  let used: string[] = [];
  const signInOnce = async () => {
    used.push(whoNow());
    await wait(100);
    if (used.length > 1) throw refused();
    setAuth({ jwt: tokenOf("joon") });
  };
  const welcome = async () => <Main>{<Count of={await insightOf()} />}</Main>;

  test.each<[string, () => Screen]>([
    [
      "in its render",
      () =>
        pageOf(async () => {
          await signInOnce();
          return <Main>{<p>joon's count</p>}</Main>;
        }),
    ],
    ["in its guard", () => pageOf(welcome, { guard: signInOnce })],
    ["in its layout", () => pageOf(welcome, { layout: signInOnce })],
  ])("%s uses it once where somebody else was signed in", async (_, page) => {
    used = [];
    const app = await openAs(page());
    const shown = await shownFor(app, 2500);

    expect(shown.join()).not.toContain("mina's");
    expect([shown.at(-1), used]).toEqual(["joon's count", ["mina"]]);
  });
});

test("a page that signs out as it is drawn does so once", async () => {
  const askers: string[] = [];
  const app = await openAs(
    pageOf(async () => {
      askers.push(whoNow());
      await wait(100);
      if (askers.at(-1) === "visitor") throw refused();
      resetAuth();
      return <Main>{<p>signed out</p>}</Main>;
    }),
  );
  expect([(await shownFor(app, 2500)).at(-1), askers]).toEqual(["signed out", ["mina"]]);
});

test("a page that signs a new guest in each time it is drawn is not drawn for ever", async () => {
  let guests = 0;
  const app = await openAs(
    pageOf(async () => {
      await wait(100);
      setAuth({ jwt: tokenOf(`guest${++guests}`) });
      return <Main>{<Count of={await insightOf(20)} />}</Main>;
    }),
  );
  await shownFor(app, 6000);
  expect(guests).toBeLessThan(25);
});

test.each<[string, (told: Promise<string>) => ReactNode | Promise<ReactNode>]>([
  ["awaits", async (told) => <Count of={await told} />],
  ["hands over", (told) => <Count of={told} />],
])("a visitor's page that %s what it read for the first of two who sign in is asked for the second", async (_, of) => {
  session.jwt = "";
  const app = await openAs(
    pageOf(async () => {
      await insightOf(200);
      return <Main>{await of(insightOf(400))}</Main>;
    }),
  );
  await signIn("mina");
  await elapse(300);
  await signIn("joon");
  const shown = await shownFor(app, 2500);

  expect(shown.join()).not.toContain("mina's");
  expect(shown.at(-1)).toBe("joon's count");
});

test("a page drawn beside its layout goes with the layout", async () => {
  let layoutMs = 900;
  const layout = async () => {
    await wait(layoutMs);
    layoutMs = 100;
  };
  const app = await openAs(pageOf(async () => <Main>{<Count of={await insightOf(100)} />}</Main>, { layout }));
  await elapse(300);
  await signIn("joon");
  const shown = await shownFor(app, 2500);

  expect(shown.join()).not.toContain("mina's");
  expect(shown.at(-1)).toBe("joon's count");
});

test("a page drawn beside two layouts goes with the later one", async () => {
  const layout = () => wait(900);
  const kept = { load: () => wait(50) };
  const app = await openAs(pageOf(async () => <Main>{<Count of={await insightOf(100)} />}</Main>, { layout, kept }));
  await elapse(300);
  await signIn("joon");
  const shown = await shownFor(app, 3500);

  expect(shown.join()).not.toContain("mina's");
  expect(shown.at(-1)).toBe("joon's count");
});

describe("a component of the page", () => {
  const Holding = ({ ms }: { ms?: number }) => {
    const [count] = useState(() => insightOf(ms));
    return <Count of={count} />;
  };
  let press: () => void = () => undefined;
  const Panel = ({ children }: { children: ReactNode }) => {
    const [isOpen, setIsOpen] = useState(false);
    press = () => setIsOpen(true);
    return isOpen ? children : null;
  };

  const HoldingForm = () => {
    const [edit] = useState(() => viewOf());
    return <Form edit={edit} />;
  };
  const List = ({ init }: { init: unknown }) => (
    <Load.Units<"stackItem", { id: string; title: string }>
      init={init as never}
      loading={<b>reading</b>}
      renderItem={({ title }) => <p>{title}</p>}
    />
  );
  const HoldingList = () => {
    const [init] = useState(() => listOf(300));
    return <List init={init} />;
  };

  test.each<[string, () => ReactNode, boolean]>([
    ["an insight", () => <Holding />, false],
    ["an insight, as the app refreshes for them,", () => <Holding />, true],
    ["a form", () => <HoldingForm />, false],
    ["a form, as the app refreshes for them,", () => <HoldingForm />, true],
  ])("that holds %s says that it was not loaded once somebody else is there", async (_, partOf, isRefreshed) => {
    const app = await openAs(pageOf(async () => <Main>{partOf()}</Main>));
    await signIn("joon");
    if (isRefreshed) await act(async () => void router.refresh());
    const shown = await shownFor(app, 2500);

    expect(shown.join()).not.toContain("mina's");
    expect(document.querySelectorAll("[role=alert]")).toHaveLength(1);
  });

  test("that holds a list has it read again for somebody else", async () => {
    const app = await openAs(pageOf(async () => <Main>{<HoldingList />}</Main>));
    await signIn("joon");
    const shown = await shownFor(app, 2500);

    expect(shown.join()).not.toContain("Mina's");
    expect(shown.at(-1)).toBe("Joon's order");
  });

  test("that asks for the first of two who sign in on a visitor's page shows nothing of them", async () => {
    session.jwt = "";
    const app = await openAs(
      pageOf(async () => (
        <Main>
          <Panel>{<Holding />}</Panel>
        </Main>
      )),
    );
    await signIn("mina");
    await act(async () => press());
    await signIn("joon");
    const shown = await shownFor(app, 2500);

    expect(asked).toEqual(["mina"]);
    expect(shown.join()).not.toContain("mina's");
    expect(document.querySelectorAll("[role=alert]")).toHaveLength(1);
  });

  test("that asks only now, in a page drawn for the person before, shows what it asked for", async () => {
    const app = await openAs(
      pageOf(async () => (
        <Main>
          <Panel>{<Holding />}</Panel>
        </Main>
      )),
    );
    await elapse(500);
    await signIn("joon");
    await act(async () => press());

    expect((await shownFor(app, 2500)).at(-1)).toBe("joon's count");
    expect(asked).toEqual(["joon"]);
  });

  test("that opens late with what the page had asked for draws nothing of the person before", async () => {
    const app = await openAs(
      pageOf(async () => {
        const count = insightOf();
        const init = { ...(await listOf()) };
        return (
          <Main>
            <Panel>
              <Count of={count} />
              <List init={init} />
            </Panel>
          </Main>
        );
      }),
    );
    await elapse(1000);
    await signIn("joon");
    await act(async () => press());
    const shown = await shownFor(app, 2500);

    expect(shown.join()).not.toMatch(/mina/i);
    expect(shown.at(-1)).toBe("joon's count,Joon's order");
  });

  const listOf = async (ms = 100) => {
    const mine = whoNow();
    await wait(ms);
    return {
      refName: "stackItem",
      sliceName: "stackItem",
      argLength: 1,
      stackItemObjList: lab.db[`${mine}/own`],
      stackItemObjInsight: { count: 1 },
      pageOfStackItem: 1,
      lastPageOfStackItem: 1,
      limitOfStackItem: 0,
      hasMoreOfStackItem: false,
      queryArgsOfStackItem: ["own"],
      sortOfStackItem: "latest",
      stackItemInitAt: new Date(),
    };
  };
});

test("Load.Page loads again what it loaded for somebody else", async () => {
  const of = () => null;
  const page = pageOf(() => (
    <Main>
      <Load.Page of={of} loader={() => insightOf()} loading={() => <b>reading</b>} render={(count) => <p>{count}</p>} />
    </Main>
  ));
  const app = await openAs(page);
  await signIn("joon");
  const shown = await shownFor(app, 1500);
  expect([shown.join().includes("mina's"), shown.at(-1), asked]).toEqual([false, "joon's count", ["mina", "joon"]]);

  const openAgain = async () => {
    await close();
    return await shownFor(open("/front", [page]), 1000);
  };
  await openAgain();
  asked = [];
  expect([await openAgain(), asked]).toEqual([["joon's count"], []]);
  session.jwt = tokenOf("kim");
  expect([(await openAgain()).join().includes("joon's"), asked]).toEqual([false, ["kim"]]);
});
