import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { setTestEnv } from "../store/store.fixture";
import { pass, useFakeClock } from "../test/fakeClock.fixture";

setTestEnv("tabAccountAnswers");
process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
const { resetEnvCache } = await import("../base/baseEnv");
const { FetchClient } = await import("../fetch/client/fetchClient");
const { CookiePage } = await import("./cookiePage.fixture");
const { registerClientRuntime } = await import("./clientRuntime");
const { followTabAccount, initAuth, setAuth } = await import("./cookie");
await import("./tabAccount");

const minute = 60_000;
let issued = 0;
const tokenOf = (claims: object = {}) => {
  issued += 1;
  const payload = { self: { id: "ann" }, jti: issued, ...claims, exp: (Date.now() + 15 * minute) / 1000 };
  return `header.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.signature`;
};
const signals = {
  shop: { endpoint: { orders: { type: "query", args: [], returns: { refName: "Any", nullable: true } } } },
};

/** A tab of ann's, whose session only the server holds, on pages without a live list: no socket is ever opened. */
class TabWithoutSocket {
  readonly page: InstanceType<typeof CookiePage>;
  readonly client = new FetchClient("https://localhost/api", {}, signals as never);
  readonly #fetch = globalThis.fetch;
  readonly #unfollow: () => void;
  pagesAsked = 0;
  readsSent = 0;

  constructor(private readonly renewed: () => string) {
    this.page = new CookiePage(renewed());
    resetEnvCache();
    globalThis.fetch = (async () => {
      this.readsSent += 1;
      await Bun.sleep(300);
      return Response.json([]);
    }) as unknown as typeof fetch;
    const { client } = this;
    registerClientRuntime({ fetch: { instance: client, setJwt: client.setJwt.bind(client), ws: client.ws } } as never);
    initAuth();
    this.#unfollow = followTabAccount(() => void this.askPage());
  }
  async askPage() {
    this.pagesAsked += 1;
    await Bun.sleep(100);
    this.page.jwt = this.renewed();
    globalThis.__AKAN_PAGE_ANSWERED__?.();
  }
  renewInPage() {
    this.page.jwt = this.renewed();
    setAuth({ jwt: null });
  }
  read() {
    return (this.client.handler as unknown as { orders: () => Promise<unknown> }).orders();
  }
  [Symbol.dispose]() {
    this.#unfollow();
    globalThis.fetch = this.#fetch;
    this.page.leave();
  }
}

describe("a tab on pages without a socket, older than one token lives", () => {
  useFakeClock();
  beforeAll(() => {
    process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
    resetEnvCache();
  });
  afterAll(() => {
    delete process.env.AKAN_PUBLIC_RENDER_ENV;
    resetEnvCache();
  });

  test("asks for a page once, where every page renews a token that names its own time", async () => {
    using tab = new TabWithoutSocket(() => tokenOf({ renewedAt: Date.now() }));
    await pass(16 * minute);
    void tab.askPage();
    await pass(minute);
    expect(tab.pagesAsked).toBe(1);
  });

  test("sends a read once for all who ask for it, whatever page is answered meanwhile", async () => {
    using tab = new TabWithoutSocket(() => tokenOf());
    await pass(14 * minute);
    tab.renewInPage();
    await pass(2 * minute);
    void tab.askPage();
    const reads = [tab.read()];
    await pass(200);
    reads.push(tab.read());
    await pass(1_000);
    await Promise.all(reads);
    expect(tab.readsSent).toBe(1);
  });
});
