import "../test/registerDom";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { getEnv, getServerOrigin, resetEnvCache } from "akanjs/base";
import type { SerializedSignal } from "akanjs/signal";
import { FetchClient } from "../fetch/client/fetchClient";
import { registerClientRuntime } from "./clientRuntime";
import { followTabAccount, getStoredAuthToken, setAuth } from "./cookie";
import { resolveServerUrl } from "./resolveServerUrl";
import { serverKeyOf } from "./serverKey";
import { setServerOrigin } from "./serverOrigin";
import { signedOutKeyOf, storedAuthTokenKeyOf } from "./storageKeys";

const hub = "https://hub.example";
const acme = "https://acme.hub.example";
const envKeys = [
  "AKAN_PUBLIC_APP_NAME",
  "AKAN_PUBLIC_REPO_NAME",
  "AKAN_PUBLIC_SERVE_DOMAIN",
  "AKAN_PUBLIC_ENV",
  "AKAN_PUBLIC_RENDER_ENV",
  "AKAN_PUBLIC_SERVER_URL",
] as const;
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
const holder = globalThis as unknown as { __AKAN_MOBILE_TARGET__?: unknown; [key: symbol]: unknown };
const originalFetch = globalThis.fetch;
const homeTokenKey = storedAuthTokenKeyOf("portal");
const sent: { url: string; authorization: string | null }[] = [];
const events: string[] = [];
const record = (event: Event) =>
  events.push(event.type === "akan:origin" ? `origin ${(event as CustomEvent).detail.origin}` : event.type);

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const tokenOf = (server: string, id = "someone") =>
  `header.${Buffer.from(JSON.stringify({ appName: "portal", environment: "main", server, self: { id } })).toString("base64url")}.sig`;
const widget: SerializedSignal = {
  prefix: "widget",
  getGuards: ["Public"],
  endpoint: { countWidgets: { type: "query", args: [], returns: { refName: "Int" }, guards: ["Public"] } },
};
let client: { countWidgets: () => Promise<number>; instance: FetchClient };

beforeEach(() => {
  Object.assign(process.env, {
    AKAN_PUBLIC_APP_NAME: "portal",
    AKAN_PUBLIC_REPO_NAME: "portal",
    AKAN_PUBLIC_SERVE_DOMAIN: "hub.example",
    AKAN_PUBLIC_ENV: "main",
    AKAN_PUBLIC_RENDER_ENV: "csr",
    AKAN_PUBLIC_SERVER_URL: hub,
  });
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL("https://app.localhost/en");
  window.localStorage.clear();
  delete holder[Symbol.for("akanjs.serverOrigin")];
  holder.__AKAN_MOBILE_TARGET__ = { name: "staff", allowedServerOrigins: ["https://*.hub.example"] };
  resetEnvCache();
  sent.length = 0;
  events.length = 0;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    sent.push({ url: String(url), authorization: new Headers(init?.headers).get("authorization") });
    return Response.json(1);
  }) as typeof fetch;
  FetchClient.resetSharedClient();
  const built = FetchClient.build({}, { widget }).fetch;
  client = built as unknown as typeof client;
  registerClientRuntime({ fetch: built } as never);
  window.addEventListener("akan:origin", record);
  window.addEventListener("akan:auth", record);
});

afterEach(() => {
  window.removeEventListener("akan:origin", record);
  window.removeEventListener("akan:auth", record);
  globalThis.fetch = originalFetch;
  client.instance.disconnect();
  FetchClient.resetSharedClient();
  FetchClient.resetSharedRegistry();
  delete holder.__AKAN_MOBILE_TARGET__;
  delete holder[Symbol.for("akanjs.serverOrigin")];
  for (const [key, value] of Object.entries(savedEnv))
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  resetEnvCache();
});

