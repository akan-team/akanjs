import { describe, expect, jest, mock, test } from "bun:test";
import { enclosedCallContract } from "../../common/enclosedCall";
import { until } from "../../test/until";
import { HttpClient } from "./httpClient";
import { OtherOriginPage } from "./otherOriginPage.fixture";
import { PageCall } from "./pageCall";

const base = "https://api.test/api";
const readable = {
  "access-control-allow-origin": "app://localhost",
  "access-control-allow-headers": "content-type",
  "access-control-expose-headers": enclosedCallContract.header,
};
const send = (async () => Response.json("ok", { headers: readable })) as unknown as typeof fetch;
const { taken, soon } = enclosedCallContract.words;

/** A page whose server says `word` with every answer, as long as it has one to say. */
class PageOfServer extends OtherOriginPage {
  static readonly kept = { key: "akan:enclosed-calls:https://api.test", base };
  word: string | null;
  isRedirected = false;

  constructor(word: string | null) {
    super("app://localhost", {
      send: (async () => {
        const said: Record<string, string> = this.word ? { [enclosedCallContract.header]: this.word } : {};
        const answer = Response.json("ok", { headers: { ...readable, ...said } });
        return Object.defineProperty(answer, "redirected", { value: this.isRedirected });
      }) as unknown as typeof fetch,
    });
    this.word = word;
  }

  /** What went out for a read. */
  async read(path: string): Promise<string[]> {
    this.take();
    await (await PageCall.send(`${base}${path}`, {}, base)).json();
    return this.take();
  }
}
const isHeld = () => "akan:enclosed-calls" in globalThis;

describe("what a page carries to call its server", () => {
  test("is nothing of enclosed calls, which come in one file more where the server is of another origin", async () => {
    const { outputs } = await Bun.build({
      entrypoints: [`${import.meta.dir}/httpClient.ts`],
      target: "browser",
      splitting: true,
    });
    const [atOnce = "", ...later] = await Promise.all(outputs.map((output) => output.text()));
    expect(atOnce).toContain("class PageCall");
    expect(atOnce).not.toContain(enclosedCallContract.type);
    expect(later).toHaveLength(1);
    expect(later[0]).toContain(enclosedCallContract.type);
  });

  test("is waited for by no call that outlives its page", () => {
    using page = new OtherOriginPage("app://localhost", { send });
    void PageCall.send(`${base}/leaving`, { method: "POST", body: "bye", keepalive: true }, base);
    expect(page.sent).toEqual(["POST /api/leaving"]);
  });

  test("is no more for a page of no origin, which no server lets in", () => {
    using page = new OtherOriginPage("null", { send });
    void PageCall.send(`${base}/self`, {}, base).catch(() => undefined);
    expect(page.sent).toEqual(["GET /api/self"]);
  });

  test("asks for that file once the server itself says the word, and one not to be had at most every five minutes", async () => {
    using page = new PageOfServer(null);
    jest.useFakeTimers();
    let asked = 0;
    mock.module("./enclosedCalls", () => {
      asked += 1;
      throw new TypeError("Failed to fetch dynamically imported module");
    });
    const askedAfter = async (...paths: string[]) => {
      for (const path of paths) expect(await page.read(path)).toEqual([`GET /api${path}`]);
      return asked;
    };
    try {
      expect(await askedAfter("/1", "/2")).toBe(0);
      page.word = soon;
      expect(await askedAfter("/3")).toBe(0);
      Object.assign(page, { word: taken, isRedirected: true });
      expect(await askedAfter("/4")).toBe(0);
      page.isRedirected = false;
      expect(await askedAfter("/5", "/6", "/7")).toBe(1);
      await until(() => jest.getTimerCount() > 0);
      jest.advanceTimersByTime(299_000);
      expect(await askedAfter("/8")).toBe(1);
      jest.advanceTimersByTime(1_000);
      expect(await askedAfter("/9", "/10")).toBe(2);
      await until(() => jest.getTimerCount() > 0);
      jest.advanceTimersByTime(300_000);
    } finally {
      jest.useRealTimers();
    }
  });

  test("asks for it as it starts where the last start heard the word, and forgets that where the server says it no more", async () => {
    const calls = (await import(`./enclosedCalls.ts?${taken}`)) as object;
    const arrived = Promise.withResolvers<void>();
    let asked = 0;
    mock.module("./enclosedCalls", async () => {
      asked += 1;
      await arrived.promise;
      return calls;
    });
    using page = new PageOfServer(taken);
    page.stored[PageOfServer.kept.key] = PageOfServer.kept.base;
    expect(new HttpClient(base).baseUrl).toBe(base);
    await until(() => asked > 0);
    expect(page.sent).toEqual([]);
    expect(await page.read("/1")).toEqual(["GET /api/1"]);
    page.word = null;
    expect(await page.read("/2")).toEqual(["GET /api/2"]);
    arrived.resolve();
    await until(isHeld);
    expect(page.stored).toEqual({});
    expect(await page.read("/3")).toEqual(["GET /api/3"]);
    page.word = taken;
    expect(await page.read("/4")).toEqual(["GET /api/4"]);
    expect(await page.read("/5")).toEqual(["enclosed GET /api/5"]);
    expect(page.stored).toEqual({ [PageOfServer.kept.key]: PageOfServer.kept.base });
  });

  test("encloses the first call after that file is there", async () => {
    using page = new PageOfServer(taken);
    expect(await page.read("/1")).toEqual(["GET /api/1"]);
    await until(isHeld);
    expect(await page.read("/2")).toEqual(["enclosed GET /api/2"]);
  });

  test("holds back no call while that file is on its way", async () => {
    using page = new OtherOriginPage("app://localhost", { send });
    mock.module("./enclosedCalls", () => new Promise(() => undefined));
    const http = new HttpClient(base);
    const answer = http.get("/self", { timeout: 200 }).catch((error: { error?: string }) => error.error);
    expect(await Promise.race([answer, Bun.sleep(1_000).then(() => "neither an answer nor a timeout")])).toBe("ok");
    expect(page.sent).toEqual(["OPTIONS /api/self", "GET /api/self"]);
  });
});
