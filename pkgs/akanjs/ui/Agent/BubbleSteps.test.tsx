import "../../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import type { ChatMessage } from "use-agentic";
import { mount } from "../testHelpers.fixture";

let Bubble: typeof import("./Bubble").default;

beforeAll(async () => {
  const { registerClientRuntime } = await import("akanjs/client");
  const l = Object.assign((key: string) => key, { trans: () => "" }) as never;
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }) } as never);
  ({ default: Bubble } = await import("./Bubble"));
});

describe("Bubble progress steps", () => {
  test("a running call lists the steps its progress carries, folded under a settled count", () => {
    const message = {
      role: "assistant",
      text: "",
      toolCalls: [{ id: "c1", name: "runCodeTask", args: {} }],
    } as unknown as ChatMessage;
    const { container: host, unmount } = mount(
      <Bubble
        message={message}
        progress={{
          callId: "c1",
          message: "editing files",
          steps: [
            { id: "s1", label: "read AGENTS.md", status: "done" },
            { id: "s2", label: "edit ops.ts", status: "running", detail: "+12 -3" },
            { id: "s3", label: "run tests", status: "pending" },
          ],
        }}
      />,
    );
    expect(host.querySelector("summary")?.textContent).toBe("1/3");
    expect([...host.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "✓read AGENTS.md",
      "●edit ops.ts+12 -3",
      "○run tests",
    ]);
    unmount();
  });
});

test("breaks a word of the person's message that is longer than the bubble", () => {
  const { container: host, unmount } = mount(<Bubble message={{ role: "user", text: "6b374ea2".repeat(9) }} />);
  expect(host.querySelector("p")?.classList.contains("wrap-anywhere")).toBe(true);
  unmount();
});

test("a page that draws an agent's messages does not load the chat's session", async () => {
  const built = await Bun.build({
    entrypoints: [`${import.meta.dir}/Bubble.tsx`],
    target: "browser",
    external: ["react", "react-dom", "react/*", "akanjs/*"],
  });
  const code = await built.outputs[0]?.text();
  expect(code).toContain("ToolOutput");
  for (const absent of ["AgentSession", "SessionCompaction", "TurnLoop"]) expect(code).not.toContain(`class ${absent}`);
});
