import "../../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import { l, mount, setTestEnv } from "../testHelpers.fixture";

let DefaultApproval: typeof import("./Approval").DefaultApproval;

beforeAll(async () => {
  setTestEnv("approvaltest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch: {} } as never);
  ({ DefaultApproval } = await import("./Approval"));
});

const draw = (args: Record<string, unknown>) =>
  mount(
    <DefaultApproval
      approval={{
        callId: "c1",
        name: "sendNotice",
        args,
        message: "Send the notice?",
        approve: () => undefined,
        reject: () => undefined,
      }}
    />,
  );

describe("the card that asks before a tool runs", () => {
  test("shows a long value whole, on as many lines as it takes, and lets the keyboard scroll it", () => {
    const text = `${"All members are told. ".repeat(40)}And the list is deleted.`;
    const { container, unmount } = draw({ text });
    const shown = container.querySelector("pre");
    expect(shown?.textContent).toContain(text);
    expect(shown?.className).toContain("whitespace-pre-wrap");
    expect(shown?.className).toContain("wrap-anywhere");
    expect([shown?.tabIndex, shown?.getAttribute("aria-label")]).toEqual([0, "Send the notice?"]);
    unmount();
  });

  test("shows no empty braces for a tool that takes nothing", () => {
    const { container, unmount } = draw({});
    expect(container.querySelector("pre")).toBeNull();
    expect(container.textContent).toContain("Send the notice?");
    unmount();
  });
});
