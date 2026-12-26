import { afterEach, describe, expect, jest, spyOn, test } from "bun:test";
import { fetch } from "@libs/shared/client";
import { getEnv } from "akanjs/base";
import { getAuthToken, setAuth, storage } from "akanjs/client";
import { Err } from "akanjs/common";
import { mount, type Screen } from "akanjs/test/ui";
import { refreshSession } from "../../webkit/refreshToken";
import { SessionClock } from "../../webkit/sessionClock";
import { TokenRefresh } from "./TokenRefresh";

const configured = spyOn(fetch.ws, "configure");
const pageRefreshes = { num: 0 };
const cookieWrites = { num: 0 };
const documentProto = Object.getPrototypeOf(document) as Document;
Object.defineProperty(document, "cookie", {
  get: () => Reflect.get(documentProto, "cookie", document),
  set: (value: string) => {
    cookieWrites.num += 1;
    Reflect.set(documentProto, "cookie", value, document);
  },
});

interface Claims {
  self?: { id: string };
  me?: { id: string };
}
const encoded = (payload: object) => `h.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.s`;
const tokenOf = (expiresInSec: number, claims: Claims) =>
  encoded({ exp: Math.floor(Date.now() / 1000) + expiresInSec, ...claims });
const self = { id: "u1" };
const me = { id: "a1" };
const hold = (jwt?: string) => setAuth({ jwt });
//? What an earlier version of the app left in storage: the page's own cookie is gone.
const keep = (jwt: string) => localStorage.setItem(`jwt:${getEnv().appName}`, jwt);

let screen: Screen;

afterEach(() => {
  SessionClock.reset();
  pageRefreshes.num = 0;
});

const pass = async (ms: number) => {
  jest.advanceTimersByTime(ms);
  await screen.settle();
};

const open = async (scope: "user" | "admin", onRefresh: () => Promise<void>) => {
  jest.useFakeTimers();
  screen = await mount(<TokenRefresh scope={scope} onRefresh={onRefresh} />);
  //? The `router` a page imports is a proxy over this one, which takes no spy.
  const pageRouter = globalThis.__AKAN_ROUTER__;
  if (pageRouter) spyOn(pageRouter, "refresh").mockImplementation(() => void (pageRefreshes.num += 1) as never);
  await pass(1);
  await pass(1);
};

const wake = (event: "focus" | "online") => window.dispatchEvent(new Event(event));

const refreshCounting = (answer: (call: number) => void = () => undefined) => {
  const calls = { num: 0 };
  const onRefresh = async () => {
    calls.num += 1;
    answer(calls.num);
  };
  return { calls, onRefresh };
};

