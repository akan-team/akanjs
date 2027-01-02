import "../../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { AgenticSurface, AgentProvider } from "use-agentic";
import { allByRole, byRole, itemFixtureOf, l, mountSuspense, setTestEnv, waitFor } from "../testHelpers.fixture";

const refName = "goneOnItem";
const slice = { refName, sliceName: refName, argLength: 1 };
const id = "6ad7bb63f23a4492fe89855c";
interface Item {
  id: string;
  title: string;
  note: string;
}

let Model: typeof import("./index").Model;
let Load: typeof import("../Load/index").Load;
let Input: typeof import("../Input").Input;
let st: typeof import("akanjs/store").st;
let Full: Awaited<ReturnType<typeof itemFixtureOf>>["Full"];
let makeStore: () => void;
let unmount: (() => void) | null = null;
let stored = { id, title: "stored", note: "" };
let version = 1;
let answers: Promise<void>[] = [];
const recordNow = () => ({ ...stored, updatedAt: new Date(version * 1_000) });
const read = mock(async () => new Full().set(recordNow() as never));
const update = mock(
  async (_id: string, { title, note }: Record<"title" | "note", string | null>, _policy: { changed: string[] }) => {
    await answers.shift();
    stored = { id, title: title ?? "", note: note ?? "" };
    version += 1;
    return new Full().set(recordNow() as never);
  },
);

beforeAll(async () => {
  setTestEnv("goneon");
  const fixture = await itemFixtureOf(refName, (field) => ({ note: field(String, { default: "" }) }));
  ({ Full } = fixture);
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map([[refName, ["latest"]]]) },
  } as never);
  makeStore = fixture.storeMaker({ root: "goneOnRoot", calls: { [refName]: read, updateGoneOnItem: update } });
  ({ st } = await import("akanjs/store"));
  ({ Model } = await import("./index"));
  ({ Load } = await import("../Load/index"));
  ({ Input } = await import("../Input"));
  await import("./EditModal");
});
beforeEach(() => {
  localStorage.clear();
  [stored, version, answers] = [{ id, title: "stored", note: "" }, 1, []];
  makeStore();
});
afterEach(async () => {
  unmount?.();
  unmount = null;
  await act(async () => undefined);
});

const Fields = () => {
  const { use, do: run } = st as unknown as {
    use: { goneOnItemForm: () => Item };
    do: Record<string, (value: unknown) => void>;
  };
  const form = use.goneOnItemForm();
  return (
    <>
      <Input aria-label="title" value={form.title} onChange={(title) => run.setTitleOnGoneOnItem(title)} />
      <Input aria-label="note" value={form.note} onChange={(note) => run.setNoteOnGoneOnItem(note)} />
    </>
  );
};
const show = async (node: ReactNode) => {
  unmount?.();
  ({ unmount } = await mountSuspense(<AgentProvider surface={new AgenticSurface()}>{node}</AgentProvider>));
};
const fieldOf = (name: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`);
const shown = () => ["title", "note"].map((name) => fieldOf(name)?.value ?? null);
const type = (name: string, text: string) =>
  act(async () => {
    const field = fieldOf(name);
    if (!field) throw new Error(`no ${name} to type in`);
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, text);
    //? React listens for `input` only where the document has `oninput`; happy-dom's has none, so it reads at a key up.
    for (const event of ["input", "keyup"]) field.dispatchEvent(new Event(event, { bubbles: true }));
  });
/** Past the debounce of the submit check and of a draft. */
const settled = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 450))));
const buttonOf = () => allByRole("button").find((button) => button.textContent?.includes("base.updateModel"));
const bar = () => /base\.draft(Applied|Conflict)/.exec(document.body.textContent ?? "")?.[0] ?? null;
/** Saves the title as "sent" and types the note before the answer. */
const typeDuringSave = async () => {
  await type("title", "sent");
  await settled();
  const { promise, resolve } = Promise.withResolvers<void>();
  answers.push(promise);
  await act(async () => buttonOf()?.click());
  await type("note", "typed since");
  return () => act(async () => resolve());
};
const named = () => update.mock.calls.at(-1)?.[2].changed;

describe("what somebody types while their save is on its way", () => {
  test("is in the dialog of the record as they open it again, and is all that the next save tells", async () => {
    await show(
      <Model.Edit slice={slice} modelId={id}>
        <Fields />
      </Model.Edit>,
    );
    await waitFor(() => allByRole("button").length === 1);
    const open = async () => {
      await act(async () => byRole("button", "base.edit").click());
      await waitFor(() => !!fieldOf("title"));
      await settled();
    };
    await open();
    const answer = await typeDuringSave();
    await answer();
    await waitFor(() => !allByRole("dialog").length);
    expect(stored).toEqual({ id, title: "sent", note: "" });
    await open();
    expect(shown()).toEqual(["sent", "typed since"]);
    expect(bar()).toBe("base.draftApplied");
    await act(async () => buttonOf()?.click());
    await waitFor(() => !allByRole("dialog").length);
    expect(named()).toEqual(["note"]);
    expect(localStorage).toHaveLength(0);
  });

  const page = (props: object = {}) =>
    show(
      <Load.Edit
        slice={slice}
        type="form"
        edit={{ refName, goneOnItemObj: recordNow(), goneOnItemViewAt: new Date() } as never}
        {...props}
      >
        <Fields />
      </Load.Edit>,
    );
  const openPage = async (props?: object) => {
    await page(props);
    await waitFor(() => !!fieldOf("title"));
    await settled();
  };

  for (const [what, props, after] of [
    ["is in the form of the page as they come back to it", {}, ["typed since", "base.draftApplied"]],
    ["is gone where the form keeps no drafts", { draft: false }, ["", null]],
  ] as const)
    test(what, async () => {
      await openPage(props);
      const answer = await typeDuringSave();
      await answer();
      expect(fieldOf("title")).toBeNull();
      await openPage(props);
      expect([shown()[1], bar()]).toEqual([...after]);
    });

  test("stays in the form that the save brings again, which offers it no second time", async () => {
    await openPage({ onSubmit: "reset" });
    const answer = await typeDuringSave();
    await answer();
    expect([...shown(), bar()]).toEqual(["sent", "typed since", null]);
    await settled();
    expect([...shown(), bar()]).toEqual(["sent", "typed since", null]);
    expect(Object.keys(localStorage).filter((key) => key.startsWith("akan.draft."))).toHaveLength(1);
  });
});
