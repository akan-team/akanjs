import { describe, expect, test } from "bun:test";
import { dirname, join } from "node:path";
import { fillPdfBuiltIns } from "./pdfViewer.util";

describe("PdfViewer worker", () => {
  test("ships the worker of the pdfjs-dist version react-pdf loads, which pdf.js requires to match exactly", async () => {
    const reactPdfDir = dirname(Bun.resolveSync("react-pdf", import.meta.dir));
    const installed = Bun.file(Bun.resolveSync("pdfjs-dist/legacy/build/pdf.worker.min.mjs", reactPdfDir));
    const shipped = Bun.file(join(import.meta.dir, "../public/pdf.worker.min.mjs"));
    expect(Bun.hash(await shipped.arrayBuffer())).toBe(Bun.hash(await installed.arrayBuffer()));
  });
});

describe("fillPdfBuiltIns", () => {
  const { withResolvers } = Promise;
  const { parse } = URL;

  test("gives a browser without them what pdf.js calls", async () => {
    Reflect.deleteProperty(Promise, "withResolvers");
    Reflect.deleteProperty(URL, "parse");
    try {
      fillPdfBuiltIns();
      const held = Promise.withResolvers<string>();
      held.resolve("drawn");
      expect(await held.promise).toBe("drawn");
      const failed = Promise.withResolvers<string>();
      failed.reject(new TypeError("torn"));
      await expect(failed.promise).rejects.toThrow("torn");
      expect(URL.parse("b.pdf", "https://a.example/docs/")?.href).toBe("https://a.example/docs/b.pdf");
      expect(URL.parse("not an address")).toBeNull();
    } finally {
      Object.assign(Promise, { withResolvers });
      Object.assign(URL, { parse });
    }
  });

  test("leaves a browser's own alone", () => {
    fillPdfBuiltIns();
    expect(Promise.withResolvers).toBe(withResolvers);
    expect(URL.parse).toBe(parse);
  });
});
