import { beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";

const host = {
  implementation: "web" as "native" | "web" | "none",
  isExecCopied: true,
  isPluginRefusing: false,
  steps: [] as string[],
  areas: 0,
};

let TextCopy: typeof import("./textCopy").TextCopy;

beforeAll(async () => {
  mock.module("akanjs/client/native/clipboard", () => ({
    clipboard: {
      implementation: () => host.implementation,
      writeText: ({ text }: { text: string }) => {
        host.steps.push(`${host.implementation}:${text}`);
        return host.isPluginRefusing ? Promise.reject(new Error("refused")) : Promise.resolve();
      },
    },
  }));
  const scope = globalThis as unknown as Record<string, unknown>;
  scope.document = {
    body: { appendChild: () => (host.areas += 1) },
    createElement: () => ({
      style: {},
      select: () => undefined,
      setSelectionRange: () => undefined,
      remove: () => (host.areas -= 1),
    }),
    execCommand: (command: string) => {
      host.steps.push(command);
      return host.isExecCopied;
    },
  };
  scope.navigator = {
    clipboard: {
      writeText: (text: string) => {
        host.steps.push(`navigator:${text}`);
        return Promise.resolve();
      },
    },
  };
  ({ TextCopy } = await import("./textCopy"));
});

beforeEach(() => {
  Object.assign(host, { implementation: "web", isExecCopied: true, isPluginRefusing: false, steps: [], areas: 0 });
});

describe("TextCopy.copy", () => {
  test("copies in a browser within the tap itself, before anything it waits on, and asks nothing more", async () => {
    const copied = TextCopy.copy("도우미의 답글");
    expect(host.steps).toEqual(["copy"]);
    await copied;
    expect(host.steps).toEqual(["copy"]);
    expect(host.areas).toBe(0);
  });

  test("falls to the Clipboard API, still within the tap, when the browser refuses the textarea copy", async () => {
    host.isExecCopied = false;
    const copied = TextCopy.copy("답글");
    expect(host.steps).toEqual(["copy", "web:답글"]);
    await copied;
  });

  test("copies through the app's native clipboard when the shell has one, never through a textarea", async () => {
    host.implementation = "native";
    await TextCopy.copy("답글");
    expect(host.steps).toEqual(["native:답글"]);
  });

  test("asks the WebView's own Clipboard API when a shell without the plugin refuses the textarea copy", async () => {
    host.implementation = "none";
    host.isExecCopied = false;
    await TextCopy.copy("답글");
    expect(host.steps).toEqual(["copy", "navigator:답글"]);
  });

  test("rejects when every way refuses, so the line can say it did not copy", async () => {
    host.isExecCopied = false;
    host.isPluginRefusing = true;
    await expect(TextCopy.copy("답글")).rejects.toThrow("refused");
  });
});
