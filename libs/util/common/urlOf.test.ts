import { describe, expect, test } from "bun:test";

import { urlOf } from "./urlOf";

describe("urlOf", () => {
  test("reads an address, one beside its base too, and answers null for what is none", () => {
    expect(urlOf("https://team.example/a?b=1")?.pathname).toBe("/a");
    expect(urlOf("/a", "https://team.example")?.href).toBe("https://team.example/a");
    expect(urlOf("/a")).toBeNull();
    expect(urlOf("not an address")).toBeNull();
  });
});
