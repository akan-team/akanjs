import "../../test/registerDom";
import { beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import type { ServerInit } from "akanjs/fetch";
import { act, type ReactNode, startTransition, StrictMode, Suspense, use, useState } from "react";
import { signedInPeople } from "../../common/signedInPeople";
import { itemFixtureOf, l, mount, setTestEnv } from "../testHelpers.fixture";

interface Item {
  id: string;
  title: string;
}
type Slice = {
  get: () => { formerItemSelection: { length: number } };
  set: (state: object) => void;
  do: Record<string, (...args: unknown[]) => Promise<void>>;
};

const minutes = 60_000;
const session = { jwt: null as string | null };
const jwtOf = (sub: string, claims = {}) =>
  `x.${Buffer.from(JSON.stringify({ appName: "former", sub, ...claims })).toString("base64url")}.y`;
let Units: typeof import("./Units").default;
let makeStore: () => void;
let client: typeof import("akanjs/client");
let slice: Slice;
let countOf: (count: number) => object;
let followTabAccount: typeof import("../../client/cookie").followTabAccount;
let noteShownFor: typeof import("../../client/pagePeople").noteShownFor;

beforeAll(async () => {
  setTestEnv("former");
  const { Light, Insight, storeMaker } = await itemFixtureOf("formerItem");
  client = await import("akanjs/client");
  client.registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: {
      sortKeyMap: new Map([["formerItem", ["latest"]]]),
      filterQueryMap: new Map([["formerItem", {}]]),
      instance: session,
      setJwt: (jwt: string | null) => void (session.jwt = jwt),
      setOrigin: () => undefined,
    },
  } as never);
  makeStore = storeMaker({
    root: "formerRoot",
    calls: {
      formerItemList: mock(async () => [new Light({ id: "0".repeat(24), title: "Mina" })]),
      formerItemInsight: mock(async () => new Insight({ count: 1 })),
    },
  });
  countOf = (count) => new Insight({ count });
  slice = (await import("akanjs/store")).st as unknown as Slice;
  ({ default: Units } = await import("./Units"));
  ({ followTabAccount } = await import("../../client/cookie"));
  ({ noteShownFor } = await import("../../client/pagePeople"));
});
beforeEach(() => {
  makeStore();
  client.setAuth({ jwt: jwtOf("mina") });
});

let reads = 0;
/** A read of the server, each at a time of its own. */
const initOf = (title: string, serverIsBehindMs = 0): ServerInit<"formerItem", Item> => ({
  refName: "formerItem",
  sliceName: "formerItem",
  argLength: 0,
  formerItemObjList: [{ id: (title === "Mina" ? "0" : "1").repeat(24), title }],
  formerItemObjInsight: { count: 1 },
  pageOfFormerItem: 1,
  lastPageOfFormerItem: 1,
  limitOfFormerItem: 0,
  hasMoreOfFormerItem: false,
  queryArgsOfFormerItem: [],
  sortOfFormerItem: "latest",
  formerItemInitAt: new Date(Date.now() - serverIsBehindMs + (reads += 1)),
});
const listOf = (init: ServerInit<"formerItem", Item>) => (
  <Units<"formerItem", Item> init={init} renderItem={(item) => <p>{item.title}</p>} empty={<i>empty</i>} />
);
const pageOf = (first: ReactNode, wrap: (page: ReactNode) => ReactNode = (page) => page) => {
  const page = { show: (_: ReactNode) => undefined as void };
  const Page = () => {
    const [node, setNode] = useState(first);
    page.show = setNode;
    return <Suspense fallback="reading">{node}</Suspense>;
  };
  const { container, unmount } = mount(wrap(<Page />));
  return {
    text: () => container.textContent,
    show: (node: ReactNode) => act(async () => page.show(node)),
    begin: (node: ReactNode) => act(async () => startTransition(() => page.show(node))),
    [Symbol.asyncDispose]: async () => void (await unmount()),
  };
};
const joonSignsIn = () => act(async () => client.setAuth({ jwt: jwtOf("joon") }));
const Late = ({ of }: { of: Promise<void> }) => {
  use(of);
  return null;
};

