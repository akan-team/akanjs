import { expect, test } from "bun:test";
import { mount } from "akanjs/test/ui";
import { useAppBadgeSync } from "./useAppBadgeSync";

const opened: string[] = [];

//? happy-dom has no Cache Storage; this one refuses what a browser's refuses.
Object.defineProperty(globalThis, "caches", {
  value: {
    open: async (name: string) => {
      opened.push(name);
      return {
        match: async () => undefined,
        put: async () => {
          if (!window.location.protocol.startsWith("http")) throw new TypeError("Request scheme 'app' is unsupported");
        },
      };
    },
  },
});

const Badge = () => {
  useAppBadgeSync("/home");
  return null;
};

test("a web page keeps its unread notices in the cache, and a native shell's page leaves a cache it cannot write", async () => {
  const web = await mount(<Badge />, { path: "https://app.example.com/home" });
  expect(opened).toHaveLength(1);
  await web.unmount();

  await mount(<Badge />, { path: "app://localhost/home" });
  expect(window.location.protocol).toBe("app:");
  expect(opened).toHaveLength(1);
});
