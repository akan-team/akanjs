import { describe, expect, test } from "bun:test";

import { FaultText } from "../srvkit/faultText";
import { FaultSketch } from "./faultSketch";

const errorOf = (name: string, message: string, stack = "") => Object.assign(new Error(message), { name, stack });

describe("FaultSketch", () => {
  test("a person's words stay on their page, the engine's own stay in the message", () => {
    const read = FaultSketch.of(
      "caught",
      errorOf("TypeError", "Cannot read properties of null (reading 'trim')"),
      "/a",
    );
    expect(FaultText.messageOf(read?.message)).toBe("read trim of null");
    const safari = FaultSketch.of(
      "caught",
      errorOf("TypeError", "null is not an object (evaluating 'a.b.trim')"),
      "/a",
    );
    expect(FaultText.messageOf(safari?.message)).toBe("read trim of null");
    const parse = `Unexpected token 'H', "Hi Minsu, my salary is 1" is not valid JSON at https://a.b/c by me@a.com 안녕`;
    const sketch = FaultSketch.of("error", errorOf("SyntaxError", parse), "/a");
    expect(sketch?.message).toBe("Unexpected token …, … is not valid JSON at … by … …");
  });

  test("the stack goes without its first line, which repeats the message", () => {
    const stack = "Error: 민수 said no\n    at Row (https://koyo.example/_akan/client/chunks/0hyb.js:1:234)";
    const sketch = FaultSketch.of("error", errorOf("Error", "x", stack), "/a");
    expect(sketch?.code).toBe("at Row (https://koyo.example/_akan/client/chunks/0hyb.js:1:234)");
    expect(FaultText.framesOf(sketch?.code)).toEqual(["Row 0hyb.js:1:234"]);
  });

  test("a lost network, a stopped call, a browser extension and a redirect are not faults", () => {
    const list = [
      errorOf("TypeError", "Failed to fetch"),
      errorOf("TypeError", "Load failed"),
      errorOf("AbortError", "The operation was aborted."),
      errorOf("Error", "ResizeObserver loop completed with undelivered notifications."),
      errorOf("TypeError", "x is null", "at a (chrome-extension://abc/x.js:1:2)"),
      Object.assign(new Error("redirect"), { digest: "AKAN_REDIRECT" }),
    ];
    for (const error of list) expect(FaultSketch.of("rejection", error, "/a")).toBeNull();
  });

  test("a chunk of another build is a chunk's failure, whatever threw it", () => {
    const error = errorOf("SyntaxError", "The requested module './a.js' does not provide an export named 'Row'");
    expect(FaultSketch.of("rejection", error, "/a")?.kind).toBe("chunk");
  });

  test("anything can be thrown", () => {
    for (const thrown of [null, undefined, 1, {}, "text", { digest: 1 }, Object.create(null)])
      expect(FaultSketch.of("rejection", thrown, "/a")).toMatchObject({ kind: "rejection", name: "Error" });
  });

  test("the file an import could not read is named, from the error or from a line that quotes it", () => {
    const url = "https://a.test/_akan/client/chunks/0hyb.js";
    const error = new TypeError(`Failed to fetch dynamically imported module: ${url}`);
    expect(FaultSketch.lostFileOf(error)).toBe(url);
    expect(FaultSketch.lostFileOf(`falling back to document navigation: ${String(error)}`)).toBe(url);
    expect(FaultSketch.lostFileOf(`error loading dynamically imported module: ${url}`)).toBe(url);
    for (const other of [new TypeError("Importing a module script failed."), "Failed to fetch", undefined, 3])
      expect(FaultSketch.lostFileOf(other)).toBeNull();
  });
});
