import { describe, expect, test } from "bun:test";
import { configureTestEnv } from "akanjs/test";
import { renderToString } from "react-dom/server";

configureTestEnv();
const { StaticContent } = await import("./StaticContent");

const documentOf = (type: string) => ({
  root: {
    type: "root",
    version: 1,
    children: [
      { type, version: 1, children: [] },
      { type: "paragraph", version: 1, children: [{ type: "text", version: 1, text: "Read on" }] },
    ],
  },
});

describe("StaticContent", () => {
  test("draws a node by the block of its type", () => {
    const html = renderToString(
      <StaticContent content={documentOf("poll")} blocks={{ poll: () => <p>Poll here</p> }} />,
    );
    expect(html).toContain("Poll here");
    expect(html).toContain("Read on");
  });

  test.each(["constructor", "valueOf", "hasOwnProperty", "__proto__", "toString"])(
    "a node of type %s has no block, and the document is drawn",
    (type) => {
      expect(renderToString(<StaticContent content={documentOf(type)} />)).toBe(
        renderToString(<StaticContent content={documentOf("unknown")} />),
      );
    },
  );
});
