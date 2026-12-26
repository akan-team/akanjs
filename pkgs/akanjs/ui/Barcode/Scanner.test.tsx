import "../../test/registerDom";
import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { setTestEnv } from "../testHelpers.fixture";

const app = { isDeniedAgain: false };
mock.module("./cameraDenial", () => ({
  forgetCameraDenial: async () => undefined,
  isDeniedAgain: async () => app.isDeniedAgain,
}));
let Scanner: typeof import("./Scanner").Scanner;
const l = Object.assign((key: string) => key, { trans: ({ en }: Record<string, string>) => en });
const shell = window as typeof window & { __AKAN_NATIVE__?: { platform: string } };

beforeAll(async () => {
  setTestEnv("scannertest");
  const getUserMedia = async () => {
    throw new DOMException("", "NotAllowedError");
  };
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
  Object.defineProperty(HTMLMediaElement.prototype, "srcObject", { value: null, writable: true, configurable: true });
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), msg: {}, fetch: {} } as never);
  ({ Scanner } = await import("./Scanner"));
});
afterAll(() => {
  mock.restore();
});

const noticeOf = async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => {
    root.render(<Scanner onScan={() => undefined} />);
    await Bun.sleep(20);
  });
  const notice = host.querySelector("[role=alert]");
  const told = { text: notice?.querySelector("p")?.textContent, buttons: notice?.querySelectorAll("button").length };
  await act(async () => root.unmount());
  host.remove();
  return told;
};

test("a refused camera names the settings in a browser, and in an app only beside the button that opens them", async () => {
  const denied = "The camera is off for this page.";
  const allow = "Allow it in the settings to scan.";
  expect(await noticeOf()).toEqual({ text: `${denied} ${allow}`, buttons: 0 });
  shell.__AKAN_NATIVE__ = { platform: "ios" };
  expect(await noticeOf()).toEqual({ text: denied, buttons: 0 });
  app.isDeniedAgain = true;
  expect(await noticeOf()).toEqual({ text: `${denied} ${allow}`, buttons: 1 });
});
