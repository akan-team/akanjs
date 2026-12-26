import { describe, expect, test } from "bun:test";
import { RoutePath } from "./routePath";

describe("RoutePath", () => {
  test.each([
    ["/org/o/chat/c1", "/org/o", "/chat/c1"],
    ["/org/o/chat/c1?threadId=m1#top", "/org/o", "/chat/c1"],
    ["/base/org/o/chat", "/org/o", "/chat"],
    ["/org/o", "/org/o", ""],
    ["/org/other", "/org/o", null],
    ["/home", "/org/o", null],
  ])("reads %p under %p as %p", (path, base, expected) => {
    expect(RoutePath.under(path, base)).toBe(expected);
  });

  test.each([
    ["/org/o/chat/c1", "/org/o/chat", "c1"],
    ["/org/o/chat/c1/thread/m1", "/org/o/chat", "c1"],
    ["/org/o/chat/c1?threadId=m1", "/org/o/chat", "c1"],
    ["/org/o/chat", "/org/o/chat", undefined],
    ["/org/o/project/p1/ticket", "/org/o/chat", undefined],
  ])("reads the id of %p under %p as %p", (path, base, expected) => {
    expect(RoutePath.idUnder(path, base)).toBe(expected);
  });
});
