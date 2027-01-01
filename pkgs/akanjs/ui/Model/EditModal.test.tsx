import "../../test/registerDom";
import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, Activity, type ReactNode, useEffect, useState } from "react";
import { AgenticSurface, AgentProvider } from "use-agentic";
import { allByRole, itemFixtureOf, l, mountSuspense, nameOf, setTestEnv, waitFor } from "../testHelpers.fixture";

let EditModal: typeof import("./EditModal").default;
let NewWrapper: typeof import("./NewWrapper").default;
let PageActivity: typeof import("akanjs/client").pageActivityContext.Provider;
let st: typeof import("akanjs/store").st;
let DraftStore: typeof import("akanjs/store").DraftStore;
let ItemFull: Awaited<ReturnType<typeof itemFixtureOf<"editModalTestItem">>>["Full"];
let makeStore: () => void;
let refetchOf: (id: string) => Promise<unknown> = async () => null;
let updateOf: (id: string) => Promise<unknown> = async () => null;

const slice = { refName: "editModalTestItem", sliceName: "editModalTestItem", argLength: 1 };
const inParent = { ...slice, sliceName: "editModalTestItemInParent" };

beforeAll(async () => {
  setTestEnv("editmodaltest");
  const { Full, storeMaker } = await itemFixtureOf("editModalTestItem");
  ItemFull = Full;
  const { pageActivityContext, registerClientRuntime } = await import("akanjs/client");
  PageActivity = pageActivityContext.Provider;
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map([["editModalTestItem", ["latest"]]]) },
  } as never);
  makeStore = storeMaker({
    root: "editModalRoot",
    calls: {
      editModalTestItem: mock((id: string) => refetchOf(id)),
      updateEditModalTestItem: mock((id: string) => updateOf(id)),
    },
  });
  ({ st, DraftStore } = await import("akanjs/store"));
  ({ default: EditModal } = await import("./EditModal"));
  ({ default: NewWrapper } = await import("./NewWrapper"));
});

const openFromParentTrigger = async (editors: ReactNode) => {
  makeStore();
  st.set({ editModalTestItemModal: null } as never);
  const surface = new AgenticSurface();
  const mounted = await mountSuspense(
    <AgentProvider surface={surface}>
      <NewWrapper slice={inParent}>
        <button type="button">new</button>
      </NewWrapper>
      {editors}
    </AgentProvider>,
  );
  const names = () => surface.snapshot().tools.map((tool) => tool.name);
  await waitFor(() => names().includes("newEditModalTestItemInParent"));
  await act(async () => {
    await surface.call("newEditModalTestItemInParent", {});
  });
  return mounted;
};

type Seed = Record<string, unknown>;
interface ItemForm {
  id: string | null;
  title: string;
}
interface ItemState {
  editModalTestItem: ItemForm | null;
  editModalTestItemForm: ItemForm;
  editModalTestItemModal: string | null;
  editModalTestItemFormDraft: { pending: { form: ItemForm } | null } | null;
}
interface ItemDo {
  setTitleOnEditModalTestItem: (title: string) => void;
  resetEditModalTestItem: () => void;
  newEditModalTestItem: (partial: Seed) => void;
  updateEditModalTestItemInForm: () => Promise<void>;
}
const itemState = () => st.get() as unknown as ItemState;
const itemDo = () => st.do as unknown as ItemDo;

const mountEditor = async (first: Seed, draft: boolean) => {
  let reseed: (seed: Seed) => void = () => undefined;
  const Host = () => {
    const [seed, setSeed] = useState(first);
    reseed = setSeed;
    return (
      <EditModal slice={slice} type="empty" edit={seed as never} draft={draft}>
        <div>item form</div>
      </EditModal>
    );
  };
  const mounted = await mountSuspense(
    <AgentProvider surface={new AgenticSurface()}>
      <Host />
    </AgentProvider>,
  );
  await waitFor(() => document.body.textContent?.includes("item form") ?? false);
  const rerender = (seed: Seed) =>
    act(async () => {
      reseed(seed);
    });
  const typeTitle = (title: string) =>
    act(async () => {
      itemDo().setTitleOnEditModalTestItem(title);
    });
  return { ...mounted, rerender, typeTitle };
};

