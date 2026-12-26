import { describe, expect, test } from "bun:test";
import { CookieJar } from "../common/cookieJar";
import { AppWsData } from "../server/routing/appWsData";
import { type AkanRouterStateV1, appendAkanRouterStateRequestHeaders } from "../server/shared/routeState";
import { movedFrom } from "./movedFrom";
import {
  cookieJar,
  cookies,
  getRequestDynamicUsage,
  requestStorage,
  untrackedCookieJar,
  untrackedCookies,
} from "./requestStorage";

const header = 'jwt:alpha=planted; theme=dark; jwt:alpha=own; prefs=j:"dark"; encoded=a%20b';

describe("request cookies", () => {
  test("read one jar, so the request store, a socket handshake and the parser agree on a duplicate", () => {
    if (!requestStorage) return;
    const request = new Request("https://app.example.com/en", { headers: { cookie: header } });
    const parsed = CookieJar.parse(header);
    const socket = AppWsData.fromRequest(request).jar;

    requestStorage.run(request, () => {
      for (const jar of [cookieJar(), untrackedCookieJar(), socket]) {
        expect(jar.read("jwt:alpha")).toEqual(parsed.read("jwt:alpha"));
        expect(jar.names()).toEqual(parsed.names());
      }
      expect(cookies().has("jwt:alpha")).toBe(false);
      expect(untrackedCookies().get("theme")).toEqual({ name: "theme", value: "dark" });
      expect(cookies().get("encoded")?.value).toBe("a b");
      expect(cookies().get("prefs")?.value).toBe('j:"dark"');
      expect(cookieJar().readJson("prefs")).toBe("dark");
    });
  });

  test("an untracked read leaves the route static, a tracked one marks it", () => {
    if (!requestStorage) return;
    requestStorage.run(new Request("https://app.example.com/", { headers: { cookie: header } }), () => {
      untrackedCookieJar();
      expect(getRequestDynamicUsage()?.cookies).toBe(false);
      cookieJar();
      expect(getRequestDynamicUsage()?.cookies).toBe(true);
    });
  });

  test("read nothing outside a request", () => {
    expect(cookieJar().names()).toEqual([]);
    expect(cookies()).toEqual(new Map());
  });
});

describe("movedFrom", () => {
  const state: AkanRouterStateV1 = { version: 1, href: "/en/room/a", routeId: "/:lang/room/:roomId", segments: [] };

  test("names the route a move leaves, and marks the page as drawn for that request", () => {
    if (!requestStorage) return;
    const sent = new Headers();
    appendAkanRouterStateRequestHeaders(sent, state);
    requestStorage.run(new Request("https://app.example.com/__rsc", { headers: sent }), () => {
      expect(movedFrom()).toBe("/:lang/room/:roomId");
      expect(getRequestDynamicUsage()?.headers).toBe(true);
    });
  });

  test("is null for a document, a refresh and outside a request", () => {
    if (!requestStorage) return;
    expect(requestStorage.run(new Request("https://app.example.com/en/room/a"), movedFrom)).toBeNull();
    expect(movedFrom()).toBeNull();
  });
});
