import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { enclosedCallContract } from "../common/enclosedCall";
import { liveReadHeader } from "../common/websocketContract";
import { CrossSiteGuard } from "./CrossSiteGuard";

const assert = (headers: Record<string, string>, requestUrl = "http://akan-child/api/signinAdmin") => {
  const req = new Request(requestUrl, { method: "POST", headers });
  CrossSiteGuard.assertOrigin(req, new URL(req.url), "signinAdmin");
};

describe("CrossSiteGuard", () => {
  afterEach(() => {
    CrossSiteGuard.reset();
  });

  test("allows a request with no Origin header", () => {
    expect(() => assert({ host: "app.example.com" })).not.toThrow();
  });

  test("refuses the opaque origin a sandboxed document sends", () => {
    expect(() => assert({ host: "app.example.com", origin: "null" })).toThrow("This request was not permitted.");
  });

  test("refuses another site", () => {
    expect(() => assert({ host: "app.example.com", origin: "https://evil.example" })).toThrow(
      "This request was not permitted.",
    );
  });

  test("allows the host the request arrived on", () => {
    expect(() => assert({ host: "app.example.com", origin: "http://app.example.com" })).not.toThrow();
  });

  test("allows an https caller behind a proxy that reports no scheme", () => {
    expect(() => assert({ "x-forwarded-host": "app.example.com", origin: "https://app.example.com" })).not.toThrow();
  });

  test("compares the port, which a browser sets from the URL it opened", () => {
    expect(() => assert({ host: "localhost:8282", origin: "http://localhost:8282" })).not.toThrow();
    expect(() => assert({ host: "localhost:8282", origin: "http://localhost:3000" })).toThrow(
      "This request was not permitted.",
    );
  });

  test("reads an explicit default port in a forwarded host as the port Origin omits", () => {
    expect(() =>
      assert({ "x-forwarded-host": "app.example.com:443", origin: "https://app.example.com" }),
    ).not.toThrow();
  });

  test("allows the native shells", () => {
    expect(() => assert({ host: "app.example.com", origin: "app://localhost" })).not.toThrow();
    expect(() => assert({ host: "app.example.com", origin: "https://app.localhost" })).not.toThrow();
  });

  test("refuses the retired Capacitor shell origins", () => {
    for (const origin of ["capacitor://localhost", "ionic://localhost", "http://localhost"])
      expect(() => assert({ host: "app.example.com", origin })).toThrow("This request was not permitted.");
  });

  test("allows a configured origin and nothing else", () => {
    CrossSiteGuard.configure({ allowedOrigins: ["https://admin.example.com"] });
    expect(() => assert({ host: "app.example.com", origin: "https://admin.example.com" })).not.toThrow();
    expect(() => assert({ host: "app.example.com", origin: "https://other.example.com" })).toThrow(
      "This request was not permitted.",
    );
  });

  test("answers a native shell's preflight with its own origin and the path's verbs", () => {
    const req = new Request("http://akan-child/api/signinAdmin", {
      method: "OPTIONS",
      headers: { origin: "app://localhost", "access-control-request-headers": "authorization, content-type" },
    });
    const res = CrossSiteGuard.preflight(req, ["POST"]);
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("app://localhost");
    expect(res.headers.get("access-control-allow-methods")).toBe("POST, OPTIONS");
    expect(res.headers.get("access-control-allow-headers")).toBe("authorization, content-type");
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
    expect(res.headers.get("access-control-max-age")).toBe("7200");
  });

  test("refuses a preflight from an origin outside the allowlist", () => {
    for (const origin of [undefined, "https://evil.example", "null"]) {
      const req = new Request("http://akan-child/api/signinAdmin", {
        method: "OPTIONS",
        headers: origin ? { origin } : {},
      });
      const res = CrossSiteGuard.preflight(req, ["POST"]);
      expect(res.status).toBe(403);
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
    }
  });

  test("labels an answer for an allowed origin, keeps its Vary, and never grants credentials", () => {
    const req = new Request("http://akan-child/api/me", { headers: { origin: "https://app.localhost" } });
    const res = CrossSiteGuard.withCors(req, new Response("{}", { headers: { vary: "Accept-Encoding" } }));
    expect(res.headers.get("access-control-allow-origin")).toBe("https://app.localhost");
    expect(res.headers.get("vary")).toBe("Accept-Encoding, origin");
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
  });

  test("lets a page of an allowed origin read the live cursor of an answer that carries one", () => {
    CrossSiteGuard.configure({ enclosedCalls: true });
    const req = new Request("http://akan-child/api/me", { headers: { origin: "https://app.localhost" } });
    const exposed = (headers: Record<string, string>) =>
      CrossSiteGuard.withCors(req, new Response("{}", { headers })).headers.get("access-control-expose-headers");
    expect(exposed({ [liveReadHeader]: "cursor" })).toBe(`${enclosedCallContract.header}, ${liveReadHeader}`);
    expect(exposed({ [liveReadHeader]: "cursor", "access-control-expose-headers": "etag" })).toBe(
      `etag, ${enclosedCallContract.header}, ${liveReadHeader}`,
    );
    expect(exposed({})).toBe(enclosedCallContract.header);
  });

  test("says nothing of enclosed calls unless it is told to take them", () => {
    const req = new Request("http://akan-child/api/me", { headers: { origin: "app://localhost" } });
    for (const option of [{}, { allowedOrigins: ["https://admin.example.com"] }, { enclosedCalls: false }]) {
      CrossSiteGuard.configure(option);
      expect(CrossSiteGuard.withCors(req, new Response("{}")).headers.get(enclosedCallContract.header)).toBeNull();
      const { headers } = CrossSiteGuard.withHostWord(req, CrossSiteGuard.withCors(req, new Response("{}")));
      expect(headers.get(enclosedCallContract.header)).toBeNull();
    }
  });

  test("hands on no word about calls that an endpoint's answer brought from elsewhere", () => {
    const req = new Request("http://akan-child/api/me", { headers: { origin: "app://localhost" } });
    const moved = enclosedCallContract.moveTo({ status: 307, location: "https://elsewhere.test/" });
    for (const enclosedCalls of [false, true]) {
      CrossSiteGuard.configure({ enclosedCalls });
      const answer = CrossSiteGuard.withCors(
        req,
        new Response("{}", { headers: { [enclosedCallContract.header]: moved } }),
      );
      expect(answer.headers.get(enclosedCallContract.header)).not.toBe(moved);
    }
  });

  test("says that it takes enclosed calls, and that a page may begin once no older server runs beside it", () => {
    CrossSiteGuard.configure({ enclosedCalls: true });
    const uptime = spyOn(process, "uptime");
    const wordFor = (origin: string, answer: Record<string, string> = {}) => {
      const req = new Request("http://akan-child/api/me", { headers: { origin } });
      return CrossSiteGuard.withCors(req, new Response("{}", { headers: answer })).headers.get(
        enclosedCallContract.header,
      );
    };
    try {
      uptime.mockReturnValue(30);
      expect(wordFor("app://localhost")).toBe("soon");
      uptime.mockReturnValue(601);
      expect(wordFor("app://localhost")).toBe("taken");
      expect(wordFor("app://localhost", { [enclosedCallContract.header]: "apart" })).toBe("apart");
      expect(wordFor("https://evil.example")).toBeNull();
    } finally {
      uptime.mockRestore();
    }
  });

  test("leaves an answer for another origin unlabelled", () => {
    const req = new Request("http://akan-child/api/me", { headers: { origin: "https://evil.example" } });
    expect(CrossSiteGuard.withCors(req, new Response("{}")).headers.get("access-control-allow-origin")).toBeNull();
  });

  test("labels a configured origin too", () => {
    CrossSiteGuard.configure({ allowedOrigins: ["https://admin.example.com"] });
    const req = new Request("http://akan-child/api/me", { headers: { origin: "https://admin.example.com" } });
    expect(CrossSiteGuard.withCors(req, new Response("{}")).headers.get("access-control-allow-origin")).toBe(
      "https://admin.example.com",
    );
  });

  test("tells a page on the serving host by its Origin, whatever the port spelling or case, even when disabled", () => {
    const fromOwnHost = (headers: Record<string, string>) => {
      const req = new Request("http://akan-child/api/refreshJwt", { method: "POST", headers });
      return CrossSiteGuard.isFromOwnHost(req, new URL(req.url));
    };
    CrossSiteGuard.configure({ enabled: false, allowedOrigins: ["https://csr.example.com"] });
    const origin = "https://app.example.com";
    expect(fromOwnHost({ host: "app.example.com", origin })).toBe(true);
    expect(fromOwnHost({ host: "app.example.com:443", origin })).toBe(true);
    expect(fromOwnHost({ host: "APP.Example.com", origin })).toBe(true);
    expect(fromOwnHost({ "x-forwarded-host": "app.example.com:443, 10.0.0.7", host: "10.0.0.7", origin })).toBe(true);
    expect(fromOwnHost({ host: "app.example.com:8443", origin })).toBe(false);
    expect(fromOwnHost({ host: "app.example.com", origin: "https://csr.example.com" })).toBe(false);
    expect(fromOwnHost({ host: "app.example.com", origin: "app://localhost" })).toBe(false);
    expect(fromOwnHost({ host: "app.example.com", origin: "null" })).toBe(false);
    expect(fromOwnHost({ host: "app.example.com" })).toBe(false);
  });

  test("passes everything through when disabled", () => {
    CrossSiteGuard.configure({ enabled: false });
    expect(() => assert({ host: "app.example.com", origin: "https://evil.example" })).not.toThrow();
  });
});
