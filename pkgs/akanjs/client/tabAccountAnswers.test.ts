import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { setTestEnv } from "../store/store.fixture";
import { pass, useFakeClock } from "../test/fakeClock.fixture";

setTestEnv("tabAccountAnswers");
process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
const { resetEnvCache } = await import("../base/baseEnv");
const { FetchClient } = await import("../fetch/client/fetchClient");
const { CookiePage } = await import("./cookiePage.fixture");
const { registerClientRuntime } = await import("./clientRuntime");
const { followTabAccount, initAuth } = await import("./cookie");
await import("./tabAccount");

const minute = 60_000;
let issued = 0;
const tokenOf = (claims: object = {}) => {
  issued += 1;
  const payload = { self: { id: "ann" }, jti: issued, ...claims, exp: (Date.now() + 15 * minute) / 1000 };
  return `header.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.signature`;
};

/** A tab of ann's, whose session only the server holds, on pages without a live list: no socket is ever opened. */
class TabWithoutSocket {
  readonly page: InstanceType<typeof CookiePage>;
  readonly client = new FetchClient("https://localhost/api");
  readonly #unfollow: () => void;
  pagesAsked = 0;

  constructor(private readonly renewed: () => string) {
    this.page = new CookiePage(renewed());
    resetEnvCache();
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
  [Symbol.dispose]() {
    this.#unfollow();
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
});
