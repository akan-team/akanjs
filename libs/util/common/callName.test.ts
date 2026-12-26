import { describe, expect, test } from "bun:test";

import { CallName } from "./callName";

describe("CallName", () => {
  test("a call is named by its service and endpoint, never by its arguments", () => {
    expect(CallName.of("https://koyo.example/api/user/admissionOfSelf")).toBe("/api/user/admissionOfSelf");
    expect(CallName.of("https://koyo.example/api/cloud/readFile/급여.xlsx?a=1")).toBe("/api/cloud/readFile");
    expect(CallName.of("https://koyo.example/api/65a1f0c2d4/x")).toBe("/api/:id/x");
    expect(CallName.of("https://koyo.example/__rsc?path=%2Fchannel%2F1")).toBe("/__rsc");
    expect(CallName.of("https://koyo.example/logo.png")).toBe("");
    expect(CallName.of("http://[")).toBe("");
  });
});
