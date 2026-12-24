import "../../test/registerDom";
import { beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { byRole, itemFixtureOf, l, mountSuspense, setTestEnv, waitFor } from "../testHelpers.fixture";

let Model: {
  EditModal: typeof import("./EditModal").default;
  Remove: typeof import("./Remove").default;
  ViewEditModal: typeof import("./ViewEditModal").default;
  ViewModal: typeof import("./ViewModal").default;
};
let makeStore: () => void;
let st: typeof import("akanjs/store").st;

const slice = { refName: "callerTestItem", sliceName: "callerTestItem", argLength: 1 };
const modelId = "aaaaaaaaaaaaaaaaaaaaaa01";

beforeAll(async () => {
  setTestEnv("modalcallerstest");
  const { Full, storeMaker } = await itemFixtureOf("callerTestItem");
  const { registerClientRuntime } = await import("akanjs/client");
  const calls = { callerTestItem: mock(async (id: string) => new Full({ id, title: "Ada" })) };
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map([["callerTestItem", ["latest"]]]) },
  } as never);
  makeStore = storeMaker({ root: "modalCallersRoot", calls });
  ({ st } = await import("akanjs/store"));
  Model = {
    EditModal: (await import("./EditModal")).default,
    Remove: (await import("./Remove")).default,
    ViewEditModal: (await import("./ViewEditModal")).default,
    ViewModal: (await import("./ViewModal")).default,
  };
});
beforeEach(() => makeStore());

const dialog = () => document.querySelector('[role="dialog"]');
const storeDo = (action: string, ...args: unknown[]) =>
  act(async () => await (st.do as unknown as Record<string, (...args: unknown[]) => Promise<void>>)[action](...args));

describe("each modal of Model.*, whose parent now decides that it closes", () => {
  const opensAndCloses = async (node: ReactNode, open: () => void | Promise<void>) => {
    const { unmount } = await mountSuspense(node);
    const dismissals = [
      () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })),
      () => byRole("button", "base.close").click(),
      () => dialog()?.parentElement?.click(),
    ];
    try {
      for (const dismiss of dismissals) {
        await open();
        await waitFor(() => !!dialog());
        expect(dialog()).not.toBeNull();
        act(() => void dismiss());
        await waitFor(() => !dialog());
        expect(dialog()).toBeNull();
      }
    } finally {
      unmount();
    }
  };

  test("ViewModal", async () => {
    await opensAndCloses(<Model.ViewModal slice={slice} renderView={() => <p>Ada</p>} />, () =>
      storeDo("viewCallerTestItem", modelId),
    );
  });

  test("ViewEditModal", async () => {
    await opensAndCloses(
      <Model.ViewEditModal slice={slice} renderView={() => <p>Ada</p>} renderTemplate={() => <p>form</p>} />,
      () => storeDo("viewCallerTestItem", modelId),
    );
  });

  test("EditModal, for a record and for a new one", async () => {
    await opensAndCloses(
      <Model.EditModal slice={slice} id={modelId} draft={false}>
        form
      </Model.EditModal>,
      () => storeDo("editCallerTestItem", modelId),
    );
    await opensAndCloses(
      <Model.EditModal slice={slice} draft={false}>
        form
      </Model.EditModal>,
      () => storeDo("newCallerTestItem"),
    );
  });

  test("Remove", async () => {
    await opensAndCloses(<Model.Remove slice={slice} modelId={modelId} name="Ada" />, () =>
      act(() => byRole("button", "base.remove").click()),
    );
  });
});
