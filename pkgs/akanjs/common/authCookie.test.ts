import { describe, expect, test } from "bun:test";
import { isAuthTokenKey } from "./authCookie";

describe("isAuthTokenKey", () => {
  test("recognises every spelling so a signout can sweep the whole jar", () => {
    expect(isAuthTokenKey("jwt")).toBe(true);
    expect(isAuthTokenKey("jwt:alpha")).toBe(true);
    expect(isAuthTokenKey("jwt:beta")).toBe(true);
    expect(isAuthTokenKey("__Host-jwt:alpha")).toBe(true);
    expect(isAuthTokenKey("__Host-jwt")).toBe(true);
    expect(isAuthTokenKey("__Secure-jwt:alpha")).toBe(false);
    expect(isAuthTokenKey("__Host-jwtish")).toBe(false);
    expect(isAuthTokenKey("jwtish")).toBe(false);
    expect(isAuthTokenKey("theme")).toBe(false);
  });
});
