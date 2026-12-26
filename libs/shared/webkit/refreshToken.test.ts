import { afterEach, beforeAll, describe, expect, mock, setSystemTime, test } from "bun:test";

const homeServer = "https://shop.test";
const teamServer = "https://acme.shop.test";
const envState = {
  side: "client" as "client" | "server",
  renderMode: "csr" as "csr" | "ssr",
  origin: homeServer,
};
const stored = new Map<string, string>();
const reading: { hook: () => void } = { hook: () => undefined };
const kept = new Map<string, string>();
const cookies = new Map<string, string>();
const authToken = { value: null as string | null };
const sessionClaims = { value: undefined as string | undefined };
const resets: number[] = [];
const jwtExpiringIn = (seconds: number, claims: Record<string, unknown> = { self: { id: "u1" } }) =>
  `h.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + seconds, ...claims })).toString("base64url")}.s`;

beforeAll(async () => {
  const base = { ...(await import("akanjs/base")) };
  mock.module("akanjs/base", () => ({
    ...base,
    getEnv: () => ({ ...envState, appName: "shop" }),
  }));
  mock.module("akanjs/client", () => ({
    getAuthToken: () => authToken.value ?? undefined,
    getSessionClaims: () => sessionClaims.value,
    getCookie: (key: string) => cookies.get(key),
    setCookie: (key: string, value: string) => void cookies.set(key, value),
    removeCookie: (key: string) => void cookies.delete(key),
    serverKeyOf: (key: string, origin: string | null = envState.origin) =>
      origin === null || origin === homeServer ? key : `${key}@${origin}`,
    getStoredAuthToken: async (origin: string | null = envState.origin) =>
      stored.get(origin === null || origin === homeServer ? "auth_token:shop" : `auth_token:shop@${origin}`),
    clearStoredAuthToken: async (origin: string | null) => {
      stored.delete(origin === null ? "auth_token:shop" : `auth_token:shop@${origin}`);
    },
    setAuth: ({ jwt }: { jwt?: string | null }) => {
      authToken.value = jwt || null;
    },
    resetAuth: ({ sessionEnded }: { sessionEnded?: boolean } = {}) => {
      authToken.value = null;
      if (sessionEnded) resets.push(1);
    },
    secretStorage: {
      getItem: async (key: string) => {
        reading.hook();
        return stored.get(key) ?? null;
      },
      setItem: async (key: string, value: string) => {
        stored.set(key, value);
      },
      removeItem: async (key: string) => {
        stored.delete(key);
      },
    },
    storage: {
      getItem: async (key: string) => kept.get(key) ?? null,
      setItem: async (key: string, value: string) => void kept.set(key, value),
    },
  }));
});

afterEach(async () => {
  (await import("./sessionClock")).SessionClock.reset();
  setSystemTime();
  kept.clear();
  envState.origin = homeServer;
  reading.hook = () => undefined;
  envState.side = "client";
  envState.renderMode = "csr";
  stored.clear();
  cookies.clear();
  authToken.value = null;
  sessionClaims.value = undefined;
  resets.length = 0;
});

