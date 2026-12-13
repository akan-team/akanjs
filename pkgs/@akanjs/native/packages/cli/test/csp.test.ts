import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  APP_CSP,
  appCsp,
  buildCsp,
  cspHash,
  injectCspMeta,
  inlineBlocks,
  parseCsp,
  STRICT_CSP,
  serializeCsp,
  validateCsp,
  validateExternalSchemes,
} from "../src/lib/csp.ts";
import { injectInitScript } from "../src/lib/html.ts";

const sha = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>t</title><style>body{color:red}</style></head>
<body><div id="root"></div><script type="module">const s = "<script>not a tag"; console.log(s + "<\\/script>");</script>
<script type="application/ld+json">{"a":1}</script><script src="/x.js"></script></body></html>`;

describe("CSP hashes (SEC-4)", () => {
  test("hashes the exact text, with CRLF and CR normalized like the HTML parser", () => {
    expect(cspHash("alert(1)")).toBe(sha("alert(1)"));
    expect(cspHash("a\r\nb\rc")).toBe(sha("a\nb\nc"));
    // Known value from the CSP spec examples (sha256 of "alert('Hello, world.');").
    expect(cspHash("alert('Hello, world.');")).toBe("'sha256-qznLcsROx4GACP2dm0UCKCzCG+HiZ1guq6ZZDob/Tng='");
  });

  test("finds inline scripts and styles the way the tokenizer does", () => {
    const { scripts, styles } = inlineBlocks(PAGE);
    expect(styles).toEqual(["body{color:red}"]);
    // The module ends at the first </script; "<script" inside it is text. External scripts are skipped.
    expect(scripts).toEqual([`const s = "<script>not a tag"; console.log(s + "<\\/script>");`, `{"a":1}`]);
  });
});

describe("CSP policy (SEC-4)", () => {
  test("strict preset plus hashes", () => {
    const { policy, scripts, styles, warnings } = buildCsp("strict", PAGE);
    expect([scripts, styles, warnings]).toEqual([2, 1, []]);
    const map = parseCsp(policy);
    expect(map.get("script-src")).toEqual(["'self'", ...inlineBlocks(PAGE).scripts.map(cspHash)]);
    expect(map.get("style-src")).toEqual(["'self'", cspHash("body{color:red}")]);
    expect(map.get("img-src")).toEqual(STRICT_CSP["img-src"]);
    expect(map.get("object-src")).toEqual(["'none'"]);
  });

  test("an akanjs app's policy is the strict one opened to TLS, inline styles and WebAssembly", () => {
    expect(APP_CSP).toEqual({
      "default-src": ["'self'"],
      "script-src": ["'self'", "'wasm-unsafe-eval'"],
      "style-src": ["'self'", "'unsafe-inline'", "https:"],
      "img-src": ["'self'", "blob:", "data:", "https:"],
      "media-src": ["'self'", "blob:", "data:", "https:"],
      "font-src": ["'self'", "data:", "https:"],
      "connect-src": ["'self'", "blob:", "data:", "https:", "wss:"],
      "worker-src": ["'self'", "blob:"],
      "frame-src": ["'self'", "https:"],
      "object-src": ["'none'"],
      "base-uri": ["'self'"],
      "form-action": ["'self'"],
    });
    expect(Object.keys(APP_CSP)).toEqual(Object.keys(STRICT_CSP));
    expect(appCsp()).toEqual(APP_CSP as Record<string, string[]>);
    expect(STRICT_CSP["base-uri"]).toEqual(["'none'"]);
  });

  test("what an app asks for is added: plain origins with their ws: twin, default-src to every fetch directive", () => {
    const policy = appCsp(
      { "default-src": "https://cdn.example", "Script-Src-Elem": ["https://js.example"], "object-src": "'self'" },
      ["http://localhost:*"],
    );
    expect(policy["connect-src"]).toEqual([
      "'self'",
      "blob:",
      "data:",
      "https:",
      "wss:",
      "http://localhost:*",
      "ws://localhost:*",
      "https://cdn.example",
    ]);
    expect(policy["img-src"]).toEqual([
      "'self'",
      "blob:",
      "data:",
      "https:",
      "http://localhost:*",
      "https://cdn.example",
    ]);
    expect(policy["script-src-elem"]).toEqual([
      "'self'",
      "'wasm-unsafe-eval'",
      "https://cdn.example",
      "https://js.example",
    ]);
    expect(policy["object-src"]).toEqual(["'self'"]);
    expect(policy["base-uri"]).toEqual(["'self'"]);
    expect(APP_CSP["connect-src"]).toEqual(["'self'", "blob:", "data:", "https:", "wss:"]);
  });

  test("missing script-src/style-src start from default-src, so no allowed source is lost", () => {
    const map = parseCsp(buildCsp("default-src 'self' https://cdn.example.com; img-src *", PAGE).policy);
    expect(map.get("script-src")?.slice(0, 2)).toEqual(["'self'", "https://cdn.example.com"]);
    expect(map.get("style-src")?.[1]).toBe("https://cdn.example.com");
    expect(map.get("img-src")).toEqual(["*"]);
  });

  test("'unsafe-inline' is left alone (hashes would disable it); 'none' makes room for hashes", () => {
    const built = buildCsp(
      { "default-src": "'self'", "style-src": ["'self'", "'unsafe-inline'"], "script-src": "'none'" },
      PAGE,
    );
    const map = parseCsp(built.policy);
    expect(map.get("style-src")).toEqual(["'self'", "'unsafe-inline'"]);
    expect(map.get("script-src")?.[0]).toMatch(/^'sha256-/);
    expect(built.warnings).toEqual([]);
  });

  test("only an 'unsafe-inline' script-src is warned about", () => {
    const built = buildCsp({ "default-src": "'self'", "script-src": ["'self'", "'unsafe-inline'"] }, PAGE);
    expect(built.warnings).toEqual(["security.csp: script-src has 'unsafe-inline'; inline scripts are not hashed"]);
  });

  test("inline scripts and styles are hashed into script-src-elem and style-src-elem too when the policy has them", () => {
    const built = buildCsp(
      "default-src 'self'; script-src-elem 'self' https://cdn.example.com; style-src-elem 'self'",
      PAGE,
    );
    const map = parseCsp(built.policy);
    const scriptHashes = inlineBlocks(PAGE).scripts.map(cspHash);
    expect(map.get("script-src-elem")).toEqual(["'self'", "https://cdn.example.com", ...scriptHashes]);
    expect(map.get("script-src")).toEqual(["'self'", ...scriptHashes]);
    expect(map.get("style-src-elem")).toEqual(["'self'", cspHash("body{color:red}")]);
    expect(map.has("script-src-attr")).toBe(false);
    expect(
      buildCsp({ "script-src": "'self'", "script-src-elem": ["'self'", "'unsafe-inline'"] }, PAGE).warnings,
    ).toEqual(["security.csp: script-src-elem has 'unsafe-inline'; inline scripts are not hashed"]);
  });

  test("header-only directives are dropped from the meta policy with a warning", () => {
    const built = buildCsp("default-src 'self'; frame-ancestors 'none'; report-uri /r", "<html><head></head></html>");
    expect(built.policy).toBe("default-src 'self'");
    expect(built.warnings).toHaveLength(2);
  });

  test("parse and serialize; the first duplicate directive wins", () => {
    const map = parseCsp(" default-src 'self' ; SCRIPT-SRC a b; script-src c;upgrade-insecure-requests");
    expect([...map.keys()]).toEqual(["default-src", "script-src", "upgrade-insecure-requests"]);
    expect(serializeCsp(map)).toBe("default-src 'self'; script-src a b; upgrade-insecure-requests");
  });

  test("validation", () => {
    expect(validateCsp(undefined)).toBeUndefined();
    expect(validateCsp("strict")).toBe("strict");
    expect(validateCsp({ "img-src": ["'self'"] })).toEqual({ "img-src": ["'self'"] });
    for (const bad of ["", 3, [], { "img-src": 1 }, { "bad name": "x" }]) expect(() => validateCsp(bad)).toThrow();
  });
});

describe("CSP meta (SEC-4)", () => {
  test("after <meta charset>, before styles and the bundle; init.js may come first", () => {
    const html = injectInitScript(PAGE);
    const out = injectCspMeta(html, "default-src 'self'");
    const meta = out.indexOf('<meta http-equiv="Content-Security-Policy"');
    expect(meta).toBeGreaterThan(out.indexOf('<meta charset="utf-8">'));
    expect(meta).toBeLessThan(out.indexOf("<style>"));
    expect(out.indexOf("__akan_native/init.js")).toBeLessThan(meta);
  });

  test("first in <head> when a governed element comes before the charset; attribute is escaped", () => {
    const out = injectCspMeta(`<html><head><style>a{}</style><meta charset="utf-8"></head></html>`, `a "b" & c`);
    expect(out).toStartWith(
      `<html><head><meta http-equiv="Content-Security-Policy" content="a &quot;b&quot; &amp; c">`,
    );
  });

  test("an existing CSP meta is an error; no <head> is an error", () => {
    expect(() =>
      injectCspMeta(`<html><head><meta http-equiv="content-security-policy" content="x"></head></html>`, "y"),
    ).toThrow();
    expect(() => injectCspMeta(`<html><body></body></html>`, "y")).toThrow();
    expect(() => injectCspMeta(`<html><head lang="en"`, "y")).toThrow();
  });

  test("a <head> with attributes; a <header> is not it", () => {
    expect(injectCspMeta(`<header></header><head\nlang="en"><title>t</title></head>`, "y")).toBe(
      `<header></header><head\nlang="en"><meta http-equiv="Content-Security-Policy" content="y"><title>t</title></head>`,
    );
  });
});

test("security.shell.externalSchemes: lowercase schemes, never the ones that reach files or run script (L0)", () => {
  expect(validateExternalSchemes(undefined)).toEqual([]);
  expect(validateExternalSchemes(["sms", "otherapp", "sms"])).toEqual(["sms", "otherapp"]);
  expect(() => validateExternalSchemes(["sms:"])).toThrow('write "sms", not "sms:"');
  expect(() => validateExternalSchemes(["SMS"])).toThrow("lowercase URL scheme");
  for (const bad of ["javascript", "file", "intent", "app"])
    expect(() => validateExternalSchemes([bad])).toThrow("can never leave the app");
  expect(() => validateExternalSchemes("sms")).toThrow("must be an array");
});