const mountSeeded = async (first: Seed) => {
  makeStore();
  st.set({ editModalTestItemModal: null } as never);
  return mountEditor(first, false);
};

const itemId = "6ad7bb63f23a4492fe89855b";
const otherItemId = "6ad7bb63f23a4492fe89855c";
const editOf = (title: string, updatedAt: Date, id = itemId) => ({
  refName: "editModalTestItem",
  editModalTestItemObj: { id, title, updatedAt },
  editModalTestItemViewAt: new Date(),
});

describe("Model.EditModal", () => {
  test("names its dialog by the model where no title is given, and by the title where one is", async () => {
    const nameOfDialog = async (renderTitle?: () => string) => {
      const { unmount } = await openFromParentTrigger(
        <EditModal slice={inParent} renderTitle={renderTitle}>
          <div>form</div>
        </EditModal>,
      );
      const names = allByRole("dialog").map(nameOf);
      unmount();
      return names;
    };
    expect(await nameOfDialog()).toEqual(["Edit Modal Test Item"]);
    expect(await nameOfDialog(() => "A new item")).toEqual(["A new item"]);
  });

  test("keeps what was typed when the parent re-renders an equal new seed, and refills a changed one", async () => {
    const { rerender, typeTitle, unmount } = await mountSeeded({ title: "saved" });
    expect(itemState().editModalTestItemForm.title).toBe("saved");
    await typeTitle("typed");
    await rerender({ title: "saved" });
    expect(itemState().editModalTestItemForm.title).toBe("typed");
    await rerender({ title: "moved" });
    expect(itemState().editModalTestItemForm.title).toBe("moved");
    unmount();
  });

  test("keeps an edit form across a refresh of the same record version, and refills a newer one", async () => {
    const savedAt = new Date("2026-10-24T00:00:00.000Z");
    const { rerender, typeTitle, unmount } = await mountSeeded(editOf("saved", savedAt));
    expect(itemState().editModalTestItemForm).toMatchObject({ id: itemId, title: "saved" });
    await typeTitle("typed");
    await rerender(editOf("saved", new Date(savedAt)));
    expect(itemState().editModalTestItemForm.title).toBe("typed");
    await rerender(editOf("remote", new Date(savedAt.getTime() + 1_000)));
    expect(itemState().editModalTestItemForm.title).toBe("remote");
    unmount();
  });

  test("opens a fresh form for an equal seed once a submit or a cancel closed it", async () => {
    const { rerender, typeTitle, unmount } = await mountSeeded({ title: "saved" });
    await typeTitle("typed");
    await act(async () => {
      itemDo().resetEditModalTestItem();
    });
    expect(itemState().editModalTestItemModal).toBeNull();
    await rerender({ title: "saved" });
    expect(itemState()).toMatchObject({ editModalTestItemModal: "edit", editModalTestItemForm: { title: "saved" } });
    unmount();
  });

  test("leaves a form another editor of the model opened alone when an equal seed re-renders", async () => {
    const { rerender, unmount } = await mountSeeded(editOf("saved", new Date("2026-10-24T00:00:00.000Z")));
    await act(async () => {
      itemDo().newEditModalTestItem({ title: "other" });
    });
    await rerender(editOf("saved", new Date("2026-10-24T00:00:00.000Z")));
    expect(itemState().editModalTestItemForm).toMatchObject({ id: "", title: "other" });
    unmount();
  });

  test("opens a new form a trigger of another slice opened while no editor of that slice is on screen", async () => {
    const { unmount } = await openFromParentTrigger(
      <EditModal slice={slice}>
        <div>item form</div>
      </EditModal>,
    );
    await waitFor(() => document.body.textContent?.includes("item form") ?? false);
    expect(document.body.textContent).toContain("item form");
    unmount();
  });

  test("stays shut for a trigger of another slice while an editor of that slice is on screen to open it", async () => {
    const { unmount } = await openFromParentTrigger(
      <>
        <EditModal slice={slice}>
          <div>item form</div>
        </EditModal>
        <EditModal slice={inParent}>
          <div>parent form</div>
        </EditModal>
      </>,
    );
    await waitFor(() => document.body.textContent?.includes("parent form") ?? false);
    expect(document.body.textContent).toContain("parent form");
    expect(document.body.textContent).not.toContain("item form");
    unmount();
  });
});

