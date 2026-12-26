import "../../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import { l, mount, setTestEnv, waitFor } from "../testHelpers.fixture";

let Signal: typeof import("../index").Signal;

beforeAll(async () => {
  setTestEnv("docauthmodaltest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { origin: "http://localhost:8080", serializedSignal: {} },
  } as never);
  ({ Signal } = await import("../index"));
});

describe("Signal.Doc.AuthModal", () => {
  test("stays open while a token is typed into it, and names the account once it is whole", async () => {
    const { container, unmount } = mount(
      <Signal.Doc.AuthModal>
        <span id="opener">open</span>
      </Signal.Doc.AuthModal>,
    );
    act(() => container.querySelector<HTMLElement>("#opener")?.click());
    const tokenInput = () => document.querySelector<HTMLInputElement>('input[placeholder^="eyJ"]');
    await waitFor(() => !!tokenInput());
    const type = (value: string) => {
      const input = tokenInput();
      if (!input) throw new Error("no token input");
      const key = Object.keys(input).find((name) => name.startsWith("__reactProps$")) ?? "";
      const props = (input as unknown as Record<string, { onChange: (event: object) => void }>)[key];
      act(() => props?.onChange({ target: { value } }));
    };
    const whole = `header.${Buffer.from(JSON.stringify({ appName: "shop", nickname: "jane" })).toString("base64url")}.s`;
    for (const typed of ["h", "header.", whole.slice(0, 12)]) {
      type(typed);
      expect(tokenInput()?.value).toBe(typed);
      expect(document.body.textContent).not.toContain("jane");
    }
    type(whole);
    expect(document.body.textContent).toContain("jane");
    unmount();
  });
});