describe("a list on a page that is read again for somebody else", () => {
  test.each<[string, (page: ReactNode) => ReactNode]>([
    ["", (page) => page],
    [" where React draws all twice", (page) => <StrictMode>{page}</StrictMode>],
  ])("shows their rows%s", async (_, wrap) => {
    await using page = pageOf(listOf(initOf("Mina")), wrap);
    await joonSignsIn();
    await page.show(listOf(initOf("Joon")));
    expect(page.text()).toBe("Joon");
  });

  test("shows their rows where React threw the first drawing away, and drew the page before once more meanwhile", async () => {
    const beside = (init: ServerInit<"formerItem", Item>, part: ReactNode) => (
      <>
        {listOf(init)}
        <section>{part}</section>
      </>
    );
    await using page = pageOf(beside(initOf("Mina"), null));
    await joonSignsIn();
    const late = Promise.withResolvers<void>();
    await page.begin(beside(initOf("Joon"), <Late of={late.promise} />));
    expect(page.text()).toBe("Mina");
    await act(async () => slice.set({ formerItemInsight: countOf(2) }));
    await act(async () => late.resolve());
    expect(page.text()).toBe("Joon");
  });

  test("shows their rows where the page before was drawn once more with its rows in a new object", async () => {
    const read = initOf("Mina");
    await using page = pageOf(listOf(read));
    await joonSignsIn();
    await page.show(listOf({ ...read }));
    await page.show(listOf(initOf("Joon")));
    expect(page.text()).toBe("Joon");
  });

  test("shows their rows where the device's clock is ahead of the server's and it had read the list itself", async () => {
    await using page = pageOf(listOf(initOf("Mina", 5 * minutes)));
    await act(async () => await slice.do.refreshFormerItem({ invalidate: true }));
    await joonSignsIn();
    await page.show(listOf(initOf("Joon", 5 * minutes)));
    expect(page.text()).toBe("Joon");
  });
});

describe("a list on the next page, on a device whose clock is ahead", () => {
  const [ends, signsOut] = [() => client.resetAuth({ sessionEnded: true }), () => client.resetAuth()];
  const signsIn = (sub: string, claims?: object) => () => client.setAuth({ jwt: jwtOf(sub, claims) });
  test.each<[string, (() => void)[], string]>([
    ["once somebody else signed in shows theirs", [signsIn("joon")], "Next"],
    ["once they signed out and somebody else signed in shows theirs", [signsOut, signsIn("joon")], "Next"],
    ["once their session ended and somebody else signed in shows theirs", [ends, signsIn("joon")], "Next"],
    ["once they signed out shows a visitor's", [signsOut], "Next"],
    ["for the same person keeps the rows read last", [], "Mina"],
    ["for them with another nickname keeps the rows read last", [signsIn("mina", { nickname: "M" })], "Mina"],
    ["for them once they signed in again keeps the rows read last", [ends, signsIn("mina")], "Mina"],
  ])("%s", async (_, moves, shown) => {
    {
      await using page = pageOf(listOf(initOf("Mina", 5 * minutes)));
      await act(async () => await slice.do.refreshFormerItem({ invalidate: true }));
      void slice.do.selectFormerItem({ id: "0".repeat(24), title: "Mina" });
      expect(page.text()).toBe("Mina");
    }
    for (const move of moves) await act(async () => move());
    await using page = pageOf(listOf(initOf("Next", 5 * minutes)));
    expect([page.text(), slice.get().formerItemSelection.length]).toEqual([shown, shown === "Mina" ? 1 : 0]);
  });
});

test("a list on the next page shows the next person's rows where a drawer with another query was closed before", async () => {
  const first = initOf("Mina", 5 * minutes);
  const inDrawer = (
    <aside>{listOf({ ...initOf("Drawer", 5 * minutes), queryArgsOfFormerItem: ["other"] as never })}</aside>
  );
  const pageWith = (drawer: ReactNode) => (
    <>
      <section>{listOf(first)}</section>
      {drawer}
    </>
  );
  {
    await using page = pageOf(pageWith(null));
    await page.show(pageWith(inDrawer));
    await page.show(pageWith(null));
    await act(async () => await slice.do.refreshFormerItem({ invalidate: true }));
    void slice.do.selectFormerItem({ id: "0".repeat(24), title: "Mina" });
    expect(page.text()).toBe("Mina");
  }
  await joonSignsIn();
  await using page = pageOf(listOf(initOf("Next", 5 * minutes)));
  expect([page.text(), slice.get().formerItemSelection.length]).toEqual(["Next", 0]);
});