describe("refresh token keeping", () => {
  test("a CSR client keeps each scope's token under the key the server's cookie uses", async () => {
    const { loadRefreshToken, saveRefreshToken } = await import("./refreshToken");

    await saveRefreshToken("user", "r-user");
    await saveRefreshToken("admin", "r-admin");

    expect(stored.get("userRefreshToken:shop")).toBe("r-user");
    expect(await loadRefreshToken("user")).toBe("r-user");
    expect(await loadRefreshToken("admin")).toBe("r-admin");
  });

  test("an answer without a token, or a sign-out, drops the kept one", async () => {
    const { loadRefreshToken, saveRefreshToken } = await import("./refreshToken");

    await saveRefreshToken("user", "r-user");
    await saveRefreshToken("user", undefined);
    expect(await loadRefreshToken("user")).toBeNull();

    await saveRefreshToken("admin", "r-admin");
    await saveRefreshToken("admin", null);
    expect(await loadRefreshToken("admin")).toBeNull();
  });

  test("a sign-out leaves neither a member's nor an administrator's token in the app", async () => {
    const { dropRefreshTokens, saveRefreshToken } = await import("./refreshToken");
    await saveRefreshToken("user", "r-user");
    await saveRefreshToken("admin", "r-admin");
    await dropRefreshTokens();
    expect(stored.size).toBe(0);
  });

  test("a sign-out in a team drops what the app kept for the home server, and no other team's", async () => {
    const { forgetHomeSession, saveRefreshToken } = await import("./refreshToken");
    await saveRefreshToken("user", "home-refresh");
    stored.set("auth_token:shop", "home-token");
    envState.origin = teamServer;
    await saveRefreshToken("user", "team-refresh");
    stored.set(`auth_token:shop@${teamServer}`, "team-token");
    await forgetHomeSession("user");
    expect([...stored.values()]).toEqual(["team-refresh", "team-token"]);
  });

  test("an SSR tab leaves the refresh token to its HttpOnly cookie", async () => {
    envState.renderMode = "ssr";
    const { loadRefreshToken, saveRefreshToken } = await import("./refreshToken");

    await saveRefreshToken("user", "r-user");

    expect(stored.size).toBe(0);
    expect(await loadRefreshToken("user")).toBeNull();
  });
});

describe("refreshSession", () => {
  const refreshCounting = () => {
    const calls: Array<string | null> = [];
    const refresh = async (refreshToken: string | null) => {
      calls.push(refreshToken);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { jwt: jwtExpiringIn(600), refreshToken: `r-${calls.length}` };
    };
    return { calls, refresh };
  };

  test("a second refresh of the same scope while one is in flight rides the first", async () => {
    const { refreshSession } = await import("./refreshToken");
    const { calls, refresh } = refreshCounting();
    await Promise.all([refreshSession("user", refresh), refreshSession("user", refresh)]);
    expect(calls).toHaveLength(1);
  });

  test("a token another tab already refreshed is left alone, unless forced", async () => {
    const { refreshSession } = await import("./refreshToken");
    const { calls, refresh } = refreshCounting();
    authToken.value = jwtExpiringIn(600);
    await refreshSession("user", refresh);
    expect(calls).toHaveLength(0);
    await refreshSession("user", refresh, { force: true });
    expect(calls).toHaveLength(1);
  });

  test("a session the server holds is judged by its claims cookie, so a fresh one is not refreshed on every load", async () => {
    envState.renderMode = "ssr";
    const { refreshSession } = await import("./refreshToken");
    const { calls, refresh } = refreshCounting();
    sessionClaims.value = jwtExpiringIn(600).split(".").slice(0, 2).join(".");
    await refreshSession("user", refresh);
    expect(calls).toHaveLength(0);
    sessionClaims.value = jwtExpiringIn(30).split(".").slice(0, 2).join(".");
    await refreshSession("user", refresh);
    expect(calls).toHaveLength(1);
  });

  test("a token about to expire is refreshed and the rotated one is kept", async () => {
    const { refreshSession, loadRefreshToken } = await import("./refreshToken");
    const { calls, refresh } = refreshCounting();
    authToken.value = jwtExpiringIn(30);
    await refreshSession("user", refresh);
    expect(calls).toHaveLength(1);
    expect(await loadRefreshToken("user")).toBe("r-1");
  });
});

describe("a session whose token no script can read", () => {
  test("a tab holding only the claims of an expired session renews it from the refresh cookie, token or no token in the answer", async () => {
    envState.renderMode = "ssr";
    const { refreshSession } = await import("./refreshToken");
    const calls: Array<string | null> = [];
    const refresh = async (refreshToken: string | null) => {
      calls.push(refreshToken);
      sessionClaims.value = jwtExpiringIn(3600).split(".").slice(0, 2).join(".");
      return { jwt: "" };
    };
    sessionClaims.value = jwtExpiringIn(-3600).split(".").slice(0, 2).join(".");
    await refreshSession("user", refresh);
    expect(calls).toEqual([null]);
    expect(stored.size).toBe(0);
    await refreshSession("user", refresh);
    expect(calls).toHaveLength(1);
  });

  test("an answer that leaves the held session as it was measures nothing", async () => {
    envState.renderMode = "ssr";
    const { refreshSession } = await import("./refreshToken");
    sessionClaims.value = jwtExpiringIn(60).split(".").slice(0, 2).join(".");

    await refreshSession("user", async () => ({ jwt: "" }));

    expect(kept.size).toBe(0);
  });
});

