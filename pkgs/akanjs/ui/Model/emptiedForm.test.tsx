import "../../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode, useState } from "react";
import { AgenticSurface, AgentProvider } from "use-agentic";
import { itemFixtureOf, l, mountSuspense, setTestEnv, waitFor } from "../testHelpers.fixture";

const refName = "emptiedItem";
const slice = { refName, sliceName: refName, argLength: 1 };
const [itemId, otherId] = ["6ad7bb63f23a4492fe89855b", "6ad7bb63f23a4492fe89855c"];
const savedAt = new Date("2026-12-31T00:00:00.000Z");

interface Item {
  id: string | null;
  title: string;
}
interface ItemState {
  emptiedItemForm: Item;
  emptiedItemModal: string | null;
}
type Seed = Record<string, unknown>;

let Model: typeof import("./index").Model;
let Load: typeof import("../Load/index").Load;
let st: typeof import("akanjs/store").st;
let auth: typeof import("akanjs/client");
let makeStore: () => void;
let unmount: (() => void) | null = null;
const instance = { jwt: null as string | null };
const create = mock(async (data: object) => ({ id: otherId, ...data }));
const update = mock(async (id: string, data: object) => ({ id, ...data }));

beforeAll(async () => {
  setTestEnv("emptiedform");
  const { Full, storeMaker } = await itemFixtureOf(refName);
  auth = await import("akanjs/client");
  auth.registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: {
      sortKeyMap: new Map([[refName, ["latest"]]]),
      instance,
      setJwt: (jwt: string | null) => {
        instance.jwt = jwt || null;
      },
      updateEmptiedItem: update,
      removeEmptiedItem: async () => null,
    },
  } as never);
  const read = async (id: string) => new Full().set({ id, title: "saved", updatedAt: savedAt } as never);
  makeStore = storeMaker({
    root: "emptiedFormRoot",
    calls: { [refName]: mock(read), createEmptiedItem: create, updateEmptiedItem: update },
  });
  ({ st } = await import("akanjs/store"));
  ({ Model } = await import("./index"));
  ({ Load } = await import("../Load/index"));
});

const tokenOf = (id: string) =>
  `h.${btoa(JSON.stringify({ self: { id }, jti: Math.random(), exp: Date.now() / 1000 + 3_600 }))}.s`;
const signIn = (id: string) => {
  auth.setAuth({ jwt: tokenOf(id) });
};
const bobSignsIn = () => act(async () => signIn("bob"));

beforeEach(() => {
  auth.resetAuth();
  signIn("ann");
  makeStore();
  create.mockClear();
  update.mockClear();
});
afterEach(async () => {
  unmount?.();
  unmount = null;
  await act(async () => undefined);
});

const state = () => st.get() as unknown as ItemState;
const run = (action: string, ...args: unknown[]) =>
  act(async () => {
    await (st.do as unknown as Record<string, (...args: unknown[]) => Promise<void>>)[action](...args);
  });
const type = (title: string) => run("setTitleOnEmptiedItem", title);
const text = () => document.body.textContent ?? "";

/** A field that keeps what is typed to itself until it is left. */
const Words = () => {
  const [words, setWords] = useState("");
  const title = (st.use as unknown as { emptiedItemForm: () => Item }).emptiedItemForm().title;
  return (
    <button
      type="button"
      name="words"
      onClick={() => {
        setWords("and more");
      }}
    >
      [{title}]{words}
    </button>
  );
};
const typeWords = () => act(async () => document.querySelector<HTMLButtonElement>("button[name=words]")?.click());

const show = async (node: ReactNode) => {
  ({ unmount } = await mountSuspense(<AgentProvider surface={new AgenticSurface()}>{node}</AgentProvider>));
};
/** A page that is read again with another `edit`. */
const showPage = async (first: Seed, of: "form" | "modal" | "empty") => {
  let readAgain: (seed: Seed) => void = () => undefined;
  const Page = () => {
    const [edit, setEdit] = useState(first);
    readAgain = setEdit;
    return (
      <Load.Edit slice={slice} type={of} edit={edit as never}>
        <Words />
      </Load.Edit>
    );
  };
  await show(<Page />);
  await waitFor(() => text().includes("["));
  return (seed: Seed) =>
    act(async () => {
      readAgain(seed);
    });
};
const recordOf = (title: string, updatedAt = savedAt, id = itemId) => ({
  refName,
  emptiedItemObj: { id, title, updatedAt },
  emptiedItemViewAt: new Date(),
});

const press = async () => {
  await waitFor(() => !!document.querySelector("button"));
  await act(async () => document.querySelector<HTMLButtonElement>("button")?.click());
};

