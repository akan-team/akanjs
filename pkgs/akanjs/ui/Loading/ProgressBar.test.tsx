import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server.browser";
import { ProgressBar } from "./ProgressBar";

const widthOf = (value: number, max: number) =>
  renderToStaticMarkup(<ProgressBar value={value} max={max} />).match(/--progress:([^"]+)/)?.[1];

describe("Loading.ProgressBar", () => {
  test("the server draws the bar at its value, kept between empty and full", () => {
    expect(widthOf(30, 120)).toBe("25%");
    expect(widthOf(-5, 10)).toBe("0%");
    expect(widthOf(15, 10)).toBe("100%");
    expect(widthOf(1, 0)).toBe("0%");
  });

  test("a page showing it loads no animation library", async () => {
    const built = await Bun.build({
      entrypoints: [`${import.meta.dir}/index_.tsx`],
      target: "browser",
      external: ["react", "react-dom", "react/*", "akanjs/*"],
      metafile: true,
    });
    expect(Object.keys(built.metafile?.inputs ?? {}).filter((file) => file.includes("@react-spring"))).toEqual([]);
  });
});
