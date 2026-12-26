import { afterEach, beforeAll, expect, jest, mock, test } from "bun:test";

const phone = { isShell: true, notSent: 0, asked: 0 };
const told: string[] = [];
const cleanups: (() => void)[] = [];
const page = Object.assign(new EventTarget(), { visibilityState: "visible" });

beforeAll(() => {
  mock.module("react", () => ({
    useEffect: (effect: () => (() => void) | undefined) => cleanups.push(effect() ?? (() => undefined)),
  }));
  mock.module("akanjs/client", () => ({ isNativeShell: () => phone.isShell }));
  mock.module("@libs/shared/client", () => ({ msg: { error: (key: string) => told.push(key) } }));
  mock.module("@libs/shared/webkit", () => ({
    takeNotSentFiles: async () => {
      phone.asked += 1;
      const { notSent } = phone;
      phone.notSent = 0;
      return notSent;
    },
  }));
  Object.assign(globalThis, { document: page });
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  jest.useRealTimers();
  Object.assign(phone, { isShell: true, notSent: 0, asked: 0 });
  page.visibilityState = "visible";
  told.length = 0;
});

const mount = async () => {
  const { NotSentFiles } = await import("./NotSentFiles");
  jest.useFakeTimers();
  NotSentFiles();
  await settle();
};
const settle = async () => {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
};

test("tells once what the phone could not send, at the start, back on the screen and meanwhile", async () => {
  phone.notSent = 2;
  await mount();
  expect(told).toEqual(["file.notSent"]);
  page.visibilityState = "hidden";
  phone.notSent = 1;
  jest.advanceTimersByTime(60_000);
  await settle();
  expect(told).toHaveLength(1);
  page.visibilityState = "visible";
  page.dispatchEvent(new Event("visibilitychange"));
  await settle();
  expect(told).toHaveLength(2);
  phone.notSent = 1;
  jest.advanceTimersByTime(30_000);
  await settle();
  expect(told).toHaveLength(3);
});

test("asks nothing in a browser", async () => {
  phone.isShell = false;
  await mount();
  jest.advanceTimersByTime(60_000);
  expect(phone.asked).toBe(0);
});