describe("a user and an admin session in one browser", () => {
  const both = { self: { id: "u1" }, me: { id: "a1" } };

  test("refreshes started together past expiry go out in turn, the later with the token the first brought", async () => {
    const { refreshSession } = await import("./refreshToken");
    const expired = jwtExpiringIn(-60, both);
    const userOnly = jwtExpiringIn(3600);
    const sentWith: Array<string | null> = [];
    const answering = (jwt: string) => async () => {
      sentWith.push(authToken.value);
      await Bun.sleep(5);
      return { jwt };
    };
    authToken.value = expired;
    await Promise.all([
      refreshSession("user", answering(userOnly)),
      refreshSession("admin", answering(jwtExpiringIn(3600, both))),
    ]);
    expect(sentWith).toEqual([expired, userOnly]);
  });

  test("a refresh that failed does not hold up the other session's", async () => {
    const { refreshSession } = await import("./refreshToken");
    const calls: string[] = [];
    const failing = refreshSession("user", async () => {
      throw new Error("Failed to fetch");
    });
    const next = refreshSession("admin", async () => {
      calls.push("admin");
      return { jwt: jwtExpiringIn(600, both) };
    });
    await expect(failing).rejects.toThrow("Failed to fetch");
    await next;
    expect(calls).toEqual(["admin"]);
  });
});

describe("two tabs of one browser", () => {
  const withLocks = async (run: (names: string[]) => Promise<void>) => {
    const names: string[] = [];
    let last: Promise<unknown> = Promise.resolve();
    const locks = {
      request: (name: string, hold: () => Promise<void>) => {
        names.push(name);
        const next = last.then(hold);
        last = next.catch(() => undefined);
        return next;
      },
    };
    Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
    try {
      await run(names);
    } finally {
      Object.defineProperty(navigator, "locks", { value: undefined, configurable: true });
    }
  };

  test("both sessions wait on one lock, so two tabs never send the two refreshes together", async () => {
    const { refreshSession } = await import("./refreshToken");
    await withLocks(async (names) => {
      await refreshSession("user", async () => ({ jwt: jwtExpiringIn(600) }));
      await refreshSession("admin", async () => ({ jwt: jwtExpiringIn(600) }));
      expect(names).toEqual(["akan:refresh:shop", "akan:refresh:shop"]);
    });
  });

  test("the tab that waited for the other's refresh finds the renewed session and spends no refresh token", async () => {
    envState.renderMode = "ssr";
    const { refreshSession } = await import("./refreshToken");
    await withLocks(async () => {
      sessionClaims.value = jwtExpiringIn(30);
      const otherTab = navigator.locks.request("akan:refresh:shop", async () => {
        await Bun.sleep(5);
        sessionClaims.value = jwtExpiringIn(3600);
      });
      const calls: number[] = [];
      await refreshSession("user", async () => {
        calls.push(1);
        return { jwt: jwtExpiringIn(3600) };
      });
      await otherTab;
      expect(calls).toHaveLength(0);
    });
  });
});

