import { describe, expect, test } from "bun:test";

import { foldAccountId } from "./foldAccountId";

describe("foldAccountId", () => {
  test("lowercases an address and cuts its +tag on every domain", () => {
    expect(foldAccountId("Ann@Client.Example.com")).toBe("ann@client.example.com");
    expect(foldAccountId("ann+trial2@client.example.com")).toBe("ann@client.example.com");
    expect(foldAccountId("ann+a+b@naver.com")).toBe("ann@naver.com");
    expect(foldAccountId("a.n.n@client.example.com")).toBe("a.n.n@client.example.com");
  });

  test("reads a Gmail address past its dots, and googlemail.com as gmail.com", () => {
    expect(foldAccountId("a.b@gmail.com")).toBe("ab@gmail.com");
    expect(foldAccountId("A.B+x@GoogleMail.com")).toBe("ab@gmail.com");
    expect(foldAccountId("ab@gmail.com")).toBe("ab@gmail.com");
    expect(foldAccountId("a.b@gmail.com.example")).toBe("a.b@gmail.com.example");
  });

  test("keeps different mailboxes apart", () => {
    expect(foldAccountId("ab@gmail.com")).not.toBe(foldAccountId("abc@gmail.com"));
    expect(foldAccountId("ann@a.example.com")).not.toBe(foldAccountId("ann@b.example.com"));
  });

  test("folds what is not an address to itself, lowercased", () => {
    for (const accountId of ["github:1234", "Apple:Ab.C+d@x", "no-at-sign", "@gmail.com", "ann@", "a@b@gmail.com"])
      expect(foldAccountId(accountId)).toBe(accountId.toLowerCase());
    expect(foldAccountId("+tag@client.example.com")).toBe("+tag@client.example.com");
    expect(foldAccountId("...@gmail.com")).toBe("...@gmail.com");
    expect(foldAccountId("")).toBe("");
  });

  test("folds a folded address to itself", () => {
    for (const accountId of ["A.B+x@GoogleMail.com", "Ann+1@Client.Example.com", "github:1234"])
      expect(foldAccountId(foldAccountId(accountId))).toBe(foldAccountId(accountId));
  });
});
