import "../../test/registerDom";
import { beforeAll, describe, expect, mock, test } from "bun:test";
import type { TextData } from "akanjs/common";
import { act, type MouseEvent, type ReactNode, useState } from "react";
import { restoreRemoteError } from "../../fetch/client/remoteError";
import type { ButtonProps } from "../Button";
import { byRole, itemFixtureOf, mountSuspense, setTestEnv, waitFor } from "../testHelpers.fixture";

let EditModal: typeof import("./EditModal").default;
let Button: typeof import("../Button").Button;
let UiOverrideProvider: typeof import("../UiOverride").UiOverrideProvider;
let st: typeof import("akanjs/store").st;
let messageOnTopOf: (error: unknown) => string;
let makeStore: () => void;
let refusal: unknown;

const slice = { refName: "sameTextItem", sliceName: "sameTextItem", argLength: 1 };
const texts = {
  base: {
    createModel: { t: "Create" },
    processing: { t: "Processing" },
    processed: { t: "Processed" },
    error: {
      duplicate: { t: "{field} is already in use." },
      forbidden: { t: "You do not have permission to do this." },
      requestFailed: { t: "The request failed." },
      left: { t: "{count, plural, one {one is} other {# are}} left of {name}" },
    },
  },
  sameTextItem: { modelName: { t: "item" } },
};
const refuse = mock(async () => {
  throw refusal;
});

beforeAll(async () => {
  setTestEnv("sametexttest");
  const { storeMaker } = await itemFixtureOf("sameTextItem");
  const { registerClientRuntime, makePageProto } = await import("akanjs/client");
  const { usePage } = makePageProto({ en: texts });
  registerClientRuntime({ usePage, fetch: { sortKeyMap: new Map([["sameTextItem", ["latest"]]]) } } as never);
  makeStore = storeMaker({ root: "sameTextRoot", calls: { createSameTextItem: refuse } });
  ({ st } = await import("akanjs/store"));
  ({ actionErrorMessageOf: messageOnTopOf } = await import("../../store/actionErrorMessage"));
  ({ default: EditModal } = await import("./EditModal"));
  ({ Button } = await import("../Button"));
  ({ UiOverrideProvider } = await import("../UiOverride"));
});

const alertText = () => document.querySelector('[role="alert"]')?.textContent;
const refused = (error: string, statusCode: number, data?: unknown) =>
  restoreRemoteError({ error, statusCode, data }, statusCode);
const pressCreate = async (onError: (key: string, data?: TextData) => void, around = (node: ReactNode) => node) => {
  makeStore();
  const { unmount } = await mountSuspense(
    around(
      <EditModal slice={slice} modal="edit" draft={false} submitOption={{ onError }}>
        <div>form</div>
      </EditModal>,
    ),
  );
  const actions = st.do as unknown as Record<string, (value?: unknown) => Promise<void>>;
  await act(async () => actions.newSameTextItem?.());
  await waitFor(() => !!document.querySelector('[role="dialog"]'));
  await act(async () => actions.setTitleOnSameTextItem?.("typed"));
  await waitFor(() => !byRole("button", "Create").hasAttribute("disabled"));
  await act(async () => byRole("button", "Create").click());
  await waitFor(() => !!alertText());
  return unmount;
};

describe("beside the button stands the text of the message on top", () => {
  const cases: [string, unknown, string][] = [
    ["a value that is taken", refused("base.error.duplicate", 409, { field: "code" }), "code is already in use."],
    ["a refusal that names no values", refused("base.error.duplicate", 409), "{field} is already in use."],
    ["a value that is no text", refused("base.error.duplicate", 409, { field: {} }), "{field} is already in use."],
    ["a count", refused("base.error.left", 400, { count: 2, name: "tea" }), "2 are left of tea"],
    ["a guard", refused("Access denied by guard: Admin", 403), "You do not have permission to do this."],
    ["a hidden failure", refused("Internal Server Error", 500), "The request failed."],
    ["a key of no dictionary", refused("nowhere.error.gone", 400, { a: 1 }), "nowhere.error.gone"],
    ["no network", new TypeError("Failed to fetch"), "Failed to fetch"],
  ];
  test.each(cases)("for %s", async (_, error, text) => {
    refusal = error;
    const own = mock((_key: string, _data?: TextData) => {});
    const unmount = await pressCreate(own);
    const shown = alertText();
    unmount();
    expect(shown).toBe(text);
    expect(messageOnTopOf(error)).toBe(text);
    expect(own).toHaveBeenCalledTimes(1);
  });
});

test("an app's own Button is handed the values too", async () => {
  refusal = refused("base.error.duplicate", 409, { field: "code" });
  const Own = ({ children, onClick, disabled }: ButtonProps<unknown>) => {
    const [told, setTold] = useState("");
    const press = async (event: MouseEvent<HTMLButtonElement>) => {
      await onClick?.(event, { onError: (...args) => setTold(JSON.stringify(args)) });
    };
    return (
      <>
        <button type="button" disabled={disabled} onClick={(event) => void press(event).catch(() => undefined)}>
          {children}
        </button>
        <span role="alert">{told}</span>
      </>
    );
  };
  const unmount = await pressCreate(
    () => undefined,
    (node) => <UiOverrideProvider value={{ Button: Own }}>{node}</UiOverrideProvider>,
  );
  const told = alertText();
  unmount();
  expect(told).toBe('["base.error.duplicate",{"field":"code"}]');
});

test("a later error without values does not take those of the one before", async () => {
  const errors: [string, TextData?][] = [["base.error.duplicate", { field: "code" }], ["base.error.duplicate"]];
  const { unmount } = await mountSuspense(
    <Button
      onClick={async (_event, { onError }) => {
        onError(...(errors.shift() ?? [""]));
      }}
    >
      Send
    </Button>,
  );
  const shown: unknown[] = [];
  for (let press = 0; press < 2; press += 1) {
    await act(async () => byRole("button", "Send").click());
    shown.push(alertText());
  }
  unmount();
  expect(shown).toEqual(["code is already in use.", "{field} is already in use."]);
});
