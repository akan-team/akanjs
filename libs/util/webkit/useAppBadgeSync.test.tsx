import { afterEach, beforeEach, expect, mock, test } from "bun:test";

const originals = { window: globalThis.window, document: globalThis.document, caches: globalThis.caches };
const opened: string[] = [];
const refusal = "Request scheme 'app' is unsupported";

const openPageAt = (href: string) => {
  const { protocol, origin } = new URL(href);
  const caches = {
    open: async (name: string) => {
      opened.push(name);
      return {
        match: async () => undefined,
        put: async () => {
          if (!protocol.startsWith("http")) throw new TypeError(refusal);
        },
      };
    },
  };
  const page = { visibilityState: "visible", addEventListener: () => undefined, removeEventListener: () => undefined };
  const define = (key: string, value: unknown) =>
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  define("caches", caches);
  define("document", page);
  define("window", { caches, location: { href, protocol, origin } });
};

beforeEach(() => {
  opened.length = 0;
  mock.module("react", () => ({ useEffect: (effect: () => void) => effect() }));
});

afterEach(() => {
  for (const [key, value] of Object.entries(originals))
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
});

test("a web page keeps its unread notices in the cache, and a native shell's page leaves a cache it cannot write", async () => {
  const { useAppBadgeSync } = await import("./useAppBadgeSync");
  openPageAt("https://app.example.com/home");
  useAppBadgeSync("/home");
  await Bun.sleep(0);
  expect(opened).toHaveLength(1);

  openPageAt("app://localhost/home");
  useAppBadgeSync("/home");
  await Bun.sleep(0);
  expect(opened).toHaveLength(1);
});
