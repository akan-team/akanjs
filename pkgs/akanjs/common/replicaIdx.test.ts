import { describe, expect, test } from "bun:test";
import { replicaIdxOf } from "./replicaIdx";

describe("replicaIdxOf", () => {
  test("a replica index is a whole number, and absent on a solo server", () => {
    expect(replicaIdxOf(undefined)).toBeNull();
    expect(replicaIdxOf("")).toBeNull();
    expect(replicaIdxOf("abc")).toBeNull();
    expect(replicaIdxOf("-1")).toBeNull();
    expect(replicaIdxOf("1.5")).toBeNull();
    expect(replicaIdxOf("0")).toBe(0);
    expect(replicaIdxOf(" 3 ")).toBe(3);
  });
});