describe("a list on a page that is read again", () => {
  const again = { setAuth: (sub: string, claims?: object) => () => client.setAuth({ jwt: jwtOf(sub, claims) }) };
  const ends = () => client.resetAuth({ sessionEnded: true });
  test.each<[string, (() => void)[], string]>([
    ["for the same person keeps", [again.setAuth("mina")], "Mina"],
    ["for them with another nickname and session keeps", [again.setAuth("mina", { nickname: "M", sid: "2" })], "Mina"],
    ["as their session ended keeps", [ends], "Mina"],
    ["for them once their session ended and was renewed keeps", [ends, again.setAuth("mina")], "Mina"],
    ["for somebody else once it ended shows", [ends, again.setAuth("joon")], "Joon"],
    ["for nobody once they signed out shows", [() => client.resetAuth()], "Joon"],
  ])("%s its rows", async (_, moves, shown) => {
    await using page = pageOf(listOf(initOf("Mina")));
    void slice.do.selectFormerItem({ id: "0".repeat(24), title: "Mina" });
    for (const [at, move] of moves.entries()) {
      await act(async () => move());
      await page.show(listOf(initOf(at === moves.length - 1 ? "Joon" : "Nobody")));
    }
    expect([page.text(), slice.get().formerItemSelection.length]).toEqual([shown, shown === "Mina" ? 1 : 0]);
  });

  test("keeps what is there where a visitor signs in", async () => {
    client.resetAuth();
    await using page = pageOf(listOf(initOf("Mina")));
    await joonSignsIn();
    await page.show(listOf(initOf("Joon")));
    expect(page.text()).toBe("Mina");
  });

  test("shows the next person's rows in a part that starts late, once the account of the page has moved", async () => {
    globalThis.__AKAN_DRAWN_FOR__ = signedInPeople(jwtOf("mina")) ?? undefined;
    client.setAuth({ jwt: jwtOf("joon") });
    globalThis.__AKAN_DRAWN_FOR__ = signedInPeople(jwtOf("mina")) ?? undefined;
    const unfollow = followTabAccount(() => undefined);
    await using page = pageOf(listOf(initOf("Mina")));
    globalThis.__AKAN_PAGE_ANSWERED__?.();
    await page.show(listOf(initOf("Joon")));
    unfollow();
    noteShownFor(undefined);
    expect(page.text()).toBe("Joon");
  });

  test("shows the next person's rows where they were signed in before a page drawn for the former one started", async () => {
    client.setAuth({ jwt: jwtOf("joon") });
    globalThis.__AKAN_DRAWN_FOR__ = signedInPeople(jwtOf("mina")) ?? undefined;
    await using page = pageOf(listOf(initOf("Mina")));
    const unfollow = followTabAccount(() => undefined);
    globalThis.__AKAN_PAGE_ANSWERED__?.();
    await page.show(listOf(initOf("Joon")));
    unfollow();
    noteShownFor(undefined);
    expect(page.text()).toBe("Joon");
  });

  test("keeps what a visitor did there, also once somebody has signed out before", async () => {
    client.resetAuth();
    await using page = pageOf(listOf(initOf("Mina")));
    void slice.do.selectFormerItem({ id: "0".repeat(24), title: "Mina" });
    await page.show(listOf(initOf("Joon")));
    expect([page.text(), slice.get().formerItemSelection.length]).toEqual(["Mina", 1]);
  });

  test("shows what the next person reads of it after that", async () => {
    await using page = pageOf(listOf(initOf("Mina")));
    await joonSignsIn();
    await page.show(listOf(initOf("Joon")));
    const joons = page.text();
    await act(async () => await slice.do.refreshFormerItem({ invalidate: true }));
    expect([joons, page.text()]).toEqual(["Joon", "Mina"]);
  });

  test("keeps the next person's own turn of it as their page is read once more", async () => {
    await using page = pageOf(listOf(initOf("Mina")));
    await joonSignsIn();
    await page.show(listOf(initOf("Joon")));
    void slice.do.selectFormerItem({ id: "1".repeat(24), title: "Joon" });
    await page.show(listOf(initOf("Third")));
    expect([page.text(), slice.get().formerItemSelection.length]).toEqual(["Joon", 1]);
  });
});