describe("a switch to another server while a refresh is under way", () => {
  const answer = (jwt: string, refreshToken: string) => async () => ({ jwt, refreshToken });

  test("a refresh token read for the server the app left is not sent to the next one", async () => {
    const { refreshSession } = await import("./refreshToken");
    stored.set("userRefreshToken:shop", "r-home");
    const asked: Array<string | null> = [];
    reading.hook = () => {
      envState.origin = teamServer;
    };
    await refreshSession("user", async (refreshToken) => {
      asked.push(refreshToken);
      return { jwt: jwtExpiringIn(600), refreshToken: "r-next" };
    });
    expect(asked).toEqual([]);
    expect(stored.get("userRefreshToken:shop")).toBe("r-home");
  });

  test("a late answer signs nobody in on the next server, and its refresh token waits for the return", async () => {
    const { refreshSession, loadRefreshToken } = await import("./refreshToken");
    stored.set("userRefreshToken:shop", "r-home");
    stored.set("userRefreshToken:shop@https://acme.shop.test", "r-acme");
    const teamToken = jwtExpiringIn(3600);
    await refreshSession("user", async () => {
      envState.origin = teamServer;
      authToken.value = teamToken;
      return { jwt: jwtExpiringIn(600), refreshToken: "r-home-next" };
    });
    expect(authToken.value).toBe(teamToken);
    expect(await loadRefreshToken("user")).toBe("r-acme");
    envState.origin = homeServer;
    expect(await loadRefreshToken("user")).toBe("r-home-next");
    expect([...stored.keys()].filter((key) => key.includes("RefreshAttempt"))).toEqual([]);
  });

  test("the next server's own refresh does not wait for, or ride on, the one still out to the last server", async () => {
    const { refreshSession } = await import("./refreshToken");
    let finishHome = () => undefined as void;
    const home = refreshSession("user", async () => {
      await new Promise<void>((resolve) => {
        finishHome = resolve;
      });
      return { jwt: jwtExpiringIn(600), refreshToken: "r-home-next" };
    });
    await Bun.sleep(1);
    envState.origin = teamServer;
    const teamToken = jwtExpiringIn(3600);
    await refreshSession("user", answer(teamToken, "r-acme-next"));
    expect(authToken.value).toBe(teamToken);
    finishHome();
    await home;
    expect(authToken.value).toBe(teamToken);
    expect(stored.get("userRefreshToken:shop")).toBe("r-home-next");
    expect(stored.get("userRefreshToken:shop@https://acme.shop.test")).toBe("r-acme-next");
  });

  test("the last server's final refusal does not sign the app out of the next one", async () => {
    const { renewExpiredSession } = await import("./refreshToken");
    authToken.value = jwtExpiringIn(-60);
    const teamToken = jwtExpiringIn(3600);
    await renewExpiredSession("user", async () => {
      envState.origin = teamServer;
      authToken.value = teamToken;
      throw new Error("shared.error.revokedRefreshToken");
    });
    expect(resets).toHaveLength(0);
    expect(authToken.value).toBe(teamToken);
  });

  test("each server's clock is measured by itself", async () => {
    const { refreshSession } = await import("./refreshToken");
    const signed = (aheadMs: number) => {
      const iat = Math.floor((Date.now() - aheadMs) / 1000);
      return `h.${Buffer.from(JSON.stringify({ iat, exp: iat + 3600, self: { id: "u1" } })).toString("base64url")}.s`;
    };
    await refreshSession("user", answer(signed(-600_000), "r1"), { force: true });
    envState.origin = teamServer;
    await refreshSession("user", answer(signed(0), "r2"), { force: true });
    expect(Number(kept.get("serverClockAheadMs:shop"))).toBeLessThan(-590_000);
    expect(Number(kept.get("serverClockAheadMs:shop@https://acme.shop.test"))).toBeGreaterThan(-5_000);
  });
});

