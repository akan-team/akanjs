import "../../test/registerDom";
import { beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import type { PageActivity } from "akanjs/client";
import { act, Activity, type ReactNode, StrictMode, useState } from "react";
import { AgentActivity, AgenticSurface, AgentProvider } from "use-agentic";
import { itemFixtureOf, l, mountSuspense, setTestEnv, waitFor } from "../testHelpers.fixture";

interface Item {
  id: string;
  title: string;
}
interface State {
  frontViewItem: Item | null;
  frontViewItemModal: string | null;
  frontViewItemForm: Item;
}
type Action = (...args: unknown[]) => unknown;

let View: typeof import("./View").default;
let EditModal: typeof import("../Model/EditModal").default;
let client: typeof import("akanjs/client");
let st: { get: () => unknown; set: (state: object) => void; do: { [name: string]: Action } };
let makeStore: () => void;
let surface: AgenticSurface;
let readMs = 0;
let refusal: string | null = null;
let titles: Record<string, string> = {};
let reads: string[] = [];
/** Each record as the page under the others drew it. */
let drawn: string[] = [];
let acted: string[] = [];
const session = { jwt: null as string | null };

const ann = "6ad7bb63f23a4492fe89855b";
const bob = "6ad7bb63f23a4492fe89855c";
const slice = { refName: "frontViewItem", sliceName: "frontViewItem", argLength: 1 };
const updatedAt = new Date("2026-10-24T00:00:00.000Z");
const state = () => st.get() as State;
const ask = (name: string, ...args: unknown[]) => act(async () => void (await st.do[name](...args)));
const pause = (ms: number) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
const viewOf = (id: string, viewAt = new Date()) => ({
  refName: "frontViewItem",
  frontViewItemObj: { id, title: titles[id], updatedAt },
  frontViewItemViewAt: viewAt,
});

beforeAll(async () => {
  setTestEnv("frontviewtest");
  const { Full, storeMaker } = await itemFixtureOf("frontViewItem");
  client = await import("akanjs/client");
  client.registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: {
      sortKeyMap: new Map([["frontViewItem", ["latest"]]]),
      instance: session,
      setJwt: (jwt: string | null) => void (session.jwt = jwt),
    },
  } as never);
  makeStore = storeMaker({
    root: "frontViewRoot",
    calls: {
      frontViewItem: mock(async (id: string) => {
        reads.push(id);
        await new Promise((done) => setTimeout(done, readMs));
        if (refusal) throw new Error(refusal);
        return new Full().set({ id, title: titles[id], updatedAt } as never);
      }),
      updateFrontViewItem: mock(async (id: string, { title }: Item) => {
        titles[id] = title;
        return new Full().set({ id, title, updatedAt: new Date() } as never);
      }),
    },
  });
  ({ st } = (await import("akanjs/store")) as never);
  ({ default: View } = await import("./View"));
  ({ default: EditModal } = await import("../Model/EditModal"));
});

beforeEach(() => {
  makeStore();
  localStorage.clear();
  st.set({ frontViewItem: null, frontViewItemModal: null });
  session.jwt = null;
  titles = { [ann]: "Ann", [bob]: "Bob" };
  reads = [];
  readMs = 0;
  refusal = null;
});

const detailOf = (id: string, view = viewOf(id)) => (
  <View
    view={view as never}
    renderView={(item: Item) => {
      drawn.push(item.title);
      return (
        <button type="button" onClick={() => void acted.push(item.id)}>
          {item.title}
        </button>
      );
    }}
  />
);
const formOfNew = () => (
  <EditModal slice={slice} type="form" edit={{ title: "new" } as never} renderSubmit={false}>
    <i>new form</i>
  </EditModal>
);
const pageOfBob = (viewAt?: Date) => (
  <View view={viewOf(bob, viewAt) as never} renderView={(item: Item) => <i>{item.title}</i>} />
);

