import { describe, expect, test } from "bun:test";
import { type ReactNode, use } from "react";
import { renderToReadableStream } from "react-dom/server";
import { akanHeadSnapshotKey } from "./head";
import { HeadCode } from "./headCode";

const keyOf = (head: ReactNode) => {
  const split = HeadCode.split(head);
  return split ? akanHeadSnapshotKey(split.snapshot, split.code?.compared) : undefined;
};
const snippet = { dangerouslySetInnerHTML: { __html: "at(3)" } };
const Titled = () => <title>{use(Promise.resolve("from a component"))}</title>;

describe("HeadCode", () => {
  test("takes a head's scripts and styles apart from the tags a move swaps, in the order they are written", async () => {
    const split = HeadCode.split(
      <>
        <title>Docs</title>
        <script>{"one()"}</script>
        {[<meta key="d" name="description" content="d" />, <style key="s">{"i{color:red}"}</style>]}
        <script async src="/tag.js" />
      </>,
    );

    expect(split?.snapshot.nodes).toEqual([
      { tag: "title", text: "Docs" },
      { tag: "meta", attrs: { name: "description", content: "d" } },
    ]);
    const html = await new Response(await renderToReadableStream(<main>{split?.code?.node}</main>)).text();
    expect(html).toContain("<main><script>one()</script><style>i{color:red}</style>");
    expect(html).toContain('<script async="" src="/tag.js"></script>');
  });

  test("keeps a linked stylesheet where it is written among them, and in the snapshot of a head without any", async () => {
    const sheet = <link rel="stylesheet" href="/font.css" />;
    const split = HeadCode.split(
      <>
        <link rel="canonical" href="https://a.example/" />
        {sheet}
        <style>{"i{color:red}"}</style>
      </>,
    );
    expect(split?.snapshot.nodes).toEqual([{ tag: "link", attrs: { rel: "canonical", href: "https://a.example/" } }]);
    const html = await new Response(await renderToReadableStream(<main>{split?.code?.node}</main>)).text();
    expect(html).toContain('<link rel="stylesheet" href="/font.css"/><style>i{color:red}</style>');
    expect(HeadCode.split(sheet)).toEqual({
      snapshot: { version: 1, nodes: [{ tag: "link", attrs: { rel: "stylesheet", href: "/font.css" } }] },
    });
  });

  test("leaves a head of plain tags as the snapshot it is, and gives none for one that holds a component", () => {
    const headSnapshot = { version: 1 as const, nodes: [{ tag: "title" as const, text: "Own" }] };
    expect(HeadCode.split(<title>Docs</title>)).toEqual({
      snapshot: { version: 1, nodes: [{ tag: "title", text: "Docs" }] },
    });
    expect(HeadCode.split({ node: <script>{"one()"}</script>, headSnapshot })).toEqual({ snapshot: headSnapshot });
    expect(
      HeadCode.split(
        <>
          <Titled />
          <script>{"one()"}</script>
        </>,
      ),
    ).toBeUndefined();
    expect(HeadCode.split(<script async src="/tag.js" onLoad={() => undefined} />)).toBeUndefined();
  });

  test("a script that has run is no part of what two heads are compared by", () => {
    const plain = keyOf(<title>Docs</title>);
    for (const script of [
      <script key="s">{"at(1)"}</script>,
      <script key="s">{"at(2)"}</script>,
      <script key="s" type="module" {...snippet} />,
      <script key="s" type="text/javascript" nonce="n1">
        {"at(4)"}
      </script>,
      <script key="s" defer src="/deferred.js" />,
    ])
      expect(
        keyOf(
          <>
            <title>Docs</title>
            {script}
          </>,
        ),
      ).toBe(plain);
  });

  test("a data block, a style and a script React would load are, without their nonce", () => {
    const pairs = [
      {
        one: <script type="application/ld+json">{'{"name":"a"}'}</script>,
        other: <script type="application/ld+json">{'{"name":"b"}'}</script>,
      },
      { one: <style>{"i{color:red}"}</style>, other: <style>{"i{color:blue}"}</style> },
      { one: <script async src="/a.js" />, other: <script async src="/b.js" /> },
    ];
    for (const { one, other } of pairs) {
      expect(keyOf(one)).toBe(keyOf(one));
      expect(keyOf(one)).not.toBe(keyOf(other));
      expect(keyOf(one)).not.toBe(keyOf(null));
    }
    expect(keyOf(<style nonce="n1">{"i{color:red}"}</style>)).toBe(keyOf(<style>{"i{color:red}"}</style>));
    expect(keyOf(<script async nonce="n1" src="/a.js" />)).toBe(keyOf(<script async src="/a.js" />));
  });
});
