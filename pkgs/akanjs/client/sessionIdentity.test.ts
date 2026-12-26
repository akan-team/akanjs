import { describe, expect, test } from "bun:test";
import { ownerOf } from "./sessionIdentity";

const tokenOf = (claims: object) => {
  const payload = { appName: "demo", environment: "main", iat: 1, exp: 2, ...claims };
  return `header.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.signature`;
};
const isSamePerson = (before: object, after: object) => ownerOf(tokenOf(before)) === ownerOf(tokenOf(after));

describe("ownerOf", () => {
  test.each<[string, object, object]>([
    ["a new nickname and role", { self: { id: "1", nickname: "a" } }, { self: { id: "1", nickname: "b", roles: [] } }],
    ["an admin beside the user", { self: { id: "1" } }, { self: { id: "1" }, me: { id: "9" } }],
    ["another session", { self: { id: "1" }, selfSid: "a" }, { self: { id: "1" }, selfSid: "b" }],
    ["another plan", { user: { id: "1" }, plan: "free" }, { user: { id: "1" }, plan: "pro" }],
    ["a claim a release adds", { user: { id: "1" } }, { user: { id: "1" }, locale: "ko" }],
    ["another role beside `sub`", { sub: "1", role: "member" }, { sub: "1", role: "owner" }],
    ["another role beside `userId`", { userId: "1", role: "member" }, { userId: "1", role: "owner" }],
    [
      "a later sign-in",
      { email: "a@b.c", lastLoginAt: 1, auth_time: 1 },
      { email: "a@b.c", lastLoginAt: 2, auth_time: 2 },
    ],
  ])("%s leaves the person", (_what, before, after) => {
    expect(isSamePerson(before, after)).toBe(true);
  });

  test.each<[string, object, object]>([
    ["with `self`", { self: { id: "1" }, me: { id: "9" } }, { self: { id: "2" }, me: { id: "9" } }],
    ["with a record of their own", { user: { id: "1" }, plan: "free" }, { user: { id: "2" }, plan: "free" }],
    ["of the same workspace, by `sub`", { sub: "1", org: { id: "a" } }, { sub: "2", org: { id: "a" } }],
    ["of the same workspace, by `userId`", { userId: "1", org: { id: "a" } }, { userId: "2", org: { id: "a" } }],
    ["whom no usual claim names", { email: "a@b.c" }, { email: "d@e.f" }],
  ])("somebody else %s is another person", (_what, before, after) => {
    expect(isSamePerson(before, after)).toBe(false);
  });

  test("nobody is signed in without a token that can be read", () => {
    expect([ownerOf(undefined), ownerOf("no-token")]).toEqual(["anon", "anon"]);
  });
});
