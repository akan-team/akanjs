import { afterEach, describe, expect, test } from "bun:test";
import { HttpPeer } from "../signal/httpPeer";
import { ForwardedPrefix } from "./forwardedPrefix";

const asked = (prefix: string) => new Request("http://app/en", { headers: { "x-forwarded-prefix": prefix } });

afterEach(() => {
  HttpPeer.resolver = null;
});

describe("ForwardedPrefix", () => {
  test("believes a plain path from a local hop, and nothing from a caller or a peer it does not trust", () => {
    expect(ForwardedPrefix.of(asked("/apps/ticket"))).toBeNull();
    HttpPeer.resolver = () => ({ address: "203.0.113.9", port: 4000 });
    expect(ForwardedPrefix.of(asked("/apps/ticket"))).toBeNull();
    HttpPeer.resolver = () => null;
    expect(ForwardedPrefix.of(asked("/apps/ticket"))).toBe("/apps/ticket");
    expect(ForwardedPrefix.of(asked("/a_b/c-d.e~f"))).toBe("/a_b/c-d.e~f");
    expect(ForwardedPrefix.of(new Request("http://app/en"))).toBeNull();
  });

  test("refuses anything but plain path segments", () => {
    HttpPeer.resolver = () => null;
    for (const prefix of [
      "apps",
      "/",
      "/apps/",
      "//evil.example",
      "/apps/../x",
      "/./x",
      '/a"b',
      "/a b",
      "/a?b",
      "/a#b",
      "/a<b",
    ])
      expect([prefix, ForwardedPrefix.of(asked(prefix))]).toEqual([prefix, null]);
  });
});