test("a page brings its new form also where another slice's dialog is still open under it", async () => {
  let cover = () => undefined as void;
  const Stack = () => {
    const [isCovered, setCovered] = useState(false);
    cover = () => setCovered(true);
    return (
      <>
        <PageActivity value={{ activity: isCovered ? "prev" : "current", focused: !isCovered }}>
          <EditModal slice={inParent} draft={false}>
            <div>parent form</div>
          </EditModal>
        </PageActivity>
        {isCovered ? (
          <EditModal slice={slice} type="form" edit={{ title: "page" } as never} draft={false} renderSubmit={false}>
            <div>page form</div>
          </EditModal>
        ) : null}
      </>
    );
  };
  const { unmount } = await openFromParentTrigger(<Stack />);
  expect(document.body.textContent).toContain("parent form");
  await act(async () => cover());
  expect(document.body.textContent).toContain("page form");
  await waitFor(() => !document.body.textContent?.includes("parent form"));
  unmount();
});

describe("a page's form that is left for another page", () => {
  const savedAt = new Date("2026-10-24T00:00:00.000Z");
  const leaveFormFor = async (edit: Seed, next: ReactNode) => {
    makeStore();
    st.set({ editModalTestItemModal: null } as never);
    let leave = () => undefined as void;
    const Pages = () => {
      const [isLeft, setLeft] = useState(false);
      leave = () => setLeft(true);
      if (isLeft) return <section key="next">{next}</section>;
      return (
        <section key="form">
          <EditModal slice={slice} type="form" edit={edit as never} draft={false} renderSubmit={false}>
            <div>page form</div>
          </EditModal>
        </section>
      );
    };
    const mounted = await mountSuspense(
      <AgentProvider surface={new AgenticSurface()}>
        <Pages />
      </AgentProvider>,
    );
    await waitFor(() => document.body.textContent?.includes("page form") ?? false);
    await act(async () => leave());
    return mounted;
  };

  test("opens no dialog of the same model there, for a new record and for a stored one", async () => {
    for (const [edit, id] of [
      [{ title: "saved" }, undefined],
      [editOf("saved", savedAt), itemId],
    ] as const) {
      const { unmount } = await leaveFormFor(
        edit,
        <EditModal slice={slice} id={id} draft={false}>
          <div>dialog form</div>
        </EditModal>,
      );
      expect(itemState().editModalTestItemModal).toBeNull();
      expect(document.body.textContent).not.toContain("dialog form");
      unmount();
    }
  });

  test("opens again on the same version after a detail page of any record", async () => {
    const { default: LoadView } = await import("../Load/View");
    for (const id of [itemId, otherItemId]) {
      makeStore();
      st.set({ editModalTestItemModal: null } as never);
      const view = { ...editOf("saved", savedAt, id), editModalTestItemViewAt: new Date() };
      let go = (_: "form" | "detail") => undefined as void;
      const Pages = () => {
        const [at, setAt] = useState<"form" | "detail">("form");
        go = setAt;
        if (at === "detail") return <LoadView view={view as never} renderView={() => <div>detail</div>} />;
        return (
          <EditModal slice={slice} type="form" edit={editOf("saved", savedAt) as never} renderSubmit={false}>
            <div>page form</div>
          </EditModal>
        );
      };
      const { unmount } = await mountSuspense(
        <AgentProvider surface={new AgenticSurface()}>
          <Pages />
        </AgentProvider>,
      );
      await waitFor(() => document.body.textContent?.includes("page form") ?? false);
      await act(async () => go("detail"));
      expect(document.body.textContent).toContain("detail");
      await act(async () => go("form"));
      expect(document.body.textContent).toContain("page form");
      unmount();
    }
  });

  test("leaves the next page's own form of the same model open", async () => {
    for (const edit of [{ title: "saved" }, editOf("saved", savedAt)]) {
      const { unmount } = await leaveFormFor(
        edit,
        <EditModal slice={slice} type="form" edit={edit as never} draft={false} renderSubmit={false}>
          <div>next form</div>
        </EditModal>,
      );
      expect(itemState().editModalTestItemModal).toBe("edit");
      expect(document.body.textContent).toContain("next form");
      unmount();
    }
  });
});

