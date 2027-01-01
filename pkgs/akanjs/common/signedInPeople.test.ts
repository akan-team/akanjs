import { describe, expect, test } from "bun:test";
import { havePeopleMoved, signedInPeople } from "./signedInPeople";

const tokenOf = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
const areMoved = (before: object, now: object) =>
  havePeopleMoved(signedInPeople(tokenOf(before)), signedInPeople(tokenOf(now)));

const ann = { self: { id: "ann", nickname: "Ann" }, selfSid: "one", sid: "one" };
const bob = { self: { id: "bob" }, selfSid: "three", sid: "three" };
const admin = { me: { id: "root" }, meSid: "two" };

describe("whether somebody else is signed in", () => {
  test.each<[string, object, object]>([
    ["another user", ann, bob],
    ["another user beside the same admin", { ...ann, ...admin }, { ...bob, ...admin }],
    ["another admin beside the same user", { ...ann, ...admin }, { ...ann, me: { id: "next" } }],
    ["an admin in the user's place", ann, admin],
    [
      "another user's record beside the same admin's",
      { user: { id: "ann" }, admin: { id: "root" } },
      { user: { id: "bob" }, admin: { id: "root" } },
    ],
    ["another `sub`", { sub: "1", role: "user" }, { sub: "2", role: "user" }],
    ["another `userId`", { userId: 1 }, { userId: 2 }],
    ["another `member`", { member: { id: "1" } }, { member: { id: "2" } }],
  ])("%s is", (_, before, now) => {
    expect([areMoved(before, now), areMoved(now, before)]).toEqual([true, true]);
  });

  test.each<[string, object, object]>([
    ["the person with another nickname", ann, { ...ann, self: { id: "ann", nickname: "Annie" } }],
    ["the person with another session", ann, { ...ann, selfSid: "nine", sid: "nine" }],
    ["the admin's session, renewed last", { ...ann, ...admin, sid: "one" }, { ...ann, ...admin, sid: "two" }],
    ["an admin who joins the user", ann, { ...ann, ...admin }],
    ["a user who joins the admin", { admin: { id: "root" } }, { user: { id: "ann" }, admin: { id: "root" } }],
    ["an admin who leaves the user", { user: { id: "ann" }, admin: { id: "root" } }, { user: { id: "ann" } }],
    ["the person in another workspace", { sub: "1", org: { id: "a" } }, { sub: "1", org: { id: "b" } }],
    ["the person on another billing account", { userId: 1, account_id: "a" }, { userId: 1, account_id: "b" }],
    ["the person with another token of an `id`", { sub: "1", id: "a" }, { sub: "1", id: "b" }],
    ["the person as an admin by now", { id: "1", admin: false }, { id: "1", admin: true }],
    ["who is known by a role alone", { user: "member" }, { user: "owner" }],
    ["who is known by `memberId`", { memberId: "1" }, { memberId: "2" }],
    ["who is known by `email`", { email: "a@b.c" }, { email: "b@b.c" }],
  ])("%s is not, or cannot be told", (_, before, now) => {
    expect([areMoved(before, now), areMoved(now, before)]).toEqual([false, false]);
  });

  test("nobody is told from somebody whom the token does not say", () => {
    expect([undefined, "", "no.token", tokenOf({ memberId: "1" })].map(signedInPeople)).toEqual(["", "", null, null]);
    expect(signedInPeople(tokenOf(ann))).toMatch(/^[0-9a-z]+$/);
    expect(signedInPeople(tokenOf(ann))).not.toContain("ann");
  });
});
