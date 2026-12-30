import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { setTestEnv } from "../store/store.fixture";
import { pass, useFakeClock } from "../test/fakeClock.fixture";

setTestEnv("tabAccount");
process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
const { resetEnvCache } = await import("../base/baseEnv");
const { CookiePage } = await import("./cookiePage.fixture");
const { registerClientRuntime } = await import("./clientRuntime");
const { followTabAccount, initAuth, setAuth } = await import("./cookie");
await import("./tabAccount");

let issued = 0;
const tokenOf = (id: string, seconds = 3_600) => {
  issued += 1;
  const claims = { self: { id }, jti: issued, exp: Date.now() / 1000 + seconds };
  return `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;
};

/** A tab of ann's with a session only the server holds, and with a socket that stays as the test puts it. */
class FollowingTab {
  readonly page: InstanceType<typeof CookiePage>;
  readonly sent: (string | null)[] = [];
  moves = 0;
  #from = 0;
  #handshakes: number[] = [];
  #onHandshake = () => undefined as void;
  readonly unfollow: () => void;
  readonly ws = {
    state: "open" as "open" | "connecting",
    awaitsRooms: true,
    configure: ({ onHandshake }: { onHandshake: () => void }) => {
      this.#onHandshake = onHandshake;
    },
    connect: () => this.shakeHands(),
  };
  readonly instance = { jwt: null as string | null };

  constructor(jwt = tokenOf("ann")) {
    this.page = new CookiePage(jwt);
    resetEnvCache();
    const setJwt = (token: string | null) => {
      if (token !== this.instance.jwt) this.sent.push(token);
      this.instance.jwt = token;
    };
    registerClientRuntime({ fetch: { ws: this.ws, instance: this.instance, setJwt } });
    initAuth();
    this.unfollow = followTabAccount(() => {
      this.moves += 1;
    });
    this.shakeHands();
    this.#handshakes = [];
    this.#from = performance.now();
  }
  shakeHands() {
    this.#onHandshake();
    this.#handshakes.push(performance.now() - this.#from);
  }
  /** When its socket was opened again since this was last asked, in ms from then. */
  handshakes() {
    const handshakes = this.#handshakes;
    this.#handshakes = [];
    this.#from = performance.now();
    return handshakes;
  }
  async renew({ times = 1, everyMs = 0, id = "ann", seconds = 3_600 } = {}) {
    for (let time = 0; time < times; time += 1) {
      this.page.renewInAnotherTab(tokenOf(id, seconds));
      await pass(everyMs);
    }
  }
  /** A page or a refresh is answered, and the session with it is the one `jwt` names. */
  async open(jwt = this.page.jwt) {
    this.page.jwt = jwt;
    globalThis.__AKAN_PAGE_ANSWERED__?.();
    await pass(0);
  }
  [Symbol.dispose]() {
    this.unfollow();
    this.page.leave();
  }
}

describe("a tab whose socket another tab's renewals have opened again", () => {
  useFakeClock();
  beforeAll(() => {
    process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
    resetEnvCache();
  });
  afterAll(() => {
    delete process.env.AKAN_PUBLIC_RENDER_ENV;
    resetEnvCache();
  });

  test("has it opened at the first renewal, then after a pause that grows up to a minute", async () => {
    using tab = new FollowingTab();
    await tab.renew({ times: 2_000, everyMs: 100 });
    expect(tab.handshakes()).toEqual([0, 1, 3, 7, 15, 31, 63, 123, 183].map((seconds) => seconds * 1_000));
    expect(tab.moves).toBe(0);
  });

  test("waits for none of the renewals that come minutes apart", async () => {
    using tab = new FollowingTab();
    await tab.renew({ times: 12, everyMs: 120_000 });
    expect(tab.handshakes()).toEqual(Array.from({ length: 12 }, (_, idx) => idx * 120_000));
  });

  test.each<[string, (tab: FollowingTab) => void, number[]]>([
    ["once where several came meanwhile", () => undefined, [1_000]],
    ["not if its rooms are accepted by then", (tab) => (tab.ws.awaitsRooms = false), []],
    ["not if it has opened it itself with the newest session", () => setAuth({}), [400]],
    ["not if it has stopped following", (tab) => tab.unfollow(), []],
  ])("after the pause it is opened %s", async (_, meanwhile, handshakes) => {
    using tab = new FollowingTab();
    await tab.renew();
    expect(tab.handshakes()).toEqual([0]);
    await tab.renew({ times: 4, everyMs: 100 });
    meanwhile(tab);
    await pass(120_000);
    expect(tab.handshakes()).toEqual(handshakes);
  });

  test("is opened after each pause that a renewal falls into, though none comes after it", async () => {
    using tab = new FollowingTab();
    await tab.renew({ times: 2, everyMs: 500 });
    await pass(100);
    await tab.renew();
    await pass(60_000);
    expect(tab.handshakes()).toEqual([0, 1_000, 3_000]);
  });

  test("begins the pause anew once no room is to be accepted", async () => {
    using tab = new FollowingTab();
    await tab.renew({ times: 100, everyMs: 100 });
    tab.handshakes();
    tab.ws.awaitsRooms = false;
    await tab.renew();
    tab.ws.awaitsRooms = true;
    await tab.renew();
    expect(tab.handshakes()).toEqual([0]);
  });

  test("keeps a handshake under way that carries the session it is told of", async () => {
    using tab = new FollowingTab();
    tab.ws.state = "connecting";
    tab.page.jwt = tokenOf("ann");
    tab.shakeHands();
    tab.page.hearAnotherTab();
    await pass(60_000);
    expect(tab.handshakes()).toEqual([0]);
  });

  test("moves to another account at once, whatever pause runs", async () => {
    using tab = new FollowingTab();
    await tab.renew({ times: 2 });
    expect(tab.handshakes()).toEqual([0]);
    await tab.renew({ id: "bob" });
    expect(tab.handshakes()).toEqual([0]);
    expect(tab.moves).toBe(1);
  });

  test("keeps a token it was handed meanwhile until the pause is over, and with it the rooms of the socket", async () => {
    using tab = new FollowingTab();
    await tab.renew();
    const handed = tokenOf("ann");
    tab.page.jwt = handed;
    setAuth({ jwt: handed });
    tab.handshakes();
    await tab.renew();
    await pass(999);
    expect(tab.sent).toEqual([handed]);
    await pass(1);
    expect(tab.sent).toEqual([handed, null]);
    expect(tab.handshakes()).toEqual([1_000]);
  });

  test("is not opened for a session that has ended by the device's clock as well", async () => {
    using tab = new FollowingTab(tokenOf("ann", -300));
    tab.ws.awaitsRooms = false;
    await tab.renew({ times: 3, seconds: -240 });
    expect(tab.handshakes()).toEqual([]);
    await tab.renew();
    expect(tab.handshakes()).toEqual([0]);
  });
});

describe("a tab whose session the server renews with the page it answers", () => {
  useFakeClock();
  beforeAll(() => {
    process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
    resetEnvCache();
  });
  afterAll(() => {
    delete process.env.AKAN_PUBLIC_RENDER_ENV;
    resetEnvCache();
  });

  test("opens its socket again with it, once, where the one of its last handshake has ended", async () => {
    using tab = new FollowingTab(tokenOf("ann", -300));
    await tab.open(tokenOf("ann"));
    await tab.open();
    expect(tab.handshakes()).toEqual([0]);
    expect(tab.moves).toBe(0);
  });

  test("drops the token it was handed once that has ended, and the cookie speaks for it", async () => {
    using tab = new FollowingTab();
    const handed = tokenOf("ann", 60);
    tab.page.jwt = handed;
    setAuth({ jwt: handed });
    await pass(61_000);
    tab.handshakes();
    await tab.open(tokenOf("ann"));
    expect(tab.sent).toEqual([handed, null]);
    expect(tab.handshakes()).toEqual([0]);
  });

  test.each<[string, () => FollowingTab, string | undefined]>([
    ["the page came with no other session", () => new FollowingTab(tokenOf("ann", -300)), undefined],
    ["the session of its handshake still runs", () => new FollowingTab(), tokenOf("ann")],
  ])("leaves its socket alone where %s", async (_, open, jwt) => {
    using tab = open();
    await tab.open(jwt);
    await pass(60_000);
    expect(tab.handshakes()).toEqual([]);
  });

  test("leaves alone a socket that dropped and came back with a newer session than the tab began with", async () => {
    using tab = new FollowingTab(tokenOf("ann", 60));
    tab.page.jwt = tokenOf("ann");
    tab.shakeHands();
    await pass(61_000);
    tab.handshakes();
    await tab.open(tokenOf("ann"));
    expect(tab.handshakes()).toEqual([]);
  });

  test("hears of no answer once it stops following", async () => {
    using tab = new FollowingTab(tokenOf("ann", -300));
    tab.unfollow();
    await tab.open(tokenOf("ann"));
    expect(tab.handshakes()).toEqual([]);
  });
});
