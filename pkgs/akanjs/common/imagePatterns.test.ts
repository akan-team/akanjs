import { describe, expect, test } from "bun:test";
import { ImagePatterns } from "./imagePatterns";

describe("ImagePatterns", () => {
  const takes = (pattern: Parameters<typeof ImagePatterns.takes>[0][number], url: string) =>
    ImagePatterns.takes([pattern], new URL(url));

  test("matches each part a pattern names, and no address without a pattern", () => {
    expect(ImagePatterns.takes([], new URL("https://cdn.example.com/a.png"))).toBe(false);
    expect(takes({}, "https://cdn.example.com/a.png")).toBe(true);
    expect(takes({ protocol: "https", hostname: "cdn.example.com" }, "http://cdn.example.com/a.png")).toBe(false);
    expect(takes({ hostname: "cdn.example.com", port: "" }, "https://cdn.example.com:8443/a.png")).toBe(false);
    expect(takes({ pathname: "/files/**", search: "" }, "https://cdn.example.com/files/a/b.png?v=1")).toBe(false);
  });

  test("one star stays in its segment, two cross them, and a dot is a dot", () => {
    expect(takes({ pathname: "/files/*" }, "https://a.example/files/a.png")).toBe(true);
    expect(takes({ pathname: "/files/*" }, "https://a.example/files/a/b.png")).toBe(false);
    expect(takes({ pathname: "/files/**" }, "https://a.example/files/a/b.png")).toBe(true);
    expect(takes({ hostname: "*.example.com" }, "https://cdnXexample.com/a.png")).toBe(false);
  });
});
