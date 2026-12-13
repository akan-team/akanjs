import "../../test/registerDom";
import { beforeAll, describe, expect, mock, test } from "bun:test";
import { act } from "react";
import { AgenticSurface, AgentProvider } from "use-agentic";
import { itemFixtureOf, l, mountSuspense, setTestEnv, waitFor } from "../testHelpers.fixture";

let Remove: typeof import("./Remove").default;
let SureToRemove: typeof import("./SureToRemove").default;
let calls: Record<string, ReturnType<typeof mock>>;
let makeStore: () => void;

const slice = { refName: "removeTestItem", sliceName: "removeTestItem", argLength: 1 };
const modelId = "aaaaaaaaaaaaaaaaaaaaaa01";

beforeAll(async () => {
  setTestEnv("removetest");
  const { Full, storeMaker } = await itemFixtureOf("removeTestItem");
  const { registerClientRuntime } = await import("akanjs/client");
  calls = { removeRemoveTestItem: mock(async (id: string) => new Full({ id, title: "Ada" })) };
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map([["removeTestItem", ["latest"]]]) },
  } as never);
  makeStore = storeMaker({ root: "removeTestRoot", calls });
  ({ default: Remove } = await import("./Remove"));
  ({ default: SureToRemove } = await import("./SureToRemove"));
});

const click = async (el: Element | null | undefined) => {
  if (!el) throw new Error("nothing to click");
  await act(async () => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
};
const dialog = () => document.querySelector('[role="dialog"]');
const confirmButton = () => [...(dialog()?.querySelectorAll("button") ?? [])].at(-1);
const typeInto = (input: Element, value: string) => {
  const key = Object.keys(input).find((name) => name.startsWith("__reactProps$"));
  const props = (input as unknown as { [key: string]: { onChange?: (event: unknown) => void } })[key ?? ""];
  act(() => props.onChange?.({ target: { value } }));
};
const toolNames = (surface: AgenticSurface) => surface.snapshot().tools.map((tool) => tool.name);

describe("Model.Remove", () => {
  test("children open the confirmation, and its button removes the record", async () => {
    makeStore();
    const surface = new AgenticSurface();
    const { container, unmount } = await mountSuspense(
      <AgentProvider surface={surface}>
        <Remove slice={slice} modelId={modelId} name="Ada">
          <span id="opener">remove</span>
        </Remove>
      </AgentProvider>,
    );
    expect(toolNames(surface)).toEqual(["removeRemoveTestItem"]);
    expect(dialog()).toBeNull();

    await click(container.querySelector("#opener"));
    await waitFor(() => !!dialog());
    expect(dialog()?.textContent).toContain("base.sureToRemove");
    expect(dialog()?.textContent).not.toContain("base.irreversibleOps");
    expect(dialog()?.textContent).toContain("base.yesRemove");

    await click(confirmButton());
    await waitFor(() => calls.removeRemoveTestItem?.mock.calls.length > 0);
    expect(calls.removeRemoveTestItem.mock.calls[0][0]).toBe(modelId);
    unmount();
    await waitFor(() => !dialog());
    expect(dialog()).toBeNull();
  });
});

describe("Model.SureToRemove", () => {
  test("is Remove with its own delete label and the irreversible warning", async () => {
    makeStore();
    const surface = new AgenticSurface();
    const { container, unmount } = await mountSuspense(
      <AgentProvider surface={surface}>
        <SureToRemove slice={slice} modelId={modelId} name="Ada" />
      </AgentProvider>,
    );
    expect(toolNames(surface)).toEqual(["removeRemoveTestItem"]);
    expect(container.textContent).toContain("base.remove");

    await click(container.querySelector("[data-akan-action]"));
    await waitFor(() => !!dialog());
    expect(dialog()?.textContent).toContain("base.irreversibleOps");
    expect(dialog()?.querySelector("input")).toBeNull();
    expect(confirmButton()?.disabled).toBe(false);
    unmount();
    await waitFor(() => !dialog());
    expect(dialog()).toBeNull();
  });

  test("typeNameToRemove publishes no tool and holds the button until the name is retyped", async () => {
    makeStore();
    const surface = new AgenticSurface();
    const { container, unmount } = await mountSuspense(
      <AgentProvider surface={surface}>
        <SureToRemove slice={slice} modelId={modelId} name="Ada" typeNameToRemove trigger={<b id="own">x</b>} />
      </AgentProvider>,
    );
    expect(toolNames(surface)).toEqual([]);
    expect(container.textContent).toBe("x");

    await click(container.querySelector("#own"));
    await waitFor(() => !!dialog());
    const input = dialog()?.querySelector("input");
    if (!input) throw new Error("no name input");
    expect(dialog()?.textContent).toContain("base.typeNameToRemove");
    expect(confirmButton()?.disabled).toBe(true);

    typeInto(input, "Ada");
    expect(confirmButton()?.disabled).toBe(false);
    await click(confirmButton());
    await waitFor(() => calls.removeRemoveTestItem?.mock.calls.length > 0);
    expect(calls.removeRemoveTestItem.mock.calls[0][0]).toBe(modelId);
    unmount();
    await waitFor(() => !dialog());
    expect(dialog()).toBeNull();
  });
});
