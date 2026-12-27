import "../test/registerDom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { getServerOrigin, resetEnvCache } from "akanjs/base";
import { Logger } from "akanjs/common";
import type { SerializedSignal } from "akanjs/signal";
import { useState } from "react";
import { FetchClient } from "../fetch/client/fetchClient";
import { type CsrFrame, csrFrameOf, type Screen } from "./csrFrame.fixture";
import { CsrPendingNavigation } from "./csrPendingNavigation";

const home = "https://hub.example";
const team = "https://acme.hub.example";
const holder = globalThis as unknown as { __AKAN_MOBILE_TARGET__?: unknown; [key: symbol]: unknown };
const originalFetch = globalThis.fetch;
const savedEnv = Object.fromEntries(
  ["REPO_NAME", "SERVE_DOMAIN", "ENV", "RENDER_ENV", "SERVER_URL"].map((name) => {
    const key = `AKAN_PUBLIC_${name}`;
    return [key, process.env[key]];
  }),
);

let { client, close: closeFrame, drawnWithin, elapse, mountFrame } = {} as CsrFrame;
beforeAll(
  csrFrameOf((frame) => {
    ({ client, close: closeFrame, drawnWithin, elapse, mountFrame } = frame);
  }),
);

const tokenOf = (server: string) =>
  `header.${Buffer.from(JSON.stringify({ appName: "csrvaluestest", environment: "main", server })).toString("base64url")}.sig`;
/** Mulberry32: the same seed plays the same moves. */
const rollOf = (seed: number) => {
  let at = seed;
  return () => {
    at = (at + 0x6d2b79f5) | 0;
    let mixed = Math.imul(at ^ (at >>> 15), 1 | at);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
};
const isPublic = { guards: ["Public"], returns: { refName: "String" } } as const;
const origin = { type: "query", args: [], ...isPublic };
const user: SerializedSignal = {
  prefix: "user",
  getGuards: ["Public"],
  endpoint: { whoAmI: origin, ping: origin, enter: { ...origin, type: "mutation" } },
} as never;

interface Sent {
  server: string;
  name: string;
  authorization: string | null;
}
type Ask = (option?: { origin: string }) => Promise<string>;
const sent: Sent[] = [];
let answerMs = () => 5;
let api: { whoAmI: Ask; ping: Ask; enter: Ask; instance: FetchClient };

/** Two servers that know their own session alone: `enter` hands it out, anything else is refused without it. */
const serve = (async (url: string, init?: RequestInit) => {
  const { origin: server, pathname } = new URL(url);
  const name = pathname.split("/").at(-1) ?? "";
  const authorization = new Headers(init?.headers).get("authorization");
  sent.push({ server, name, authorization });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, answerMs());
    const cut = () => {
      clearTimeout(timer);
      reject(init?.signal?.reason as Error);
    };
    if (init?.signal?.aborted) cut();
    else init?.signal?.addEventListener("abort", cut);
  });
  if (name === "enter") return Response.json(tokenOf(server));
  if (authorization !== `Bearer ${tokenOf(server)}`)
    return Response.json({ error: "base.error.unauthorized", statusCode: 401 }, { status: 401 });
  return Response.json(server);
}) as typeof fetch;

const withoutSession = () =>
  sent.filter(({ server, name, authorization }) => name !== "enter" && authorization !== `Bearer ${tokenOf(server)}`);
const tokenKeyAt = (server: string) => `jwt:csrvaluestest@${server}`;