describe("a device whose clock is off", () => {
  const minuteMs = 60_000;
  const serverNow = Date.now();
  const signedAt = (serverMs: number) => {
    const iat = Math.floor(serverMs / 1000);
    return `h.${Buffer.from(JSON.stringify({ iat, exp: iat + 3600, self: { id: "u1" } })).toString("base64url")}.s`;
  };
  const deviceAt = (serverMs: number, aheadMs: number) => setSystemTime(new Date(serverMs + aheadMs));

  test("five minutes slow: once measured, the token is renewed before the server refuses it, on the next launch too", async () => {
    const { refreshSession } = await import("./refreshToken");
    const { SessionClock } = await import("./sessionClock");
    const aheadMs = -5 * minuteMs;
    const calls: number[] = [];
    const refreshAt = async (serverMs: number) => {
      deviceAt(serverMs, aheadMs);
      await refreshSession("user", async () => {
        calls.push((serverMs - serverNow) / minuteMs);
        return { jwt: signedAt(serverMs), refreshToken: "r" };
      });
    };
    await refreshAt(serverNow);
    SessionClock.reset();
    await SessionClock.ready();
    for (const minute of [30, 57, 59]) await refreshAt(serverNow + minute * minuteMs);
    expect(calls).toEqual([0, 59]);
  });

  test("a guard that opens a page renews what the server already refuses, and lets a fast clock's live token pass", async () => {
    const { renewExpiredSession } = await import("./refreshToken");
    for (const [aheadMs, ageMinutes, expected] of [
      [-5 * minuteMs, 62, 1],
      [-5 * minuteMs, 50, 0],
      [120 * minuteMs, 30, 0],
    ] as const) {
      kept.set("serverClockAheadMs:shop", String(aheadMs));
      (await import("./sessionClock")).SessionClock.reset();
      deviceAt(serverNow, aheadMs);
      authToken.value = signedAt(serverNow - ageMinutes * minuteMs);
      const calls: number[] = [];
      await renewExpiredSession("user", async () => {
        calls.push(1);
        return { jwt: signedAt(serverNow) };
      });
      expect({ aheadMs, ageMinutes, calls: calls.length }).toEqual({ aheadMs, ageMinutes, calls: expected });
    }
  });

  test("an app two hours fast is asked for one refresh, then reads its token as live", async () => {
    const { renewExpiredSession } = await import("./refreshToken");
    deviceAt(serverNow, 120 * minuteMs);
    authToken.value = signedAt(serverNow - minuteMs);
    const calls: number[] = [];
    const open = () =>
      renewExpiredSession("user", async () => {
        calls.push(1);
        return { jwt: signedAt(serverNow) };
      });
    await open();
    await open();
    expect(calls).toHaveLength(1);
  });
});

describe("the id a refresh attempt keeps", () => {
  const losing = (lostNum: number, error = new Error("network down")) => {
    const sent: { refreshToken: string | null; attemptId: string }[] = [];
    const refresh = async (refreshToken: string | null, attemptId: string) => {
      sent.push({ refreshToken, attemptId });
      if (sent.length <= lostNum) throw error;
      return { jwt: jwtExpiringIn(600), refreshToken: `r-${sent.length}` };
    };
    return { sent, refresh };
  };

  test("a phone app sends it again with the same token until it is answered, even after the OS ended the app", async () => {
    const { refreshSession, saveRefreshToken, loadRefreshToken } = await import("./refreshToken");
    await saveRefreshToken("user", "r-0");
    const { sent, refresh } = losing(2);
    await expect(refreshSession("user", refresh)).rejects.toThrow("network down");
    await expect(refreshSession("user", refresh)).rejects.toThrow("network down");
    expect([...stored.keys()].sort()).toEqual(["userRefreshAttempt:shop", "userRefreshToken:shop"]);
    await refreshSession("user", refresh);
    expect(sent.map(({ refreshToken }) => refreshToken)).toEqual(["r-0", "r-0", "r-0"]);
    expect(new Set(sent.map(({ attemptId }) => attemptId)).size).toBe(1);
    expect(sent[0]?.attemptId).toHaveLength(32);
    expect(await loadRefreshToken("user")).toBe("r-3");
    expect(stored.has("userRefreshAttempt:shop")).toBe(false);
    expect(cookies.size).toBe(0);
  });

  test("the next refresh, and the other scope, take ids of their own", async () => {
    const { refreshSession } = await import("./refreshToken");
    const { sent, refresh } = losing(0);
    await refreshSession("user", refresh, { force: true });
    await refreshSession("user", refresh, { force: true });
    await refreshSession("admin", refresh, { force: true });
    expect(new Set(sent.map(({ attemptId }) => attemptId)).size).toBe(3);
  });

  test("a browser tab keeps it in a cookie, so the page load that follows a dropped tab carries it", async () => {
    envState.renderMode = "ssr";
    const { refreshSession } = await import("./refreshToken");
    const { sent, refresh } = losing(1);
    await expect(refreshSession("user", refresh)).rejects.toThrow("network down");
    expect([...cookies]).toEqual([["__Host-userRefreshAttempt:shop", sent[0]?.attemptId ?? ""]]);
    await refreshSession("user", refresh);
    expect(sent[1]?.attemptId).toBe(sent[0]?.attemptId);
    expect(cookies.size).toBe(0);
    expect(stored.size).toBe(0);
  });

  test("a refusal that is final, a new sign-in and a sign-out each end the attempt", async () => {
    const { refreshSession, saveRefreshToken } = await import("./refreshToken");
    const refused = losing(1, new Error("shared.error.revokedRefreshToken"));
    await expect(refreshSession("user", refused.refresh)).rejects.toThrow("revokedRefreshToken");
    expect(stored.has("userRefreshAttempt:shop")).toBe(false);
    for (const next of ["r-new", null]) {
      await expect(refreshSession("user", losing(1).refresh)).rejects.toThrow("network down");
      expect(stored.has("userRefreshAttempt:shop")).toBe(true);
      await saveRefreshToken("user", next);
      expect(stored.has("userRefreshAttempt:shop")).toBe(false);
    }
  });
});

