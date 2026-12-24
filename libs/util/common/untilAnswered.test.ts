import { describe, expect, test } from "bun:test";

import { untilAnswered } from "./untilAnswered";

describe("untilAnswered", () => {
  test("is the policy the framework reads, and spreads into a list's own options", () => {
    expect({ limit: 20, ...untilAnswered }).toEqual({ limit: 20, untilAnswered: true });
  });
});
