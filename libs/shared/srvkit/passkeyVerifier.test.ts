import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as base from "akanjs/base";
import { AppHosts } from "akanjs/common";
import { configureTestEnv } from "akanjs/test";

import { PasskeyVerifier } from "./passkeyVerifier";

configureTestEnv();
const env = base.getEnv();
const deployed = () => spyOn(base, "getEnv").mockReturnValue({ ...env, operationMode: "cloud" });
const isLibraryLoaded = () => "getMetadata" in Reflect;

afterEach(() => {
  mock.restore();
  AppHosts.reset();
  PasskeyVerifier.configure();
});

describe("PasskeyVerifier", () => {
  test("loads its library with the first passkey asked for, not before", async () => {
    PasskeyVerifier.configure({ rpId: "example.com" });
    expect(PasskeyVerifier.isOn).toBe(true);
    expect(isLibraryLoaded()).toBe(false);
    const { rpId, userVerification, allowCredentials } = await PasskeyVerifier.signinOptions();
    expect({ rpId, userVerification, allowCredentials }).toEqual({
      rpId: "example.com",
      userVerification: "required",
      allowCredentials: undefined,
    });
    expect(isLibraryLoaded()).toBe(true);
  });

  test("takes a bare domain, and refuses to start with anything else", () => {
    for (const rpId of ["example.com", "app.example.com", "localhost", "xn--9n2bp8q.xn--t60b56a", "intranet"]) {
      PasskeyVerifier.configure({ rpId });
      expect(PasskeyVerifier.isOn).toBe(true);
    }
    for (const rpId of [
      "https://example.com",
      "example.com:3000",
      "example.com/",
      "Example.com",
      "*.example.com",
      "example.com.",
      " example.com",
      "127.0.0.1",
      "[::1]",
      "예시.한국",
    ])
      expect(() => PasskeyVerifier.configure({ rpId })).toThrow("passkey.error.rpIdNotDomain");
  });

  test("is off without a domain", () => {
    for (const options of [undefined, null, { rpId: "" }]) {
      PasskeyVerifier.configure(options);
      expect(PasskeyVerifier.isOn).toBe(false);
      expect(PasskeyVerifier.isOwnOrigin("http://localhost:3000", ["localhost"])).toBe(false);
    }
  });

  test("deployed, takes the hosts the app serves on its domain over https, and no other page of the domain", () => {
    deployed();
    AppHosts.declare(["app.example.com"]);
    PasskeyVerifier.configure({ rpId: "example.com" });
    const taken = (origin: string) => PasskeyVerifier.isOwnOrigin(origin, ["example.com", "elsewhere.com"]);
    expect(["https://example.com", "https://app.example.com"].map(taken)).toEqual([true, true]);
    for (const origin of [
      "https://blog.example.com",
      "https://elsewhere.com",
      "https://notexample.com",
      "https://example.com.evil.com",
      "http://example.com",
      "https://example.com/",
      "http://localhost:3000",
      "app://localhost",
      "https://app.localhost",
      "android:apk-key-hash:AAAA",
      "null",
      "",
    ])
      expect([origin, taken(origin)]).toEqual([origin, false]);
  });

  test("on a developer's machine, takes localhost on any port", () => {
    spyOn(base, "getEnv").mockReturnValue({ ...env, operationMode: "local" });
    PasskeyVerifier.configure({ rpId: "localhost" });
    expect(PasskeyVerifier.isOwnOrigin("http://localhost:8282", [])).toBe(true);
    expect(PasskeyVerifier.isOwnOrigin("http://127.0.0.1:8282", [])).toBe(false);
  });
});