describe("a phone that wakes after two days", () => {
  test("sends the refresh whose answer it lost before it slept with the same id, and is signed in", async () => {
    const { renewExpiredSession, saveRefreshToken, loadRefreshToken } = await import("./refreshToken");
    await saveRefreshToken("user", "r-0");
    const sent: string[] = [];
    let answers = false;
    const open = () =>
      renewExpiredSession("user", async (refreshToken, attemptId) => {
        sent.push(`${refreshToken} ${attemptId}`);
        if (!answers) throw new Error("Failed to fetch");
        return { jwt: jwtExpiringIn(3600), refreshToken: "r-1" };
      });
    authToken.value = jwtExpiringIn(-60);
    await open();
    setSystemTime(new Date(Date.now() + 2 * 24 * 3600 * 1000));
    answers = true;
    await open();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBe(sent[0]);
    expect(resets).toHaveLength(0);
    expect(await loadRefreshToken("user")).toBe("r-1");
  });
});

describe("renewExpiredSession", () => {
  const renewing = (answer: () => Promise<{ jwt: string; refreshToken?: string | null }>) => {
    const calls: Array<string | null> = [];
    const refresh = async (refreshToken: string | null) => {
      calls.push(refreshToken);
      return await answer();
    };
    return { calls, refresh };
  };

  test("an app opened on an expired token renews it before the route reads the account", async () => {
    const { renewExpiredSession } = await import("./refreshToken");
    const fresh = jwtExpiringIn(600);
    const { calls, refresh } = renewing(async () => ({ jwt: fresh, refreshToken: "r-next" }));
    authToken.value = jwtExpiringIn(-60);
    await renewExpiredSession("user", refresh);
    expect(calls).toHaveLength(1);
    expect(authToken.value).toBe(fresh);
  });

  test("a live token, or none, sends no refresh", async () => {
    const { renewExpiredSession } = await import("./refreshToken");
    const { calls, refresh } = renewing(async () => ({ jwt: jwtExpiringIn(600) }));
    await renewExpiredSession("user", refresh);
    authToken.value = jwtExpiringIn(30);
    await renewExpiredSession("user", refresh);
    expect(calls).toHaveLength(0);
  });

  test("a server render leaves renewal to the request's own session refresh", async () => {
    envState.side = "server";
    const { renewExpiredSession } = await import("./refreshToken");
    const { calls, refresh } = renewing(async () => ({ jwt: jwtExpiringIn(600) }));
    authToken.value = jwtExpiringIn(-60);
    await renewExpiredSession("user", refresh);
    expect(calls).toHaveLength(0);
  });

  test("a refresh token the server will never take again signs the page out", async () => {
    const { renewExpiredSession } = await import("./refreshToken");
    const { refresh } = renewing(async () => {
      throw new Error("user.error.revokedRefreshToken");
    });
    authToken.value = jwtExpiringIn(-60);
    await renewExpiredSession("user", refresh);
    expect(resets).toHaveLength(1);
    expect(authToken.value).toBeNull();
  });

  test("a refresh that fails for a passing reason keeps the session for the next try", async () => {
    const { renewExpiredSession } = await import("./refreshToken");
    const { refresh } = renewing(async () => {
      throw new Error("network down");
    });
    const expired = jwtExpiringIn(-60);
    authToken.value = expired;
    await renewExpiredSession("user", refresh);
    expect(resets).toHaveLength(0);
    expect(authToken.value).toBe(expired);
  });
});

