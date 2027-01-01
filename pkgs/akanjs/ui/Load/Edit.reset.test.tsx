import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, test } from "bun:test";
import { act } from "react";
import type { Screen } from "../../webkit/csrFrame.fixture";
import { idOf, jwtOf, type StackedUnits, stackedUnits } from "./stackedUnits.fixture";

let { slice, open, elapse, close, lab, session, setAuth, resetAuth } = {} as StackedUnits;
let Edit: typeof import("./Edit").default;
let st: typeof import("akanjs/store").st;
beforeAll(async () => {
  ({ slice, open, elapse, close, lab, session, setAuth, resetAuth } = await stackedUnits());
  ({ default: Edit } = await import("./Edit"));
  ({ st } = await import("akanjs/store"));
  //? `Edit` loads it as it first draws, which the clock of these tests does not wait for.
  await import("../Model/EditModal");
});
const tokenOf = (sub: string) => jwtOf(sub, { self: { id: sub } });
beforeEach(() => {
  localStorage.clear();
  session.jwt = tokenOf("bob");
});
afterEach(async () => {
  await act(async () => void resetAuth());
  await close();
});
afterAll(() => void jest.useRealTimers());

const recordOf = (title: string) => ({
  refName: "stackItem",
  stackItemObj: { id: idOf("shared"), title, updatedAt: new Date("2026-12-31T00:00:00.000Z") },
  stackItemViewAt: new Date(),
});
const Title = () => (st.use as unknown as { stackItemForm: () => { title: string } }).stackItemForm().title;
const formOf = (segment: string, editOf: (id?: string) => object): Screen => ({
  segment,
  draw: async ({ id }: { id?: string }) => (
    <main data-page={segment}>
      <Edit
        slice={{ refName: "stackItem", sliceName: "stackItem", argLength: 1 }}
        type="form"
        edit={editOf(id) as never}
        onSubmit="reset"
      >
        <p data-field="title">
          <Title />
        </p>
      </Edit>
    </main>
  ),
  config: { transition: "stack", cache: false },
});
const plain: Screen = {
  segment: "plain",
  draw: async () => <main data-page="plain">plain</main>,
  config: { transition: "stack", cache: false },
};
const settled = () => elapse(1_500);
const type = async (title: string) => {
  await act(async () => slice.do.setTitleOnStackItem(title));
  await settled();
};
const start = async (path: string, ...screens: Screen[]) => {
  const app = open(path, [...screens, plain]);
  await settled();
  const on = (segment: string) => app.pageOf(segment)?.querySelector('[data-field="title"]')?.textContent ?? null;
  const save = (segment: string) =>
    act(async () => app.pageOf(segment)?.querySelector<HTMLButtonElement>("button")?.click());
  const go = async (move: "back" | `/${string}`) => {
    await (move === "back" ? app.back() : app.push(move));
    await settled();
  };
  return { on, save, go };
};
const given = () => ({ title: "given" });
const modal = () => slice.get().stackItemModal;

describe("a page whose form a save resets", () => {
  for (const [what, editOf, after] of [
    ["a new form", given, "given"],
    ["a record", () => recordOf("stored"), "typed"],
  ] as const)
    test(`shows ${what} again, also as it comes back from under another page`, async () => {
      const { on, save, go } = await start("/form", formOf("form", editOf));
      await type("typed");
      await save("form");
      await settled();
      expect(on("form")).toBe(after);
      await type("typed next");
      await go("/plain");
      await go("back");
      expect(on("form")).toBe("typed next");
    });

  test("leaves the form of a page that is open by the time the save is done", async () => {
    const { on, save, go } = await start(
      "/form",
      formOf("form", given),
      formOf("other", () => ({ title: "other" })),
    );
    await type("typed");
    lab.saveMs = 2_000;
    await save("form");
    await go("/other");
    await type("typed on the other");
    await elapse(2_000);
    expect(on("other")).toBe("typed on the other");
    await go("back");
    expect(on("form")).toBe("given");
  });

  test("opens nothing over a page without one, and is there again after it", async () => {
    const { on, save, go } = await start("/form", formOf("form", given));
    await type("typed");
    lab.saveMs = 2_000;
    await save("form");
    await go("/plain");
    await elapse(2_000);
    expect(modal()).toBeNull();
    await go("back");
    expect(on("form")).toBe("given");
  });

  test("leaves what was typed in the form of the page under it", async () => {
    const { on, save, go } = await start(
      "/form",
      formOf("form", given),
      formOf("other", () => ({ title: "other" })),
    );
    await type("typed");
    await go("/other");
    await type("typed on the other");
    await save("other");
    await settled();
    expect(on("other")).toBe("other");
    await go("back");
    expect(on("form")).toBe("typed");
  });

  test("shows the form of its address, where it stays mounted from one to the next (`remount: false`)", async () => {
    const room = formOf("room", (id) => ({ title: `room ${id}` }));
    const { on, save, go } = await start("/room/1", {
      ...room,
      param: "id",
      config: { transition: "none", remount: false },
    });
    for (const id of ["1", "2"]) {
      if (id === "2") await go("/room/2");
      await type(`typed ${id}`);
      await save("room");
      await settled();
      expect(on("room")).toBe(`room ${id}`);
      await type(`typed next ${id}`);
    }
    await go("back");
    expect(on("room")).toBe("typed next 1");
  });
});

describe("a page whose form is left by one person for the next", () => {
  for (const [what, editOf] of [
    ["a new form", given],
    ["a record", () => recordOf("given")],
  ] as const)
    test(`keeps what the next one types in ${what}, and none of it from the one before`, async () => {
      const { on, go } = await start("/form", formOf("form", editOf));
      await type("of bob");
      await act(async () => void setAuth({ jwt: tokenOf("ann") }));
      await settled();
      expect(on("form")).toBe("given");
      await type("of ann");
      await go("/plain");
      await go("/form?turn=2");
      expect(on("form")).toBe("of ann");
      await act(async () => void setAuth({ jwt: tokenOf("bob") }));
      await settled();
      await go("/plain");
      await go("/form?turn=3");
      expect(on("form")).not.toBe("of ann");
    });
});
