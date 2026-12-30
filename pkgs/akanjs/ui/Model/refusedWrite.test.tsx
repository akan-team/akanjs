import "../../test/registerDom";
import { beforeAll, describe, expect, mock, test } from "bun:test";
import { interpolateTranslation, type TextData } from "akanjs/common";
import { act } from "react";
import { restoreRemoteError } from "../../fetch/client/remoteError";
import { byRole, itemFixtureOf, l, mountSuspense, setTestEnv, waitFor } from "../testHelpers.fixture";

let New: typeof import("./New").default;
let Remove: typeof import("./Remove").default;
let st: typeof import("akanjs/store").st;
let makeStore: () => void;
let refusal: { error: string; statusCode: number; data?: TextData };

const slice = { refName: "refusedTestItem", sliceName: "refusedTestItem", argLength: 1 };
const texts: Record<string, string> = {
  "base.error.duplicate": "{field} is already in use.",
  "base.error.forbidden": "You do not have permission to do this.",
};
const refuse = mock(async () => {
  throw restoreRemoteError(refusal, refusal.statusCode);
});

beforeAll(async () => {
  setTestEnv("refusedwritetest");
  const { storeMaker } = await itemFixtureOf("refusedTestItem");
  const { registerClientRuntime } = await import("akanjs/client");
  const say = Object.assign((key: string, data?: TextData) => interpolateTranslation(texts[key] ?? key, data, "en"), l);
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l: say }),
    fetch: { sortKeyMap: new Map([["refusedTestItem", ["latest"]]]) },
  } as never);
  makeStore = storeMaker({
    root: "refusedWriteRoot",
    calls: { createRefusedTestItem: refuse, removeRefusedTestItem: refuse },
  });
  ({ st } = await import("akanjs/store"));
  ({ default: New } = await import("./New"));
  ({ default: Remove } = await import("./Remove"));
});

const alertText = () => document.querySelector('[role="dialog"] [role="alert"]')?.textContent;
const press = async (name: string) => await act(async () => byRole("button", name).click());

describe("a refused write says why beside its button", () => {
  test("in a create form, with the values the refusal carries", async () => {
    makeStore();
    refusal = { error: "base.error.duplicate", statusCode: 409, data: { field: "code" } };
    const { unmount } = await mountSuspense(
      <New slice={slice}>
        <div>form</div>
      </New>,
    );
    await press("base.new");
    await waitFor(() => !!document.querySelector('[role="dialog"]'));
    act(() => {
      (st.do as unknown as { setTitleOnRefusedTestItem: (title: string) => void }).setTitleOnRefusedTestItem("typed");
    });
    await waitFor(() => !byRole("button", "base.createModel").hasAttribute("disabled"));
    await press("base.createModel");
    await waitFor(() => !!alertText());
    expect(alertText()).toBe("code is already in use.");
    unmount();
  });

  test("in a removal, and a guard's refusal in the person's own words", async () => {
    makeStore();
    refusal = { error: "Access denied by guard: Admin", statusCode: 403 };
    const { unmount } = await mountSuspense(
      <Remove slice={slice} modelId="aaaaaaaaaaaaaaaaaaaaaa01" name="Ada">
        remove
      </Remove>,
    );
    await press("remove");
    await waitFor(() => !!document.querySelector('[role="dialog"]'));
    await press("base.yesRemove");
    await waitFor(() => !!alertText());
    expect(alertText()).toBe("You do not have permission to do this.");
    unmount();
  });
});
