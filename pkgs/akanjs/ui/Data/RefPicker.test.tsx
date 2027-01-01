import "../../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { Err } from "akanjs/common";
import type { SerializedArg } from "akanjs/signal";
import { act, useState } from "react";
import { itemFixtureOf, l, mountSuspense, setTestEnv, waitFor } from "../testHelpers.fixture";

let RefPicker: typeof import("./RefPicker").default;

const idOf = (idx: number) => `66500000000000000000${String(idx).padStart(4, "0")}`;
let ownerRows: { id: string; nickname: string }[] = [];
let answer: () => Promise<void> = async () => undefined;
let toLight: (row: { id: string; nickname: string }) => unknown;
const ownerList = mock(async (_queryKey: string, _args: unknown[], skip: number, limit: number, _sort: string) => {
  await answer();
  return ownerRows.slice(skip, skip + limit).map(toLight);
});
const picked = mock((_: string | null) => undefined);
let unmount: () => void = () => undefined;

beforeAll(async () => {
  setTestEnv("refpickertest");
  const { Int } = await import("akanjs/base");
  const { ConstantRegistry, via } = await import("akanjs/constant");
  await itemFixtureOf("refPickerTestItem");
  const Input = via((f) => ({ nickname: f(String) }));
  const Obj = via(Input, () => ({}));
  class Light extends via(Obj, ["nickname"] as const, () => ({})) {
    label() {
      return this.nickname ? `@${this.nickname}` : "";
    }
  }
  const Full = via(Obj, Light, () => ({}));
  const Insight = via(Full, (f) => ({ count: f(Int, { default: 0 }) }));
  for (const refName of ["refPickerTestOwner", "refPickerTestNamed"] as const)
    ConstantRegistry.buildModel(refName, Input, Obj, Full, Light, Insight, {});
  toLight = (row) => new Light(row);
  const sliceOf = (refName: string) => ({ refName, sliceName: refName, argLength: 2 });
  const search = [{ type: "search", name: "text", refName: "String", nullable: true }];
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: {
      filterQueryMap: new Map<string, { [queryKey: string]: SerializedArg[] }>([
        ["refPickerTestOwner", { any: [] }],
        ["refPickerTestNamed", { any: [], bySearch: search as unknown as SerializedArg[] }],
      ]),
      slice: {
        refPickerTestOwner: sliceOf("refPickerTestOwner"),
        refPickerTestNamed: sliceOf("refPickerTestNamed"),
      },
      refPickerTestOwnerList: ownerList,
      refPickerTestNamedList: ownerList,
    },
  } as never);
  ({ default: RefPicker } = await import("./RefPicker"));
});

beforeEach(() => {
  ownerRows = [
    { id: idOf(1), nickname: "ada" },
    { id: idOf(2), nickname: "linus" },
  ];
  answer = async () => undefined;
  ownerList.mockClear();
  picked.mockClear();
});

afterEach(() => unmount());

const render = async (initial: string | null = null, refName = "refPickerTestOwner") => {
  const Host = () => {
    const [value, setValue] = useState(initial);
    return (
      <RefPicker
        onChange={(id) => {
          picked(id);
          setValue(id);
        }}
        refName={refName}
        value={value}
      />
    );
  };
  const mounted = await mountSuspense(<Host />);
  unmount = mounted.unmount;
  return mounted.container;
};

