import { describe, expect, test } from "bun:test";
import { ByteStream } from "akanjs/base";
import { mcpRefusalOf } from "akanjs/common";
import { via } from "akanjs/constant";
import { contentDispositionOf } from "./contentDisposition";
import { buildEndpoint, EndpointInfo } from "./endpointInfo";
import { Public } from "./guards";
import { buildInternal } from "./internalInfo";
import { createOpenApiDocument } from "./openapi";
import type { SerializedEndpoint } from "./types";

const guards = [Public];

describe("ByteStream declarations", () => {
  test("refuse what a stream cannot do, in the types and as the module loads", () => {
    // @ts-expect-error -- a stream is not cached
    expect(() => buildEndpoint.query(ByteStream, { guards, cache: 1000 })).toThrow("cannot take `cache`");
    // @ts-expect-error -- a stream is not nullable
    expect(() => buildEndpoint.query(ByteStream, { guards, nullable: true })).toThrow("cannot be nullable");
    // @ts-expect-error -- a room sends frames, not an HTTP answer
    expect(() => buildEndpoint.pubsub(ByteStream, { guards })).toThrow("declare a query or a mutation");
    // @ts-expect-error -- a message answers over the socket
    expect(() => buildEndpoint.message(ByteStream, { guards })).toThrow("declare a query or a mutation");
    expect(() => buildEndpoint.query([ByteStream], { guards })).toThrow("never a list");
    expect(() => buildEndpoint.mutation(String, { guards }).body("file", ByteStream)).toThrow("only a return");
    expect(() => buildInternal.process(ByteStream)).toThrow("declare a query or a mutation");
    expect(() => via((f) => ({ file: f(ByteStream) }))).toThrow('Field "file" is ByteStream, which is not storable');
  });

  test("take a stream, a Blob, a Response or a named source from the handler, and nothing else", () => {
    const query = () => buildEndpoint.query(ByteStream, { guards, timeout: 1000 });
    const handlers = [
      query().exec(() => new ReadableStream<Uint8Array>()),
      query().exec(async () => Bun.file("a.zip")),
      query().exec(() => new Response("a")),
      query().exec(() => ByteStream.of(new Blob(["a"]), { fileName: "a.txt" })),
      // @ts-expect-error -- bytes in hand are a Binary, or a Blob around them
      query().exec(() => new Uint8Array()),
      // @ts-expect-error -- not nullable
      query().exec(() => null),
    ];
    expect(handlers.every((info) => info instanceof EndpointInfo)).toBe(true);
  });

  test("keep the endpoint off MCP and document a binary response", () => {
    const endpoint: SerializedEndpoint = {
      type: "query",
      args: [],
      returns: { refName: "ByteStream" },
      guards: ["User"],
    };
    expect(mcpRefusalOf(endpoint, { refName: "folder", key: "exportFolder" })).toContain("raw bytes");
    const document = createOpenApiDocument({ folder: { prefix: "folder", endpoint: { exportFolder: endpoint } } });
    expect(document.paths["/folder/exportFolder"]?.get?.responses).toMatchObject({
      "200": { content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } } },
    });
  });
});

describe("contentDispositionOf", () => {
  const read = (disposition: string) =>
    ByteStream.infoOf({ headers: new Headers({ "content-disposition": disposition }) }).fileName;

  test("carries any name back whole, beside an ASCII one", () => {
    expect(contentDispositionOf({ fileName: "보고서 (1)'s*.pdf" })).toBe(
      "attachment; filename=\"___ (1)'s*.pdf\"; filename*=UTF-8''%EB%B3%B4%EA%B3%A0%EC%84%9C%20%281%29%27s%2A.pdf",
    );
    for (const name of ["보고서 (1)'s*.pdf", "100% done.csv", 'say "hi"; ok.txt', "🎬.mp4"])
      expect(read(contentDispositionOf({ fileName: name }))).toBe(name);
    expect(contentDispositionOf({ inline: true })).toBe("inline");
    expect(contentDispositionOf({ fileName: "\r\n" })).toBe("attachment");
  });

  test("lets no name start a header, leave the folder or break the encoding", () => {
    const disposition = contentDispositionOf({ fileName: "a\r\nset-cookie: x=1\u0000/../b\\c\ud800.txt" });
    for (const char of ["\r", "\n", "\u0000", "/", "\\"]) expect(disposition).not.toContain(char);
    expect(read(disposition)).toBe("aset-cookie: x=1_.._b_c\ufffd.txt");
  });

  test("reads the forms other servers send", () => {
    expect(read("attachment; filename=plain.txt")).toBe("plain.txt");
    expect(read('attachment; filename="a \\"b\\".txt"')).toBe('a "b".txt');
    expect(read("attachment; filename=\"kept.txt\"; filename*=UTF-8''%ZZ")).toBe("kept.txt");
    expect(read("attachment")).toBeNull();
  });
});
