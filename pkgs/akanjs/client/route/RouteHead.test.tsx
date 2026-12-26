import { describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server.browser";
import type { ResolvedHead } from "../csrTypes";
import { RouteHead } from "./RouteHead";

const html = async (node: ReactNode) => await new Response(await renderToReadableStream(node)).text();

describe("RouteHead", () => {
  test("a deeper level takes over each singleton tag and keeps the rest of the chain", async () => {
    const merged = RouteHead.mergeNodes([
      <>
        <title key="title">Root</title>
        <meta name="description" content="root" />
        <meta name="theme-color" content="#fff" media="(prefers-color-scheme: light)" />
        <meta name="theme-color" content="#000" media="(prefers-color-scheme: dark)" />
        <link rel="icon" href="/root.ico" sizes="16x16" />
        <link rel="icon" href="/root-32.ico" sizes="32x32" />
        <link rel="preconnect" href="https://cdn.example" />
      </>,
      null,
      [<title key="title">Leaf</title>, <link key="icon" rel="icon" href="/leaf.svg" />],
    ]);
    const text = await html(merged);

    expect(text.match(/<title>/g)).toHaveLength(1);
    expect(text).toContain("Leaf</title>");
    expect(text).toContain('content="root"');
    expect(text.match(/name="theme-color"/g)).toHaveLength(2);
    expect(text).toContain("/leaf.svg");
    expect(text).not.toContain("/root.ico");
    expect(text).not.toContain("/root-32.ico");
    expect(text).toContain("https://cdn.example");
  });

  test("a level that writes an image drops the image tags it inherits, and keeps its own", async () => {
    const root = (
      <>
        <meta property="og:title" content="Root" />
        <meta property="og:image" content="/root.jpg" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:alt" content="root alt" />
        <meta name="twitter:image" content="/root.jpg" />
        <meta name="twitter:image:alt" content="root card alt" />
      </>
    );
    const leaf = (
      <>
        <meta property="og:image" content="/leaf.jpg" />
        <meta property="og:image:height" content="400" />
        <meta name="twitter:image" content="/leaf.jpg" />
      </>
    );
    const text = await html(RouteHead.mergeNodes([root, leaf]));

    expect(text).toContain('content="/leaf.jpg"');
    expect(text).not.toContain("/root.jpg");
    expect(text).not.toContain("1200");
    expect(text).not.toContain("root alt");
    expect(text).not.toContain("root card alt");
    expect(text).toContain('property="og:image:height"');
    expect(text).toContain('content="Root"');

    const inherited = await html(RouteHead.mergeNodes([root, <meta key="d" name="description" content="d" />]));
    expect(inherited).toContain("1200");
    expect(inherited).toContain("root card alt");
    const alone = await html(RouteHead.mergeNodes([root, <meta key="w" property="og:image:width" content="600" />]));
    expect(alone).toContain("/root.jpg");
    expect(alone).toContain('content="600"');
    expect(alone).not.toContain("1200");
  });

  test("snapshot levels drop an inherited image's tags the same way", () => {
    const merged = RouteHead.mergeSnapshots([
      [
        { tag: "meta", attrs: { property: "og:image", content: "/root.jpg" } },
        { tag: "meta", attrs: { property: "og:image:width", content: "1200" } },
      ],
      [{ tag: "meta", attrs: { property: "og:image", content: "/leaf.jpg" } }],
    ]);

    expect(merged.nodes).toEqual([{ tag: "meta", attrs: { property: "og:image", content: "/leaf.jpg" } }]);
  });

  test("a page's theme-color replaces the one the root's viewport wrote, and the root's returns without it", async () => {
    const viewport = [
      { tag: "meta" as const, attrs: { name: "theme-color", content: "#fff", media: "(prefers-color-scheme: light)" } },
      { tag: "meta" as const, attrs: { name: "theme-color", content: "#000", media: "(prefers-color-scheme: dark)" } },
    ];
    const own = [{ tag: "meta" as const, attrs: { name: "theme-color", content: "#123456" } }];

    expect(RouteHead.mergeSnapshots([viewport, own]).nodes).toEqual(own);
    expect(RouteHead.mergeSnapshots([viewport, []]).nodes).toEqual(viewport);
  });

  test("a single level passes through untouched", () => {
    const only = <title>Only</title>;
    expect(RouteHead.mergeNodes([undefined, only, null])).toBe(only);
    expect(RouteHead.merge([undefined, null])).toBeUndefined();
  });

  test("keys name what makes two tags the same tag", () => {
    expect(RouteHead.keyOf("meta", { property: "og:Title" })).toBe("meta:property:og:title");
    expect(RouteHead.keyOf("meta", { charSet: "utf-8" })).toBe("meta:charset");
    expect(RouteHead.keyOf("link", { rel: "canonical", href: "/a" })).toBe("link:canonical");
    expect(RouteHead.keyOf("link", { rel: "alternate", hrefLang: "ko", href: "/ko" })).toBe("link:alternate:ko");
    expect(RouteHead.keyOf("link", { rel: "stylesheet", href: "/a.css" })).toBeNull();
    expect(RouteHead.keyOf("script", {})).toBeNull();
  });

  test("snapshot nodes merge by the same keys", () => {
    const merged = RouteHead.merge([
      {
        node: null,
        headSnapshot: {
          version: 1,
          nodes: [
            { tag: "title", text: "Root" },
            { tag: "link", attrs: { rel: "manifest", href: "/m.webmanifest" } },
          ],
        },
      },
      { node: null, headSnapshot: { version: 1, nodes: [{ tag: "title", text: "Leaf" }] } },
    ]);

    expect(merged).toMatchObject({
      headSnapshot: {
        nodes: [
          { tag: "link", attrs: { rel: "manifest", href: "/m.webmanifest" } },
          { tag: "title", text: "Leaf" },
        ],
      },
    });
  });

  test("a JSX level beside a snapshot level reaches the snapshot the shell renders", () => {
    const leaf: ResolvedHead = {
      node: <title>Leaf</title>,
      headSnapshot: { version: 1, nodes: [{ tag: "title", text: "Leaf" }] },
    };
    const merged = RouteHead.merge([
      <>
        <title>Root</title>
        <link rel="icon" href="/root.ico" sizes="32x32" />
        <meta name="theme-color" content="#fff" media={undefined} />
      </>,
      leaf,
    ]);

    expect(merged).toMatchObject({
      headSnapshot: {
        nodes: [
          { tag: "link", attrs: { rel: "icon", href: "/root.ico", sizes: "32x32" } },
          { tag: "meta", attrs: { name: "theme-color", content: "#fff" } },
          { tag: "title", text: "Leaf" },
        ],
      },
    });
  });

  test("a tag no snapshot can carry keeps the merged node, so nothing vanishes from the shell", async () => {
    const leaf: ResolvedHead = {
      node: <title>Leaf</title>,
      headSnapshot: { version: 1, nodes: [{ tag: "title", text: "Leaf" }] },
    };
    const merged = RouteHead.merge([
      <script key="ld" type="application/ld+json">
        {"{}"}
      </script>,
      leaf,
    ]);

    expect(merged).not.toHaveProperty("headSnapshot");
    const text = await html(merged as ReactNode);
    expect(text).toContain("application/ld+json");
    expect(text).toContain("Leaf</title>");
  });

  test("snapshotOf reads a plain JSX head as the data a navigation swaps in", () => {
    const merged = RouteHead.mergePage(
      <>
        <title>Root</title>
        <link rel="icon" href="/icon.png" sizes="32x32" />
      </>,
      <>
        <title>{`Routing | Docs`}</title>
        <meta name="description" content="routes" />
      </>,
    );

    expect(RouteHead.snapshotOf(merged)).toEqual({
      version: 1,
      nodes: [
        { tag: "link", attrs: { rel: "icon", href: "/icon.png", sizes: "32x32" } },
        { tag: "title", text: "Routing | Docs" },
        { tag: "meta", attrs: { name: "description", content: "routes" } },
      ],
    });
  });

  test("snapshotOf has no snapshot for a head holding a tag it cannot carry", () => {
    const title = "Docs";
    expect(
      RouteHead.snapshotOf(
        <>
          <title>Docs</title>
          <script type="application/ld+json">{"{}"}</script>
        </>,
      ),
    ).toBeUndefined();
    expect(RouteHead.snapshotOf(<title>{title} | Akan</title>)).toBeUndefined();
    expect(RouteHead.snapshotOf(<link rel="preload" href="/a.js" onLoad={() => undefined} />)).toBeUndefined();
  });

  test("snapshotOf keeps a snapshot a level resolved itself", () => {
    const headSnapshot = { version: 1 as const, nodes: [{ tag: "title" as const, text: "Own" }] };
    expect(RouteHead.snapshotOf({ node: <title>Other</title>, headSnapshot })).toBe(headSnapshot);
  });

  test("a page names its own URL: a layout's canonical and og:url never reach it", async () => {
    const layouts = (
      <>
        <title>Root</title>
        <link rel="canonical" href="https://example.com" />
        <meta property="og:url" content="https://example.com" />
        <meta property="og:title" content="Root" />
      </>
    );

    const untitled = await html(RouteHead.mergePage(layouts, undefined) as ReactNode);
    const titled = await html(RouteHead.mergePage(layouts, <title>Leaf</title>) as ReactNode);
    const own = await html(
      RouteHead.mergePage(layouts, <link rel="canonical" href="https://example.com/leaf" />) as ReactNode,
    );

    for (const text of [untitled, titled]) {
      expect(text).not.toContain("canonical");
      expect(text).not.toContain("og:url");
      expect(text).toContain('content="Root"');
    }
    expect(titled).toContain("Leaf</title>");
    expect(own).toContain('href="https://example.com/leaf"');
    expect(own.match(/canonical/g)).toHaveLength(1);
    const only = <title>Only</title>;
    expect(RouteHead.mergePage(only, undefined)).toBe(only);
    expect(
      RouteHead.mergePage(
        {
          node: null,
          headSnapshot: {
            version: 1,
            nodes: [
              { tag: "link", attrs: { rel: "canonical", href: "https://example.com" } },
              { tag: "title", text: "Root" },
            ],
          },
        },
        undefined,
      ),
    ).toEqual({ node: null, headSnapshot: { version: 1, nodes: [{ tag: "title", text: "Root" }] } });
  });

  test("split takes the identity tags at the top of a view, through fragments and arrays, and leaves the rest alone", async () => {
    const view = (
      <>
        <title>Missing</title>
        {[<meta key="description" name="description" content="gone" />, <p key="body">body</p>]}
        <link rel="stylesheet" href="/a.css" />
        <section>
          <title>nested</title>
        </section>
      </>
    );

    const { tags, rest } = RouteHead.split(view);

    expect(await html(tags)).toBe('<title>Missing</title><meta name="description" content="gone"/>');
    const restHtml = await html(rest);
    expect(restHtml).toContain("<p>body</p>");
    expect(restHtml).toContain("<title>nested</title>");
    expect(restHtml).not.toContain("Missing");
    const plain = <p>only body</p>;
    expect(RouteHead.split(plain)).toEqual({ tags: [], rest: plain });
  });

  test("lacksTitle is sure of plain tags alone: a component in a head may render the title", () => {
    const Titled = () => <title>Titled</title>;
    const robots = <meta name="robots" content="noindex" />;
    expect(RouteHead.lacksTitle(undefined)).toBe(true);
    expect(RouteHead.lacksTitle(robots)).toBe(true);
    expect(RouteHead.lacksTitle({ node: robots, headSnapshot: { version: 1, nodes: [] } })).toBe(true);
    expect(RouteHead.lacksTitle([robots, <title key="title">About</title>])).toBe(false);
    expect(RouteHead.lacksTitle(<Titled />)).toBe(false);
  });

  test("noindexOver keeps the other robots directives a head gives and drops the ones noindex overrides", async () => {
    const head = (
      <>
        <meta name="robots" content="all" />
        <meta name="ROBOTS" content="Index, nofollow, max-snippet:0" />
      </>
    );

    expect(await html(RouteHead.noindexOver(head))).toBe(
      '<meta name="robots" content="noindex, nofollow, max-snippet:0"/>',
    );
    expect(await html(RouteHead.noindexOver(<title>plain</title>))).toBe('<meta name="robots" content="noindex"/>');
  });
});
