import "../../test/registerDom";
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { AkanNativeError } from "@akanjs/native/core";
import { installMockHost, type MockHost } from "@akanjs/native/core/testing";
import type { PageActivityState } from "akanjs/client";
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { until } from "../../test/until";
import { OpenSurfaces } from "../../webkit/openSurfaces";
import { setTestEnv } from "../testHelpers.fixture";
import type { Barcode } from "./barcodeFormats";

class FakeTrack extends EventTarget {
  readyState = "live";
  stop() {
    this.readyState = "ended";
  }
}

const tracks: FakeTrack[] = [];
let client: typeof import("akanjs/client");
let useBarcode: typeof import("./useBarcode").useBarcode;
let barcode: ReturnType<typeof useBarcode>;
let root: Root;
let host: MockHost | null = null;

const l = Object.assign((key: string) => key, { trans: ({ en }: Record<string, string>) => en });
const turn = async () => await act(async () => await Bun.sleep(20));
const cameras = () => tracks.map(({ readyState }) => readyState);
const isOpen = () => !!document.querySelector("[role=dialog]");

const Page = ({ onStart }: { onStart?: () => void }) => {
  barcode = useBarcode();
  useEffect(() => onStart?.(), []);
  return null;
};
const draw = async (activity: PageActivityState["activity"], onStart?: () => void) =>
  await act(async () =>
    root.render(
      <client.pageActivityContext.Provider value={{ activity, focused: activity === "current" }}>
        <Page onStart={onStart} />
      </client.pageActivityContext.Provider>,
    ),
  );
const openScan = async () => {
  root = createRoot(document.createElement("div"));
  await draw("current");
  const answers: (Barcode | null)[] = [];
  void barcode.scan().then((code) => answers.push(code));
  await until(async () => {
    await turn();
    return cameras().length > 0;
  });
  expect([isOpen(), cameras()]).toEqual([true, ["live"]]);
  return answers;
};

beforeAll(async () => {
  setTestEnv("usebarcodetest");
  const devices = {
    enumerateDevices: async () => [{ kind: "videoinput" }],
    getUserMedia: async () => {
      const track = new FakeTrack();
      tracks.push(track);
      return { getVideoTracks: () => [track] };
    },
  };
  Object.defineProperty(navigator, "mediaDevices", { value: devices, configurable: true });
  Object.defineProperty(HTMLMediaElement.prototype, "srcObject", { value: null, writable: true, configurable: true });
  client = await import("akanjs/client");
  client.registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), msg: {}, fetch: {} } as never);
  ({ useBarcode } = await import("./useBarcode"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  await turn();
  host?.uninstall();
  host = null;
  tracks.splice(0);
  client.ShellState.set({ pathname: "/" });
});

describe("scan()", () => {
  test("ends with its camera when another page lies over its own", async () => {
    const answers = await openScan();
    await draw("prev");
    await turn();
    expect([isOpen(), cameras(), answers]).toEqual([false, ["ended"], [null]]);
  });

  test("ends when the address moves on under a layout, or a page that draws again for the next one", async () => {
    const answers = await openScan();
    await act(async () => client.ShellState.set({ pathname: "/news/3" }));
    await turn();
    expect([isOpen(), cameras(), answers]).toEqual([false, ["ended"], [null]]);
  });

  test("does not open over the page that came while it was loading", async () => {
    root = createRoot(document.createElement("div"));
    await draw("current");
    const scanning = barcode.scan();
    await draw("prev");
    expect(await scanning).toBeNull();
    expect([isOpen(), cameras()]).toEqual([false, []]);
  });

  test("opens from a page as it is made ready, and stays as that page comes in front", async () => {
    root = createRoot(document.createElement("div"));
    await draw("pending", () => void barcode.scan());
    await turn();
    await draw("current");
    await turn();
    expect([isOpen(), cameras()]).toEqual([true, ["live"]]);
  });

  test("ends on the back button of a phone, which then leaves the page where it is", async () => {
    const answers = await openScan();
    await act(async () => expect(OpenSurfaces.closeForBack()).toBe(true));
    await turn();
    expect([isOpen(), cameras(), answers]).toEqual([false, ["ended"], [null]]);
  });

  test("turns its camera off while the app is in the background, and on again after", async () => {
    const answers = await openScan();
    const show = async (visibilityState: string) => {
      Object.defineProperty(document, "visibilityState", { value: visibilityState, configurable: true });
      await act(async () => document.dispatchEvent(new Event("visibilitychange")));
      await turn();
    };
    await show("hidden");
    expect(cameras()).toEqual(["ended"]);
    await show("visible");
    expect([isOpen(), cameras(), answers]).toEqual([true, ["ended", "live"], []]);
  });
});

describe("scan() in an iOS app", () => {
  const preferences = { methods: { get: () => ({ value: null }), set: () => undefined, remove: () => undefined } };
  const start = async (screen: (args: unknown, signal?: AbortSignal) => unknown) => {
    const scan = (args: unknown, _host: MockHost, _scope: unknown, signal?: AbortSignal) => screen(args, signal);
    host = installMockHost({ platform: "ios", plugins: { barcode: { methods: { scan } }, preferences } });
    root = createRoot(document.createElement("div"));
    await draw("current");
  };
  const untilClosed = async (_args: unknown, signal?: AbortSignal) =>
    await new Promise((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason as Error)));

  test("answers with what the system's screen read, or null once that is closed", async () => {
    const asked: unknown[] = [];
    const codes = [{ value: "0036000291452", format: "ean_13" }, null];
    await start((args) => {
      asked.push(args);
      return { code: codes.shift() };
    });
    expect(await barcode.scan({ formats: ["upc_a"] })).toEqual({ value: "036000291452", format: "upc_a" });
    expect(await barcode.scan({ formats: ["qr_code"] })).toBeNull();
    expect(asked).toEqual([{ formats: ["upc_a"] }, { formats: ["qr_code"] }]);
    expect([isOpen(), cameras()]).toEqual([false, []]);
  });

  test("closes the system's screen when another page comes, and for the next scan", async () => {
    await start(untilClosed);
    const answers: (Barcode | null)[] = [];
    const scan = () => void barcode.scan().then((code) => answers.push(code));
    scan();
    await turn();
    scan();
    await turn();
    expect([answers, host?.cancels.length]).toEqual([[null], 1]);
    await draw("prev");
    await turn();
    expect([answers, host?.cancels.length, isOpen(), cameras()]).toEqual([[null, null], 2, false, []]);
  });

  test("opens the page's own at once in an app from before the plugin, and asks that app nothing", async () => {
    host = installMockHost({ platform: "ios", plugins: { preferences } });
    await openScan();
    expect(host.requests.filter(({ plugin }) => plugin !== "preferences")).toEqual([]);
  });

  test("opens the page's own where the phone has no such screen or the camera was refused", async () => {
    for (const code of ["UNSUPPORTED", "PERMISSION_DENIED", "INTERNAL"] as const) {
      await start(() => {
        throw new AkanNativeError(code, "no");
      });
      void barcode.scan();
      await turn();
      await turn();
      expect([code, isOpen()]).toEqual([code, true]);
      await act(async () => root.unmount());
      await turn();
      expect(isOpen()).toBe(false);
      host?.uninstall();
    }
  });
});