describe("a dialog somebody asks for after a page's form", () => {
  const savedAt = new Date("2026-10-24T00:00:00.000Z");
  const seeds: [string, Seed, string | undefined][] = [
    ["a new form", { title: "saved" }, undefined],
    ["a record's form", editOf("saved", savedAt), itemId],
  ];
  const ask = (action: string, ...args: unknown[]) =>
    (st.do as unknown as Record<string, (...args: unknown[]) => unknown>)[action](...args);
  const open = (id: string | undefined) =>
    id ? ask("editEditModalTestItem", id) : ask("newEditModalTestItem", { title: "asked" });
  const text = () => document.body.textContent ?? "";
  const Asking = ({ id }: { id: string | undefined }) => {
    useEffect(() => void open(id), []);
    return null;
  };
  const show = async (
    edit: Seed,
    { beside, next, last }: { beside?: ReactNode; next?: ReactNode; last?: ReactNode },
  ) => {
    makeStore();
    st.set({ editModalTestItemModal: null } as never);
    refetchOf = async (id) => new ItemFull().set({ id, title: "asked", updatedAt: savedAt } as never);
    let leave = () => undefined as void;
    const Pages = () => {
      const [left, setLeft] = useState(0);
      leave = () => setLeft((was) => was + 1);
      if (left) return <section key={left}>{left === 1 ? next : last}</section>;
      return (
        <section key="form">
          <EditModal slice={slice} type="form" edit={edit as never} draft={false} renderSubmit={false}>
            <div>page form</div>
          </EditModal>
          {beside}
        </section>
      );
    };
    const mounted = await mountSuspense(
      <AgentProvider surface={new AgenticSurface()}>
        <Pages />
      </AgentProvider>,
    );
    await waitFor(() => text().includes("page form"));
    return { ...mounted, leave: () => act(async () => leave()) };
  };
  const dialogOf = (id: string | undefined, modal?: string) => (
    <EditModal slice={slice} id={id} modal={modal} draft={false}>
      <div>dialog form</div>
    </EditModal>
  );

  for (const [what, edit, id] of seeds) {
    test(`opens where the next page opens it as it comes, after ${what}`, async () => {
      const next = (
        <>
          {dialogOf(id)}
          <Asking id={id} />
        </>
      );
      const { leave, unmount } = await show(edit, { next });
      await leave();
      await waitFor(() => text().includes("dialog form"));
      expect(itemState()).toMatchObject({ editModalTestItemModal: "edit", editModalTestItemForm: { title: "asked" } });
      unmount();
    });

    test(`opens where the app opens it and then leaves ${what}`, async () => {
      const { leave, unmount } = await show(edit, { next: dialogOf(id) });
      await act(async () => void (await open(id)));
      await leave();
      expect(itemState().editModalTestItemModal).toBe("edit");
      expect(text()).toContain("dialog form");
      unmount();
    });

    test(`opens by \`set<Model>Modal\`, under a name of its own beside ${what} and under any after it`, async () => {
      const { leave, unmount } = await show(edit, { beside: dialogOf(id, "more"), next: dialogOf(id) });
      await act(async () => void ask("setEditModalTestItemModal", "more"));
      expect(text()).toContain("dialog form");
      await act(async () => void ask("setEditModalTestItemModal", "edit"));
      expect(text()).not.toContain("dialog form");
      await leave();
      expect(text()).not.toContain("dialog form");
      await act(async () => void ask("setEditModalTestItemModal", "edit"));
      expect(text()).toContain("dialog form");
      unmount();
    });

    test(`is no matter for a next page that goes on with ${what} in place`, async () => {
      const next = (
        <EditModal slice={slice} id={id} type="form" draft={false} renderSubmit={false}>
          <div>second step</div>
        </EditModal>
      );
      const { leave, unmount } = await show(edit, { next, last: dialogOf(id) });
      await act(async () => itemDo().setTitleOnEditModalTestItem("typed"));
      await leave();
      expect(text()).toContain("second step");
      expect(itemState()).toMatchObject({ editModalTestItemModal: "edit", editModalTestItemForm: { title: "typed" } });
      await leave();
      expect(text()).not.toContain("dialog form");
      expect(itemState().editModalTestItemModal).toBeNull();
      unmount();
    });

    const overIn = async ({ beside, hides }: { beside?: ReactNode; hides?: boolean } = {}) => {
      makeStore();
      st.set({ editModalTestItemModal: null } as never);
      refetchOf = async (id) => new ItemFull().set({ id, title: "asked", updatedAt: savedAt } as never);
      let cover = (_: boolean) => undefined as void;
      const Stack = () => {
        const [isCovered, setCovered] = useState(false);
        cover = setCovered;
        return (
          <>
            <Activity mode={isCovered && hides ? "hidden" : "visible"}>
              <PageActivity
                value={{ activity: !isCovered ? "current" : hides ? "hidden" : "prev", focused: !isCovered }}
              >
                <EditModal slice={slice} type="form" edit={edit as never} draft={false} renderSubmit={false}>
                  <div>page form</div>
                </EditModal>
                {beside}
              </PageActivity>
            </Activity>
            {isCovered ? (
              <>
                {dialogOf(id)}
                {dialogOf(id ? undefined : itemId)}
              </>
            ) : null}
          </>
        );
      };
      const { unmount } = await mountSuspense(
        <AgentProvider surface={new AgenticSurface()}>
          <Stack />
        </AgentProvider>,
      );
      await waitFor(() => text().includes(beside ? "second form" : "page form"));
      await act(async () => itemDo().setTitleOnEditModalTestItem("typed"));
      await act(async () => cover(true));
      return { unmount, back: () => act(async () => cover(false)), cover: () => act(async () => cover(true)) };
    };
    const held = () => ({
      modal: itemState().editModalTestItemModal,
      id: itemState().editModalTestItemForm.id || null,
      title: itemState().editModalTestItemForm.title,
      isShown: text().includes("page form"),
    });

    for (const [how, hides] of [
      ["kept", false],
      ["kept and hid", true],
    ] as const)
      for (const [which, own] of [
        ["of the same one", id],
        ["of another", id ? undefined : itemId],
      ] as const)
        for (const isClosed of [true, false])
          test(`over a page an app ${how} gives ${what} back, ${which} and ${isClosed ? "closed" : "open"} as its page goes`, async () => {
            const { back, unmount } = await overIn({ hides });
            await act(async () => void (await open(own)));
            expect(text()).toContain("dialog form");
            if (isClosed) await act(async () => void ask("setEditModalTestItemModal", null));
            await back();
            expect(held()).toEqual({ modal: "edit", id: id ?? null, title: "saved", isShown: true });
            unmount();
          });

    if (id)
      for (const hides of [false, true])
        test(`a page an app ${hides ? "kept and hid" : "kept"} reads ${what} again once it was saved over it`, async () => {
          const { back, unmount } = await overIn({ hides });
          await act(async () => void (await open(id)));
          updateOf = async () => new ItemFull().set({ id, title: "asked", updatedAt: new Date() } as never);
          await act(async () => itemDo().setTitleOnEditModalTestItem("asked"));
          await act(async () => void (await itemDo().submitEditModalTestItem()));
          expect(text()).not.toContain("dialog form");
          await back();
          await waitFor(() => held().title === "asked");
          expect(held()).toEqual({ modal: "edit", id, title: "asked", isShown: true });
          unmount();
        });

    test(`a page an app kept and hid opens ${what} anew where it was closed before`, async () => {
      const { back, cover, unmount } = await overIn({ hides: true });
      await back();
      await act(async () => itemDo().resetEditModalTestItem());
      expect(text()).not.toContain("page form");
      await cover();
      await back();
      expect(held()).toEqual({ modal: "edit", id: id ?? null, title: "saved", isShown: true });
      unmount();
    });

    test(`a second editor beside ${what} on a page an app kept still holds what was typed in it`, async () => {
      const { back, unmount } = await overIn({
        beside: (
          <EditModal
            slice={slice}
            type="form"
            modal="more"
            edit={{ title: "second" } as never}
            draft={false}
            renderSubmit={false}
          >
            <div>second form</div>
          </EditModal>
        ),
      });
      await back();
      expect(text()).toContain("second form");
      expect(held()).toEqual({ modal: "more", id: null, title: "typed", isShown: false });
      unmount();
    });

    test(`a detail page over a page an app kept gives ${what} back with what was typed`, async () => {
      const { back, unmount } = await overIn();
      await act(async () => void ask("setEditModalTestItemModal", "view"));
      expect(text()).not.toContain("page form");
      await back();
      expect(held()).toEqual({ modal: "edit", id: id ?? null, title: "typed", isShown: true });
      unmount();
    });
  }
});

