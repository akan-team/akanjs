import "../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import { act, useState } from "react";
import { l, mount, setTestEnv } from "./testHelpers.fixture";
import type { MultiProps } from "./ToggleSelect";

let ToggleSelect: typeof import("./ToggleSelect").ToggleSelect;

beforeAll(async () => {
  setTestEnv("toggleselecttest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }) } as never);
  ({ ToggleSelect } = await import("./ToggleSelect"));
});

describe("ToggleSelect.Multi", () => {
  test("holds its values in the order of its items, however they were pressed", () => {
    const itemLists = [
      ["a", "b", "c", "d"],
      [1, 2, 3, 4],
      ["a", "b", "c", "d"].map((value) => ({ label: value, value })),
    ] as MultiProps["items"][];
    for (const items of itemLists) {
      let held: string[] | number[] = [];
      const Form = () => {
        const [value, setValue] = useState<string[] | number[]>([]);
        held = value;
        return <ToggleSelect.Multi items={items} value={value} nullable validate={() => true} onChange={setValue} />;
      };
      const { container, unmount } = mount(<Form />);
      const cells = [...container.querySelectorAll("button")];
      for (const idx of [2, 0, 3, 1]) act(() => cells[idx]?.click());
      expect(held.join()).toBe(items.map((item) => (typeof item === "object" ? item.value : item)).join());
      unmount();
    }
  });
});
