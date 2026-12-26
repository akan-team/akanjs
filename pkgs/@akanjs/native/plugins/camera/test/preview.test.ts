import { afterEach, beforeEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { web } from "../src/web.ts";

const page = new Window({ url: "https://app.test/" });
const names = ["window", "document", "navigator"] as const;
const saved = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
let stopped = 0;

beforeEach(() => {
  stopped = 0;
  const stream = Object.assign(new page.MediaStream(), { getTracks: () => [{ stop: () => (stopped += 1) }] });
  Object.defineProperty(page.navigator, "mediaDevices", {
    value: { getUserMedia: async () => stream },
    configurable: true,
  });
  page.HTMLMediaElement.prototype.play = () => new Promise<void>(() => {});
  const values = { window: page, document: page.document, navigator: page.navigator };
  for (const name of names)
    Object.defineProperty(globalThis, name, { value: values[name], configurable: true, writable: true });
});
afterEach(() => {
  for (const [name, descriptor] of saved)
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
});

const opened = async () => {
  const photo = Promise.resolve(web.methods.takePhoto?.({})).then(
    () => "a photo",
    (error: { code: string }) => error.code,
  );
  await Bun.sleep(0);
  const dialog = page.document.querySelector("[role=dialog]");
  if (!dialog) throw new Error("the camera's dialog did not open");
  return { photo, dialog };
};

test("a camera that never shows a picture can be closed with Cancel", async () => {
  const { photo, dialog } = await opened();
  dialog.querySelector("button")?.click();
  expect(await photo).toBe("CANCELLED");
  expect(page.document.querySelector("[role=dialog]")).toBeNull();
  expect(stopped).toBe(1);
});

test("and with Escape", async () => {
  const { photo } = await opened();
  page.dispatchEvent(new page.KeyboardEvent("keydown", { key: "Escape" }));
  expect(await photo).toBe("CANCELLED");
  expect(page.document.querySelector("[role=dialog]")).toBeNull();
});