test("a page that waited behind a dialog of its record goes on with what was typed there", async () => {
  makeStore();
  st.set({ editModalTestItemModal: null } as never);
  const savedAt = new Date("2026-10-24T00:00:00.000Z");
  const edit = editOf("saved", savedAt);
  refetchOf = async (id) => new ItemFull().set({ id, title: "saved", updatedAt: savedAt } as never);
  let turn = (_: "list" | "waits" | "front") => undefined as void;
  const Stack = () => {
    const [at, setAt] = useState<"list" | "waits" | "front">("list");
    turn = setAt;
    return (
      <>
        {at === "front" ? null : (
          <EditModal slice={slice} id={itemId} draft={false}>
            <div>dialog form</div>
          </EditModal>
        )}
        {at === "list" ? null : (
          <PageActivity value={{ activity: at === "front" ? "current" : "pending", focused: at === "front" }}>
            <EditModal slice={slice} type="form" edit={edit as never} draft={false} renderSubmit={false}>
              <div>page form</div>
            </EditModal>
          </PageActivity>
        )}
      </>
    );
  };
  const { unmount } = await mountSuspense(
    <AgentProvider surface={new AgenticSurface()}>
      <Stack />
    </AgentProvider>,
  );
  const { editEditModalTestItem } = st.do as unknown as { editEditModalTestItem: (id: string) => Promise<void> };
  await act(async () => await editEditModalTestItem(itemId));
  await act(async () => itemDo().setTitleOnEditModalTestItem("typed"));
  for (const at of ["waits", "front"] as const) await act(async () => turn(at));
  expect(document.body.textContent).toContain("page form");
  expect(itemState().editModalTestItemModal).toBe("edit");
  expect(itemState().editModalTestItemForm.title).toBe("typed");
  unmount();
});

