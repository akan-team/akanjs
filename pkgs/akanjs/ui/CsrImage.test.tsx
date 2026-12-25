import "../test/registerDom";
import { beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ComponentProps, useState } from "react";
import { mount, setTestEnv } from "./testHelpers.fixture";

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
  return { src, redraw, srcSet: () => image().getAttribute("srcset"), tell, unmount };
};
const stored = "/api/localFile/getBlob/memo/photo.jpg";
const smallOf = (origin: string, url: string) => `${origin}/_akan/image?url=${encodeURIComponent(url)}&w=48&q=75`;

describe("a picture in an app", () => {
  test("comes from the app's own server as small as its box, stored there or on a host the config lists", () => {
    const origin = onServer();
    for (const url of [stored, `http://localhost:8282${stored}`, "https://cdn.example.com/photo.jpg"]) {
      const picture = draw({ src: url, width: 48, height: 48 } as Props);
      const asked = url.endsWith(stored) ? stored : url;
      expect(picture.src()).toBe(smallOf(origin, asked));
      expect(picture.srcSet()).toContain(`${smallOf(origin, asked)} 1x`);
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
