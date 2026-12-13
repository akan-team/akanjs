import { describe, expect, test } from "bun:test";
import { SigningError } from "../src/lib/prepare.ts";
import { parseIdentities, pickIdentity } from "../src/lib/signing.ts";

const developerId = { hash: "A".repeat(40), name: "Developer ID Application: Example Co (ABCDE12345)" };
const development = { hash: "B".repeat(40), name: "Apple Development: dev@example.com (FGHIJ67890)" };

describe("code-signing identities", () => {
  test("only valid ones are listed; a name two certificates share needs the SHA-1", () => {
    const out = `  1) ${"A".repeat(40)} "Apple Development: Jane Doe (VX85V6WY6B)"
  2) ${"B".repeat(40)} "akan-native dev: jane"
     2 valid identities found`;
    const ids = parseIdentities(out);
    expect(ids.map((i) => i.name)).toEqual(["Apple Development: Jane Doe (VX85V6WY6B)", "akan-native dev: jane"]);
    expect(pickIdentity(ids, { kind: "development" }).hash).toBe("A".repeat(40));
    expect(pickIdentity(ids, { kind: "development", wanted: "Apple Development: Jane Doe" }).hash).toBe("A".repeat(40));
    expect(() => pickIdentity(ids, { kind: "distribution" })).toThrow(/no valid Apple Distribution identity/);
    const twice = [...ids, { hash: "C".repeat(40), name: "Apple Development: Jane Doe (VX85V6WY6B)" }];
    expect(() => pickIdentity(twice, { wanted: "Apple Development: Jane Doe (VX85V6WY6B)" })).toThrow(/SHA-1/);
    expect(pickIdentity(twice, { kind: "development", wanted: "c".repeat(40) }).hash).toBe("C".repeat(40));
  });

  test("several of a kind are refused and named", () => {
    const two = [development, { hash: "C".repeat(40), name: "Apple Development: other@example.com (KLMNO12345)" }];
    expect(() => pickIdentity(two, { kind: "development" })).toThrow(/several development identities/);
  });

  test("a wanted identity is picked by its name or its SHA-1, and a missing one lists what there is", () => {
    expect(pickIdentity([developerId, development], { wanted: developerId.name })).toBe(developerId);
    expect(pickIdentity([developerId, development], { wanted: "b".repeat(40) })).toBe(development);
    const missing = (() => {
      try {
        pickIdentity([development], { wanted: developerId.name });
      } catch (error) {
        return error;
      }
    })();
    expect(missing).toBeInstanceOf(SigningError);
    expect((missing as SigningError).problems).toEqual([development.name]);
    expect(() =>
      pickIdentity([developerId, { ...developerId, hash: "C".repeat(40) }], { wanted: developerId.name }),
    ).toThrow(/several valid identities/);
  });

  test("a line that is not a whole identity entry is not read as one", () => {
    expect(parseIdentities(`  1) ${"A".repeat(40)} "x" (CSSMERR_TP_CERT_REVOKED)`)).toEqual([]);
  });
});