describe("a form on screen as the page passes to another person", () => {
  const Form = () => <Words />;
  const dialogs: [string, () => ReactNode, () => Promise<void>, string][] = [
    [
      "Model.New",
      () => (
        <Model.New slice={slice} partial={{ title: "given" }}>
          <Form />
        </Model.New>
      ),
      press,
      "given",
    ],
    [
      "Model.Edit",
      () => (
        <Model.Edit slice={slice} modelId={itemId}>
          <Form />
        </Model.Edit>
      ),
      press,
      "saved",
    ],
    [
      "Model.EditModal over `new<Model>`",
      () => (
        <Model.EditModal slice={slice}>
          <Form />
        </Model.EditModal>
      ),
      () => run("newEmptiedItem", { title: "given" }),
      "given",
    ],
    [
      "Model.EditModal over `edit<Model>`",
      () => (
        <Model.EditModal slice={slice} id={itemId}>
          <Form />
        </Model.EditModal>
      ),
      () => run("editEmptiedItem", itemId),
      "saved",
    ],
    [
      "Model.ViewEditModal",
      () => <Model.ViewEditModal slice={slice} renderView={() => null} renderTemplate={() => <Form />} />,
      () => run("editEmptiedItem", itemId),
      "saved",
    ],
  ];

  test.each(dialogs)("closes the dialog of %s, which opens again without what was typed", async (_, node, open, as) => {
    await show(node());
    await open();
    await waitFor(() => text().includes("["));
    await type("of ann");
    await typeWords();
    expect(text()).toContain("[of ann]and more");
    await bobSignsIn();
    expect(text()).not.toMatch(/\[|and more/);
    expect(state()).toMatchObject({ emptiedItemModal: null, emptiedItemForm: { title: as } });
    await open();
    await waitFor(() => text().includes("["));
    expect(text()).toContain(`[${as}]`);
    expect(text()).not.toMatch(/of ann|and more/);
  });

  test.each(dialogs)("keeps the dialog of %s for the person who is renewed", async (_, node, open) => {
    await show(node());
    await open();
    await waitFor(() => text().includes("["));
    await type("of ann");
    await typeWords();
    await act(async () => signIn("ann"));
    expect(text()).toContain("[of ann]and more");
  });

  const pages = (["form", "modal", "empty"] as const).flatMap((of) => [
    [`a new form, as ${of}`, of, { title: "given" }, "given"] as const,
    [`a record, as ${of}`, of, recordOf("saved"), "saved"] as const,
  ]);
  test.each(pages)("keeps the form that a page brings, as the page brought it: %s", async (_, of, edit, as) => {
    await showPage(edit, of);
    await type("of ann");
    await typeWords();
    expect(text()).toContain("[of ann]and more");
    await bobSignsIn();
    expect(text()).toContain(`[${as}]`);
    expect(text()).not.toMatch(/of ann|and more/);
    await type("of bob");
    await run("submitEmptiedItem");
    const isNew = !("refName" in edit);
    expect([create.mock.calls.length, update.mock.calls.length]).toEqual(isNew ? [1, 0] : [0, 1]);
  });

  test.each(pages)("leaves the next one the same page, read for them: %s", async (_, of, edit, as) => {
    const readAgain = await showPage(edit, of);
    await type("of ann");
    await bobSignsIn();
    await type("of bob");
    await readAgain({ ...edit });
    expect(text()).toContain("[of bob]");
    expect(as).not.toBe("of bob");
  });

  const moved = [
    ["a new form", { title: "given" }, { title: "for bob" }],
    ["a record", recordOf("saved"), recordOf("for bob", new Date("2027-01-01T00:00:00.000Z"))],
    ["another record", recordOf("saved"), recordOf("for bob", savedAt, otherId)],
  ] as const;
  for (const isBefore of [true, false])
    test.each(moved)(
      `shows the form the page brings for the next one, ${isBefore ? "read before" : "read after"} the account moves: %s`,
      async (_, edit, next) => {
        const readAgain = await showPage(edit, "form");
        await type("of ann");
        if (isBefore) await readAgain(next);
        await bobSignsIn();
        if (!isBefore) await readAgain(next);
        expect(text()).toContain("[for bob]");
        await type("of bob");
        await act(async () => signIn("bob"));
        expect(text()).toContain("[of bob]");
      },
    );

  test("leaves a dialog the next one opened at once", async () => {
    await show(dialogs[3][1]());
    await dialogs[3][2]();
    await waitFor(() => text().includes("["));
    await type("of ann");
    await act(async () => {
      signIn("bob");
      await (st.do as unknown as { editEmptiedItem: (id: string) => Promise<void> }).editEmptiedItem(itemId);
    });
    expect(state().emptiedItemModal).toBe("edit");
    expect(text()).toContain("[saved]");
  });

  test("leaves a dialog open whose words the app puts back as it signs somebody in", async () => {
    await show(dialogs[2][1]());
    await dialogs[2][2]();
    await waitFor(() => text().includes("["));
    await type("of ann");
    await act(async () => {
      const { emptiedItemForm } = state();
      signIn("bob");
      st.set({ emptiedItemForm } as never);
    });
    expect(text()).toContain("[of ann]");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    expect(text()).toContain("[of ann]");
  });
});