describe("a list under a drawer with another order of the same query", () => {
  test.each<[string, () => void, string, number]>([
    [
      "is shown for somebody else who signed in, without a tick",
      () => client.setAuth({ jwt: jwtOf("joon") }),
      "Joon",
      0,
    ],
    ["is shown for nobody once they signed out, without a tick", () => client.resetAuth(), "Joon", 0],
    ["keeps its ticks as the same person's page is read again", () => undefined, "Mina", 1],
  ])("%s", async (_, move, shown, count) => {
    const inDrawer = <section>{listOf({ ...initOf("Drawer"), sortOfFormerItem: "oldest" })}</section>;
    const under = (init: ServerInit<"formerItem", Item>, drawer: ReactNode) => (
      <>
        {listOf(init)}
        {drawer}
      </>
    );
    await using page = pageOf(under(initOf("Mina"), null));
    void slice.do.selectFormerItem({ id: "0".repeat(24), title: "Mina" });
    await page.show(under(initOf("Mina"), inDrawer));
    await act(async () => move());
    const again = initOf("Joon");
    await page.show(under(again, inDrawer));
    await page.show(under(again, null));
    expect([page.text(), slice.get().formerItemSelection.length]).toEqual([shown, count]);
  });
});

describe("a list on a page that follows the other tabs", () => {
  const follow = () => {
    globalThis.__AKAN_DRAWN_FOR__ = signedInPeople(jwtOf("mina")) ?? undefined;
    const unfollow = followTabAccount(() => undefined);
    return () => {
      unfollow();
      noteShownFor(undefined);
    };
  };
  const signIn = (sub: string) => act(async () => client.setAuth({ jwt: jwtOf(sub) }));
  const askPage = () => {
    const asker = globalThis.__AKAN_PAGE_ASKED__?.();
    return () => globalThis.__AKAN_PAGE_ANSWERED__?.(asker);
  };

  test("shows the next person's rows after a page that the former one had asked for came late", async () => {
    const unfollow = follow();
    await using page = pageOf(listOf(initOf("Mina")));
    const answerLate = askPage();
    await signIn("joon");
    answerLate();
    await page.show(listOf(initOf("Mina")));
    askPage()();
    await page.show(listOf(initOf("Joon")));
    unfollow();
    expect(page.text()).toBe("Joon");
  });

  test("shows them where a page asked for ahead was answered in between", async () => {
    const unfollow = follow();
    await using page = pageOf(listOf(initOf("Mina")));
    await signIn("joon");
    globalThis.__AKAN_PAGE_ANSWERED__?.();
    await page.show(<section>{listOf(initOf("Joon"))}</section>);
    unfollow();
    expect(page.text()).toBe("Joon");
  });

  test("shows each one's rows as two take turns", async () => {
    const unfollow = follow();
    await using page = pageOf(listOf(initOf("Mina")));
    const seen: (string | null)[] = [];
    for (const [who, title] of [
      ["joon", "Joon"],
      ["mina", "Third"],
      ["joon", "Fourth"],
    ] as const) {
      await signIn(who);
      askPage()();
      await page.show(listOf(initOf(title)));
      seen.push(page.text());
    }
    unfollow();
    expect(seen).toEqual(["Joon", "Third", "Fourth"]);
  });

  test("keeps the rows of whose session ended by itself, until somebody else is there", async () => {
    const unfollow = follow();
    await using page = pageOf(listOf(initOf("Mina")));
    await act(async () => client.resetAuth({ sessionEnded: true }));
    askPage()();
    await page.show(listOf(initOf("Nobody")));
    const kept = page.text();
    await signIn("joon");
    askPage()();
    await page.show(listOf(initOf("Joon")));
    unfollow();
    expect([kept, page.text()]).toEqual(["Mina", "Joon"]);
  });
});
