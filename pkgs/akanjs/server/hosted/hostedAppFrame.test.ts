import { describe, expect, test } from "bun:test";
import { HostedAppFrame } from "./hostedAppFrame";

const ancestors = ["app://localhost", "https://app.localhost"];
const admitted = (init: [string, string][], named: string[] | undefined = ancestors) => {
  const headers = new Headers(init);
  HostedAppFrame.admit(headers, named);
  return {
    policy: headers.get("content-security-policy"),
    reported: headers.get("content-security-policy-report-only"),
    options: headers.get("x-frame-options"),
  };
};

describe("HostedAppFrame", () => {
  test("adds the origins to frame-ancestors and leaves the rest of the policy as it was", () => {
    const page: [string, string][] = [
      ["Content-Security-Policy", "frame-ancestors 'self'; base-uri 'self'; script-src 'self' 'nonce-n1'"],
      ["X-Frame-Options", "SAMEORIGIN"],
    ];
    expect(admitted(page)).toEqual({
      policy:
        "frame-ancestors 'self' app://localhost https://app.localhost; base-uri 'self'; script-src 'self' 'nonce-n1'",
      reported: null,
      options: null,
    });
    for (const named of [[], undefined]) {
      const headers = new Headers(page);
      HostedAppFrame.admit(headers, named);
      expect([...headers]).toEqual([...new Headers(page)]);
    }
  });

  test("adds them once, to the directive a browser reads, in every policy the app sent", () => {
    expect(
      admitted([
        ["Content-Security-Policy", "base-uri 'self'; Frame-Ancestors app://localhost; frame-ancestors 'self'"],
        ["Content-Security-Policy", "frame-ancestors https://partner.example"],
        ["Content-Security-Policy-Report-Only", "frame-ancestors 'self'; script-src 'self'"],
      ]),
    ).toEqual({
      policy:
        "base-uri 'self'; frame-ancestors app://localhost https://app.localhost; frame-ancestors 'self', frame-ancestors https://partner.example app://localhost https://app.localhost",
      reported: "frame-ancestors 'self' app://localhost https://app.localhost; script-src 'self'",
      options: null,
    });
  });

  test("a page held by X-Frame-Options alone opens to those origins and to no other", () => {
    expect(admitted([["X-Frame-Options", "SAMEORIGIN"]])).toEqual({
      policy: "frame-ancestors 'self' app://localhost https://app.localhost",
      reported: null,
      options: null,
    });
    expect(
      admitted([
        ["Content-Security-Policy", "script-src 'self'"],
        ["X-Frame-Options", "sameorigin"],
      ]).policy,
    ).toBe("script-src 'self', frame-ancestors 'self' app://localhost https://app.localhost");
  });

  test("a page that refuses every frame stays unframed, and one that names no rule gets none", () => {
    for (const refusal of ["frame-ancestors 'none'; base-uri 'none'", "frame-ancestors; base-uri 'none'"])
      expect(admitted([["Content-Security-Policy", refusal]]).policy).toBe(refusal);
    expect(admitted([["X-Frame-Options", "DENY"]])).toEqual({ policy: null, reported: null, options: "DENY" });
    expect(admitted([["Content-Type", "text/css"]])).toEqual({ policy: null, reported: null, options: null });
  });

  test("takes origins and schemes, and nothing that would end the directive", () => {
    expect(HostedAppFrame.fits(["'self'", "app://localhost", "https://*.acme.example.com:8443", "https:"])).toBe(true);
    for (const source of ["", " ", "a b", "x;y", "x,y", "x\r\ny", "'none'", "'unsafe-inline'", '"x"'])
      expect([source, HostedAppFrame.fits([source])]).toEqual([source, false]);
  });
});