describe("Model.EditModal seeding while a save is in flight", () => {
  const savedAt = new Date("2026-10-24T00:00:00.000Z");
  const holdUpdate = () => {
    let answer: (record: Seed) => void = () => undefined;
    updateOf = () =>
      new Promise((resolve) => {
        answer = (record) => resolve(new ItemFull().set(record as never));
      });
    return (record: Seed) =>
      act(async () => {
        answer(record);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
  };

  afterEach(() => {
    updateOf = async () => null;
  });

  const seeds: [string, string, string][] = [
    ["another record", otherItemId, "payload"],
    ["a newer version of the saved record", itemId, "typed"],
  ];
  for (const [what, seededId, openTitle] of seeds)
    test(`keeps the edit form a page payload seeds for ${what} while update<Model>InForm saves`, async () => {
      const { rerender, typeTitle, unmount } = await mountSeeded(editOf("saved", savedAt));
      await typeTitle("typed");
      const landUpdate = holdUpdate();
      let saving: Promise<void> = Promise.resolve();
      await act(async () => {
        saving = itemDo().updateEditModalTestItemInForm();
      });
      await rerender(editOf("payload", new Date(savedAt.getTime() + 1_000), seededId));
      expect(itemState().editModalTestItemForm).toMatchObject({ id: seededId, title: "payload" });
      await landUpdate({ id: itemId, title: "typed", updatedAt: new Date(savedAt.getTime() + 2_000) });
      await saving;
      expect(itemState()).toMatchObject({
        editModalTestItem: { id: seededId, title: openTitle },
        editModalTestItemModal: "edit",
        editModalTestItemForm: { id: seededId, title: "payload" },
      });
      expect(document.body.textContent).toContain("item form");
      unmount();
    });
});

describe("Model.EditModal form drafts", () => {
  const savedAt = new Date("2026-10-24T00:00:00.000Z");

  const startDrafts = () => {
    makeStore();
    st.set({ editModalTestItemModal: null, editModalTestItemFormDraft: null } as never);
    localStorage.clear();
  };
  const storedFormOf = (id: string) => {
    const raw = localStorage.getItem(DraftStore.keyOf("editModalTestItem", DraftStore.editScope(id)));
    return raw ? (JSON.parse(raw) as { form: ItemForm }).form : null;
  };
  const pastDraftDebounce = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 450));
    });
  const holdRefetch = (record: Seed) => {
    let release: () => void = () => undefined;
    refetchOf = () =>
      new Promise((resolve) => {
        release = () => resolve(new ItemFull().set(record as never));
      });
    return () =>
      act(async () => {
        release();
      });
  };
  const replayedFromCache = async <T,>(open: () => Promise<T>) => {
    globalThis.__AKAN_RSC_IS_FROM_CACHE__ = () => true;
    try {
      return await open();
    } finally {
      globalThis.__AKAN_RSC_IS_FROM_CACHE__ = undefined;
    }
  };
  const leave = async ({ unmount }: { unmount: () => void }) => {
    unmount();
    await act(async () => undefined);
  };

  afterEach(() => {
    refetchOf = async () => null;
    st.set({ editModalTestItemModal: null, editModalTestItemFormDraft: null } as never);
    localStorage.clear();
  });

  test("restores the draft when Back replays the edit page and its refetch outlasts the save delay", async () => {
    startDrafts();
    const first = await mountEditor(editOf("saved", savedAt), true);
    await first.typeTitle("typed");
    await pastDraftDebounce();
    expect(storedFormOf(itemId)?.title).toBe("typed");
    await leave(first);

    const releaseRefetch = holdRefetch({ id: itemId, title: "saved", updatedAt: savedAt });
    const back = await replayedFromCache(() => mountEditor(editOf("saved", savedAt), true));
    await pastDraftDebounce();
    await releaseRefetch();
    expect(storedFormOf(itemId)?.title).toBe("typed");
    expect(itemState().editModalTestItemForm.title).toBe("typed");
    back.unmount();
  });

  test("keeps what was typed when a replayed edit page is rendered again with the version its refetch read", async () => {
    startDrafts();
    const newer = new Date(savedAt.getTime() + 1_000);
    const releaseRefetch = holdRefetch({ id: itemId, title: "remote", updatedAt: newer });
    const editor = await replayedFromCache(() => mountEditor(editOf("saved", savedAt), false));
    await releaseRefetch();
    expect(itemState().editModalTestItemForm.title).toBe("remote");
    await editor.typeTitle("remote, typed");
    await editor.rerender(editOf("remote", newer));
    expect(itemState().editModalTestItemForm.title).toBe("remote, typed");
    editor.unmount();
  });

  test("keeps the offered draft stored when a refresh refills the form with a newer version", async () => {
    startDrafts();
    const editor = await mountEditor(editOf("saved", savedAt), true);
    await editor.typeTitle("typed");
    await pastDraftDebounce();
    await editor.typeTitle("typed more");
    await editor.rerender(editOf("remote", new Date(savedAt.getTime() + 1_000)));
    expect(itemState().editModalTestItemForm.title).toBe("remote");
    await pastDraftDebounce();
    expect(storedFormOf(itemId)?.title).toBe("typed more");
    expect(itemState().editModalTestItemFormDraft?.pending?.form.title).toBe("typed more");
    editor.unmount();
  });

  test("never stores another record's form under the draft of the record edited before it", async () => {
    startDrafts();
    const first = await mountEditor(editOf("saved", savedAt), true);
    await first.typeTitle("typed");
    await pastDraftDebounce();
    await leave(first);

    const releaseRefetch = holdRefetch({ id: otherItemId, title: "other", updatedAt: savedAt });
    const other = await replayedFromCache(() => mountEditor(editOf("other", savedAt, otherItemId), true));
    await pastDraftDebounce();
    await releaseRefetch();
    expect(storedFormOf(itemId)).toMatchObject({ id: itemId, title: "typed" });
    await leave(other);

    const again = await mountEditor(editOf("saved", savedAt), true);
    expect(itemState().editModalTestItemForm).toMatchObject({ id: itemId, title: "typed" });
    expect(document.body.textContent).toContain("item form");
    again.unmount();
  });
});