const PageProvider = ({ activity, children }: { activity: PageActivity; children: ReactNode }) => {
  const Provider = client.pageActivityContext.Provider;
  return (
    <Provider value={{ activity, focused: activity === "current" }}>
      <AgentActivity active={activity === "current"}>{children}</AgentActivity>
    </Provider>
  );
};

interface Stack {
  /** Another page over it, which an app keeps in sight for the swipe back or hides. */
  cover: (over?: ReactNode) => Promise<void>;
  /** The same with a page that is drawn before it comes in. */
  coverAhead: (over: ReactNode) => Promise<void>;
  /** Only draws it, with the page still in front. */
  drawAhead: (over: ReactNode) => Promise<void>;
  back: () => Promise<void>;
  redraw: (page: ReactNode) => Promise<void>;
  shown: () => string[];
}
type Place = [name: string, under: "prev" | "hidden", isStrict: boolean];
const places: Place[] = [
  ["in sight", "prev", false],
  ["hidden", "hidden", false],
  ["in sight, under StrictMode", "prev", true],
  ["hidden, under StrictMode", "hidden", true],
];
const stackOf = async (first: ReactNode, [, under, isStrict]: Place, does: (stack: Stack) => Promise<void>) => {
  let setPage: (page: ReactNode) => void;
  let setOver: (over: ReactNode) => void;
  let setAhead: (isAhead: boolean) => void;
  const App = () => {
    const [page, changePage] = useState(first);
    const [over, changeOver] = useState<ReactNode>(null);
    const [isAhead, changeAhead] = useState(false);
    const isCovered = !!over && !isAhead;
    setPage = changePage;
    setOver = changeOver;
    setAhead = changeAhead;
    return (
      <>
        <Activity mode={isCovered && under === "hidden" ? "hidden" : "visible"}>
          <PageProvider activity={isCovered ? under : "current"}>
            <main>{page}</main>
          </PageProvider>
        </Activity>
        {over ? <PageProvider activity={isAhead ? "pending" : "current"}>{over}</PageProvider> : null}
      </>
    );
  };
  surface = new AgenticSurface();
  const app = (
    <AgentProvider surface={surface}>
      <App />
    </AgentProvider>
  );
  const { container, unmount } = await mountSuspense(isStrict ? <StrictMode>{app}</StrictMode> : app);
  const shown = () => [...container.querySelectorAll("main button")].map((button) => button.textContent ?? "");
  await waitFor(() => shown().length > 0);
  drawn = [];
  acted = [];
  const drawAhead = (over: ReactNode) =>
    act(async () => {
      setAhead(true);
      setOver(over);
    });
  try {
    await does({
      cover: (over = <p>another page</p>) => act(async () => setOver(over)),
      coverAhead: async (over) => {
        await drawAhead(over);
        await act(async () => setAhead(false));
      },
      drawAhead,
      back: () => act(async () => setOver(null)),
      redraw: (page) => act(async () => setPage(page)),
      shown,
    });
  } finally {
    unmount();
  }
};
const press = async () => {
  await act(async () => document.querySelector<HTMLButtonElement>("main button")?.click());
  return acted;
};

const overs: [string, (stack: Stack) => Promise<void>][] = [
  ["a detail page of another record", ({ cover }) => cover(pageOfBob())],
  ["a detail page that was drawn ahead", ({ coverAhead }) => coverAhead(pageOfBob())],
  [
    "one that was drawn ahead with an old answer",
    async ({ coverAhead }) => {
      await pause(2);
      await ask("invalidateFrontViewItem");
      await coverAhead(pageOfBob(new Date(0)));
      await waitFor(() => reads.includes(bob));
    },
  ],
  ["a new form page that was drawn ahead", ({ coverAhead }) => coverAhead(formOfNew())],
  [
    "another record opened in a form",
    async ({ cover }) => {
      await cover();
      await ask("editFrontViewItem", bob);
    },
  ],
  [
    "a new form",
    async ({ cover }) => {
      await cover();
      await ask("newFrontViewItem");
    },
  ],
  [
    "a form that was closed again",
    async ({ cover }) => {
      await cover();
      await ask("editFrontViewItem", bob);
      await ask("resetFrontViewItem");
    },
  ],
];

