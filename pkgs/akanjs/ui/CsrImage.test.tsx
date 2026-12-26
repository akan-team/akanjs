import "../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, type ComponentProps, useState } from "react";
import { mount, setTestEnv, waitFor } from "./testHelpers.fixture";

let Image: typeof import("./Image").Image;
let env: { serverHttpUri: string };
let host = 0;

beforeAll(async () => {
  setTestEnv("csrimagetest");
  process.env.AKAN_PUBLIC_RENDER_ENV = "csr";
  process.env.AKAN_PUBLIC_IMAGE_SOURCES = JSON.stringify([{ protocol: "https", hostname: "cdn.example.com" }]);
  const { getEnv, resetEnvCache } = await import("akanjs/base");
  resetEnvCache();
  env = getEnv() as typeof env;
  ({ Image } = await import("./Image"));
});

/** An app whose server is on another origin, as the shell of a phone sees it, and on one of its own in every test. */
const onServer = () => {
  host += 1;
  const origin = `https://server${host}.example.com`;
  env.serverHttpUri = `${origin}/api`;
  return origin;
};
type Props = ComponentProps<typeof Image>;
type Size = [width: number, height: number];
const draw = (props: Props) => {
  let drawAgain: (count: number) => void = () => undefined;
  const Shown = () => {
    const [, setCount] = useState(0);
    drawAgain = setCount;
    return <Image {...props} />;
  };
  const { container, unmount } = mount(<Shown />);
  const image = () => {
    const found = container.querySelector("img");
    if (!found) throw new Error("no image");
    return found;
  };
  const tell = (name: "load" | "error") => act(() => void image().dispatchEvent(new Event(name)));
  const src = () => image().getAttribute("src");
  const redraw = () => act(() => drawAgain(1));
  const widthAsked = () => Number(/&w=(\d+)/.exec(src() ?? "")?.[1]);
  /** The picture has come, and this is the box it is drawn in. */
  const resize = ([clientWidth, clientHeight]: Size) => {
    for (const [name, value] of Object.entries({ clientWidth, clientHeight }))
      Object.defineProperty(image(), name, { configurable: true, value });
  };
  const show = (box: Size, [naturalWidth, naturalHeight]: Size) => {
    resize(box);
    for (const [name, value] of Object.entries({ naturalWidth, naturalHeight }))
      Object.defineProperty(image(), name, { configurable: true, value });
    tell("load");
  };
  return { src, widthAsked, show, resize, redraw, srcSet: () => image().getAttribute("srcset"), tell, unmount };
};
const stored = "/api/localFile/getBlob/memo/photo.jpg";
const smallOf = (origin: string, url: string) => `${origin}/_akan/image?url=${encodeURIComponent(url)}&w=48&q=75`;

describe("a picture in an app", () => {
  test("comes from the app's own server as small as its box, stored there or on a host the config lists", () => {
    const origin = onServer();
    for (const url of [stored, `http://localhost:8282${stored}`, "https://cdn.example.com/photo.jpg"]) {
      const picture = draw({ src: url, width: 48 } as Props);
      expect(picture.src()).toBe(smallOf(origin, url.endsWith(stored) ? stored : url));
      picture.unmount();
    }
  });

  test("is drawn as it is when the bundle holds it, its address is signed, or the server may not read it", () => {
    const origin = onServer();
    const asIs = {
      "/images/logo.png": "/images/logo.png",
      [`${stored}?expires=9&signature=a1`]: `${origin}${stored}?expires=9&signature=a1`,
      "https://cdn.example.com/photo.jpg?X-Amz-Signature=a1": "https://cdn.example.com/photo.jpg?X-Amz-Signature=a1",
      "https://other.example.com/photo.jpg": "https://other.example.com/photo.jpg",
      "//cdn.example.com/photo.jpg": "//cdn.example.com/photo.jpg",
      "/api/report/chart/r1": `${origin}/api/report/chart/r1`,
      "data:image/png;base64,AA": "data:image/png;base64,AA",
      "https://cdn.example.com/logo.svg": "https://cdn.example.com/logo.svg",
    };
    for (const [url, drawn] of Object.entries(asIs)) {
      const picture = draw({ src: url, width: 48 } as Props);
      expect([picture.src(), picture.srcSet()]).toEqual([drawn, null]);
      picture.unmount();
    }
    for (const own of [{ unoptimized: true }, { crossOrigin: "anonymous" as const }]) {
      const picture = draw({ src: stored, width: 48, ...own } as Props);
      expect(picture.src()).toBe(`${origin}${stored}`);
      picture.unmount();
    }
  });

  test("is drawn in full when the smaller one does not come, and only a second failure is the app's", () => {
    const origin = onServer();
    const onError = mock(() => undefined);
    const picture = draw({ src: stored, width: 48, onError } as Props);
    picture.tell("error");
    expect([picture.src(), picture.srcSet(), onError.mock.calls.length]).toEqual([`${origin}${stored}`, null, 0]);
    picture.tell("error");
    expect([picture.src(), onError.mock.calls.length]).toEqual([`${origin}${stored}`, 1]);
    picture.unmount();
  });

  test("a server that makes none is asked three times, and what is on the screen stays", () => {
    const origin = onServer();
    const kept = draw({ src: stored, width: 48 } as Props);
    for (let i = 0; i < 3; i += 1) {
      const picture = draw({ src: `${stored}${i}`, width: 48 } as Props);
      expect(picture.src()).toBe(smallOf(origin, `${stored}${i}`));
      picture.tell("error");
      picture.tell("load");
      picture.unmount();
    }
    kept.redraw();
    const next = draw({ src: stored, width: 48 } as Props);
    expect([next.src(), kept.src()]).toEqual([`${origin}${stored}`, smallOf(origin, stored)]);
    next.unmount();
    kept.unmount();
  });

  test("a phone without a line, or one odd file among others, does not count as a refusal", () => {
    const origin = onServer();
    for (let i = 0; i < 4; i += 1) {
      const offline = draw({ src: stored, width: 48 } as Props);
      offline.tell("error");
      offline.tell("error");
      offline.unmount();
      const odd = draw({ src: stored, width: 48 } as Props);
      expect(odd.src()).toBe(smallOf(origin, stored));
      odd.tell("error");
      odd.tell("load");
      odd.unmount();
      const fine = draw({ src: stored, width: 48 } as Props);
      fine.tell("load");
      fine.unmount();
    }
  });
});

