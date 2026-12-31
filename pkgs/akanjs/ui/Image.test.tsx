import { beforeAll, describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server.browser";
import { CsrImage } from "./CsrImage";
import { Image } from "./Image";
import { setTestEnv } from "./testHelpers.fixture";

beforeAll(() => {
  setTestEnv("imagetest");
  process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
});

const renderToText = async (node: ReactNode) => new Response(await renderToReadableStream(node)).text();

const attributeOf = (html: string, name: string) =>
  html.match(new RegExp(`<img[^>]*? ${name}="([^"]*)"`, "i"))?.[1]?.replaceAll("&amp;", "&");

//? What Chrome, Firefox and Safari do: the first `sizes` entry whose condition holds, then the smallest candidate as
//? sharp as the screen.
const pickedWidth = (html: string, viewport: number, density: number) => {
  const widths = [...(attributeOf(html, "srcset") ?? "").matchAll(/ (\d+)w/g)].map(([, width]) => Number(width));
  const size = [
    ...(attributeOf(html, "sizes") ?? "").matchAll(/(\(min-resolution: 2\.5dppx\) )?min\((\d+)vw, (\d+)px\)/g),
  ]
    .filter(([, dense]) => !dense || density >= 2.5)
    .map(([, , vw, px]) => Math.min((Number(vw) * viewport) / 100, Number(px)))[0];
  return widths.find((width) => size && width / size >= density) ?? widths.at(-1);
};

describe("Image", () => {
  test("renders a muted box and requests nothing when there is no url", async () => {
    for (const html of [
      await renderToText(<Image alt="avatar" className="size-10" />),
      await renderToText(<Image src="" alt="avatar" />),
      await renderToText(<Image alt="avatar" file={null} />),
      await renderToText(<CsrImage alt="avatar" />),
    ]) {
      expect(html).toContain('src="data:image/gif;base64,');
      expect(html).toContain("bg-muted");
      expect(html).not.toContain("empty.png");
      expect(html).not.toContain("/_akan/image");
    }
  });

  test("holds the box of a picture that is missing in the shape it was given", async () => {
    for (const Picture of [Image, CsrImage]) {
      const src = attributeOf(await renderToText(<Picture file={null} width={160} height="90" />), "src") ?? "";
      const svg = await (await fetch(src)).text();
      expect({ type: src.slice(0, 18), svg }).toEqual({
        type: "data:image/svg+xml",
        svg: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"/>',
      });
      for (const box of [{ width: 160 }, { width: "50%", height: 90 }, { width: 0, height: 0 }])
        expect(attributeOf(await renderToText(<Picture file={null} {...box} />), "src")).toStartWith("data:image/gif;");
    }
  });

  test("cuts a picture to its box in the phone app as on the web, unless its class says otherwise", async () => {
    const file = { url: "/photo.png", imageSize: [100, 20] as [number, number] };
    for (const Picture of [Image, CsrImage]) {
      expect(attributeOf(await renderToText(<Picture file={file} className="size-10" />), "class")).toBe(
        "object-cover size-10",
      );
      expect(attributeOf(await renderToText(<Picture file={file} className="object-contain" />), "class")).toBe(
        "object-contain",
      );
    }
  });

  test("still routes a real url through the optimizer", async () => {
    const html = await renderToText(<Image src="/photo.png" alt="photo" width={100} />);

    expect(html).toContain("/_akan/image?url=%2Fphoto.png");
    expect(html).not.toContain("bg-muted");
  });

  test("asks the optimizer for a stored file by its path, whichever server stored it", async () => {
    const stored = encodeURIComponent("/api/localFile/getBlob/memo/a.png");
    for (const url of [
      "/api/localFile/getBlob/memo/a.png",
      "http://localhost:9500/api/localFile/getBlob/memo/a.png",
      "http://localhost/api/localFile/getBlob/memo/a.png",
    ]) {
      const html = await renderToText(<Image file={{ url, imageSize: [100, 100] }} />);
      expect(attributeOf(html, "src")).toStartWith(`/_akan/image?url=${stored}&`);
      expect(html).not.toContain("localhost");
    }
  });

  test("leaves another endpoint's picture to the browser, whose login the optimizer does not have", async () => {
    const html = await renderToText(<Image src="/api/report/chart/r1" width={100} />);
    expect(attributeOf(html, "src")).toBe("/api/report/chart/r1");
    expect(html).not.toContain("/_akan/image");
  });

  test("a CsrImage on a page the server rendered stays a plain <img>", async () => {
    const html = await renderToText(<CsrImage src="/api/localFile/getBlob/memo/a.png" width={100} />);
    expect(attributeOf(html, "src")).toBe("/api/localFile/getBlob/memo/a.png");
    expect(html).not.toContain("/_akan/image");
  });

  test("sends a phone a wide image at the phone's own width, and a desktop the one it always got", async () => {
    const hero = await renderToText(<Image src="/hero.webp" alt="hero" width={1600} height={1000} />);
    const half = await renderToText(<Image src="/half.webp" alt="half" width={600} height={600} />);
    const phones = [
      [412, 2.625],
      [390, 3],
      [360, 3],
      [390, 2],
    ] as const;

    expect(phones.map(([viewport, density]) => pickedWidth(hero, viewport, density))).toEqual([1080, 1080, 1080, 1080]);
    expect([pickedWidth(hero, 1920, 1), pickedWidth(hero, 1920, 2)]).toEqual([1920, 3840]);
    expect([pickedWidth(half, 1920, 1), pickedWidth(half, 1920, 2)]).toEqual([640, 1200]);
  });

  test("keeps a banner cut to its box as sharp as the part of it that shows", async () => {
    const banner = await renderToText(<Image src="/banner.webp" alt="banner" width={1600} height={400} />);

    expect(pickedWidth(banner, 390, 3)).toBe(3840);
  });

  test("keeps the 1x and 2x pair of a small box, and the caller's own `sizes`", async () => {
    const avatar = await renderToText(<Image src="/avatar.webp" alt="avatar" width={48} height={48} />);
    const fluid = await renderToText(<Image src="/hero.webp" alt="hero" width={1600} height={1000} sizes="1600px" />);

    expect(attributeOf(avatar, "srcset")).toMatch(/w=48&q=75 1x, .*w=96&q=75 2x$/);
    expect(attributeOf(avatar, "sizes")).toBeUndefined();
    expect(attributeOf(fluid, "sizes")).toBe("1600px");
  });

  test("preloads the file the <img> picks", async () => {
    const html = await renderToText(<Image src="/hero.webp" alt="hero" width={1600} height={1000} priority />);
    const preloaded = (name: string) => html.match(new RegExp(`<link[^>]*? ${name}="([^"]*)"`, "i"))?.[1];

    expect(preloaded("imagesizes")).toBe(html.match(/<img[^>]*? sizes="([^"]*)"/)?.[1]);
    expect(preloaded("imagesrcset")).toBe(html.match(/<img[^>]*? srcset="([^"]*)"/i)?.[1]);
  });

  test("hands no next/image placeholder props to the <img>", async () => {
    const file = {
      url: "/photo.png",
      imageSize: [100, 100] as [number, number],
      abstractData: "data:image/png;base64,AAAA",
    };
    for (const html of [
      await renderToText(<Image file={file} alt="photo" />),
      await renderToText(
        <Image src="/photo.png" alt="photo" placeholder="blur" blurDataURL="data:image/png;base64,AAAA" />,
      ),
      await renderToText(
        <CsrImage file={file} alt="photo" placeholder="blur" blurDataURL="data:image/png;base64,AAAA" />,
      ),
    ]) {
      expect(html.toLowerCase()).not.toContain("blurdataurl");
      expect(html).not.toContain("placeholder=");
    }
  });

  test("a web page carries none of the picture of a phone app, which carries all of it", async () => {
    const carried = async (renderEnv: "ssr" | "csr") => {
      const built = await Bun.build({
        entrypoints: [`${import.meta.dir}/Image.tsx`],
        target: "browser",
        external: ["react", "react-dom", "react/*", "akanjs/*"],
        define: { "process.env.AKAN_PUBLIC_RENDER_ENV": JSON.stringify(renderEnv) },
        minify: { syntax: true },
      });
      const code = (await built.outputs[0]?.text())?.replace(/^\/\/.*$/gm, "") ?? "";
      return ["CsrImage", "ImagePatterns", "PictureWidth", "ServerPicture"].filter((name) => code.includes(name));
    };

    expect(await carried("ssr")).toEqual([]);
    expect(await carried("csr")).toEqual(["CsrImage", "ImagePatterns", "PictureWidth", "ServerPicture"]);
  });
});