describe("TokenRefresh", () => {
  test("a socket the server closed at its token's end is given a renewed session, as long as the page shows one", async () => {
    hold(tokenOf(3600, { self }));
    const { calls, onRefresh } = refreshCounting();
    await open("user", onRefresh);
    await configured.mock.calls[0]?.[0].onCredentialExpired?.();
    expect(calls.num).toBe(1);
    await screen.unmount();
    await configured.mock.calls[0]?.[0].onCredentialExpired?.();
    expect(calls.num).toBe(1);
  });

  test("a tab whose device slept past the token's expiry refreshes within a minute of waking, with no event at all", async () => {
    hold(tokenOf(3600, { self }));
    const { calls, onRefresh } = refreshCounting(() => {
      hold(tokenOf(3600, { self }));
    });
    await open("user", onRefresh);
    await pass(5 * 60 * 1000);
    expect(calls.num).toBe(0);

    jest.setSystemTime(Date.now() + 2 * 3600 * 1000);
    await pass(60 * 1000);

    expect(calls.num).toBe(1);
    expect(pageRefreshes.num).toBe(1);
  });

  test("the window taking focus again, or the network coming back, rechecks the token at once", async () => {
    for (const event of ["focus", "online"] as const) {
      hold(tokenOf(3600, { self }));
      const { calls, onRefresh } = refreshCounting(() => {
        hold(tokenOf(3600, { self }));
      });
      await open("user", onRefresh);

      jest.setSystemTime(Date.now() + 2 * 3600 * 1000);
      wake(event);
      await pass(1);
      await pass(1);

      expect({ event, calls: calls.num }).toEqual({ event, calls: 1 });
      await screen.unmount();
      jest.useRealTimers();
    }
  });

  test("a refresh that failed is tried again twice within the ten seconds an older server forgives, then ever later", async () => {
    hold(tokenOf(60, { self }));
    const { calls, onRefresh } = refreshCounting(() => {
      throw new Error("Failed to fetch");
    });
    await open("user", onRefresh);
    expect(calls.num).toBe(1);

    for (const [waitMs, num] of [
      [1_900, 1],
      [100, 2],
      [5_900, 2],
      [100, 3],
      [17_900, 3],
      [100, 4],
    ] as const) {
      await pass(waitMs);
      expect(calls.num).toBe(num);
    }
  });

  test("an admin refresh that failed is still retried after the user's refresh left a token naming only the user", async () => {
    hold(tokenOf(-60, { self, me }));
    const { calls, onRefresh } = refreshCounting((call) => {
      if (call > 1) {
        hold(tokenOf(3600, { self, me }));
        return;
      }
      hold(tokenOf(3600, { self }));
      throw new Error("Failed to fetch");
    });
    await open("admin", onRefresh);
    expect(calls.num).toBe(1);

    wake("focus");
    await pass(1);

    expect(calls.num).toBe(2);
    expect(getAuthToken()).toBeDefined();
    await pass(10 * 60 * 1000);
    expect(calls.num).toBe(2);
  });

  test("an admin session that ended leaves the user's renewed session signed in, and an expired token of its own is reset", async () => {
    hold(tokenOf(-60, { self, me }));
    await open("admin", async () => {
      hold(tokenOf(3600, { self }));
      throw new Error("shared.error.revokedRefreshToken");
    });
    expect({ isSignedIn: !!getAuthToken(), pageRefreshes: pageRefreshes.num }).toEqual({
      isSignedIn: true,
      pageRefreshes: 1,
    });
    await screen.unmount();
    jest.useRealTimers();
    pageRefreshes.num = 0;

    hold(tokenOf(-60, { self, me }));
    await open("admin", async () => {
      throw new Error("shared.error.revokedRefreshToken");
    });
    expect({ isSignedIn: !!getAuthToken(), pageRefreshes: pageRefreshes.num }).toEqual({
      isSignedIn: false,
      pageRefreshes: 1,
    });
  });

  test("an admin session found ended on the retry, before the old token's expiry, redraws the page for the user who is left", async () => {
    hold(tokenOf(60, { self, me }));
    const { calls, onRefresh } = refreshCounting((call) => {
      if (call > 1) throw new Error("shared.error.revokedRefreshToken");
      hold(tokenOf(3600, { self }));
      throw new Error("Failed to fetch");
    });
    await open("admin", onRefresh);
    await pass(3_000);

    expect(calls.num).toBe(2);
    expect({ isSignedIn: !!getAuthToken(), pageRefreshes: pageRefreshes.num }).toEqual({
      isSignedIn: true,
      pageRefreshes: 1,
    });

    wake("focus");
    await pass(10 * 60 * 1000);
    expect(calls.num).toBe(2);
  });

  test("a refresh answered with a session that no longer names the admin, or with none, redraws the page before the old expiry", async () => {
    for (const left of [() => tokenOf(3600, { self }), () => undefined]) {
      hold(tokenOf(60, { self, me }));
      const { calls, onRefresh } = refreshCounting(() => {
        hold(left());
      });
      await open("admin", onRefresh);

      expect({ calls: calls.num, pageRefreshes: pageRefreshes.num }).toEqual({ calls: 1, pageRefreshes: 1 });
      await screen.unmount();
      jest.useRealTimers();
      pageRefreshes.num = 0;
    }
  });

  test("a refresh that keeps the scope before the old expiry leaves the page as it is", async () => {
    hold(tokenOf(60, { self, me }));
    const { calls, onRefresh } = refreshCounting(() => {
      hold(tokenOf(3600, { self, me }));
    });
    await open("admin", onRefresh);

    expect({ calls: calls.num, pageRefreshes: pageRefreshes.num }).toEqual({ calls: 1, pageRefreshes: 0 });
    expect(getAuthToken()).toBeDefined();
  });

  test("a component unmounted before its first check, or while its refresh is in flight, schedules nothing more", async () => {
    hold(tokenOf(3600, { self }));
    const early = refreshCounting();
    jest.useFakeTimers();
    screen = await mount(<TokenRefresh scope="user" onRefresh={early.onRefresh} />);
    const written = cookieWrites.num;
    jest.advanceTimersByTime(1);
    await screen.unmount();
    await pass(5 * 60 * 1000);
    expect({ calls: early.calls.num, cookieWrites: cookieWrites.num }).toEqual({ calls: 0, cookieWrites: written });
    jest.useRealTimers();

    hold(tokenOf(60, { self }));
    const answered: Array<() => void> = [];
    const calls = { num: 0 };
    await open("user", () => {
      calls.num += 1;
      return new Promise<void>((resolve) => answered.push(resolve));
    });
    expect(calls.num).toBe(1);
    const writtenSince = cookieWrites.num;
    await screen.unmount();
    for (const answer of answered) answer();
    await pass(5 * 60 * 1000);
    expect({ calls: calls.num, cookieWrites: cookieWrites.num }).toEqual({ calls: 1, cookieWrites: writtenSince });
  });
});