const click = async (node: Element | null | undefined) => {
  if (!node) throw new Error("No element to click");
  await act(async () => {
    node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
};

const dialog = () => document.querySelector("[role=dialog]");
const modalButtons = () => [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")];
const modalButton = (text: string) => modalButtons().find((node) => node.textContent === text);
const isOff = (text: string) => modalButton(text)?.getAttribute("aria-disabled") === "true";
const rowButton = (label: string) => modalButtons().find((node) => node.textContent?.startsWith(label));
const trigger = (container: HTMLElement) => container.querySelector("button");
const close = async () => {
  await click(document.querySelector('[aria-label="base.close"]'));
  await waitFor(() => !dialog());
};

describe("Data.RefPicker trigger", () => {
  test("shows the placeholder and no clear button while empty", async () => {
    const container = await render();
    expect(container.textContent).toBe("base.selectModel");
    expect(container.querySelectorAll("button")).toHaveLength(1);
    expect(dialog()).toBeNull();
    expect(ownerList).not.toHaveBeenCalled();
  });

  test("shows an id it has no label for, and clears it", async () => {
    const container = await render(idOf(1));
    expect(container.querySelector("span")?.textContent).toBe(idOf(1));
    expect(container.querySelector("span")?.className).toContain("font-mono");

    await click(container.querySelectorAll("button")[1]);
    expect(picked.mock.calls).toEqual([[null]]);
    expect(container.querySelectorAll("button")).toHaveLength(1);
    expect(document.activeElement).toBe(trigger(container));
  });
});

describe("Data.RefPicker rows", () => {
  test("lists the newest rows on open, and keeps the picked one's label", async () => {
    const container = await render();
    await click(trigger(container));
    expect(ownerList.mock.calls).toEqual([["any", [], 0, 21, "latest"]]);
    expect(rowButton("@ada")?.textContent).toBe(`@ada${idOf(1)}`);

    await click(rowButton("@linus"));
    await waitFor(() => !dialog());
    expect(picked.mock.calls).toEqual([[idOf(2)]]);
    expect(trigger(container)?.textContent).toBe("@linus");

    await click(trigger(container));
    expect(rowButton("@linus")?.className).toContain("bg-primary/10");
    expect(rowButton("@ada")?.className).not.toContain("bg-primary/10");
  });

  test("opens on the text search where the model declares one", async () => {
    const container = await render(null, "refPickerTestNamed");
    await click(trigger(container));
    expect(ownerList.mock.calls[0]?.slice(0, 2)).toEqual(["bySearch", []]);
  });

  test("keeps its page across a close, and asks for it again", async () => {
    ownerRows = Array.from({ length: 21 }, (_, idx) => ({ id: idOf(idx), nickname: `owner${idx}` }));
    const container = await render();
    await click(trigger(container));
    expect(isOff("base.prev")).toBe(true);
    modalButton("base.next")?.focus();
    await click(modalButton("base.next"));
    expect(isOff("base.next")).toBe(true);
    expect(document.activeElement).toBe(modalButton("base.next") ?? null);
    await click(modalButton("base.next"));
    expect(ownerList.mock.lastCall).toEqual(["any", [], 20, 21, "latest"]);

    await close();
    await click(trigger(container));
    expect(ownerList.mock.lastCall).toEqual(["any", [], 20, 21, "latest"]);
    expect(rowButton("@owner20")).toBeDefined();
    await click(modalButton("base.prev"));
    expect(ownerList.mock.lastCall).toEqual(["any", [], 0, 21, "latest"]);
  });

  test("draws a skeleton while the rows load, and an empty state for none", async () => {
    let release: () => void = () => undefined;
    answer = () =>
      new Promise<void>((resolve) => {
        release = resolve;
      });
    ownerRows = [];
    const container = await render();
    await click(trigger(container));
    expect(dialog()?.querySelector(".animate-pulse")).not.toBeNull();

    await act(async () => {
      release();
    });
    expect(dialog()?.querySelector(".animate-pulse")).toBeNull();
    expect(dialog()?.querySelector(".divide-y")).toBeNull();
    expect(isOff("base.next")).toBe(true);
  });

  test("a refused list is tried again", async () => {
    answer = async () => {
      throw new Err("base.error.serverUnreachable");
    };
    const container = await render();
    await click(trigger(container));
    const alert = () => dialog()?.querySelector('[role="alert"]');
    expect(alert()).toBeTruthy();

    answer = async () => undefined;
    await click(alert()?.querySelector("button"));
    expect(alert()).toBeNull();
    expect(rowButton("@ada")).toBeDefined();
  });

  test("shows a refused list's message in place of the rows", async () => {
    answer = async () => {
      throw new Error("list refused");
    };
    const container = await render();
    await click(trigger(container));
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("list refused");
    expect(dialog()?.textContent).not.toContain("base.noData");
    expect(rowButton("@")).toBeUndefined();
    expect(isOff("base.next")).toBe(true);
  });
});
