import "../test/registerDom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { History, Location } from "akanjs/client";
import { Logger } from "akanjs/common";
import { act } from "react";
import { VisitorMove } from "../client/visitorMove";
import { type CsrFrame, csrFrameOf } from "./csrFrame.fixture";
import { CsrLeave } from "./CsrLeave";
import type { CsrRefs } from "./useCsrRefs";
import { WalkHistory } from "./walkHistory.fixture";

let { client, drawnWithin, elapse, mountFrame } = {} as CsrFrame;
beforeAll(
  csrFrameOf((frame) => {
    ({ client, drawnWithin, elapse, mountFrame } = frame);
  }),
);
beforeEach(() => void window.dispatchEvent(new Event("pointerdown")));

const press = (move: () => unknown) => act(async () => VisitorMove.make(() => void move()));
const appBack = () => client.router.back();
const browserBack = () => window.history.back();

type Slide = () => Promise<void>;
const throwing: Slide = async () => {
  throw new Error("no such part of the frame");
};
const endless: Slide = () => new Promise(() => undefined);
const slides = { "that throws": throwing, "that never ends": endless };
const backs = { "the app's back": appBack, "the browser's back": browserBack };

const cases = Object.entries(backs).flatMap(([back, leave]) =>
  Object.entries(slides).map(([slide, play]) => ({ back, leave, slide, play })),
);

const opened = async () => {
  const frame = mountFrame("/en/list", [
    { segment: "list" },
    { segment: "item", transition: "stack" },
    { segment: "photo", transition: "stack" },
    { segment: "desk" },
    { segment: "map", transition: "stack" },
  ]);
  await drawnWithin(100);
  for (const href of ["/item", "/photo"]) {
    await press(() => client.router.push(href));
    await drawnWithin(1000);
  }
  expect([frame.text(), frame.stack()]).toEqual(["photo", ["/en/list", "/en/item", "/en/photo"]]);
  const { onBack } = frame.seen.latest ?? {};
  if (!onBack) throw new Error("the frame did not render");
  const where = () => ({ text: frame.text(), stack: frame.stack(), address: window.location.pathname });
  return {
    where,
    playsBack: (play: Slide) => void (onBack.current.stack = play),
    /** How far the page on screen is from its place. */
    offset: () => frame.seen.latest?.transUnit.get(),
  };
};

const at = (...pages: string[]) => ({
  text: pages.at(-1) ?? "",
  stack: pages.map((page) => `/en/${page}`),
  address: `/en/${pages.at(-1)}`,
});

describe.each(cases)("$back over a slide $slide", ({ leave, play }) => {
  const broken = async () => {
    const error = spyOn(Logger, "error").mockImplementation(() => undefined);
    const { where, playsBack } = await opened();
    playsBack(play);
    await press(leave);
    return { where, playsBack, error };
  };

  test("lands on the page under", async () => {
    const { where, error } = await broken();
    await drawnWithin(1500);
    expect(where()).toEqual(at("list", "item"));
    error.mockRestore();
  });

  test("leaves the next back to be made", async () => {
    const { where, error } = await broken();
    await drawnWithin(1500);
    await press(appBack);
    await drawnWithin(1500);
    expect(where()).toEqual(at("list"));
    error.mockRestore();
  });

  test("leaves the browser's own back to be made", async () => {
    const { where, error } = await broken();
    await drawnWithin(1500);
    await press(browserBack);
    await drawnWithin(1500);
    expect(where()).toEqual(at("list"));
    error.mockRestore();
  });

  test("makes a link to the page under, pressed while it leaves", async () => {
    const { where, error } = await broken();
    await press(() => client.router.push("/item"));
    await drawnWithin(1500);
    expect(where()).toEqual(at("list", "item"));
    await press(() => client.router.push("/desk"));
    await drawnWithin(1500);
    expect(where()).toEqual(at("list", "item", "desk"));
    error.mockRestore();
  });
});