describe("a CSR client that changes server", () => {
  let logged: ReturnType<typeof spyOn>;
  let stopRefreshing: () => void = () => undefined;
  beforeEach(async () => {
    Object.assign(process.env, {
      AKAN_PUBLIC_REPO_NAME: "csrvaluestest",
      AKAN_PUBLIC_SERVE_DOMAIN: "hub.example",
      AKAN_PUBLIC_ENV: "main",
      AKAN_PUBLIC_RENDER_ENV: "csr",
      AKAN_PUBLIC_SERVER_URL: home,
    });
    localStorage.clear();
    delete holder[Symbol.for("akanjs.serverOrigin")];
    holder.__AKAN_MOBILE_TARGET__ = { name: "staff", allowedServerOrigins: ["https://*.hub.example"] };
    resetEnvCache();
    sent.length = 0;
    answerMs = () => 5;
    globalThis.fetch = serve;
    FetchClient.resetSharedClient();
    api = FetchClient.build({}, { user }).fetch as never;
    client.registerClientRuntime({ fetch: api } as never);
    client.setAuth({ jwt: tokenOf(home) });
    logged = spyOn(Logger, "error").mockImplementation(() => undefined);
    await elapse(0);
  });
  const forgetPress = () => void (isTeamsAskedFor = false);
  beforeAll(() => window.addEventListener("akan:origin", forgetPress));
  afterEach(() => {
    stopRefreshing();
    logged.mockRestore();
  });
  //? Once every frame is closed, whose last guards still ask.
  afterAll(() => {
    window.removeEventListener("akan:origin", forgetPress);
    globalThis.fetch = originalFetch;
    api.instance.disconnect();
    FetchClient.resetSharedClient();
    FetchClient.resetSharedRegistry();
    delete holder.__AKAN_MOBILE_TARGET__;
    delete holder[Symbol.for("akanjs.serverOrigin")];
    for (const [key, value] of Object.entries(savedEnv))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    resetEnvCache();
  });

  //? The page the visitor is on, or on the way to; and what the list of teams did when it was neither, nor pressed since
  //? the server last changed: one pressed and passed over is asked like any page.
  let inFront = (): string | undefined => undefined;
  let strays: string[] = [];
  let isTeamsAskedFor = false;
  const mount = (...args: Parameters<typeof mountFrame>) => {
    const frame = mountFrame(...args);
    inFront = () => {
      const { idx, locations } = frame.seen.latest?.history.current ?? { idx: 0, locations: [] };
      return (CsrPendingNavigation.target() ?? locations[idx])?.pathname.split("/").at(-1);
    };
    strays = [];
    isTeamsAskedFor = false;
    return frame;
  };

  //? As an app whose list of teams lives on the home server.
  const teams: Screen = {
    segment: "teams",
    guard: async () => {
      if (getServerOrigin() === home) return;
      const front = inFront();
      if (front !== "teams" && !isTeamsAskedFor) strays.push(`teams took the app home from ${front}`);
      await client.setServerOrigin(null);
    },
    draw: async () => <main>teams of {await api.whoAmI()}</main>,
  };
  const room: Screen = { segment: "room", draw: async () => <main>room at {await api.whoAmI()}</main> };
  /** As an app that draws its page again on every news of the session. */
  const refreshOnAuth = () => {
    const refresh = () => client.router.refresh();
    window.addEventListener("akan:auth", refresh);
    stopRefreshing = () => window.removeEventListener("akan:auth", refresh);
  };
  const enter = async (server: string, href: string) => {
    const jwt = await api.enter({ origin: `${server}/api` });
    await client.setServerOrigin(server, { jwt, href });
  };
  const settled = async (work: Promise<unknown>, ms = 3000) => {
    const outcome = work.then(
      () => null,
      (error: unknown) => error,
    );
    await drawnWithin(ms);
    return await outcome;
  };

  test("lands on the page there, though the page on screen is asked for again as the server changes", async () => {
    const { seen, text } = mount("/en/teams", [teams, room]);
    await drawnWithin(500);
    refreshOnAuth();
    sent.length = 0;
    expect(await settled(enter(team, "/room"))).toBeNull();
    expect([text(), seen.latest?.location.pathname, getServerOrigin()]).toEqual([`room at ${team}`, "/en/room", team]);
    expect([...withoutSession(), ...strays]).toEqual([]);
    expect(sent.map(({ server, name }) => `${name} ${server}`)).toEqual([`enter ${team}`, `whoAmI ${team}`]);
  });

  test("a move there that is given up asks the page on screen again, on the server the app calls now", async () => {
    const { seen, text } = mount("/en/teams", [teams, room]);
    await drawnWithin(500);
    answerMs = () => 900;
    const entered = settled(client.setServerOrigin(team, { jwt: tokenOf(team), href: "/room" }), 300);
    await entered;
    expect(getServerOrigin()).toBe(team);
    client.router.back();
    await drawnWithin(4000);
    expect([text(), seen.latest?.location.pathname, getServerOrigin()]).toEqual([
      `teams of ${home}`,
      "/en/teams",
      home,
    ]);
  });

  test("a navigation guard that refuses the move keeps the server too", async () => {
    const { text } = mount("/en/teams", [teams, room]);
    await drawnWithin(500);
    for (const guard of [() => false, async () => await Promise.resolve(false)]) {
      const letGo = client.router.addNavigationGuard(guard);
      const error = await settled(client.setServerOrigin(team, { jwt: tokenOf(team), href: "/room" }), 500);
      letGo();
      expect((error as { code?: string }).code).toBe("navigationRefused");
    }
    expect([text(), getServerOrigin(), client.getAuthToken()]).toEqual([`teams of ${home}`, home, tokenOf(home)]);
    expect(localStorage.getItem(tokenKeyAt(team))).toBeNull();
  });

  test("a page whose question the switch cut off asks the next server, its guard as well", async () => {
    let asks = 0;
    const guard = async () => {
      asks += 1;
      await api.ping();
    };
    answerMs = () => 200;
    for (const screen of [room, { ...room, guard }]) {
      const { text, isErrorShown } = mount("/en/room", [screen, teams]);
      await elapse(50);
      await settled(client.setServerOrigin(team, { jwt: tokenOf(team) }));
      expect([text(), isErrorShown()]).toEqual([`room at ${team}`, false]);
      await settled(client.setServerOrigin(null));
      await closeFrame();
    }
    expect(asks).toBe(2);
    expect(logged).not.toHaveBeenCalled();
  });

  test("a call that names its server goes on while the app changes to another", async () => {
    answerMs = () => 100;
    const session = api.enter({ origin: `${team}/api` });
    const own = api.whoAmI().catch((error: Error) => error.name);
    await elapse(10);
    await settled(client.setServerOrigin("https://other.hub.example"), 500);
    expect(await session).toBe(tokenOf(team));
    expect(await own).toBe("AbortError");
  });

  test("a page under the one in front asks nothing of the next server until the visitor is back on it", async () => {
    const { container, text } = mount("/en/room", [room, { segment: "list", draw: () => <main>list</main> }]);
    await drawnWithin(300);
    client.router.push("/list");
    await drawnWithin(1500);
    sent.length = 0;
    await settled(client.setServerOrigin(team, { jwt: tokenOf(team) }));
    expect(container.querySelector('[data-page-type="prev"]')?.textContent).toBe("");
    expect(sent).toEqual([]);
    client.router.back();
    await drawnWithin(1500);
    expect(text()).toBe(`room at ${team}`);
  });

  test("the same address on another server is another page, a `cache` route's as well", async () => {
    for (const cache of [false, true]) {
      const { text } = mount("/en/room", [{ ...room, cache }, teams]);
      await drawnWithin(300);
      await settled(client.setServerOrigin(team, { jwt: tokenOf(team), href: "/room" }));
      expect(text()).toBe(`room at ${team}`);
      await settled(client.setServerOrigin(null));
      client.router.replace("/room");
      await drawnWithin(2000);
      expect(text()).toBe(`room at ${home}`);
      await closeFrame();
    }
  });

  test("the page of another server at the same address starts anew, with nothing of the last one's in it", async () => {
    let drafts = 0;
    const Draft = () => {
      const [draft] = useState(() => ++drafts);
      return <main>draft {draft}</main>;
    };
    const { text, stack } = mount("/en/draft", [{ segment: "draft", draw: () => <Draft /> }]);
    await drawnWithin(300);
    await settled(client.setServerOrigin(team, { jwt: tokenOf(team), href: "/draft" }));
    expect([text(), stack()]).toEqual(["draft 2", ["/en/draft"]]);
  });

  test("a page let in on one server is asked again on the next, each time the visitor comes back to it", async () => {
    const { text } = mount("/en/teams", [teams, room, { segment: "files", draw: () => <main>files</main> }]);
    await drawnWithin(500);
    for (let visit = 0; visit < 3; visit += 1) {
      client.router.push("/files");
      await drawnWithin(1000);
      await settled(enter(team, "/room"));
      expect(text()).toBe(`room at ${team}`);
      client.router.back();
      await drawnWithin(3000);
      expect([text(), getServerOrigin()]).toEqual([`teams of ${home}`, home]);
    }
  });

  test("a page passed over by two changes of server asks neither while the visitor is on the way to another", async () => {
    const files = { segment: "files", draw: async () => <main>files at {await api.whoAmI()}</main> };
    const { text } = mount("/en/teams", [teams, { ...room, transition: "stack" }, files]);
    await drawnWithin(500);
    await settled(client.setServerOrigin(team, { jwt: tokenOf(team), href: "/room" }), 10);
    client.router.back();
    await drawnWithin(0);
    client.router.push("/room");
    await drawnWithin(1500);
    expect([text(), getServerOrigin()]).toEqual([`room at ${home}`, home]);
    answerMs = () => 200;
    client.router.back();
    await settled(enter(team, "/files"));
    expect([text(), getServerOrigin(), strays]).toEqual([`files at ${team}`, team, []]);
  });

  test("two servers whose pages send each other's visitors back end on an error page", async () => {
    const { isErrorShown } = mount("/en/away", [
      { segment: "away", guard: async () => await client.setServerOrigin(team, { href: "/back" }) },
      { segment: "back", guard: async () => await client.setServerOrigin(null, { href: "/away" }) },
    ]);
    await drawnWithin(8000);
    expect(isErrorShown()).toBe(true);
    expect(logged.mock.calls.join(" ")).toContain("in a row redirected");
  });

  /** The visitor's own press, which ends any round of redirects counted so far. */
  const press = () => void window.dispatchEvent(new Event("pointerdown"));

  const from = Number(process.env.CSR_MODEL_SEED ?? 1);
  const runs = Number(process.env.CSR_MODEL_RUNS ?? 60);
  test("the page in front is of the server the app calls, whatever random plans of switches and moves do", async () => {
    const other = "https://other.hub.example";
    const faults: string[] = [];
    for (let seed = from; seed < from + runs; seed++) {
      const roll = rollOf(seed);
      const pick = <Item,>(items: readonly Item[]) => items[Math.floor(roll() * items.length)] as Item;
      answerMs = () => pick([0, 5, 30, 120, 400]);
      const played: string[] = [];
      press();
      const screens = [
        teams,
        { ...room, cache: roll() < 0.4, transition: pick(["none", "stack"] as const) },
        { segment: "files", draw: async () => <main>files at {await api.whoAmI()}</main>, cache: roll() < 0.4 },
      ];
      const { text, isErrorShown } = mount(`/en/${pick(["teams", "room"])}`, screens);
      await drawnWithin(pick([0, 50, 600]));
      if (roll() < 0.5) refreshOnAuth();
      sent.length = 0;
      const pages = ["/room", "/files", "/teams"] as const;
      const visited = () => {
        const href = pick(pages);
        isTeamsAskedFor ||= href === "/teams";
        return href;
      };
      const acts = {
        enter: () => void enter(pick([team, other]), pick(["/room", "/files"])).catch(() => undefined),
        home: () => void client.setServerOrigin(null, { jwt: tokenOf(home), href: pick(pages) }),
        push: () => client.router.push(visited()),
        replace: () => client.router.replace(visited()),
        refresh: () => client.router.refresh(),
        back: () => {
          isTeamsAskedFor = true;
          client.router.back();
        },
      };
      for (let turn = 0; turn < 6; turn++) {
        const act = pick(["enter", "enter", "home", "push", "replace", "refresh", "back"] as const);
        const ms = pick([0, 10, 60, 300, 1500]);
        played.push(`${act} ${ms}`);
        press();
        acts[act]();
        await drawnWithin(ms);
      }
      await drawnWithin(6000);
      const shown = inFront();
      const expected = shown === "teams" ? `teams of ${home}` : `${shown} at ${getServerOrigin()}`;
      const fault =
        text() !== expected || isErrorShown()
          ? `shows "${text()}", not "${expected}"`
          : (strays[0] ??
            withoutSession()
              .map((call) => `asked ${JSON.stringify(call)}`)
              .at(0));
      if (fault) faults.push(`${seed}: ${fault} after ${played.join(", ")}`);
      stopRefreshing();
      await closeFrame();
      await client.setServerOrigin(null, { jwt: tokenOf(home) });
    }
    expect(faults).toEqual([]);
  }, 3_600_000);
});