describe("TokenRefresh across sign-ins and servers", () => {
  const switchTo = (jwt: string) => {
    hold(jwt);
    window.dispatchEvent(new Event("akan:origin"));
  };

  test("a person who signs in on an open page is renewed before the hour ends, without leaving the page once", async () => {
    hold();
    const { calls, onRefresh } = refreshCounting(() => {
      hold(tokenOf(3600, { self }));
    });
    await open("user", onRefresh);
    hold(tokenOf(3600, { self }));
    for (let minute = 1; minute <= 57; minute++) await pass(60 * 1000);
    expect(calls.num).toBe(0);
    for (let minute = 58; minute <= 59; minute++) await pass(60 * 1000);
    expect(calls.num).toBe(1);
  });

  test("signing out asks for nothing", async () => {
    hold(tokenOf(3600, { self }));
    const { calls, onRefresh } = refreshCounting();
    await open("user", onRefresh);
    hold();
    await pass(2 * 3600 * 1000);
    expect({ calls: calls.num, pageRefreshes: pageRefreshes.num }).toEqual({ calls: 0, pageRefreshes: 0 });
  });

  test("what the last server refuses after the app switched neither signs out nor redraws the next one", async () => {
    hold(tokenOf(-60, { self }));
    const refusals: Array<(error: Error) => void> = [];
    const calls = { num: 0 };
    await open("user", async () => {
      calls.num += 1;
      if (calls.num > 1) return;
      await new Promise<void>((_, reject) => refusals.push(reject));
    });
    expect(calls.num).toBe(1);
    const next = tokenOf(60, { self });
    switchTo(next);
    await pass(1);
    refusals[0]?.(new Error("shared.error.revokedRefreshToken"));
    await screen.settle();
    expect({ held: getAuthToken(), pageRefreshes: pageRefreshes.num }).toEqual({ held: next, pageRefreshes: 0 });
    await pass(1);
    expect(calls.num).toBe(2);
  });

  test("a switch right after a renewal does not leave the next server's expired token waiting out the minute", async () => {
    hold(tokenOf(60, { self }));
    const { calls, onRefresh } = refreshCounting(() => {
      hold(tokenOf(3600, { self }));
    });
    await open("user", onRefresh);
    expect(calls.num).toBe(1);
    switchTo(tokenOf(-60, { self }));
    await pass(1);
    await pass(1);
    expect(calls.num).toBe(2);
  });
});