describe("a back pressed after the page is gone and before the browser has made that back", () => {
  let history: WalkHistory;
  beforeAll(() => void (history = new WalkHistory()));
  afterAll(() => history.restore());

  test("is made as well", async () => {
    history.open("/en/list");
    const { where } = await opened();
    await press(appBack);
    while (where().stack.length === 3) await elapse(1);
    expect(where().address).toBe("/en/photo");
    await press(appBack);
    await drawnWithin(1500);
    expect(where()).toEqual(at("list"));
  });

  test("is of the page just left while the one under is not drawn yet, and takes no second page", async () => {
    history.open("/en/list");
    const { where } = await opened();
    await press(() => client.router.push("/desk"));
    await drawnWithin(1000);
    await act(async () => {
      appBack();
      await elapse(1);
      appBack();
    });
    await drawnWithin(1500);
    expect(where()).toEqual(at("list", "item", "photo"));
  });
});

describe("a back pressed while another is on its way", () => {
  const pageOf = (entryId: string) => ({ entryId }) as Location;
  const [under, left, linked] = [pageOf("under"), pageOf("left"), pageOf("linked")];
  const stackOf = (...locations: Location[]) => ({ locations, idx: locations.length - 1 }) as unknown as History;
  const leaving = () => {
    const refs = { leave: { current: null } } as unknown as CsrRefs;
    return CsrLeave.begin(refs, { history: { current: stackOf(under, left) }, idx: 1, page: left, to: under });
  };

  test("is the same one until the page under is drawn", () => {
    expect(leaving().takes(stackOf(under), left)).toBe(true);
    expect(leaving().takes(stackOf(under), under)).toBe(false);
  });

  test("is another one on a page a link has opened meanwhile, drawn or not", () => {
    expect(leaving().takes(stackOf(under, left, linked), left)).toBe(false);
    expect(leaving().takes(stackOf(under, linked), under)).toBe(false);
  });
});

describe("a slide the browser never tells the end of", () => {
  const { animate } = Element.prototype;
  const part = document.createElement("div");
  beforeEach(() => {
    part.id = "pageContainers";
    part.innerHTML = '<div data-page-type="current"></div><div data-page-type="prev"></div>';
    document.body.append(part);
    Element.prototype.animate = () => {
      const { promise, reject } = Promise.withResolvers<Animation>();
      promise.catch(() => undefined);
      return { finished: promise, cancel: () => reject(new DOMException("cancelled", "AbortError")) } as never;
    };
  });
  afterEach(() => {
    part.remove();
    Element.prototype.animate = animate;
  });

  test.each(Object.entries(backs))("%s lands without it, the page under in its place", async (_, leave) => {
    const { where, offset } = await opened();
    await press(leave);
    await drawnWithin(1500);
    expect([where(), offset()]).toEqual([at("list", "item"), 0]);
  });

  test.each(Object.entries(backs))("another page opened over %s comes to its place", async (_, leave) => {
    const { where, offset } = await opened();
    await press(leave);
    await drawnWithin(200);
    await press(() => client.router.push("/map"));
    await drawnWithin(2500);
    expect([where().text, offset()]).toEqual(["map", 0]);
  });
});

describe("the browser gone forward again while its back slides the page away", () => {
  //? `act` holds every render until it returns, as a phone does that is busy: the way back and forth is drawn at once.
  test("the page comes back to its place", async () => {
    const { where, offset } = await opened();
    await press(browserBack);
    await drawnWithin(200);
    await press(() => window.history.forward());
    await elapse(1000);
    await drawnWithin(1000);
    expect([where(), offset()]).toEqual([at("list", "item", "photo"), 0]);
  });

  test("the page comes back to its place where it has written its address meanwhile", async () => {
    const { where, offset } = await opened();
    await press(browserBack);
    await drawnWithin(100);
    await press(() => window.history.forward());
    await drawnWithin(50);
    await act(async () => void client.router.replace("/photo?size=l"));
    await drawnWithin(1500);
    expect([where(), offset()]).toEqual([at("list", "item", "photo"), 0]);
    expect(window.location.search).toBe("?size=l");
  });
});

describe("a keyboard that is slow to hide", () => {
  test.each(Object.entries(backs))("%s lands without it, and nothing slides once it has", async (_, leave) => {
    const { where, offset } = await opened();
    const { promise, resolve } = Promise.withResolvers<void>();
    const getDevice = spyOn(client.Device, "getDevice").mockReturnValue({ hideKeyboard: () => promise } as never);
    await press(leave);
    await drawnWithin(1500);
    expect([where(), offset()]).toEqual([at("list", "item"), 0]);
    await act(async () => resolve());
    await drawnWithin(1000);
    expect([where(), offset()]).toEqual([at("list", "item"), 0]);
    getDevice.mockRestore();
  });
});
