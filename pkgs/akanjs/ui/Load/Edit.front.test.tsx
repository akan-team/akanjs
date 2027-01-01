import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, test } from "bun:test";
import { act } from "react";
import type { Screen } from "../../webkit/csrFrame.fixture";
import { idOf, jwtOf, type StackedUnits, stackedUnits } from "./stackedUnits.fixture";

let { slice, open, elapse, close, session, setAuth, resetAuth } = {} as StackedUnits;
let Edit: typeof import("./Edit").default;
beforeAll(async () => {
  ({ slice, open, elapse, close, session, setAuth, resetAuth } = await stackedUnits());
  ({ default: Edit } = await import("./Edit"));
  //? `Edit` loads it as it first draws, which the clock of these tests does not wait for.
  await import("../Model/EditModal");
});
beforeEach(() => {
  session.jwt = tokenOf("mina");
});
afterEach(async () => await close());
afterAll(() => void jest.useRealTimers());

const tokenOf = (sub: string) => jwtOf(sub, { self: { id: sub } });
const whoNow = () =>
  session.jwt ? (JSON.parse(atob(session.jwt.split(".")[1] ?? "")) as { sub: string }).sub : "visitor";
const savedAt = new Date("2026-12-31T00:00:00.000Z");
const seeds = {
  "a new form": () => ({ title: `for ${whoNow()}` }),
  "a record": () => ({
    refName: "stackItem",
    stackItemObj: { id: idOf("shared"), title: `for ${whoNow()}`, updatedAt: savedAt },
    stackItemViewAt: new Date(),
  }),
};
const Title = () => (slice as unknown as { use: { stackItemForm: () => { title: string } } }).use.stackItemForm().title;
const pageOf = (segment: string, draw: Screen["draw"]): Screen => ({
  segment,
  draw,
  config: { transition: "stack", cache: false },
});
const openForm = async (seedOf: () => object) => {
  const app = open("/a", [
    pageOf("a", async () => <main data-page="a">start</main>),
    pageOf("front", async () => (
      <main data-page="front">
        <Edit
          slice={{ refName: "stackItem", sliceName: "stackItem", argLength: 1 }}
          type="form"
          edit={seedOf() as never}
          draft={false}
        >
          <p>
            <Title />
          </p>
        </Edit>
      </main>
    )),
  ]);
  await elapse(1_000);
  await app.push("/front");
  await elapse(1_500);
  return app;
};
const type = (title: string) => act(async () => slice.do.setTitleOnStackItem(title));

describe.each(Object.entries(seeds))("the form of the page in front, %s", (_, seedOf) => {
  test.each([
    ["somebody else signs in", () => setAuth({ jwt: tokenOf("joon") })],
    [
      "somebody else signs in in another tab",
      () => {
        session.jwt = tokenOf("joon");
        window.dispatchEvent(new CustomEvent("akan:auth", { detail: { fromTab: true } }));
      },
    ],
    ["the person signs out", () => resetAuth()],
  ])("stays as drawn without what was typed as %s, and is read anew once it is left", async (_, move) => {
    const app = await openForm(seedOf);
    expect(app.on("front")).toEqual(["for mina"]);
    await type("of mina");
    expect(app.on("front")).toEqual(["of mina"]);
    await act(async () => move());
    await elapse(1_000);
    expect(app.on("front")).toEqual(["for mina"]);
    await type("of the next");
    await elapse(1_000);
    expect(app.on("front")).toEqual(["of the next"]);
    await app.back();
    await elapse(1_500);
    await app.push("/front");
    await elapse(1_500);
    expect(app.on("front")).toEqual([`for ${whoNow()}`]);
  });
});