describe("TokenRefresh of a page opened with its cookie gone", () => {
  const lineGone = () => new Err("base.error.serverUnreachable");

  test("a restore the line cut short is tried again as the line comes back, and draws the page once", async () => {
    const stored = tokenOf(3600, { self });
    keep(stored);
    const { calls, onRefresh } = refreshCounting((call) => {
      if (call < 3) throw lineGone();
      hold(stored);
    });
    await open("user", onRefresh);
    expect(calls.num).toBe(1);
    await pass(3_000);
    expect(calls.num).toBe(2);
    wake("online");
    await screen.settle();
    expect(calls.num).toBe(3);
    expect(pageRefreshes.num).toBe(1);
    await pass(60_000);
    expect(calls.num).toBe(3);
  });

  test("a restore the server refused is not asked for again", async () => {
    keep(tokenOf(3600, { self }));
    const { calls, onRefresh } = refreshCounting(() => {
      throw new Err("user.error.noRefreshToken");
    });
    await open("user", onRefresh);
    wake("online");
    await pass(60_000);
    expect(calls.num).toBe(1);
    expect(pageRefreshes.num).toBe(0);
  });
});

describe("TokenRefresh on a device whose clock is off", () => {
  const lifetimeSec = 3600;
  const serverBehind = (aheadMs: number) => {
    const now = () => Date.now() - aheadMs;
    const sign = (ageSec = 0) => {
      const iat = Math.floor(now() / 1000) - ageSec;
      return encoded({ iat, exp: iat + lifetimeSec, jti: crypto.randomUUID(), self });
    };
    const refuses = (jwt?: string) => {
      const { exp } = JSON.parse(Buffer.from(jwt?.split(".")[1] ?? "", "base64url").toString()) as { exp: number };
      return exp * 1000 <= now();
    };
    return { sign, refuses };
  };

  const watching = async (aheadMs: number, minutes: number) => {
    const server = serverBehind(aheadMs);
    const calledAt: number[] = [];
    let minute = 0;
    let refused = 0;
    hold(server.sign());
    await open("user", () =>
      refreshSession("user", async () => {
        calledAt.push(minute);
        return { jwt: server.sign() };
      }),
    );
    for (minute = 1; minute <= minutes; minute++) {
      await pass(60 * 1000);
      if (server.refuses(getAuthToken())) refused += 1;
    }
    return { calledAt, refused };
  };

  test("an hour slow: the found token is measured at once, then renewed two minutes before the server's hour ends", async () => {
    expect(await watching(-3600 * 1000, 180)).toEqual({ calledAt: [0, 58, 116, 174], refused: 0 });
  });

  test("59 minutes fast: one early refresh measures the clock, then the token lives out its hour", async () => {
    expect(await watching(59 * 60 * 1000, 180)).toEqual({ calledAt: [0, 58, 116, 174], refused: 0 });
  });

  test("two hours fast: the token that reads long expired is renewed once, not in a loop", async () => {
    expect(await watching(2 * 3600 * 1000, 180)).toEqual({ calledAt: [0, 58, 116, 174], refused: 0 });
  });

  test("five minutes slow: one refresh measures the clock, and no minute is spent signed out", async () => {
    expect(await watching(-5 * 60 * 1000, 180)).toEqual({ calledAt: [0, 58, 116, 174], refused: 0 });
  });

  test("five minutes fast: each refresh comes five minutes early", async () => {
    expect(await watching(5 * 60 * 1000, 180)).toEqual({ calledAt: [53, 106, 159], refused: 0 });
  });

  test("20 minutes fast: the clock is taken as it reads, so each refresh comes 20 minutes early", async () => {
    expect(await watching(20 * 60 * 1000, 180)).toEqual({ calledAt: [38, 76, 114, 152], refused: 0 });
  });

  test("the measurement is kept, so the next page load on the slow device asks nothing extra", async () => {
    const aheadMs = -3600 * 1000;
    await watching(aheadMs, 10);
    await screen.unmount();
    SessionClock.reset();
    pageRefreshes.num = 0;

    const server = serverBehind(aheadMs);
    const calledAt: number[] = [];
    let minute = 0;
    jest.useFakeTimers();
    hold(server.sign(10 * 60));
    await open("user", () =>
      refreshSession("user", async () => {
        calledAt.push(minute);
        return { jwt: server.sign() };
      }),
    );
    for (minute = 1; minute <= 60; minute++) await pass(60 * 1000);

    expect(calledAt).toEqual([48]);
    expect(pageRefreshes.num).toBe(0);
  });

  test("a fast clock set right while the tab is open is measured again on the next wake, and the hour still holds", async () => {
    const aheadMs = 2 * 3600 * 1000;
    const fast = serverBehind(aheadMs);
    const right = serverBehind(0);
    const calls = { num: 0 };
    let server = fast;
    hold(fast.sign());
    await open("user", () =>
      refreshSession("user", async () => {
        calls.num += 1;
        return { jwt: server.sign() };
      }),
    );
    await pass(10 * 60 * 1000);
    expect(calls.num).toBe(1);

    jest.setSystemTime(Date.now() - aheadMs);
    server = right;
    wake("focus");
    await pass(1);
    expect(calls.num).toBe(2);

    let refused = 0;
    for (let minute = 1; minute <= 120; minute++) {
      await pass(60 * 1000);
      if (right.refuses(getAuthToken())) refused += 1;
    }
    expect({ calls: calls.num, refused }).toEqual({ calls: 4, refused: 0 });
  });

  test("storage that never answers holds the first expiry check up for a second, no longer", async () => {
    const storing = spyOn(storage, "getItem").mockImplementation(() => new Promise(() => undefined));
    hold(tokenOf(60, { self }));
    const { calls, onRefresh } = refreshCounting(() => {
      hold(tokenOf(3600, { self }));
    });
    await open("user", onRefresh);
    expect(calls.num).toBe(0);

    await pass(1000);
    await pass(1);
    expect(calls.num).toBe(1);
    storing.mockRestore();
  });

  test("an app's own refresh, which measures nothing, still leaves the slow clock settled by the token it brought", async () => {
    const server = serverBehind(-3600 * 1000);
    const calledAt: number[] = [];
    let minute = 0;
    hold(server.sign());
    await open("user", async () => {
      calledAt.push(minute);
      hold(server.sign());
    });
    for (minute = 1; minute <= 60; minute++) await pass(60 * 1000);

    expect(calledAt).toEqual([0, 58]);
  });

  test("a session that ended while the clock was in doubt is not asked for again on every wake", async () => {
    const server = serverBehind(-3600 * 1000);
    hold(server.sign());
    const { calls, onRefresh } = refreshCounting(() => {
      throw new Error("shared.error.revokedRefreshToken");
    });
    await open("user", onRefresh);
    expect(calls.num).toBe(1);

    wake("focus");
    await pass(1);
    wake("online");
    await pass(10 * 60 * 1000);

    expect({ calls: calls.num, pageRefreshes: pageRefreshes.num }).toEqual({ calls: 1, pageRefreshes: 0 });
    expect(getAuthToken()).toBeDefined();
  });

  test("a token that reads due however often it is renewed is asked for once a minute at most", async () => {
    hold(tokenOf(60, { self }));
    const { calls, onRefresh } = refreshCounting(() => {
      hold(tokenOf(60, { self }));
    });
    await open("user", onRefresh);
    await pass(59 * 1000);
    expect(calls.num).toBe(1);

    wake("focus");
    await pass(1);
    expect(calls.num).toBe(1);

    await pass(9 * 60 * 1000);
    expect(calls.num).toBeLessThanOrEqual(10);
    expect(calls.num).toBeGreaterThan(1);
  });
});