describe("the pixels of a picture in an app", () => {
  /** The copies the page loads beside the picture on the screen. */
  let copies: { src: string; onload?: () => void }[] = [];
  const own = { Image: window.Image, density: window.devicePixelRatio, innerWidth: window.innerWidth };
  const screen = (density: number) => {
    Object.assign(window, { devicePixelRatio: density, innerWidth: 390 });
  };
  const comes = () => act(() => copies.at(-1)?.onload?.());

  beforeEach(() => {
    copies = [];
    window.Image = class {
      src = "";
      constructor() {
        copies.push(this);
      }
    } as unknown as typeof window.Image;
  });
  afterEach(() => {
    Object.assign(window, { Image: own.Image, devicePixelRatio: own.density, innerWidth: own.innerWidth });
  });

  const cut: { name: string; box: Size; picture: Size; shown: number; asked: number[] }[] = [
    {
      name: "a wide picture in a tall box",
      box: [120, 213],
      picture: [1600, 900],
      shown: 379,
      asked: [384, 828, 1200],
    },
    { name: "a tall picture in a wide box", box: [213, 120], picture: [900, 1600], shown: 213, asked: [256, 640, 640] },
    { name: "a photo behind an avatar", box: [48, 48], picture: [4000, 3000], shown: 64, asked: [64, 128, 256] },
    {
      name: "a banner as wide as the phone",
      box: [390, 130],
      picture: [4000, 3000],
      shown: 390,
      asked: [640, 828, 1200],
    },
  ];
  for (const { name, box, picture: size, shown, asked } of cut)
    test(`${name} has what the screen shows of it, at 1x, 2x and 3x`, () => {
      onServer();
      const [width, height] = box;
      for (const [idx, density] of [1, 2, 3].entries()) {
        screen(density);
        const known = draw({ file: { url: stored, imageSize: size }, width, height } as Props);
        known.show(box, size);
        expect([density, known.widthAsked(), copies.length]).toEqual([density, asked[idx], 0]);
        const unknown = draw({ src: stored, width, height } as Props);
        unknown.show(box, size);
        comes();
        expect(unknown.widthAsked()).toBeGreaterThanOrEqual(shown * density);
        copies = [];
        known.unmount();
        unknown.unmount();
      }
    });

  test("one a class draws wider than its `width` is loaded again as wide, and one shown whole is not", () => {
    onServer();
    screen(3);
    const wide = draw({ src: stored, width: 100, height: 100 } as Props);
    expect(wide.widthAsked()).toBe(640);
    wide.show([390, 390], [640, 640]);
    comes();
    expect(wide.widthAsked()).toBe(1200);
    wide.show([390, 390], [1200, 1200]);
    const whole = draw({ src: stored, width: 100, height: 200, style: { objectFit: "contain" } } as Props);
    whole.show([100, 200], [828, 466]);
    expect(copies.length).toBe(1);
    wide.unmount();
    whole.unmount();
  });

  test("a `width` in percent is one of the screen, and `sizes` is the app's word until the picture is there", () => {
    onServer();
    screen(3);
    const half = draw({ src: stored, width: "50vw" } as Props);
    expect(half.widthAsked()).toBe(640);
    const told = draw({ src: stored, width: 100, sizes: "100px" } as Props);
    expect(told.srcSet()).toContain("&w=384&q=75 384w");
    half.unmount();
    told.unmount();
  });

  test("the picture stays when the sharper one does not come, and nobody is told of it", () => {
    onServer();
    screen(3);
    const onError = mock(() => undefined);
    const picture = draw({ src: stored, width: 100, onError } as Props);
    const before = picture.src();
    picture.show([390, 390], [384, 384]);
    expect([copies.length, picture.src(), onError.mock.calls.length]).toEqual([1, before, 0]);
    picture.show([390, 390], [384, 384]);
    expect(copies.length).toBe(1);
    picture.unmount();
    comes();
  });

  test("a box that grew, as when the phone is turned, has its picture looked at again", async () => {
    onServer();
    screen(2);
    const observed: (() => void)[] = [];
    const ownObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(callback: () => void) {
        observed.push(callback);
      }
      observe() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    try {
      const picture = draw({ src: stored, width: 390, height: 200 } as Props);
      picture.show([390, 200], [828, 621]);
      expect(copies.length).toBe(0);
      picture.resize([844, 200]);
      for (const callback of observed) callback();
      await waitFor(() => copies.length > 0);
      comes();
      expect(picture.widthAsked()).toBe(1920);
      picture.unmount();
    } finally {
      globalThis.ResizeObserver = ownObserver;
    }
  });
});
