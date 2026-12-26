import "../../test/registerDom";
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { PageActivityState } from "akanjs/client";
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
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
  await turn();
  await turn();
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