describe("the home session, renewed while the app still stands at a team's server", () => {
  const asking = (answer: () => Promise<{ jwt: string; refreshToken?: string | null }>) => {
    const calls: Array<string | null> = [];
    const refresh = async (refreshToken: string | null) => {
      calls.push(refreshToken);
      return await answer();
    };
    return { calls, refresh };
  };
  const inTeam = (homeToken: string | null) => {
    if (homeToken) stored.set("auth_token:shop", homeToken);
    stored.set("userRefreshToken:shop", "r-home");
    envState.origin = teamServer;
    authToken.value = jwtExpiringIn(-60);
    stored.set(`userRefreshToken:shop@${teamServer}`, "r-team");
  };

  test("an ended one is renewed once for all who ask, and the team's session is left as it is", async () => {
    const { renewedHomeToken } = await import("./refreshToken");
    const fresh = jwtExpiringIn(600);
    const { calls, refresh } = asking(async () => ({ jwt: fresh, refreshToken: "r-home-next" }));
    inTeam(jwtExpiringIn(-60));
    const teamToken = authToken.value;
    expect(await Promise.all([renewedHomeToken("user", refresh), renewedHomeToken("user", refresh)])).toEqual([
      fresh,
      fresh,
    ]);
    expect(calls).toEqual(["r-home"]);
    expect([stored.get("userRefreshToken:shop"), stored.get(`userRefreshToken:shop@${teamServer}`)]).toEqual([
      "r-home-next",
      "r-team",
    ]);
    expect([authToken.value, resets.length]).toEqual([teamToken, 0]);
  });

  test("a live one, or none, is not asked about, though the team's own has ended", async () => {
    const { renewedHomeToken } = await import("./refreshToken");
    const { calls, refresh } = asking(async () => ({ jwt: jwtExpiringIn(600) }));
    inTeam(null);
    expect(await renewedHomeToken("user", refresh)).toBeUndefined();
    inTeam(jwtExpiringIn(600));
    expect(await renewedHomeToken("user", refresh)).toBeUndefined();
    expect(calls).toEqual([]);
  });

  test("home refusing it for good signs out there, and a passing failure keeps it for the next try", async () => {
    const { renewedHomeToken } = await import("./refreshToken");
    const refusal = { key: "user.error.revokedRefreshToken" };
    const { refresh } = asking(async () => {
      throw new Error(refusal.key);
    });
    inTeam(jwtExpiringIn(-60));
    expect(await renewedHomeToken("user", refresh)).toBeUndefined();
    expect(stored.has("auth_token:shop")).toBe(false);
    refusal.key = "network down";
    inTeam(jwtExpiringIn(-60));
    expect(await renewedHomeToken("user", refresh)).toBeUndefined();
    expect([stored.has("auth_token:shop"), stored.get("userRefreshToken:shop")]).toEqual([true, "r-home"]);
  });

  test("it waits for a renewal sent before the app left home, and finds what that one brought", async () => {
    const { refreshSession, renewedHomeToken } = await import("./refreshToken");
    const { calls, refresh } = asking(async () => ({ jwt: jwtExpiringIn(600), refreshToken: "r-second" }));
    inTeam(jwtExpiringIn(-60));
    envState.origin = homeServer;
    const answered = Promise.withResolvers<void>();
    const first = refreshSession("user", async () => {
      await answered.promise;
      stored.set("auth_token:shop", jwtExpiringIn(600));
      return { jwt: jwtExpiringIn(600), refreshToken: "r-first" };
    });
    await Bun.sleep(1);
    envState.origin = teamServer;
    const renewed = renewedHomeToken("user", refresh);
    answered.resolve();
    await first;
    expect(await renewed).toBeUndefined();
    expect(calls).toEqual([]);
    expect(stored.get("userRefreshToken:shop")).toBe("r-first");
  });
});
