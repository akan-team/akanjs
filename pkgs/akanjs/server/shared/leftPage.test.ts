import { describe, expect, test } from "bun:test";
import { CSR_GONE_SCRIPT } from "../csrChunks";
import { leftPageSource } from "./leftPage";
import { SsrInlineScripts } from "./ssrInlineScripts";

const documentOf = () => {
  const self = {} as { globalThis: object };
  Object.defineProperty(self, "globalThis", { value: self, writable: true, enumerable: false, configurable: true });
  const page: { defaultView: object | null } = { defaultView: self };
  new Function("self", "document", leftPageSource)(self, page);
  return { self, leave: () => Object.assign(page, { defaultView: null }) };
};

describe("a page that is reloaded or left while it is starting", () => {
  test("keeps nothing more on the global it shares with the page after it, once its document is out of the window", () => {
    const { self, leave } = documentOf();
    Object.assign(self.globalThis, { store: "of this page" });

    leave();
    Object.assign(self.globalThis, { router: "of the page left" });

    expect(self).toHaveProperty("store");
    expect(self).not.toHaveProperty("router");
    expect(self.globalThis).toHaveProperty("router");
  });

  test("goes on as it was while its document is in the window", () => {
    const { self } = documentOf();

    expect(self.globalThis).toBe(self);
    expect(Object.keys(self)).toEqual([]);
  });

  test("takes an assignment as the browser's own `globalThis` does, and still hands nothing on", () => {
    const { self, leave } = documentOf();
    const own = {};

    self.globalThis = own;
    expect(self.globalThis).toBe(own);

    leave();
    self.globalThis = self;
    expect(self.globalThis).not.toBe(own);
    expect(self.globalThis).not.toBe(self);
  });

  test("asks before any module, in the first script of a document of either build", () => {
    const [ownLine] = leftPageSource.trim().split("\n");
    expect(SsrInlineScripts.bootstrap).toContain(ownLine as string);
    expect(CSR_GONE_SCRIPT).toContain(ownLine as string);
  });
});