describe("setServerOrigin", () => {
  test("moves every way the page reaches its server, and back", async () => {
    await setServerOrigin(acme);
    expect(getEnv().serverHttpUri).toBe(`${acme}/api`);
    expect(getEnv().serverWsUri).toBe("wss://acme.hub.example");
    expect(getServerOrigin()).toBe(acme);
    expect(resolveServerUrl("/api/localFile/getBlob/1")).toBe(`${acme}/api/localFile/getBlob/1`);
    expect(client.instance.ws.url).toBe("wss://acme.hub.example/api/ws");
    await client.countWidgets();
    expect(sent.map(({ url }) => url)).toEqual([`${acme}/api/widget/countWidgets`]);
    expect(events).toEqual([`origin ${acme}`, "akan:auth"]);

    await setServerOrigin(null);
    expect(getEnv().serverHttpUri).toBe(`${hub}/api`);
    expect(getServerOrigin()).toBe(hub);
    expect(client.instance.ws.url).toBe("wss://hub.example/api/ws");
    expect(events.slice(2)).toEqual([`origin ${hub}`, "akan:auth"]);
  });

  test("never sends a server another one's token, and gives each its own back", async () => {
    setAuth({ jwt: tokenOf(hub) });
    await settle();
    expect(window.localStorage.getItem(homeTokenKey)).toBe(tokenOf(hub));

    await setServerOrigin(acme);
    expect(client.instance.jwt).toBeNull();
    await client.countWidgets();
    expect(sent.at(-1)).toEqual({ url: `${acme}/api/widget/countWidgets`, authorization: null });

    setAuth({ jwt: tokenOf(acme) });
    await settle();
    expect(window.localStorage.getItem(`${homeTokenKey}@${acme}`)).toBe(tokenOf(acme));
    expect(window.localStorage.getItem(homeTokenKey)).toBe(tokenOf(hub));
    expect(await getStoredAuthToken(null)).toBe(tokenOf(hub));
    await client.countWidgets();
    expect(sent.at(-1)?.authorization).toBe(`Bearer ${tokenOf(acme)}`);

    await setServerOrigin(null);
    expect(client.instance.jwt).toBe(tokenOf(hub));
    await client.countWidgets();
    expect(sent.at(-1)).toEqual({ url: `${hub}/api/widget/countWidgets`, authorization: `Bearer ${tokenOf(hub)}` });

    await setServerOrigin(acme);
    expect(client.instance.jwt).toBe(tokenOf(acme));
    const toAcme = sent.filter(({ url }) => new URL(url).origin === acme);
    expect(toAcme.map(({ authorization }) => authorization)).not.toContain(`Bearer ${tokenOf(hub)}`);
  });

  test("changes the server and its session in one step, told of once", async () => {
    setAuth({ jwt: tokenOf(hub) });
    await settle();
    events.length = 0;
    const heard: (string | null)[] = [];
    const hear = () => heard.push(client.instance.jwt);
    window.addEventListener("akan:origin", hear);
    await setServerOrigin(acme, { jwt: tokenOf(acme) });
    window.removeEventListener("akan:origin", hear);
    expect(heard).toEqual([tokenOf(acme)]);
    expect(events).toEqual([`origin ${acme}`, "akan:auth"]);
    expect(window.localStorage.getItem(`${homeTokenKey}@${acme}`)).toBe(tokenOf(acme));
    expect(window.localStorage.getItem(homeTokenKey)).toBe(tokenOf(hub));
    await client.countWidgets();
    expect(sent.map(({ authorization }) => authorization)).toEqual([`Bearer ${tokenOf(acme)}`]);

    events.length = 0;
    expect(window.localStorage.getItem(signedOutKeyOf("portal"))).toBeNull();
    await setServerOrigin(null, { jwt: null });
    expect(window.localStorage.getItem(signedOutKeyOf("portal"))).toBe("1");
    expect(client.instance.jwt).toBeNull();
    expect(window.localStorage.getItem(homeTokenKey)).toBeNull();
    expect(window.localStorage.getItem(`${homeTokenKey}@${acme}`)).toBe(tokenOf(acme));
    expect(events).toEqual([`origin ${hub}`, "akan:auth"]);
  });

  test("a session that ended by itself is no sign-out, so what was typed waits", async () => {
    setAuth({ jwt: tokenOf(hub) });
    await settle();
    await setServerOrigin(acme, { jwt: tokenOf(acme) });
    await setServerOrigin(null, { jwt: null, sessionEnded: true });
    expect(client.instance.jwt).toBeNull();
    expect(window.localStorage.getItem(homeTokenKey)).toBeNull();
    expect(window.localStorage.getItem(signedOutKeyOf("portal"))).toBeNull();
  });

  test("a session for the server the app calls already is one sign-in there", async () => {
    await setServerOrigin(null, { jwt: tokenOf(hub) });
    expect([client.instance.jwt, events]).toEqual([tokenOf(hub), ["akan:auth"]]);
  });

  test("refuses a session that is none of this app's, and changes nothing", async () => {
    setAuth({ jwt: tokenOf(hub) });
    events.length = 0;
    const foreign = `header.${Buffer.from(JSON.stringify({ appName: "other", environment: "main" })).toString("base64url")}.sig`;
    for (const jwt of ["", foreign, "no token"]) {
      const error = (await setServerOrigin(acme, { jwt }).catch((reason: unknown) => reason)) as { code?: string };
      expect([jwt, error.code]).toEqual([jwt, "serverOriginRefused"]);
    }
    expect([getServerOrigin(), client.instance.jwt, events]).toEqual([hub, tokenOf(hub), []]);
  });

  test("the account of the next server is no move another tab made", async () => {
    setAuth({ jwt: tokenOf(hub, "someone") });
    await setServerOrigin(acme, { jwt: tokenOf(acme, "someone else") });
    let moves = 0;
    const stop = followTabAccount(() => void (moves += 1));
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    stop();
    expect([moves, client.instance.jwt]).toEqual([0, tokenOf(acme, "someone else")]);
  });

  test("hands no server a token another app or environment minted", async () => {
    const foreign = `header.${Buffer.from(JSON.stringify({ appName: "other", environment: "main" })).toString("base64url")}.sig`;
    window.localStorage.setItem(`${homeTokenKey}@${acme}`, foreign);
    await setServerOrigin(acme);
    expect(client.instance.jwt).toBeNull();
  });

  test("refuses a server outside the list, a plain-http one or a URL with a path, and changes nothing", async () => {
    client.instance.setJwt(tokenOf(hub));
    for (const origin of [
      "https://evil.com",
      "https://acme.hub.example.evil.com",
      "https://a.b.hub.example",
      "http://acme.hub.example",
      "https://acme.hub.example/api",
      "not a url",
    ]) {
      const error = (await setServerOrigin(origin).catch((reason: unknown) => reason)) as { code?: string };
      expect([origin, error.code]).toEqual([origin, "serverOriginRefused"]);
    }
    holder.__AKAN_MOBILE_TARGET__ = { name: "staff" };
    expect(((await setServerOrigin(acme).catch((e: unknown) => e)) as { code?: string }).code).toBe(
      "serverOriginRefused",
    );
    expect(getEnv().serverHttpUri).toBe(`${hub}/api`);
    expect(client.instance.jwt).toBe(tokenOf(hub));
    expect(client.instance.ws.url).toBe("wss://hub.example/api/ws");
    expect(events).toEqual([]);
    expect(window.localStorage.getItem("akan:server-origin:portal")).toBeNull();
  });

  test("an SSR page and a page under a host's mount call the server that served them", async () => {
    process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
    resetEnvCache();
    expect(((await setServerOrigin(acme).catch((e: unknown) => e)) as { code?: string }).code).toBe(
      "serverOriginRefused",
    );
    expect(getEnv().serverHttpUri).not.toContain("acme");
  });

  test("keeps the server for the next launch only when asked", async () => {
    await setServerOrigin(acme, { persist: true });
    expect(window.localStorage.getItem("akan:server-origin:portal")).toBe(acme);

    delete holder[Symbol.for("akanjs.serverOrigin")];
    resetEnvCache();
    expect(getEnv().serverHttpUri).toBe(`${acme}/api`);

    await setServerOrigin(acme);
    expect(window.localStorage.getItem("akan:server-origin:portal")).toBeNull();
    await setServerOrigin(`${hub}/`, { persist: true });
    expect(getServerOrigin()).toBe(hub);
    expect(window.localStorage.getItem("akan:server-origin:portal")).toBeNull();
  });

  test("runs calls one after another, a refused one included", async () => {
    window.localStorage.setItem(`${homeTokenKey}@${acme}`, tokenOf(acme));
    const order = [setServerOrigin(acme), setServerOrigin("https://evil.com"), setServerOrigin(null)];
    const outcomes = await Promise.allSettled(order);
    expect(outcomes.map(({ status }) => status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
    expect(getServerOrigin()).toBe(hub);
    expect(client.instance.jwt).toBeNull();
    expect(events).toEqual([`origin ${acme}`, "akan:auth", `origin ${hub}`, "akan:auth"]);
  });

  test("names a key per server, the home server's being the key itself", async () => {
    expect(serverKeyOf("refresh:portal")).toBe("refresh:portal");
    expect(serverKeyOf("refresh:portal", acme)).toBe(`refresh:portal@${acme}`);
    await setServerOrigin(acme);
    expect(serverKeyOf("refresh:portal")).toBe(`refresh:portal@${acme}`);
    expect(serverKeyOf("refresh:portal", null)).toBe("refresh:portal");
    expect(serverKeyOf("refresh:portal", `${hub}/`)).toBe("refresh:portal");
    expect(() => serverKeyOf("refresh:portal", "https://acme.hub.example/api")).toThrow();
  });
});
