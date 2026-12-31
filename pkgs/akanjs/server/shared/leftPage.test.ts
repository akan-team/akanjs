import { describe, expect, test } from "bun:test";
import { CSR_GONE_SCRIPT } from "../csrChunks";
import { leftPageSource } from "./leftPage";
import { SsrInlineScripts } from "./ssrInlineScripts";

const documentOf = () => {
  const heard = new EventTarget();
  const self = { addEventListener: heard.addEventListener.bind(heard), globalThis: {} as object };
  self.globalThis = self;
  new Function("self", leftPageSource)(self);
  const tell = (type: string, persisted?: boolean) =>
    void heard.dispatchEvent(Object.assign(new Event(type), { persisted }));
  return { self, tell };
};

describe("a page that is reloaded or left while it is starting", () => {
  test("keeps nothing more on the global it shares with the page after it, once all it saves as it is left is saved", () => {
    const { self, tell } = documentOf();
    const seen: boolean[] = [];
    self.addEventListener("pagehide", () => seen.push(self.globalThis === self));

    tell("pagehide", false);
    tell("unload");
    Object.assign(self.globalThis, { router: "of the page left" });

    expect(seen).toEqual([true]);
    expect(self).not.toHaveProperty("router");
  });

  test("goes on as it was where the browser keeps it, and listens for no `unload` until it is told that it does not", () => {
    const { self, tell } = documentOf();

    tell("unload");
    tell("pagehide", true);
    tell("unload");

    expect(self.globalThis).toBe(self);
  });

  test("is told of it before any module, in the first script of a document of either build", () => {
    const [ownLine] = leftPageSource.trim().split("\n");
    expect(SsrInlineScripts.bootstrap).toContain(ownLine as string);
    expect(CSR_GONE_SCRIPT).toContain(ownLine as string);
  });
});
