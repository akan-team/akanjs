import { afterEach, describe, expect, test } from "bun:test";
import { CsrHeadWriter } from "./csrHead";

afterEach(() => CsrHeadWriter.use(null));

describe("CsrHeadWriter", () => {
  test("keeps the built title when the head names none, and adds a title to a document built without one", () => {
    const built = "<html><head><title>App</title><base /></head></html>";
    expect(CsrHeadWriter.write(built, null)).toBe(built);
    expect(CsrHeadWriter.write(built, {})).toBe(built);
    expect(CsrHeadWriter.write(built, { meta: { robots: "noindex" } })).toBe(
      '<html><head><title>App</title><meta name="robots" content="noindex" /><base /></head></html>',
    );
    expect(CsrHeadWriter.write('<html><head lang="en"><base /></head></html>', { title: "New" })).toBe(
      '<html><head lang="en"><title>New</title><base /></head></html>',
    );
    expect(CsrHeadWriter.write(built, { title: "" })).toContain("<title></title>");
  });

  test("writes Open Graph names as property and the rest as name, with nothing a value can break out of", () => {
    const html = CsrHeadWriter.write("<head><title>App</title></head>", {
      title: "</title><script>alert(1)</script>",
      meta: { "og:image": 'https://x/y.png"><script>', "twitter:card": "summary", 'bad"name': "v", none: null },
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain('<meta property="og:image" content="https://x/y.png&quot;&gt;&lt;script&gt;" />');
    expect(html).toContain('<meta name="twitter:card" content="summary" />');
    expect(html).toContain('<meta name="bad&quot;name" content="v" />');
    expect(html).not.toContain("none");
  });

  test("resolves to nothing without a hook, and to nothing when the hook throws", async () => {
    const req = new Request("http://app/en/q/1");
    expect(await CsrHeadWriter.resolve(req)).toBeNull();
    CsrHeadWriter.use(() => ({ title: "Q" }));
    expect(await CsrHeadWriter.resolve(req)).toEqual({ title: "Q" });
    CsrHeadWriter.use(() => {
      throw new Error("no");
    });
    expect(await CsrHeadWriter.resolve(req)).toBeNull();
  });

  test("gives up on a hook that does not answer in time, and the document goes out as built", async () => {
    const timeoutMs = CsrHeadWriter.timeoutMs;
    CsrHeadWriter.timeoutMs = 40;
    try {
      CsrHeadWriter.use(async () => await new Promise<never>(() => undefined));
      const since = Date.now();
      expect(await CsrHeadWriter.resolve(new Request("http://app/en/q/1"))).toBeNull();
      expect(Date.now() - since).toBeLessThan(timeoutMs);
      CsrHeadWriter.timeoutMs = 4_000;
      CsrHeadWriter.use(async () => {
        await Bun.sleep(5);
        return { title: "Q" };
      });
      expect(await CsrHeadWriter.resolve(new Request("http://app/en/q/1"))).toEqual({ title: "Q" });
    } finally {
      CsrHeadWriter.timeoutMs = timeoutMs;
      CsrHeadWriter.use(null);
    }
  });
});