describe.each(places)("a detail page kept %s", (...place) => {
  test.each(overs)("has its own record under and after %s", async (_, over) => {
    await stackOf(detailOf(ann), place, async (stack) => {
      await over(stack);
      if (place[1] === "prev") expect(stack.shown()).toEqual(["Ann"]);
      await stack.back();
      expect(stack.shown()).toEqual(["Ann"]);
      expect(new Set(drawn)).toEqual(new Set(["Ann"]));
      expect(state().frontViewItem?.id).toBe(ann);
      expect(await press()).toEqual([ann]);
    });
  });

  test("shows what was saved over it, also once another record was opened after", async () => {
    await stackOf(detailOf(ann), place, async ({ cover, back, shown }) => {
      await cover();
      await pause(2);
      await ask("editFrontViewItem", ann);
      await ask("setTitleOnFrontViewItem", "Anna");
      await ask("submitFrontViewItem");
      await cover(pageOfBob());
      drawn = [];
      await back();
      await waitFor(() => shown()[0] === "Anna");
      //? A hidden page hears nothing of the store: it has its last one until the record is read again.
      expect(drawn.includes("Ann")).toBe(place[1] === "hidden");
    });
  });

  test("reads its record again where one was written over it", async () => {
    await stackOf(detailOf(ann), place, async ({ cover, back, shown }) => {
      await cover(pageOfBob());
      titles[ann] = "Anna";
      await pause(2);
      await ask("invalidateFrontViewItem");
      await back();
      await waitFor(() => shown()[0] === "Anna");
      expect(new Set(drawn)).toEqual(new Set(["Ann", "Anna"]));
      expect(reads).toEqual([ann]);
    });
  });

  test("keeps it where that read fails", async () => {
    const failed: string[] = [];
    const view = st.do.viewFrontViewItem as (id: string) => Promise<void>;
    //? Nobody catches what the page asks for, which the runner would fail the suite on.
    st.do.viewFrontViewItem = (id) => view(id as string).catch((error: Error) => void failed.push(error.message));
    await stackOf(detailOf(ann), place, async ({ cover, back, shown }) => {
      await cover(pageOfBob());
      await pause(2);
      await ask("invalidateFrontViewItem");
      refusal = "base.error.notFound";
      await back();
      await waitFor(() => failed.length > 0);
      expect(failed).toEqual(["base.error.notFound"]);
      expect(shown()).toEqual(["Ann"]);
      expect(state().frontViewItem?.id).toBe(ann);
    });
  });

  test("leaves a form that is open on it as it is", async () => {
    await stackOf(detailOf(ann), place, async ({ cover, back }) => {
      await ask("editFrontViewItem", ann);
      await ask("setTitleOnFrontViewItem", "typed");
      await cover();
      await pause(2);
      await ask("invalidateFrontViewItem");
      await back();
      await pause(5);
      expect(state().frontViewItemModal).toBe("edit");
      expect(state().frontViewItemForm.title).toBe("typed");
    });
  });

  test("leaves the dialog of another record open that it was left with", async () => {
    await stackOf(detailOf(ann), place, async ({ cover, back }) => {
      await ask("editFrontViewItem", bob);
      await ask("setTitleOnFrontViewItem", "typed");
      await cover();
      await pause(2);
      await ask("invalidateFrontViewItem");
      await back();
      await pause(5);
      expect(state().frontViewItemModal).toBe("edit");
      expect(state().frontViewItemForm).toMatchObject({ id: bob, title: "typed" });
    });
  });

  test("has its own record again where such a dialog was closed on it", async () => {
    await stackOf(detailOf(ann), place, async ({ cover, back, shown }) => {
      await ask("newFrontViewItem");
      await ask("resetFrontViewItem");
      await cover();
      await back();
      expect(shown()).toEqual(["Ann"]);
    });
  });

  test("stays at the record it went on to by itself, until a page over it opens one", async () => {
    await stackOf(detailOf(ann), place, async ({ cover, back, shown }) => {
      await ask("viewFrontViewItem", bob);
      await cover();
      await back();
      expect(shown()).toEqual(["Bob"]);
      await cover();
      await ask("newFrontViewItem");
      await back();
      expect(shown()).toEqual(["Ann"]);
    });
  });

  test("drops what was still asked for on the page over it", async () => {
    await stackOf(detailOf(ann), place, async ({ cover, back, shown }) => {
      await cover();
      readMs = 20;
      void st.do.editFrontViewItem(bob);
      await back();
      await pause(40);
      expect(shown()).toEqual(["Ann"]);
      expect(state().frontViewItemModal).toBe("view");
    });
  });

  test("takes the newer of what it is served meanwhile and what it has", async () => {
    await stackOf(detailOf(ann), place, async ({ cover, back, redraw, shown }) => {
      await cover(pageOfBob());
      titles[ann] = "Anna";
      await pause(2);
      await redraw(detailOf(ann));
      titles[ann] = "an older one";
      await redraw(detailOf(ann, viewOf(ann, new Date(0))));
      await back();
      expect(shown()).toEqual(["Anna"]);
      expect(state().frontViewItem?.title).toBe("Anna");
    });
  });

  test("shows nobody what the one before had open", async () => {
    const tokenOf = (sub: string) => `x.${btoa(JSON.stringify({ appName: "frontviewtest", sub }))}.y`;
    session.jwt = tokenOf("mina");
    await stackOf(detailOf(ann), place, async ({ cover, back }) => {
      await cover(pageOfBob());
      session.jwt = tokenOf("joon");
      drawn = [];
      await back();
      expect(drawn).not.toContain("Ann");
      expect(state().frontViewItem?.id).not.toBe(ann);
    });
  });

  test("with two records comes back as it opened", async () => {
    const both = (
      <>
        {detailOf(ann)}
        {detailOf(bob)}
      </>
    );
    await stackOf(both, place, async ({ cover, back, shown }) => {
      const opened = shown();
      await cover();
      await back();
      expect(shown()).toEqual(opened);
      await cover();
      await ask("newFrontViewItem");
      await back();
      expect(shown()).toEqual(opened);
    });
  });

  test("has its own record open where the next page is given up before it came in", async () => {
    await stackOf(detailOf(ann), place, async ({ drawAhead, back, shown }) => {
      await drawAhead(pageOfBob());
      await back();
      expect(shown()).toEqual(["Ann"]);
      expect(state().frontViewItem?.id).toBe(ann);
      titles[ann] = "Anna";
      await drawAhead(pageOfBob());
      await pause(2);
      await ask("invalidateFrontViewItem");
      await back();
      await waitFor(() => shown()[0] === "Anna");
      expect(state().frontViewItem?.title).toBe("Anna");
    });
  });

  test("names the record in front to the assistant", async () => {
    const named = () => surface.snapshot().scopes.map(({ path, label }) => [path, label]);
    await stackOf(detailOf(ann), place, async ({ cover, back }) => {
      expect(named()).toEqual([["frontViewItem-view", "Ann"]]);
      await cover(pageOfBob());
      expect(named()).toEqual([["frontViewItem-view", "Bob"]]);
      await back();
      expect(named()).toEqual([["frontViewItem-view", "Ann"]]);
    });
  });
});

test("a page that is never under another follows the record that is open", async () => {
  await stackOf(detailOf(ann), places[0], async ({ shown }) => {
    await ask("viewFrontViewItem", bob);
    expect(shown()).toEqual(["Bob"]);
    await ask("newFrontViewItem");
    expect(shown()).toEqual([]);
  });
});
