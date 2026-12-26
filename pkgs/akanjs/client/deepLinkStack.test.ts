import { describe, expect, test } from "bun:test";
import { DeepLinkStack } from "./deepLinkStack";

describe("DeepLinkStack", () => {
  const stack = new DeepLinkStack(
    ["/posts", "/posts/:id", "/posts/new", "/posts/:id/edit"],
    [
      ["/posts/:id/edit", "/posts/:id"],
      ["/posts/:id", "/posts"],
    ],
  );

  test("lays the screens a route names under it, a static segment outranking a param", () => {
    expect(stack.underOf("/posts/7/edit")).toEqual(["/posts", "/posts/7"]);
    expect(stack.underOf("/posts/new")).toEqual([]);
    expect(stack.has("/posts/7/edit/extra")).toBe(false);
    expect(stack.prefixesOf("/posts/7/edit")).toEqual(["/posts", "/posts/7", "/posts/7/edit"]);
  });

  test("keeps a param as the path wrote it, so the screen under it opens at the same encoded path", () => {
    expect(stack.underOf("/posts/a%20b/edit")).toEqual(["/posts", "/posts/a%20b"]);
    expect(stack.underOf("/posts/100%/edit")).toEqual(["/posts", "/posts/100%"]);
  });

  test("finds the screens under a page named in Korean, whichever way the link spells it", () => {
    const korean = new DeepLinkStack(["/공지", "/공지/:id"], [["/공지/:id", "/공지"]]);
    expect(korean.underOf("/공지/7")).toEqual(["/공지"]);
    expect(korean.underOf("/%EA%B3%B5%EC%A7%80/7")).toEqual(["/공지"]);
  });
});
